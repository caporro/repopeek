use crate::{
    error::{Error, Result},
    git::*,
    models::*,
};
use std::collections::HashMap;

pub(crate) fn worktree_status(repository: &Repository) -> Result<RepositoryStatus> {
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
fn remotes(root: &str) -> Result<Vec<String>> {
    Ok(text(&git(root, &["remote"])?)
        .lines()
        .map(String::from)
        .collect())
}

// One config read for all branches. Keep the graph's push preview and the
// actual push on the same rules, including a distinct pushRemote.
pub(crate) struct BranchConfig {
    remotes: Vec<String>,
    values: HashMap<String, String>,
}

impl BranchConfig {
    pub(crate) fn read(root: &str) -> Result<Self> {
        let pattern =
            r"^branch\..*\.(remote|merge|pushremote)$|^remote\.pushdefault$|^remote\.origin\.url$";
        let values = match git(root, &["config", "-z", "--get-regexp", pattern]) {
            Ok(bytes) => text(&bytes)
                .split_terminator('\0')
                .map(|pair| {
                    let (key, value) = pair.split_once('\n').unwrap_or((pair, ""));
                    (key.to_owned(), value.trim_end().to_owned())
                })
                .collect(),
            Err(error) if error.code == Some(1) => HashMap::new(),
            Err(error) => return Err(error),
        };
        Ok(Self {
            remotes: remotes(root)?,
            values,
        })
    }

    fn get(&self, key: &str) -> Option<&str> {
        self.values.get(key).map(String::as_str)
    }

    pub(crate) fn github_repo(&self) -> Option<String> {
        crate::releases::project(self.get("remote.origin.url")?)
    }

    pub(crate) fn upstream(&self, name: &str) -> Option<(&str, &str)> {
        Some((
            self.get(&format!("branch.{name}.remote"))?,
            self.get(&format!("branch.{name}.merge"))?,
        ))
    }

    pub(crate) fn push_target<'a>(&'a self, name: &'a str) -> Result<(&'a str, &'a str)> {
        let tracking = self.get(&format!("branch.{name}.remote"));
        let remote = self
            .get(&format!("branch.{name}.pushremote"))
            .or_else(|| self.get("remote.pushdefault"))
            .or(tracking)
            .or_else(|| {
                self.remotes
                    .iter()
                    .find(|r| *r == "origin")
                    .map(String::as_str)
            })
            .or_else(|| (self.remotes.len() == 1).then(|| self.remotes[0].as_str()))
            .ok_or_else(|| {
                Error::new(
                    "Nessun remoto univoco per il push. Configura origin o l’upstream del branch.",
                )
            })?;
        if !self.remotes.iter().any(|r| r == remote) {
            return Err(Error::new(
                "Il remoto configurato per il push non è disponibile.",
            ));
        }
        let destination = match self.upstream(name) {
            Some((r, reference)) if r == remote => reference
                .strip_prefix("refs/heads/")
                .ok_or_else(|| Error::new("Il push richiede un branch remoto."))?,
            _ => name,
        };
        Ok((remote, destination))
    }
}

pub fn fetch(repository: &Repository) -> Result<()> {
    let root = &repository.path;
    if resolve_repository(root)? != *root {
        return Err(Error::new("Repository non disponibile."));
    }
    let remotes = remotes(root)?;
    if remotes.is_empty() {
        return Err(Error::new("Nessun remoto configurato per il fetch."));
    }
    for remote in remotes {
        // Ignore configured mappings, including mirror fetches into local heads.
        let mapping = format!("+refs/heads/*:refs/remotes/{remote}/*");
        git_network(
            root,
            &[
                "fetch",
                "--no-prune",
                "--no-prune-tags",
                "--no-tags",
                "--no-recurse-submodules",
                "--no-write-fetch-head",
                "--refmap=",
                "--",
                &remote,
                &mapping,
            ],
        )?;
    }
    Ok(())
}

#[derive(Clone, Debug, PartialEq, serde::Serialize, serde::Deserialize)]
pub struct PushPlan {
    pub path: String,
    pub source: String,
    pub remote: String,
    pub target: String,
    pub head: String,
}

pub fn push_plan(repository: &Repository) -> Result<PushPlan> {
    let status = ready(repository)?;
    let root = &repository.path;
    let branch = branch(root)?;
    let name = branch
        .strip_prefix("refs/heads/")
        .ok_or_else(|| Error::new("Branch non valido."))?;
    let config = BranchConfig::read(root)?;
    let (remote, target) = config.push_target(name)?;
    let destination = format!("refs/heads/{target}");
    git(root, &["check-ref-format", &destination])?;
    Ok(PushPlan {
        path: root.clone(),
        source: name.into(),
        remote: remote.into(),
        target: target.into(),
        head: status.head.unwrap(),
    })
}

pub fn push(repository: &Repository, confirmed: Option<PushPlan>) -> Result<()> {
    let plan = push_plan(repository)?;
    if confirmed.as_ref().is_some_and(|p| p != &plan) {
        return Err(Error::new(
            "Branch, commit o destinazione cambiati. Ripeti il push.",
        ));
    }
    if plan.source != plan.target && confirmed.is_none() {
        return Err(Error::new(
            "Conferma il push verso il branch con nome diverso.",
        ));
    }
    let root = &repository.path;
    let name = plan.source.as_str();
    let remote = plan.remote.as_str();
    let config = BranchConfig::read(root)?;
    // For a cross-name push publish exactly the commit reviewed in the dialog.
    let source = if name == plan.target {
        format!("refs/heads/{name}")
    } else {
        plan.head
    };
    let refspec = format!("{source}:refs/heads/{}", plan.target);
    let mirror = format!("remote.{remote}.mirror=false");
    let mut args = vec![
        "-c",
        "push.followTags=false",
        "-c",
        &mirror,
        "push",
        "--porcelain",
    ];
    if config.upstream(name).is_none() {
        args.push("--set-upstream")
    }
    args.extend(["--", remote, &refspec]);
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
    let name = branch
        .strip_prefix("refs/heads/")
        .ok_or_else(|| Error::new("Branch non valido."))?;
    let config = BranchConfig::read(root)?;
    let Some((remote, reference)) = config.upstream(name) else {
        return Err(Error::new(
            "Branch senza upstream. Esegui prima un push o configura il branch remoto.",
        ));
    };
    if !reference.starts_with("refs/heads/") {
        return Err(Error::new("Il pull richiede un branch remoto."));
    }
    git(root, &["check-ref-format", reference])?;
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
            remote,
            reference,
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
