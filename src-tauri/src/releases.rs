//! GitHub Actions is a separate, opt-in observation. A successful run by itself
//! is never used as evidence of which commit is running on a host.
use crate::{
    error::{Error, Result},
    git::{bounded_command, valid_hash},
    models::Repository,
    operations::BranchConfig,
};
use serde::{Deserialize, Serialize};
use std::{path::Path, process::Command, time::Duration};

fn workflow(project: &str) -> Option<&'static str> {
    match project {
        "caporro/loadmission" => Some("prepare-release.yml"),
        "caporro/kinetios"
        | "caporro/kinetios-ops"
        | "caporro/lume"
        | "caporro/medicinemax"
        | "caporro/service" => Some("release.yml"),
        _ => None,
    }
}

// Only return a known, canonical project name. Origin URLs may contain credentials.
pub(crate) fn project(origin: &str) -> Option<String> {
    let path = [
        "https://github.com/",
        "git@github.com:",
        "ssh://git@github.com/",
    ]
    .iter()
    .find_map(|prefix| origin.strip_prefix(prefix))?
    .trim_end_matches('/');
    let slug = path
        .strip_suffix(".git")
        .unwrap_or(path)
        .to_ascii_lowercase();
    workflow(&slug).map(|_| slug)
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all(serialize = "camelCase"))]
pub struct ReleaseRun {
    id: u64,
    head_sha: String,
    head_branch: Option<String>,
    status: String,
    conclusion: Option<String>,
    updated_at: String,
    event: String,
}

#[derive(Deserialize)]
struct Runs {
    workflow_runs: Vec<ReleaseRun>,
}

fn parse(data: &[u8], run_id: Option<u64>) -> Result<Vec<ReleaseRun>> {
    let invalid = |_| Error::new("Risposta GitHub non riconosciuta.");
    let runs = if let Some(id) = run_id {
        let run = serde_json::from_slice::<ReleaseRun>(data).map_err(invalid)?;
        if run.id != id {
            return Err(Error::new("Esecuzione GitHub diversa da quella richiesta."));
        }
        vec![run]
    } else {
        serde_json::from_slice::<Runs>(data)
            .map_err(invalid)?
            .workflow_runs
    };
    if runs.len() > 15
        || runs.iter().any(|r| {
            !valid_hash(&r.head_sha) || chrono::DateTime::parse_from_rfc3339(&r.updated_at).is_err()
        })
    {
        return Err(Error::new("Dati delle esecuzioni GitHub non validi."));
    }
    Ok(runs)
}

pub fn read(repository: &Repository, slug: &str, run_id: Option<u64>) -> Result<Vec<ReleaseRun>> {
    if BranchConfig::read(&repository.path)?
        .github_repo()
        .as_deref()
        != Some(slug)
    {
        return Err(Error::new("Il remoto è cambiato. Aggiorna il repository."));
    }
    let workflow = workflow(slug).ok_or_else(|| Error::new("Progetto non configurato."))?;
    let path = match run_id {
        Some(id) => format!("repos/{slug}/actions/runs/{id}"),
        None => format!("repos/{slug}/actions/workflows/{workflow}/runs?per_page=15"),
    };
    let gh = ["/opt/homebrew/bin/gh", "/usr/local/bin/gh"]
        .into_iter()
        .find(|p| Path::new(p).is_file())
        .ok_or_else(|| Error::new("Installa GitHub CLI con Homebrew per consultare i rilasci."))?;
    let mut command = Command::new(gh);
    command
        .current_dir("/")
        .env("GH_PROMPT_DISABLED", "1")
        .env("GH_NO_UPDATE_NOTIFIER", "1")
        .env("GH_NO_EXTENSION_UPDATE_NOTIFIER", "1")
        .args(["api", "--hostname", "github.com", "--method", "GET", &path]);
    let data = bounded_command(command, 2 * 1024 * 1024, Duration::from_secs(15))
        .map_err(|e| Error::new(if e.reason == Some("timeout") {
            "GitHub non ha risposto entro 15 secondi."
        } else {
            "Rilasci non disponibili. Verifica la connessione, l’accesso ad Actions e gh auth status."
        }))?;
    parse(&data, run_id)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_known_origins_are_sent_to_the_view() {
        for url in [
            "git@github.com:caporro/LoadMission.git",
            "https://github.com/caporro/loadmission",
            "ssh://git@github.com/caporro/LoadMission.git/",
        ] {
            assert_eq!(project(url).as_deref(), Some("caporro/loadmission"));
        }
        for url in [
            "https://secret@github.com/caporro/lume",
            "https://github.com.evil/caporro/lume",
            "git@github.com:other/service",
            "https://github.com/caporro/infra",
            "caporro/lume",
            "https://github.com/caporro/lume?test=1",
        ] {
            assert!(project(url).is_none());
        }
    }

    #[test]
    fn keep_only_workflow_metadata() {
        let mut data = serde_json::json!({"workflow_runs":[{
            "id":12,"head_sha":"a".repeat(40),"head_branch":null,"status":"in_progress","conclusion":null,
            "updated_at":"2026-12-11T12:15:00Z","event":"push","actor":{"login":"test"},"head_commit":{"message":"private"}
        }]});
        let run = serde_json::to_value(parse(&serde_json::to_vec(&data).unwrap(), None).unwrap())
            .unwrap();
        let single = serde_json::to_vec(&data["workflow_runs"][0]).unwrap();
        assert!(parse(&single, Some(12)).is_ok());
        assert!(parse(&single, Some(13)).is_err());
        assert_eq!(run[0]["headSha"], "a".repeat(40));
        assert!(run[0].get("actor").is_none() && run[0].get("head_commit").is_none());
        data["workflow_runs"][0]["head_sha"] = "abc".into();
        assert!(parse(&serde_json::to_vec(&data).unwrap(), None).is_err());
    }
}
