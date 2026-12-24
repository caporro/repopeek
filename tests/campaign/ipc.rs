//! Run via ipc.mjs in a disposable copy with the Tauri test feature enabled.
//! No external project slug, real platform credentials, native picker or Finder.
use repopeek_core::{
    error, git, history, integration, inventory, models, monitor, operations, releases, service,
    worktrees,
};

#[allow(dead_code)]
mod commands {
    include!("../src/desktop.rs");
    use serde_json::{json, Value};
    use std::{fs, path::Path, process::Command};

    fn local(root: &Path, args: &[&str]) -> String {
        let out = Command::new("/usr/bin/git")
            .current_dir(root)
            .args([
                "-c",
                "core.hooksPath=/dev/null",
                "-c",
                "commit.gpgsign=false",
            ])
            .args(args)
            .output()
            .unwrap();
        assert!(
            out.status.success(),
            "{args:?} {}",
            String::from_utf8_lossy(&out.stderr)
        );
        String::from_utf8(out.stdout).unwrap().trim().to_owned()
    }
    fn session(profile: &Path) -> impl Fn(&str, Value) -> std::result::Result<Value, Value> {
        use tauri::test::*;
        let app = mock_builder()
            .manage(Arc::new(Service::new(profile.to_path_buf())))
            .invoke_handler(tauri::generate_handler![
                refresh,
                remove_repository,
                reorder_repositories,
                rename_repository,
                save_preferences,
                get_local_status,
                get_diff,
                get_commit_diff,
                get_history,
                get_graph_index,
                graph_commit_details,
                stage,
                unstage,
                stage_all,
                unstage_all,
                commit,
                merge_head,
                preview_merge,
                execute_merge,
                abort_merge,
                cleanup_merge,
                fetch,
                push_plan,
                push,
                pull,
                outgoing,
                inventory,
                open_worktree,
                checkout,
                worktree_removal_review,
                manage_worktree,
                switch_branch,
                stash,
                get_stashes,
                restore_stash,
                release_runs
            ])
            .build(mock_context(noop_assets()))
            .unwrap();
        let view = WebviewWindowBuilder::new(&app, "main", Default::default())
            .build()
            .unwrap();
        move |name, body| {
            let _keep_alive = &app;
            get_ipc_response(
                &view,
                tauri::webview::InvokeRequest {
                    cmd: name.into(),
                    callback: tauri::ipc::CallbackFn(0),
                    error: tauri::ipc::CallbackFn(1),
                    url: "tauri://localhost".parse().unwrap(),
                    body: tauri::ipc::InvokeBody::Json(body),
                    headers: Default::default(),
                    invoke_key: INVOKE_KEY.to_owned(),
                },
            )
            .map(|body| body.deserialize::<Value>().unwrap())
        }
    }

