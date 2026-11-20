use crate::{
    error::{Error, Result},
    git::*,
    models::*,
};

fn worktree_status(repository: &Repository) -> Result<RepositoryStatus> {
    let status = get_status(repository);
    if status.state == "unavailable" {
        return Err(Error::new("Repository non disponibile."));
    }
    if status
        .changes
        .iter()
        .any(|change| change.kind == "conflict")
    {
        return Err(Error::new("Risolvi prima i conflitti del repository."));
    }
    let directory = text(&git(
        &repository.path,
        &["rev-parse", "--absolute-git-dir"],
    )?);
    let directory = std::path::Path::new(directory.strip_suffix('\n').unwrap_or(&directory));
    if [
        "MERGE_HEAD",
        "CHERRY_PICK_HEAD",
        "REVERT_HEAD",
        "rebase-merge",
        "rebase-apply",
        "sequencer",
    ]
    .iter()
    .any(|entry| directory.join(entry).exists())
    {
        return Err(Error::new(
            "Completa prima l’operazione Git in corso (merge, rebase o cherry-pick).",
        ));
    }
    Ok(status)
}
fn ready(repository: &Repository) -> Result<RepositoryStatus> {
    let status = worktree_status(repository)?;
    if status.head.is_none() {
        return Err(Error::new("Crea prima il primo commit del repository."));
    }
    Ok(status)
}

pub fn switch_branch(repository: &Repository, name: &str) -> Result<()> {
    worktree_status(repository)?;
    let root = &repository.path;
    let reference = format!("refs/heads/{name}");
    if name.is_empty()
        || name.starts_with('-')
        || name.contains('\0')
        || git(root, &["show-ref", "--verify", "--quiet", "--", &reference]).is_err()
    {
        return Err(Error::new("Branch locale non disponibile."));
    }
    git(
        root,
        &[
            "switch",
            "--no-guess",
            "--no-recurse-submodules",
            "--no-overwrite-ignore",
            "--",
            name,
        ],
    )?;
    Ok(())
}

