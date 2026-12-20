use super::{contains, git, list, verify, worktree_status, Error, Repository, Result, Worktree};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{fs, os::unix::fs::MetadataExt, path::Path};

#[derive(Serialize)]
pub struct Review {
    blocker: Option<String>,
    generated: Vec<String>,
    attention: Vec<String>,
    snapshot: Option<String>,
}

#[derive(Deserialize)]
pub struct Approval {
    snapshot: String,
    important: bool,
}

// Names are a hint, never permission to delete. Unknown locations and private
// files inside otherwise disposable directories need a separate acknowledgement.
fn generated(path: &str) -> bool {
    let mut output = false;
    for part in path.split('/') {
        let lower = part.to_ascii_lowercase();
        let name = lower.as_str();
        if name.starts_with(".env")
            || name.ends_with(".env")
            || name.contains(".env.")
            || matches!(
                name.trim_start_matches('.').split('.').next(),
                Some("secret" | "secrets" | "credential" | "credentials" | "passwords" | "tokens")
            )
            || name.contains("private_key")
            || matches!(
                name,
                ".ssh" | ".aws" | ".npmrc" | ".netrc" | "id_rsa" | "id_ed25519" | "uploads" | "backups"
            )
            || matches!(
                name.rsplit('.').next(),
                Some("pem" | "key" | "p12" | "pfx" | "jks" | "db" | "sql" | "sqlite" | "sqlite3" | "dump" | "bak")
            )
        {
            return false;
        }
        output |= matches!(
            part,
            "node_modules" | "dist" | "build" | ".vite" | ".vite-temp" | ".next" | ".nuxt"
                | "__pycache__" | ".pytest_cache" | ".turbo" | "coverage"
        );
    }
    output
}

// Git folds whole ignored directories into a single entry. Inspect the names
// underneath without reading file contents or following symbolic links.
fn inspect(root: &Path, paths: Vec<&str>, review: &mut Review) -> Result<()> {
    let mut digest = Sha256::new();
    digest.update(root.as_os_str().as_encoded_bytes());
    let device = fs::metadata(root)?.dev();
    let mut stack: Vec<_> = paths
        .into_iter()
        .map(|p| root.join(p.trim_end_matches('/')))
        .collect();
    stack.sort();
    while let Some(path) = stack.pop() {
        let relative = path.strip_prefix(root).ok().and_then(Path::to_str)
            .ok_or_else(|| Error::new("Percorso ignorato non leggibile. Verifica la cartella nel Finder."))?;
        let meta = fs::symlink_metadata(&path)?;
        if meta.dev() != device || path.file_name().is_some_and(|p| p == ".git") {
            return Err(Error::new("Rimozione bloccata. La cartella contiene un volume o un repository annidato."));
        }
        if meta.is_dir() {
            let start = stack.len();
            for entry in fs::read_dir(&path)? {
                stack.push(entry?.path());
            }
            stack[start..].sort();
            if stack.len() > start {
                continue;
            }
        }
        // Bind confirmation to paths and file identities, including edits and
        // replacements that leave the same names in the Git status output.
        digest.update(relative.as_bytes());
        digest.update([0]);
        for field in [
            meta.ino(),
            meta.size(),
            meta.mode() as u64,
            meta.ctime() as u64,
            meta.ctime_nsec() as u64,
        ] {
            digest.update(field.to_be_bytes());
        }
        let name = if meta.is_dir() {
            format!("{relative}/")
        } else {
            relative.to_owned()
        };
        if generated(relative) {
            review.generated.push(name);
        } else {
            review.attention.push(name);
        }
    }
    review.generated.sort();
    review.attention.sort();
    review.snapshot = Some(format!("{:x}", digest.finalize()));
    Ok(())
}

pub fn review(repo: &Repository, tree: &Worktree) -> Result<Review> {
    let path = &tree.path;
    if !list(&repo.path)?.contains(tree) {
        return Err(Error::new("Worktree cambiato. Aggiorna e riprova."));
    }
    verify(&repo.path, path)?;
    let records = git(
        path,
        &[
            "status",
            "--porcelain",
            "-z",
            "--no-renames",
            "--ignored=matching",
            "--untracked-files=normal",
            "--ignore-submodules=none",
        ],
    )?;
    let records = std::str::from_utf8(&records)
        .map_err(|_| Error::new("Nomi di file non leggibili. Verifica la cartella nel Finder."))?;
    let mut dirty = false;
    let mut ignored = Vec::new();
    for record in records.split_terminator('\0') {
        if let Some(name) = record.strip_prefix("!! ") {
            ignored.push(name);
        } else {
            dirty = true;
        }
    }
    let mut result = Review {
        blocker: None,
        generated: Vec::new(),
        attention: Vec::new(),
        snapshot: None,
    };
    if !ignored.is_empty() {
        inspect(Path::new(path), ignored, &mut result)?;
    }
    result.blocker = protection(repo, tree, dirty).err().map(|e| e.message);
    Ok(result)
}

fn protection(repo: &Repository, tree: &Worktree, dirty: bool) -> Result<()> {
    let path = tree.path.as_str();
    if tree.main {
        return Err(Error::new("Git conserva il worktree principale del repository."));
    }
    if tree.locked.is_some() {
        return Err(Error::new("Worktree bloccato. Sbloccalo prima di rimuoverlo."));
    }
    if Path::new(&repo.path).starts_with(path) {
        return Err(Error::new("Cartella di riferimento del progetto. Gestiscila dal repository principale."));
    }
    let status = worktree_status(&Repository {
        path: path.into(),
        name: None,
    })?;
    if dirty || status.state != "clean" {
        return Err(Error::new(format!(
            "Rimozione bloccata. Ci sono modifiche o file non tracciati da salvare ({}).",
            status.changed_files
        )));
    }
    if tree.branch.is_none() && !contains(path, tree.head.as_deref().unwrap_or("HEAD"), true)? {
        return Err(Error::new("Il commit detached non è salvato. Crea prima un branch."));
    }
    Ok(())
}

pub fn check(repo: &Repository, tree: &Worktree, approval: Option<&Approval>) -> Result<()> {
    let current = review(repo, tree)?;
    if let Some(reason) = current.blocker {
        return Err(Error::new(reason));
    }
    if current.snapshot.as_deref() != approval.map(|a| a.snapshot.as_str()) {
        return Err(Error::new("Rimozione bloccata. Verifica di nuovo i file ignorati prima di confermare."));
    }
    if !current.attention.is_empty() && !approval.is_some_and(|a| a.important) {
        return Err(Error::new("Rimozione bloccata. Conferma esplicitamente l’eliminazione dei file da verificare."));
    }
    if !list(&repo.path)?.contains(tree) {
        return Err(Error::new("Worktree cambiato. Aggiorna e riprova."));
    }
    Ok(())
}
