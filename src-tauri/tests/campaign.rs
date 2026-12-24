//! Exercise the public service directly, retaining one instance across failures.
use repopeek_core::{
    error::Error, git::working_version, models::Settings, service::Service, settings::SettingsStore,
};
use std::{
    fs,
    os::unix::{fs::symlink, fs::PermissionsExt},
    process::Command,
    sync::Barrier,
    thread,
    time::Duration,
};
use tempfile::tempdir;

// Compile the same private process runner in the integration crate without
// widening the desktop API. This also discovers git.rs's existing unit test.
use repopeek_core::{error, integration, models};
#[allow(dead_code)]
#[path = "../src/git.rs"]
mod git_under_test;
use git_under_test::bounded_command;

#[test]
fn failed_rename_preserves_live_settings_and_a_retry_writes_only_private_json() {
    let dir = tempdir().unwrap();
    let file = dir.path().join("settings.json");
    let mut store = SettingsStore::load(file.clone());
    let mut next = store.get();
    next.preferences.theme = "light".into();
    store.update(next.clone()).unwrap();

    // Force rename to fail after the temporary file was written, even as root.
    let backup = dir.path().join("old");
    fs::rename(&file, &backup).unwrap();
    fs::create_dir(&file).unwrap();
    next.preferences.theme = "dark".into();
    assert!(store.update(next.clone()).is_err());
    assert_eq!(store.get().preferences.theme, "light");
    assert_eq!(SettingsStore::load(backup).get().preferences.theme, "light");
    assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 2);

    fs::remove_dir(&file).unwrap();
    store.update(next).unwrap();
    assert_eq!(
        fs::metadata(&file).unwrap().permissions().mode() & 0o777,
        0o600
    );
    assert_eq!(SettingsStore::load(file).get().preferences.theme, "dark");
}

#[test]
fn independent_updates_share_one_service_and_a_failed_writer_releases_the_lock() {
    let dir = tempdir().unwrap();
    let file = dir.path().join("settings.json");
    let service = Service::new(file.clone());
    let start = Barrier::new(3);
    let rejected = service.run::<()>(|_| Err(Error::new("cancelled")));
    assert_eq!(rejected.unwrap_err().message, "cancelled");
    thread::scope(|s| {
        for patch in [
            serde_json::json!({"theme":"dark"}),
            serde_json::json!({"fileView":"tree"}),
        ] {
            let start = &start;
            let service = &service;
            s.spawn(move || {
                start.wait();
                service
                    .run(|app| app.preferences(serde_json::from_value(patch)?))
                    .unwrap();
            });
        }
        start.wait();
    });
    let persisted: Settings = serde_json::from_slice(&fs::read(file).unwrap()).unwrap();
    let live = service.read(Service::settings).unwrap();
    for settings in [persisted, live] {
        assert_eq!(settings.preferences.theme, "dark");
        assert_eq!(settings.preferences.file_view, "tree");
    }
}

#[test]
fn nested_symlinks_cannot_read_outside_the_repository_and_a_directory_is_not_text() {
    let parent = tempdir().unwrap();
    let root = parent.path().join("work");
    fs::create_dir(&root).unwrap();
    fs::write(parent.path().join("sample"), "outside").unwrap();
    symlink("..", root.join("alias")).unwrap();
    let absolute = fs::canonicalize(root).unwrap();
    let path = absolute.to_str().unwrap();
    assert_eq!(working_version(path, "alias").unwrap(), b"..");
    assert_eq!(
        working_version(path, "alias/sample").unwrap_err().reason,
        Some("unavailable")
    );
    fs::create_dir(absolute.join("folder")).unwrap();
    assert_eq!(
        working_version(path, "folder").unwrap_err().reason,
        Some("unavailable")
    );
    for input in ["", "../sample", "a//b", "./sample", "/sample", "x\0y"] {
        assert!(working_version(path, input)
            .unwrap_err()
            .message
            .contains("non valido"));
    }
}

#[test]
fn output_limit_timeout_and_child_exit_are_distinct_and_allow_the_next_command() {
    let wait = Duration::from_secs(10);
    let mut sleep = Command::new("/bin/sleep");
    sleep.arg("20");
    let err = bounded_command(sleep, 8, Duration::from_millis(50)).unwrap_err();
    assert_eq!(err.reason, Some("timeout"));
    assert_eq!(err.code, None);
    let failed = bounded_command(Command::new("/usr/bin/false"), 8, wait).unwrap_err();
    assert_eq!(failed.code, Some(1));
    let emit = || {
        let mut cmd = Command::new("/bin/echo");
        cmd.arg("abc");
        cmd
    };
    assert!(bounded_command(emit(), 3, wait)
        .unwrap_err()
        .message
        .contains("troppo grande"));
    assert_eq!(bounded_command(emit(), 4, wait).unwrap(), b"abc\n");
}

// The smoke feature hard-disables both platform credentials and network access.
// Never call the desktop functions in a normal integration build.
#[cfg(feature = "smoke")]
#[test]
fn no_host_or_token_command_can_escape_the_smoke_profile() {
    use repopeek_core::monitor::*;
    tauri::async_runtime::block_on(async {
        assert!(configured_hosts().await.unwrap().is_empty());
        for host in ["wn4", "wn5"] {
            let disabled = "Monitoraggio non disponibile in questa build.";
            for retry in [false, true] {
                assert_eq!(
                    host_status(host.into(), retry).await.err().unwrap(),
                    disabled
                );
            }
            assert_eq!(
                remove_status_token(host.into()).await.unwrap_err(),
                disabled
            );
            assert_eq!(
                save_status_token(host.into(), "a".repeat(43))
                    .await
                    .unwrap_err(),
                disabled
            );
            let invalid = save_status_token(host.into(), "a".repeat(42))
                .await
                .unwrap_err();
            assert!(invalid.contains("43") && !invalid.contains(&"a".repeat(42)));
        }
        for bad in ["", "other", "wn4/path"] {
            assert!(remove_status_token(bad.into())
                .await
                .unwrap_err()
                .contains("non riconosciuto"));
        }
    });
}