    struct Fixture {
        _dir: tempfile::TempDir,
        root: std::path::PathBuf,
        work: std::path::PathBuf,
        profile: std::path::PathBuf,
    }
    fn fixture() -> Fixture {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().canonicalize().unwrap();
        let profile = root.join("settings.json");
        let work = root.join("demo");
        local(&root, &["init", "-b", "main", "demo"]);
        let run = |args: &[&str]| local(&work, args);
        run(&["config", "user.name", "Test"]);
        run(&["config", "user.email", "test@localhost"]);
        run(&["config", "core.hooksPath", "/dev/null"]);
        run(&["config", "commit.gpgsign", "false"]);
        fs::write(work.join("item"), "base").unwrap();
        run(&["add", "."]);
        run(&["commit", "-m", "Initial"]);
        Service::new(profile.clone())
            .add(vec![work.to_str().unwrap().to_owned()])
            .unwrap();
        Fixture {
            _dir: dir,
            root,
            work,
            profile,
        }
    }
    #[test]
    fn index_sync_and_stash_cross_the_command_boundary() {
        let f = fixture();
        let work = &f.work;
        let path = work.to_str().unwrap();
        let run = |args: &[&str]| local(work, args);
        let root = &f.root;
        let remote = root.join("remote.git");
        local(root, &["init", "--bare", "-b", "release", "remote.git"]);
        run(&["remote", "add", "origin", remote.to_str().unwrap()]);
        run(&["push", "-u", "origin", "main:release"]);
        let initial = run(&["rev-parse", "HEAD"]);

        let call = session(&f.profile);
        let repo = json!({"path":path});
        let target = json!({"path":path,"target":{"path":"item","kind":"file"}});
        assert_eq!(
            call("refresh", json!({})).unwrap()["statuses"][0]["head"],
            initial
        );
        assert!(call("stage", repo.clone()).is_err());
        assert!(call("get_local_status", json!({"path":root}))
            .unwrap_err()
            .to_string()
            .contains("non presente"));
        assert!(call("release_runs", json!({"path":path,"slug":"test/invalid"})).is_err());
        fs::write(work.join("item"), "index").unwrap();
        call("stage", target.clone()).unwrap();
        assert_eq!(run(&["show", ":item"]), "index");
        call("unstage", target.clone()).unwrap();
        assert_eq!(run(&["show", ":item"]), "base");
        call("stage_all", repo.clone()).unwrap();
        assert_eq!(run(&["show", ":item"]), "index");
        call("unstage_all", repo.clone()).unwrap();
        assert_eq!(run(&["show", ":item"]), "base");
        call("stage", target).unwrap();
        fs::write(work.join("item"), "working").unwrap();
        let diff = call("get_diff", json!({"path":path,"key":"working:item"})).unwrap();
        assert_eq!(diff["original"], "index");
        assert_eq!(diff["modified"], "working");
        call("commit", json!({"path":path,"message":"Reviewed"})).unwrap();
        let head = run(&["rev-parse", "HEAD"]);
        assert_eq!(run(&["show", "HEAD:item"]), "index");
        assert_eq!(fs::read_to_string(work.join("item")).unwrap(), "working");
        let history = call("get_history", repo.clone()).unwrap();
        let last = &history["commits"][0];
        assert_eq!(last["hash"], head);
        assert_eq!(last["subject"], "Reviewed");
        let old = call(
            "get_commit_diff",
            json!({"path":path,"hash":head,"key":last["changes"][0]["key"]}),
        )
        .unwrap();
        assert_eq!(old["modified"], "index");
        let graph = call("get_graph_index", json!({"path":path,"allWorktrees":true})).unwrap();
        assert_eq!(graph["commits"][0]["hash"], head);
        let details = call("graph_commit_details", json!({"path":path,"hashes":[head]})).unwrap();
        assert_eq!(details[0]["hash"], head);
        assert!(call("inventory", repo.clone()).unwrap().is_object());
        assert_eq!(
            call("outgoing", repo.clone()).unwrap()["commits"][0][0],
            head
        );
        assert!(call("pull", repo.clone()).is_err());
        call(
            "stash",
            json!({"path":path,"message":"IPC","includeUntracked":true}),
        )
        .unwrap();
        let stashes = call("get_stashes", repo.clone()).unwrap();
        assert_eq!(stashes[0]["hash"], run(&["rev-parse", "stash"]));
        call("fetch", repo.clone()).unwrap();
        let plan = call("push_plan", repo.clone()).unwrap();
        assert_eq!(plan["target"], "release");
        assert!(call("push", repo.clone()).is_err());
        assert_eq!(local(&remote, &["rev-parse", "release"]), initial);
        call("push", json!({"path":path,"confirmed":plan})).unwrap();
        call("pull", repo.clone()).unwrap();
        assert_eq!(local(&remote, &["rev-parse", "release"]), head);
        call(
            "restore_stash",
            json!({"path":path,"hash":stashes[0]["hash"]}),
        )
        .unwrap();
        assert_eq!(run(&["rev-parse", "stash"]), stashes[0]["hash"]);
        assert_eq!(fs::read_to_string(work.join("item")).unwrap(), "working");
    }
    #[test]
    fn linked_checkout_is_only_authorized_while_its_root_is_registered() {
        let f = fixture();
        let work = &f.work;
        let path = work.to_str().unwrap();
        let run = |args: &[&str]| local(work, args);
        let linked = f.root.join("linked");
        let sha = run(&["rev-parse", "HEAD"]);

        let call = session(&f.profile);
        let repo = json!({"path":path});
        let child = json!({"path":linked});
        let renamed = call("rename_repository", json!({"path":path,"name":"Renamed"})).unwrap();
        assert_eq!(renamed["repositories"][0]["name"], "Renamed");
        call(
            "save_preferences",
            json!({"preferences":{"selectedRepository":path,"fileView":"tree"}}),
        )
        .unwrap();
        assert!(call("reorder_repositories", json!({"paths":[]})).is_err());
        let list = call("reorder_repositories", json!({"paths":[path]})).unwrap();
        assert_eq!(list["preferences"]["fileView"], "tree");
        let request = json!({"hash":sha,"reference":"refs/heads/main","directory":linked,"newBranch":"child","track":false,"existing":false});
        assert_eq!(
            call("checkout", json!({"path":path,"request":request})).unwrap(),
            linked.to_str().unwrap()
        );
        assert!(call("get_local_status", child.clone()).is_err());
        let opened = call("open_worktree", json!({"root":path,"path":linked})).unwrap();
        assert_eq!(opened["branch"], "child");
        assert_eq!(
            call("get_local_status", child.clone()).unwrap()["head"],
            sha
        );
        let fresh = session(&f.profile);
        assert!(fresh("get_local_status", child.clone()).is_err());
        assert_eq!(
            fresh("refresh", json!({})).unwrap()["settings"]["repositories"][0]["name"],
            "Renamed"
        );
        let tree = call("refresh", json!({})).unwrap()["worktrees"][path][1].clone();
        let review = call("worktree_removal_review", json!({"path":path,"tree":tree})).unwrap();
        assert!(review["blocker"].is_null());
        let lock = json!({"path":path,"request":{"kind":"lock","tree":tree}});
        call("manage_worktree", lock).unwrap();
        let remove = json!({"path":path,"request":{"kind":"remove","tree":tree}});
        assert!(call("manage_worktree", remove)
            .unwrap_err()
            .to_string()
            .contains("cambiato"));
        assert!(linked.exists());
        let locked = call("refresh", json!({})).unwrap()["worktrees"][path][1].clone();
        call(
            "manage_worktree",
            json!({"path":path,"request":{"kind":"unlock","tree":locked}}),
        )
        .unwrap();
        call("remove_repository", repo).unwrap();
        assert!(call("get_local_status", child)
            .unwrap_err()
            .to_string()
            .contains("non presente"));
        assert_eq!(local(&linked, &["rev-parse", "HEAD"]), sha);
    }

