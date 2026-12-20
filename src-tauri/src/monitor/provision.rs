//! Explicit, one-shot macOS commands. No GUI, remote URL arguments or token output.
use super::{host_id, host_status, macos, valid_token, HostStatus, DISABLED};
use serde_json::{json, Value};
use std::{
    ffi::OsString,
    io::{self, IsTerminal, Read},
};

const INPUT_ERROR: &str =
    "Atteso un solo token di lettura di 43 caratteri su stdin non interattivo.";

fn token(input: impl Read, terminal: bool) -> Result<String, String> {
    if terminal {
        return Err(INPUT_ERROR.into());
    }
    // One byte beyond the maximum is enough to reject extra input.
    let mut value = String::new();
    input
        .take(45)
        .read_to_string(&mut value)
        .map_err(|_| INPUT_ERROR)?;
    if value.ends_with('\n') {
        value.pop();
    }
    if value.len() != 43 || !valid_token(&value) {
        return Err(INPUT_ERROR.into());
    }
    Ok(value)
}

fn report(status: HostStatus) -> Value {
    let mut running = 0;
    let mut missing = 0;
    let mut cpu = 0;
    let mut ram = 0;
    let mut services = Vec::new();
    for service in status.services {
        if service.state == "running" {
            running += 1;
            cpu += usize::from(service.cpu_percent.is_some());
            ram += usize::from(service.memory_used_bytes.is_some());
        } else if service.state == "missing" {
            missing += 1;
        }
        services.push(json!({
            "name": service.name, "state": service.state, "health": service.health,
            "version": service.version, "sha": service.source_sha.as_deref().and_then(|s| s.get(..7)),
        }));
    }
    json!({
        "host": status.host, "total": services.len(), "running": running, "missing": missing,
        "withCpu": cpu, "withRam": ram, "services": services,
    })
}

fn run(mut args: impl Iterator<Item = OsString>) -> Option<Result<Value, String>> {
    let install = match args.next()?.to_str()? {
        "--install-status-token" => true,
        "--check-status" => false,
        _ => return None,
    };
    let host = args.next().and_then(|s| host_id(s.to_str()?).ok());
    let Some(host) = host.filter(|_| args.next().is_none()) else {
        return Some(Err("Specifica soltanto wn4 o wn5.".into()));
    };
    if cfg!(any(test, feature = "smoke")) {
        return Some(Err(DISABLED.into()));
    }
    Some(tauri::async_runtime::block_on(async {
        if install {
            let value = token(io::stdin().lock(), io::stdin().is_terminal())?;
            macos::fetch(host, &value).await?;
            macos::keychain(move || macos::add(host, &value)).await?;
        }
        // Confirm that the same lookup used on opening the Server panel finds this host.
        if !super::configured_hosts().await?.iter().any(|id| id == host) {
            return Err("Accesso non configurato per questa macchina.".into());
        }
        host_status(host.to_owned(), false).await.map(report)
    }))
}

pub fn status_command() -> Option<Result<Value, String>> {
    run(std::env::args_os().skip(1))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_one_piped_token_only() {
        let valid = format!("{}_-", "a".repeat(41));
        assert_eq!(token(valid.as_bytes(), false).unwrap(), valid);
        assert_eq!(
            token(format!("{valid}\n").as_bytes(), false).unwrap(),
            valid
        );
        assert!(token(valid.as_bytes(), true).is_err());
        for invalid in [
            valid[..42].into(),
            format!("{valid}x"),
            format!("{valid}\n\n"),
            format!("{valid}\n{valid}"),
            format!("{} ", &valid[..42]),
        ] {
            assert_eq!(token(invalid.as_bytes(), false).unwrap_err(), INPUT_ERROR);
        }
    }

    #[test]
    fn only_explicit_status_commands_and_fixed_hosts_are_recognized() {
        let parse = |s: &str| run(s.split_whitespace().map(OsString::from));
        assert!(parse("").is_none());
        assert!(parse("-psn_0_1234").is_none());
        for arg in ["--install-status-token", "--check-status"] {
            for suffix in ["", " wN4", " wn5 extra", " example.com"] {
                assert_ne!(
                    parse(&format!("{arg}{suffix}")).unwrap().unwrap_err(),
                    DISABLED
                );
            }
            for host in ["wn4", "wn5"] {
                assert_eq!(
                    parse(&format!("{arg} {host}")).unwrap().unwrap_err(),
                    DISABLED
                );
            }
        }
    }

    #[test]
    fn report_omits_raw_metadata_and_truncates_commits() {
        let body = json!({
            "schema":1,"host":"wn4","observedAt":"2026-12-11T12:15:00Z",
            "services":[{"name":"web","service":"web","state":"running","sourceSha":"a".repeat(40),
                "cpuPercent":0.0,"memoryUsedBytes":1024,"image":"private/image","version":"v1"},
                {"name":"db","service":"db","state":"missing"}]
        });
        let data =
            report(super::super::snapshot("wn4", &serde_json::to_vec(&body).unwrap()).unwrap());
        assert_eq!(data["running"], 1);
        assert_eq!(data["withCpu"], 1);
        assert_eq!(data["withRam"], 1);
        assert_eq!(data["missing"], 1);
        assert_eq!(data["services"][0]["sha"], "aaaaaaa");
        assert!(!data.to_string().contains("private"));
    }
}
