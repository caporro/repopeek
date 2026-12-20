use super::{snapshot, valid_token, HostStatus, HOSTS, INVALID, INVALID_TOKEN};
use reqwest::{Client, StatusCode};
use security_framework::{
    item::{ItemClass, ItemSearchOptions},
    passwords::{delete_generic_password, generic_password, set_generic_password, PasswordOptions},
};
use std::time::Duration;
use zeroize::Zeroizing;

const SERVICE: &str = "local.repopeek.desktop.status";
const KEYCHAIN_ERROR: &str = "Impossibile accedere al Portachiavi di macOS.";
const NOT_FOUND: i32 = -25300; // errSecItemNotFound
const MAX_BYTES: usize = 1024 * 1024;
const TOO_LARGE: &str = "La risposta del server supera 1 MiB.";

pub(super) async fn keychain<T: Send + 'static>(
    operation: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(operation)
        .await
        .map_err(|_| KEYCHAIN_ERROR)?
}

pub(super) fn configured() -> Result<Vec<String>, String> {
    // Listing the two accounts requires only metadata, never the secret bytes.
    let mut configured = Vec::new();
    for host in HOSTS {
        if super::session::slot(host).configured(|| has_token(host))? {
            configured.push(host.to_owned());
        }
    }
    Ok(configured)
}

fn has_token(host: &str) -> Result<bool, String> {
    match ItemSearchOptions::new()
        .class(ItemClass::generic_password())
        .service(SERVICE)
        .account(host)
        .load_attributes(true)
        .search()
    {
        Ok(items) => Ok(!items.is_empty()),
        Err(e) if e.code() == NOT_FOUND => Ok(false),
        Err(_) => Err(KEYCHAIN_ERROR.into()),
    }
}

pub(super) fn save(host: &str, token: &str) -> Result<(), String> {
    set_generic_password(SERVICE, host, token.as_bytes()).map_err(|_| KEYCHAIN_ERROR.into())
}

// Unlike the GUI's explicit replacement operation, provisioning is insert-only,
// even if a concurrent process creates the item after the server check.
pub(super) fn add(host: &str, token: &str) -> Result<(), String> {
    security_framework::os::macos::keychain::SecKeychain::default()
        .and_then(|chain| chain.add_generic_password(SERVICE, host, token.as_bytes()))
        .map_err(|e| match e.code() {
            -25299 => "Accesso già configurato. La credenziale è rimasta invariata.".into(),
            _ => KEYCHAIN_ERROR.into(),
        })
}

pub(super) fn remove(host: &str) -> Result<(), String> {
    match delete_generic_password(SERVICE, host) {
        Ok(()) => Ok(()),
        Err(e) if e.code() == NOT_FOUND => Ok(()),
        Err(_) => Err(KEYCHAIN_ERROR.into()),
    }
}

pub(super) fn read(host: &str) -> Result<Zeroizing<String>, String> {
    let bytes =
        generic_password(PasswordOptions::new_generic_password(SERVICE, host)).map_err(|e| {
            if e.code() == NOT_FOUND {
                "Configura il token di lettura per questo server."
            } else {
                "Accesso al Portachiavi non riuscito. Premi Aggiorna per riprovare."
            }
        })?;
    let token = Zeroizing::new(String::from_utf8(bytes).map_err(|_| INVALID_TOKEN)?);
    if !valid_token(&token) {
        return Err(INVALID_TOKEN.into());
    }
    Ok(token)
}

fn network_error(error: reqwest::Error) -> String {
    if error.is_timeout() {
        "Tempo di attesa esaurito. Riprova tra poco.".into()
    } else {
        "Impossibile completare la connessione HTTPS al server.".into()
    }
}

fn check_status(code: StatusCode) -> Result<(), String> {
    Err(match code {
        StatusCode::OK => return Ok(()),
        StatusCode::UNAUTHORIZED | StatusCode::FORBIDDEN => "Token di lettura non autorizzato.",
        StatusCode::NOT_FOUND => "Monitoraggio non abilitato su questo server.",
        StatusCode::TOO_MANY_REQUESTS => "Rilevamento già in corso. Riprova tra poco.",
        StatusCode::SERVICE_UNAVAILABLE => "Rilevamento dei dati Docker non disponibile.",
        _ => "Il server non ha restituito lo stato richiesto.",
    }
    .into())
}

pub(super) async fn fetch(host: &str, token: &str) -> Result<HostStatus, String> {
    let client = Client::builder()
        .https_only(true)
        .redirect(reqwest::redirect::Policy::none())
        .retry(reqwest::retry::never())
        .connect_timeout(Duration::from_secs(4))
        .timeout(Duration::from_secs(15))
        .build()
        .map_err(network_error)?;
    let mut response = client
        .get(format!("https://{host}.kinetios.com/status"))
        .header(reqwest::header::ACCEPT, "application/json")
        .bearer_auth(token)
        .send()
        .await
        .map_err(network_error)?;
    check_status(response.status())?;
    if response
        .content_length()
        .is_some_and(|n| n > MAX_BYTES as u64)
    {
        return Err(TOO_LARGE.into());
    }
    let mut body = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(network_error)? {
        if chunk.len() > MAX_BYTES - body.len() {
            return Err(TOO_LARGE.into());
        }
        body.extend_from_slice(&chunk);
    }
    if body.is_empty() {
        return Err(INVALID.into());
    }
    snapshot(host, &body)
}

#[test]
fn accepts_only_a_complete_success() {
    check_status(StatusCode::OK).unwrap();
    for code in [204, 206, 301, 302, 307, 401, 403, 404, 429, 500, 503] {
        assert!(check_status(StatusCode::from_u16(code).unwrap()).is_err());
    }
}
