//! Read-only host snapshots. The renderer can select a host, never a URL or credential to read.
use serde::{Deserialize, Serialize};
use std::collections::HashSet;

#[cfg(target_os = "macos")]
mod macos;
#[cfg(target_os = "macos")]
mod provision;
#[cfg(target_os = "macos")]
mod session;
#[cfg(target_os = "macos")]
pub use provision::status_command;

const HOSTS: [&str; 2] = ["wn4", "wn5"];
const INVALID: &str = "Risposta di monitoraggio non valida.";
const INVALID_TOKEN: &str =
    "Il token deve contenere da 43 a 128 lettere, numeri, trattini o underscore.";
const DISABLED: &str = "Monitoraggio non disponibile in questa build.";

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HostStatus {
    schema: u8,
    host: String,
    observed_at: String,
    cpu_percent: Option<f64>,
    memory_used_bytes: Option<u64>,
    memory_total_bytes: Option<u64>,
    disk_used_bytes: Option<u64>,
    disk_total_bytes: Option<u64>,
    services: Vec<Container>,
}

// Only these fields cross IPC or can reach the renderer's persistent cache.
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Container {
    name: String,
    service: String,
    state: String,
    expected: Option<String>,
    health: Option<String>,
    image: Option<String>,
    digest: Option<String>,
    version: Option<String>,
    source_sha: Option<String>,
    started_at: Option<String>,
    finished_at: Option<String>,
    restarts: Option<u64>,
    exit_code: Option<i32>,
    cpu_percent: Option<f64>,
    memory_used_bytes: Option<u64>,
    memory_limit_bytes: Option<u64>,
    network_rx_bytes: Option<u64>,
    network_tx_bytes: Option<u64>,
    block_read_bytes: Option<u64>,
    block_write_bytes: Option<u64>,
}

fn host_id(name: &str) -> Result<&'static str, String> {
    HOSTS
        .into_iter()
        .find(|&host| host == name)
        .ok_or_else(|| "Server non riconosciuto.".into())
}

fn valid_token(token: &str) -> bool {
    (43..=128).contains(&token.len())
        && token
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-'))
}

fn hex(value: &str, len: usize) -> bool {
    value.len() == len
        && value
            .bytes()
            .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
}

fn timestamp(value: &str) -> bool {
    chrono::DateTime::parse_from_rfc3339(value).is_ok()
}

fn identifier(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 255
        && value.as_bytes()[0].is_ascii_alphanumeric()
        && value
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-' | b'.'))
}

impl Container {
    fn valid(&self) -> bool {
        identifier(&self.name)
            && identifier(&self.service)
            && matches!(
                self.state.as_str(),
                "created"
                    | "running"
                    | "paused"
                    | "restarting"
                    | "removing"
                    | "exited"
                    | "dead"
                    | "missing"
                    | "unknown"
            )
            && matches!(
                self.health.as_deref(),
                None | Some("healthy" | "unhealthy" | "starting" | "unknown")
            )
            && matches!(
                self.expected.as_deref(),
                None | Some("running" | "suspended")
            )
            && self.cpu_percent.is_none_or(|v| v >= 0.)
            && self.started_at.as_deref().is_none_or(timestamp)
            && self.finished_at.as_deref().is_none_or(timestamp)
            && self.source_sha.as_deref().is_none_or(|sha| hex(sha, 40))
            && self
                .digest
                .as_deref()
                .is_none_or(|d| d.strip_prefix("sha256:").is_some_and(|sha| hex(sha, 64)))
            && self.image.as_deref().is_none_or(|image| {
                image.len() <= 512
                    && image
                        .bytes()
                        .all(|b| b.is_ascii_alphanumeric() || b"_./:-@".contains(&b))
            })
            && self.version.as_deref().is_none_or(|v| {
                v.len() <= 128
                    && v.bytes()
                        .all(|b| b.is_ascii_alphanumeric() || b"_.+-".contains(&b))
            })
    }
}

fn snapshot(host: &str, body: &[u8]) -> Result<HostStatus, String> {
    let result: HostStatus = serde_json::from_slice(body).map_err(|_| INVALID)?;
    let mut names = HashSet::new();
    if result.schema != 1
        || result.host != host
        || !timestamp(&result.observed_at)
        || result
            .cpu_percent
            .is_some_and(|v| !(0.0..=100.0).contains(&v))
        || !result
            .services
            .iter()
            .all(|s| s.valid() && names.insert(&s.name))
    {
        return Err(INVALID.into());
    }
    Ok(result)
}

#[tauri::command]
pub async fn configured_hosts() -> Result<Vec<String>, String> {
    #[cfg(target_os = "macos")]
    if !cfg!(any(feature = "smoke", test)) {
        return macos::keychain(macos::configured).await;
    }
    Ok(Vec::new())
}

#[tauri::command]
pub async fn save_status_token(host: String, token: String) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    let token = zeroize::Zeroizing::new(token);
    let host = host_id(&host)?;
    if !valid_token(&token) {
        return Err(INVALID_TOKEN.into());
    }
    #[cfg(target_os = "macos")]
    if !cfg!(any(feature = "smoke", test)) {
        return macos::keychain(move || {
            session::slot(host).update(|| {
                macos::save(host, &token)?;
                Ok(Some(token))
            })
        })
        .await;
    }
    Err(DISABLED.into())
}

#[tauri::command]
pub async fn remove_status_token(host: String) -> Result<(), String> {
    let host = host_id(&host)?;
    #[cfg(target_os = "macos")]
    if !cfg!(any(feature = "smoke", test)) {
        return macos::keychain(move || {
            session::slot(host).update(|| {
                macos::remove(host)?;
                Ok(None)
            })
        })
        .await;
    }
    Err(DISABLED.into())
}

#[tauri::command]
pub async fn host_status(host: String, retry_access: bool) -> Result<HostStatus, String> {
    let host = host_id(&host)?;
    #[cfg(target_os = "macos")]
    if !cfg!(any(feature = "smoke", test)) {
        let token = macos::keychain(move || {
            session::slot(host).read(retry_access, || macos::read(host))
        })
        .await?;
        return macos::fetch(host, &token).await;
    }
    Err(DISABLED.into())
}

#[cfg(test)]
mod tests;
