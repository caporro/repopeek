use super::*;
use crate::operations::fetch;
use std::{
    fs,
    path::Path,
    sync::atomic::{AtomicUsize, Ordering},
};

struct Fixture(Repository);

impl Fixture {
    fn new() -> Self {
        static NEXT: AtomicUsize = AtomicUsize::new(0);
        let directory = std::env::temp_dir().join(format!(
            "repopeek-graph-{}-{}",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::Relaxed)
        ));
        fs::create_dir(&directory).unwrap();
        let fixture = Self(Repository {
            path: directory
                .canonicalize()
                .unwrap()
                .to_str()
                .unwrap()
                .to_owned(),
            name: None,
        });
        fixture.run(&["init", "-b", "main"]);
        fixture.run(&["config", "core.hooksPath", "/dev/null"]);
        fixture.run(&["config", "user.name", "Graph Test"]);
        fixture.run(&["config", "user.email", "test@example.invalid"]);
        fixture.run(&["config", "commit.gpgSign", "false"]);
        fixture.run(&["config", "tag.gpgSign", "false"]);
        fixture
    }

    fn run(&self, args: &[&str]) -> String {
        text(&git(&self.0.path, args).unwrap())
            .trim_end()
            .to_owned()
    }

    fn commit(&self, subject: &str) -> String {
        self.run(&["commit", "--allow-empty", "-m", subject, "-m", "details"]);
        self.run(&["rev-parse", "HEAD"])
    }

    fn index(&self) -> GraphIndex {
        get_graph_index(&self.0, false).unwrap()
    }
}

impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0.path);
    }
}

#[test]
fn graph_matches_paged_history_and_loads_only_requested_details_in_order() {
    let repo = Fixture::new();
    let empty = repo.index();
    assert!(empty.commits.is_empty() && empty.head.is_none());
    assert!(serde_json::to_value(empty).unwrap().get("head").is_none());
    fs::write(Path::new(&repo.0.path).join("initial.txt"), "hello\n").unwrap();
    repo.run(&["add", "initial.txt"]);
    let first = repo.commit("Primo 🐙");
    repo.run(&["tag", "-a", "v1", "-m", "Preview"]);
    repo.run(&["tag", "test"]);
    repo.run(&["switch", "-c", "extra"]);
    let extra = repo.commit("Solo remoto");
    repo.run(&["update-ref", "refs/remotes/origin/other", &extra]);
    repo.run(&[
        "symbolic-ref",
        "refs/remotes/origin/HEAD",
        "refs/remotes/origin/other",
    ]);
    repo.run(&["switch", "main"]);
    repo.run(&["branch", "-D", "extra"]);
    let main = repo.commit("Secondo");

    let graph = repo.index();
    assert_eq!(graph.default_branch.as_deref(), Some("origin/other"));
    assert_eq!(graph.head.as_deref(), Some(main.as_str()));
    assert_eq!(graph.commits.len(), 3);
    let expected = get_history_page(&repo.0, None).unwrap().commits;
    for (row, full) in graph.commits.iter().zip(&expected) {
        let mut json = serde_json::to_value(full).unwrap();
        for field in ["body", "files", "changes"] {
            json.as_object_mut().unwrap().remove(field);
        }
        assert_eq!(serde_json::to_value(row).unwrap(), json);
    }
    let details = graph_commit_details(&repo.0, &[first, extra, main]).unwrap();
    assert_eq!(details[0].subject, "Primo 🐙");
    assert_eq!(details[0].tags, ["test", "v1"]);
    assert_eq!(details[0].body, "details");
    assert_eq!(details[0].files.added, 1);
    assert_eq!(details[1].remote_branches, ["origin/other"]);
    assert_eq!(details[2].branches, ["main"]);
}

#[test]
fn details_require_full_unique_reachable_hashes_and_allow_detached_head() {
    let repo = Fixture::new();
    let main = repo.commit("Base");
    repo.run(&["switch", "--detach"]);
    let detached = repo.commit("Detached");
    repo.run(&["tag", "tag-only"]);
    assert_eq!(repo.index().commits.len(), 2);
    assert!(graph_commit_details(&repo.0, std::slice::from_ref(&detached)).is_ok());
    repo.run(&["switch", "main"]);
    assert_eq!(repo.index().commits.len(), 1);
    assert!(graph_commit_details(&repo.0, &[main.clone(), detached]).is_err());
    assert!(graph_commit_details(&repo.0, &[main.clone(), main]).is_err());
    assert!(graph_commit_details(&repo.0, &["--all".into()]).is_err());
    assert!(graph_commit_details(&repo.0, &["a".repeat(7)]).is_err());
    let too_many: Vec<_> = (0..41).map(|id| format!("{id:040x}")).collect();
    assert!(graph_commit_details(&repo.0, &too_many).is_err());
    assert!(graph_commit_details(&repo.0, &[]).unwrap().is_empty());
}

