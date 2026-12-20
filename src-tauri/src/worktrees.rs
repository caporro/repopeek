use crate::{
    error::{Error, Result},
    git::{git, resolve_repository, text, valid_hash},
    models::Repository,
    operations::worktree_status,
};
use serde::{Deserialize, Serialize};
use std::path::Path;

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Worktree {
    pub path: String,
    pub main: bool,
    pub head: Option<String>,
    pub branch: Option<String>,
    pub locked: Option<String>,
    pub prunable: Option<String>,
    pub available: bool,
}

pub fn list(root: &str) -> Result<Vec<Worktree>> {
    let output = git(root, &["worktree", "list", "--porcelain", "-z"])?;
    let records =
        std::str::from_utf8(&output).map_err(|_| Error::new("Percorso worktree non UTF-8."))?;
    let mut result = vec![];
    for (i, record) in records.split_terminator("\0\0").enumerate() {
        let mut fields = record.split('\0');
        let path = fields
            .next()
            .and_then(|v| v.strip_prefix("worktree "))
            .ok_or_else(|| Error::new("Elenco worktree non valido."))?;
        let mut tree = Worktree {
            path: path.into(),
            main: i == 0,
            head: None,
            branch: None,
            locked: None,
            prunable: None,
            available: Path::new(path).join(".git").exists(),
        };
        for field in fields {
            let (key, value) = field.split_once(' ').unwrap_or((field, ""));
            match key {
                "HEAD" => tree.head = Some(value.into()),
                "branch" => tree.branch = value.strip_prefix("refs/heads/").map(str::to_owned),
                "locked" => tree.locked = Some(value.into()),
                "prunable" => tree.prunable = Some(value.into()),
                "bare" => tree.available = false,
                _ => {}
            }
        }
        result.push(tree);
    }
    Ok(result)
}

pub fn detached(trees: &[Worktree]) -> impl Iterator<Item = &str> {
    trees
        .iter()
        .filter(|w| w.available && w.prunable.is_none() && w.branch.is_none())
        .filter_map(|w| w.head.as_deref())
        .filter(|h| valid_hash(h) && !h.bytes().all(|c| c == b'0'))
}

fn common(path: &str) -> Result<std::path::PathBuf> {
    let raw = text(&git(
        path,
        &["rev-parse", "--path-format=absolute", "--git-common-dir"],
    )?);
    Ok(std::fs::canonicalize(
        raw.strip_suffix('\n').unwrap_or(&raw),
    )?)
}

// Never treat an arbitrary directory, a reused path or a symlink as a linked checkout.
pub fn verify(root: &str, path: &str) -> Result<()> {
    if resolve_repository(root)? != root
        || !list(root)?
            .iter()
            .any(|w| w.path == path && w.available && w.prunable.is_none())
        || resolve_repository(path)? != path
        || common(root)? != common(path)?
    {
        return Err(Error::new(
            "Worktree non disponibile o spostato. Aggiorna la lista.",
        ));
    }
    Ok(())
}