    #[test]
    fn merge_refuses_stale_inputs_and_conflict_abort_restores_the_original_destination() {
        let f = fixture();
        let work = &f.work;
        let path = work.to_str().unwrap();
        let run = |args: &[&str]| local(work, args);

        let initial = run(&["rev-parse", "HEAD"]);
        for name in ["topic", "other"] {
            run(&["switch", "-c", name, "main"]);
            fs::write(work.join("item"), name).unwrap();
            run(&["commit", "-am", name]);
        }

        let call = session(&f.profile);
        let repo = json!({"path":path});
        call("switch_branch", json!({"path":path,"branch":"main"})).unwrap();
        let plan = |name: &str| {
            let hash = run(&["rev-parse", name]);
            call("preview_merge",json!({"path":path,"target":"main","source":{"reference":format!("refs/heads/{name}"),"hash":hash}})).unwrap()["plan"].clone()
        };
        let merge = |p: &Value, allow: bool| {
            call(
                "execute_merge",
                json!({"path":path,"plan":p,"strategy":"auto","allowConflict":allow}),
            )
        };
        let stale = plan("other");
        let first = plan("topic");
        let tip = run(&["rev-parse", "topic"]);
        assert_eq!(run(&["rev-parse", "HEAD"]), initial);
        assert_eq!(merge(&first, false).unwrap()["head"], tip);
        assert!(merge(&stale, true).is_err());
        assert!(call(
            "cleanup_merge",
            json!({"path":path,"plan":first,"head":initial})
        )
        .is_err());
        assert_eq!(run(&["rev-parse", "topic"]), tip);
        call(
            "cleanup_merge",
            json!({"path":path,"plan":first,"head":tip}),
        )
        .unwrap();
        assert!(run(&["branch", "--list", "topic"]).is_empty());
        let conflict = plan("other");
        assert!(merge(&conflict, false).is_err());
        assert!(call("merge_head", repo.clone()).unwrap().is_null());
        assert_eq!(merge(&conflict, true).unwrap()["conflict"], true);
        let expected = call("merge_head", repo.clone()).unwrap();
        assert_eq!(expected, run(&["rev-parse", "other"]));
        assert!(call(
            "abort_merge",
            json!({"path":path,"expected":expected,"head":initial})
        )
        .is_err());
        assert_eq!(run(&["status", "--porcelain"]), "UU item");
        call(
            "abort_merge",
            json!({"path":path,"expected":expected,"head":tip}),
        )
        .unwrap();
        assert!(call("merge_head", repo).unwrap().is_null());
        assert_eq!(run(&["status", "--porcelain"]), "");
        assert_eq!(run(&["rev-parse", "HEAD"]), tip);
        assert_eq!(fs::read_to_string(work.join("item")).unwrap(), "topic");
    }
}