#[test]
fn branch_config_handles_missing_distinct_local_and_custom_upstreams() {
    let repo = Fixture::new();
    repo.commit("Base");
    repo.run(&["remote", "add", "origin", &repo.0.path]);
    repo.run(&["remote", "add", "mirror", &repo.0.path]);
    repo.run(&["branch", "feature/Camel.Case"]);
    repo.run(&["branch", "local"]);
    repo.run(&["config", "branch.local.remote", "."]);
    repo.run(&["config", "branch.local.merge", "refs/heads/main"]);
    repo.run(&["config", "branch.main.remote", "origin"]);
    repo.run(&["config", "branch.main.merge", "refs/heads/review"]);
    let graph = repo.index();
    assert_eq!(graph.default_branch.as_deref(), Some("main"));
    assert_eq!(graph.upstreams["main"], "origin/review");
    assert_eq!(graph.push_targets["main"], "origin/review");
    assert_eq!(graph.upstreams["local"], "refs/heads/main");
    assert!(!graph.upstreams.contains_key("feature/Camel.Case"));
    assert_eq!(
        graph.push_targets["feature/Camel.Case"],
        "origin/feature/Camel.Case"
    );
    repo.run(&["config", "remote.pushDefault", "mirror"]);
    repo.run(&["config", "branch.feature/Camel.Case.pushRemote", "origin"]);
    let graph = repo.index();
    assert_eq!(graph.upstreams["main"], "origin/review");
    assert_eq!(graph.push_targets["main"], "mirror/main");
    assert_eq!(
        graph.push_targets["feature/Camel.Case"],
        "origin/feature/Camel.Case"
    );
}

#[test]
fn graph_only_identifies_supported_origins_locally() {
    let repo = Fixture::new();
    repo.commit("Initial");
    repo.run(&[
        "remote",
        "add",
        "origin",
        "git@github.com:caporro/LoadMission.git",
    ]);
    assert_eq!(
        repo.index().github_repo.as_deref(),
        Some("caporro/loadmission")
    );
    repo.run(&[
        "remote",
        "set-url",
        "origin",
        "https://github.com/other/LoadMission.git",
    ]);
    assert!(repo.index().github_repo.is_none());
    assert!(crate::releases::read(&repo.0, "caporro/loadmission", None).is_err());
}

#[test]
fn fetch_only_updates_tracking_branches_even_with_prune_and_mirror_settings() {
    let repo = Fixture::new();
    let local = repo.commit("Local");
    assert!(fetch(&repo.0).is_err());
    let remote = Fixture::new();
    let new = remote.commit("Remote");
    remote.run(&["branch", "feature"]);
    remote.run(&["tag", "remote-tag"]);
    repo.run(&["remote", "add", "origin", &remote.0.path]);
    repo.run(&["remote", "add", "fork", &remote.0.path]);
    repo.run(&[
        "config",
        "remote.origin.fetch",
        "+refs/heads/*:refs/heads/*",
    ]);
    repo.run(&["config", "fetch.prune", "true"]);
    repo.run(&["config", "fetch.pruneTags", "true"]);
    repo.run(&["update-ref", "refs/remotes/origin/deleted", &local]);
    let path = Path::new(&repo.0.path).join("local.txt");
    fs::write(&path, "unchanged").unwrap();
    repo.run(&["add", "local.txt"]);
    let before = repo.run(&["status", "--porcelain"]);
    assert_eq!(repo.run(&["remote"]), "fork\norigin");
    fetch(&repo.0).unwrap();
    assert_eq!(repo.run(&["rev-parse", "origin/main"]), new);
    assert_eq!(repo.run(&["rev-parse", "fork/feature"]), new);
    assert_eq!(repo.run(&["rev-parse", "origin/deleted"]), local);
    assert_eq!(repo.run(&["rev-parse", "HEAD"]), local);
    assert_eq!(repo.run(&["branch", "--format=%(refname:short)"]), "main");
    assert_eq!(repo.run(&["tag"]), "");
    assert_eq!(repo.run(&["status", "--porcelain"]), before);
    assert_eq!(fs::read_to_string(path).unwrap(), "unchanged");
}