fn branch(root: &str) -> Result<String> {
    match git(root, &["symbolic-ref", "--quiet", "HEAD"]) {
        Ok(bytes) => Ok(text(&bytes).trim_end().into()),
        Err(error) if error.code == Some(1) => {
            Err(Error::new("HEAD detached: seleziona prima un branch."))
        }
        Err(error) => Err(error),
    }
}
fn config(root: &str, key: &str) -> Result<Option<String>> {
    match git(root, &["config", "--get", key]) {
        Ok(bytes) => Ok(Some(text(&bytes).trim_end().into())),
        Err(error) if error.code == Some(1) => Ok(None),
        Err(error) => Err(error),
    }
}
fn upstream(root: &str, branch: &str) -> Result<(Option<String>, Option<String>)> {
    let name = branch
        .strip_prefix("refs/heads/")
        .ok_or_else(|| Error::new("Branch non valido."))?;
    Ok((
        config(root, &format!("branch.{name}.remote"))?,
        config(root, &format!("branch.{name}.merge"))?,
    ))
}
pub fn push(repository: &Repository) -> Result<()> {
    ready(repository)?;
    let root = &repository.path;
    let branch = branch(root)?;
    let name = branch.strip_prefix("refs/heads/").unwrap();
    let (tracking_remote, tracking_ref) = upstream(root, &branch)?;
    let output = text(&git(root, &["remote"])?);
    let remotes: Vec<_> = output.lines().collect();
    let preferred = config(root, &format!("branch.{name}.pushRemote"))?
        .or(config(root, "remote.pushDefault")?)
        .or(tracking_remote.clone());
    let remote = preferred
        .or_else(|| {
            if remotes.contains(&"origin") {
                Some("origin".into())
            } else if remotes.len() == 1 {
                Some(remotes[0].into())
            } else {
                None
            }
        })
        .ok_or_else(|| {
            Error::new(
                "Nessun remoto univoco per il push. Configura origin o l’upstream del branch.",
            )
        })?;
    if !remotes.contains(&remote.as_str()) {
        return Err(Error::new(
            "Il remoto configurato per il push non è disponibile.",
        ));
    }
    let destination = if tracking_remote.as_deref() == Some(remote.as_str()) {
        tracking_ref.as_deref().unwrap_or(&branch)
    } else {
        &branch
    };
    if !destination.starts_with("refs/heads/") {
        return Err(Error::new("Il push richiede un branch remoto."));
    }
    git(root, &["check-ref-format", destination])?;
    let refspec = format!("{branch}:{destination}");
    let mirror = format!("remote.{remote}.mirror=false");
    let mut args = vec![
        "-c",
        "push.followTags=false",
        "-c",
        &mirror,
        "push",
        "--porcelain",
    ];
    if tracking_remote.is_none() || tracking_ref.is_none() {
        args.push("--set-upstream")
    }
    args.extend(["--", &remote, &refspec]);
    git_network(root, &args)?;
    Ok(())
}
pub fn pull(repository: &Repository) -> Result<()> {
    let status = ready(repository)?;
    if !status.changes.is_empty() {
        return Err(Error::new(
            "Prima del pull salva le modifiche con un commit o uno stash.",
        ));
    }
    let root = &repository.path;
    let branch = branch(root)?;
    let (remote, reference) = upstream(root, &branch)?;
    let (Some(remote), Some(reference)) = (remote, reference) else {
        return Err(Error::new(
            "Branch senza upstream. Esegui prima un push o configura il branch remoto.",
        ));
    };
    if !reference.starts_with("refs/heads/") {
        return Err(Error::new("Il pull richiede un branch remoto."));
    }
    git(root, &["check-ref-format", &reference])?;
    git_network(
        root,
        &[
            "-c",
            "submodule.recurse=false",
            "pull",
            "--ff-only",
            "--no-rebase",
            "--no-autostash",
            "--no-tags",
            "--no-recurse-submodules",
            "--",
            &remote,
            &reference,
        ],
    )?;
    Ok(())
}
pub fn stashes(repository: &Repository) -> Result<Vec<StashEntry>> {
    if resolve_repository(&repository.path)? != repository.path {
        return Err(Error::new("Repository non disponibile."));
    }
    let output = text(&git(
        &repository.path,
        &["stash", "list", "-z", "--format=%H%x00%gd%x00%gs"],
    )?);
    if output.is_empty() {
        return Ok(vec![]);
    }
    let records: Vec<_> = output
        .strip_suffix('\0')
        .ok_or_else(|| Error::new("Lista stash non riconosciuta."))?
        .split('\0')
        .collect();
    if records.len() % 3 != 0 {
        return Err(Error::new("Lista stash non riconosciuta."));
    }
    records
        .chunks_exact(3)
        .map(|fields| {
            if !valid_hash(fields[0]) {
                return Err(Error::new("Stash non valido."));
            }
            Ok(StashEntry {
                hash: fields[0].into(),
                reference: fields[1].into(),
                subject: fields[2].into(),
            })
        })
        .collect()
}
pub fn stash(repository: &Repository, message: &str, include_untracked: bool) -> Result<()> {
    let status = ready(repository)?;
    if message.encode_utf16().count() > 240 || message.chars().any(|c| c <= '\u{1f}') {
        return Err(Error::new(
            "Messaggio stash non valido (massimo 240 caratteri).",
        ));
    }
    if !status
        .changes
        .iter()
        .any(|c| include_untracked || c.kind != "untracked")
    {
        return Err(Error::new("Non ci sono modifiche da salvare nello stash."));
    }
    if status.changes.iter().any(|c| {
        c.submodule
            .as_ref()
            .is_some_and(|s| s.modified || s.untracked)
    }) {
        return Err(Error::new(
            "Salva separatamente le modifiche interne ai submodule.",
        ));
    }
    // Stash internally builds its own :(literal) pathspecs for untracked files.
    // There are no caller-supplied pathspecs here; let Git interpret those internal markers.
    let mut args = vec!["--no-literal-pathspecs", "stash", "push"];
    if include_untracked {
        args.push("--include-untracked")
    }
    let message = message.trim();
    if !message.is_empty() {
        args.extend(["--message", message])
    }
    args.push("--");
    git(&repository.path, &args)?;
    Ok(())
}
pub fn restore_stash(repository: &Repository, hash: &str) -> Result<()> {
    let status = ready(repository)?;
    if !status.changes.is_empty() {
        return Err(Error::new(
            "Prima del ripristino salva le modifiche con un commit o uno stash.",
        ));
    }
    if !valid_hash(hash) || !stashes(repository)?.iter().any(|stash| stash.hash == hash) {
        return Err(Error::new("Stash non più disponibile. Aggiorna la lista."));
    }
    // Apply the immutable object, restoring the index too; keep the saved stash.
    git(
        &repository.path,
        &["--no-literal-pathspecs", "stash", "apply", "--index", hash],
    )?;
    Ok(())
}