pub fn changes(root: &str) -> Result<std::collections::HashMap<String, usize>> {
    let shared = common(root)?;
    let trees = list(root)?;
    let counts = crate::parallel::map(&trees, 3, |w| {
        if !w.available || w.prunable.is_some() || common(&w.path).ok()? != shared {
            return None;
        }
        let status = crate::git::get_status(&Repository {
            path: w.path.clone(),
            name: None,
        });
        (status.state != "unavailable").then_some((w.path.clone(), status.changed_files))
    });
    Ok(counts.into_iter().flatten().collect())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Checkout {
    hash: String,
    reference: Option<String>,
    new_branch: Option<String>,
    track: bool,
    directory: Option<String>,
    existing: bool,
}

fn contains(root: &str, hash: &str, include_tags: bool) -> Result<bool> {
    let contains = format!("--contains={hash}");
    let mut args = vec![
        "for-each-ref",
        &contains,
        "--count=1",
        "--format=%(refname)",
        "refs/heads",
        "refs/remotes",
    ];
    if include_tags {
        args.push("refs/tags");
    }
    Ok(!git(root, &args)?.is_empty())
}

pub fn checkout(repo: &Repository, request: Checkout) -> Result<Option<String>> {
    let root = &repo.path;
    let Checkout {
        hash,
        reference,
        new_branch,
        track,
        directory,
        existing,
    } = request;
    if !valid_hash(&hash) || resolve_repository(root)? != *root {
        return Err(Error::new("Repository o commit non valido."));
    }
    if directory.is_none() {
        worktree_status(repo)?;
    }
    let source = reference.as_deref().unwrap_or(&hash);
    if reference.is_some() {
        if !["refs/heads/", "refs/remotes/", "refs/tags/"]
            .iter()
            .any(|prefix| source.starts_with(prefix))
            || git(root, &["check-ref-format", source]).is_err()
            || text(&git(
                root,
                &[
                    "rev-parse",
                    "--verify",
                    "--end-of-options",
                    &format!("{source}^{{commit}}"),
                ],
            )?)
            .trim()
                != hash
        {
            return Err(Error::new(
                "Riferimento cambiato. Aggiorna il grafo e riprova.",
            ));
        }
    } else if !contains(root, &hash, false)?
        && git(root, &["merge-base", "--is-ancestor", &hash, "HEAD"]).is_err()
    {
        return Err(Error::new("Commit non raggiungibile."));
    }
    if track && (new_branch.is_none() || !source.starts_with("refs/remotes/")) {
        return Err(Error::new("Seleziona un branch remoto per il tracking."));
    }
    if existing
        && (directory.is_none() || new_branch.is_some() || !source.starts_with("refs/heads/"))
    {
        return Err(Error::new("Seleziona un branch locale libero."));
    }
    let mut args = if directory.is_some() {
        vec!["-c", "submodule.recurse=false", "worktree", "add"]
    } else {
        vec![
            "switch",
            "--no-guess",
            "--no-recurse-submodules",
            "--no-overwrite-ignore",
        ]
    };
    if let Some(name) = &new_branch {
        if name.starts_with('-')
            || name == "HEAD"
            || git(root, &["check-ref-format", &format!("refs/heads/{name}")]).is_err()
        {
            return Err(Error::new("Nome branch non valido."));
        }
        args.extend([
            if directory.is_some() { "-b" } else { "-c" },
            name,
            if track { "--track" } else { "--no-track" },
        ]);
    } else if !existing {
        args.push("--detach");
    }
    args.push("--");
    let target = if existing {
        source.strip_prefix("refs/heads/").unwrap()
    } else if track {
        source
    } else {
        &hash
    };
    if let Some(dir) = directory.as_deref() {
        let path = Path::new(dir);
        if !path.is_absolute()
            || !path.parent().is_some_and(Path::is_dir)
            || !matches!(path.symlink_metadata(),Err(e) if e.kind()==std::io::ErrorKind::NotFound)
            || path.file_name().is_none()
        {
            return Err(Error::new(
                "Indica una cartella nuova in una directory esistente.",
            ));
        }
        let parent = std::fs::canonicalize(path.parent().unwrap())?;
        if parent.starts_with(common(root)?) || parent.components().any(|c| c.as_os_str() == ".git")
        {
            return Err(Error::new(
                "Scegli una posizione esterna ai dati interni di Git.",
            ));
        }
        args.extend([dir, target]);
        git(root, &args)?;
        let canonical = resolve_repository(dir)?;
        verify(root, &canonical)?;
        Ok(Some(canonical))
    } else {
        args.push(target);
        git(root, &args)?;
        Ok(None)
    }
}

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Management {
    Lock { tree: Worktree },
    Unlock { tree: Worktree },
    Remove { tree: Worktree },
    Finder { tree: Worktree },
    Prune { trees: Vec<Worktree> },
}

pub fn manage(repo: &Repository, action: Management) -> Result<()> {
    let root = &repo.path;
    if resolve_repository(root)? != *root {
        return Err(Error::new("Repository spostato."));
    }
    let current = list(root)?;
    let tree = match &action {
        Management::Prune { trees } => {
            let stale: Vec<_> = current
                .into_iter()
                .filter(|w| w.prunable.is_some())
                .collect();
            if stale.is_empty()
                || &stale != trees
                || stale.iter().any(|w| {
                    w.main || w.locked.is_some() || Path::new(&w.path).try_exists().unwrap_or(true)
                })
            {
                return Err(Error::new(
                    "Elenco obsoleto cambiato o cartella ancora presente. Aggiorna e verifica.",
                ));
            }
            // Scope cleanup to the exact missing paths the user reviewed.
            for tree in stale {
                if !matches!(Path::new(&tree.path).symlink_metadata(),Err(e) if e.kind()==std::io::ErrorKind::NotFound)
                {
                    return Err(Error::new(
                        "Cartella nuovamente presente. Aggiorna la lista.",
                    ));
                }
                git(root, &["worktree", "remove", "--", &tree.path])?;
            }
            return Ok(());
        }
        Management::Lock { tree }
        | Management::Unlock { tree }
        | Management::Remove { tree }
        | Management::Finder { tree } => tree,
    };
    if !current.contains(tree) {
        return Err(Error::new("Worktree cambiato. Aggiorna e riprova."));
    }
    let path = tree.path.as_str();
    if matches!(action, Management::Finder { .. }) {
        verify(root, path)?;
        if !std::process::Command::new("/usr/bin/open")
            .args(["-a", "Finder", path])
            .status()?
            .success()
        {
            return Err(Error::new("Impossibile aprire il Finder."));
        }
        return Ok(());
    }
    if tree.main {
        return Err(Error::new("Il worktree principale è protetto."));
    }
    match action {
        Management::Lock { .. } => {
            git(root, &["worktree", "lock", "--", path])?;
        }
        Management::Unlock { .. } => {
            git(root, &["worktree", "unlock", "--", path])?;
        }
        Management::Remove { .. } => {
            check_removal(repo, tree)?;
            git(root, &["worktree", "remove", "--", path])?;
        }
        _ => unreachable!(),
    }
    Ok(())
}

// Use exactly the same preflight in the dialog and immediately before removal.
pub fn check_removal(repo: &Repository, tree: &Worktree) -> Result<()> {
    let path = tree.path.as_str();
    if tree.main {
        return Err(Error::new(
            "Git conserva il worktree principale del repository.",
        ));
    }
    if tree.locked.is_some() {
        return Err(Error::new(
            "Worktree bloccato. Sbloccalo prima di rimuoverlo.",
        ));
    }
    if Path::new(&repo.path).starts_with(path) {
        return Err(Error::new(
            "Cartella di riferimento del progetto. Gestiscila dal repository principale.",
        ));
    }
    verify(&repo.path, path)?;
    let status = worktree_status(&Repository {
        path: path.into(),
        name: None,
    })?;
    if status.state != "clean" {
        return Err(Error::new(format!(
            "Rimozione bloccata. Ci sono modifiche o file non tracciati da salvare ({}).",
            status.changed_files
        )));
    }
    let bytes = git(
        path,
        &[
            "status",
            "--porcelain",
            "-z",
            "--ignored=matching",
            "--untracked-files=normal",
            "--ignore-submodules=none",
        ],
    )?;
    if !bytes.is_empty() {
        let records = text(&bytes);
        let ignored: Vec<_> = records
            .split_terminator('\0')
            .filter_map(|s| s.strip_prefix("!! "))
            .collect();
        if ignored.is_empty() {
            return Err(Error::new(
                "Rimozione bloccata. Il contenuto della cartella è cambiato.",
            ));
        }
        if ignored.len() == 1 {
            return Err(Error::new(format!("Rimozione bloccata. La cartella contiene un percorso ignorato che verrebbe eliminato ({})",ignored[0])));
        }
        let examples = ignored
            .iter()
            .take(3)
            .copied()
            .collect::<Vec<_>>()
            .join(", ");
        let more = if ignored.len() > 3 { "…" } else { "" };
        return Err(Error::new(format!("Rimozione bloccata. Git ignora {} percorsi che verrebbero eliminati, tra cui {examples}{more}",ignored.len())));
    }
    if tree.branch.is_none() && !contains(path, tree.head.as_deref().unwrap_or("HEAD"), true)? {
        return Err(Error::new(
            "Il commit detached non è salvato. Crea prima un branch.",
        ));
    }
    Ok(())
}
