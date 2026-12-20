use crate::{
    error::{Error, Result},
    git::{git, resolve_repository, simulated_git, text, valid_hash},
    models::Repository,
    operations::{switch_branch, worktree_status},
    worktrees::{self, Worktree},
};
use serde::{Deserialize, Serialize};
use std::fs;

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Source {
    pub hash: String,
    pub reference: Option<String>,
}
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Plan {
    source: Source,
    target: String,
    target_hash: String,
    location: String,
    checkout_from: Option<String>,
    result: String,
    conflict: bool,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Preview {
    plan: Plan,
    commits: Vec<(String, String)>,
    files: Vec<String>,
    conflicts: Vec<String>,
    equivalent: Option<Vec<String>>,
    fast_forward: bool,
    own: usize,
    blocker: Option<String>,
    upstream: Option<String>,
    behind: usize,
}
#[derive(Serialize)]
pub struct Outcome {
    pub path: String,
    pub head: String,
    pub conflict: bool,
    pub cleanup: bool,
}

fn oid(root: &str, reference: &str) -> Result<String> {
    let output = text(&git(
        root,
        &[
            "rev-parse",
            "--verify",
            "--end-of-options",
            &format!("{reference}^{{commit}}"),
        ],
    )?);
    let hash = output.trim();
    if !valid_hash(hash) {
        return Err(Error::new("Commit non valido."));
    }
    Ok(hash.into())
}
fn source_hash(root: &str, source: &Source) -> Result<()> {
    if !valid_hash(&source.hash) {
        return Err(Error::new("Origine non valida."));
    }
    if let Some(reference) = &source.reference {
        if !["refs/heads/", "refs/remotes/", "refs/tags/"]
            .iter()
            .any(|prefix| reference.starts_with(prefix))
            || git(root, &["check-ref-format", reference]).is_err()
            || oid(root, reference)? != source.hash
        {
            return Err(Error::new("Origine cambiata. Aggiorna il grafo."));
        }
    } else {
        let filter = format!("--contains={}", source.hash);
        if git(
            root,
            &[
                "for-each-ref",
                "--count=1",
                &filter,
                "refs/heads",
                "refs/remotes",
            ],
        )?
        .is_empty()
            && git(root, &["merge-base", "--is-ancestor", &source.hash, "HEAD"]).is_err()
        {
            return Err(Error::new("Commit non raggiungibile."));
        }
    }
    Ok(())
}

pub fn branches(repo: &Repository) -> Result<Vec<String>> {
    if resolve_repository(&repo.path)? != repo.path {
        return Err(Error::new("Repository non disponibile."));
    }
    Ok(text(&git(
        &repo.path,
        &["for-each-ref", "--format=%(refname:strip=2)", "refs/heads"],
    )?)
    .lines()
    .map(str::to_owned)
    .collect())
}
fn clean(path: &str) -> Result<()> {
    let status = worktree_status(&Repository {
        path: path.into(),
        name: None,
    })?;
    if status.state != "clean" {
        return Err(Error::new(
            "Salva prima le modifiche della cartella di destinazione con un commit o uno stash.",
        ));
    }
    Ok(())
}
fn simulate(
    root: &str,
    from: &str,
    to: &str,
    fast_forward: bool,
    already: bool,
) -> Result<(String, Vec<String>, Vec<String>, bool)> {
    if already {
        return Ok((to.into(), vec![], vec![], false));
    }
    let scratch = tempfile::tempdir()?;
    let backing = text(&git(
        root,
        &[
            "rev-parse",
            "--path-format=absolute",
            "--git-path",
            "objects",
        ],
    )?);
    let path = backing.strip_suffix('\n').unwrap_or(&backing);
    if path.contains(['\n', '\r']) {
        return Err(Error::new("Percorso Git non supportato dall’anteprima."));
    }
    fs::create_dir(scratch.path().join("info"))?;
    fs::write(scratch.path().join("info/alternates"), format!("{path}\n"))?;
    let run = |args: &[&str]| simulated_git(root, args, scratch.path());
    let (tree, conflicts, conflict) = if fast_forward {
        (from.to_owned(), vec![], false)
    } else {
        let (raw, conflict) = run(&[
            "merge-tree",
            "--write-tree",
            "--name-only",
            "--no-messages",
            "-z",
            to,
            from,
        ])?;
        let output = text(&raw);
        let mut parts = output.split('\0');
        let tree = parts.next().unwrap_or("").trim();
        if !valid_hash(tree) {
            return Err(Error::new("Simulazione merge non disponibile."));
        }
        (
            tree.into(),
            parts
                .take_while(|p| !p.is_empty())
                .map(str::to_owned)
                .collect(),
            conflict,
        )
    };
    let diff = run(&[
        "diff",
        "--no-ext-diff",
        "--no-textconv",
        "--no-renames",
        "--name-only",
        "-z",
        to,
        &tree,
        "--",
    ])?
    .0;
    Ok((
        tree,
        text(&diff)
            .split_terminator('\0')
            .map(str::to_owned)
            .collect(),
        conflicts,
        conflict,
    ))
}
pub fn preview(repo: &Repository, source: Source, target: String) -> Result<Preview> {
    let root = &repo.path;
    if !branches(repo)?.contains(&target) || target.starts_with('-') {
        return Err(Error::new("Seleziona un branch locale di destinazione."));
    }
    let reference = format!("refs/heads/{target}");
    if source.reference.as_ref() == Some(&reference) {
        return Err(Error::new("Origine e destinazione coincidono."));
    }
    source_hash(root, &source)?;
    let target_hash = oid(root, &reference)?;
    let trees = worktrees::list(root)?;
    let linked = trees.iter().find(|t| t.branch.as_ref() == Some(&target));
    let location = linked
        .map(|t| t.path.clone())
        .unwrap_or_else(|| root.clone());
    let mut blocker = None;
    let checkout_from = if linked.is_none() {
        let current = trees
            .iter()
            .find(|t| t.path == *root)
            .and_then(|t| t.branch.clone());
        if current.is_none() {
            blocker =
                Some("Passa prima a un branch locale o scegli una destinazione già aperta.".into());
        }
        current
    } else {
        None
    };
    if let Err(e) = worktrees::verify(root, &location).and_then(|_| clean(&location)) {
        blocker = Some(e.message);
    }
    let range = format!("{target_hash}..{}", source.hash);
    let raw = text(&git(
        root,
        &[
            "log",
            "--no-show-signature",
            "--no-color",
            "--no-patch",
            "--no-notes",
            "--format=%H%x00%s",
            &range,
            "--",
        ],
    )?);
    let commits: Vec<_> = raw
        .lines()
        .filter_map(|s| s.split_once('\0'))
        .map(|(h, s)| (h.to_owned(), s.to_owned()))
        .collect();
    let count = |range: &str| -> Result<usize> {
        text(&git(root, &["rev-list", "--count", range, "--"])?)
            .trim()
            .parse()
            .map_err(|_| Error::new("Conteggio non valido."))
    };
    let own = count(&format!("{}..{target_hash}", source.hash))?;
    let fast_forward = own == 0 && !commits.is_empty();
    let (result, files, conflicts, conflict) = simulate(
        root,
        &source.hash,
        &target_hash,
        fast_forward,
        commits.is_empty(),
    )?;
    let up = text(&git(
        root,
        &["for-each-ref", "--format=%(upstream)", &reference],
    )?);
    let upstream = up
        .lines()
        .next()
        .filter(|v| !v.is_empty())
        .map(str::to_owned);
    let behind = upstream
        .as_deref()
        .and_then(|u| oid(root, u).ok())
        .map(|sha| count(&format!("{target_hash}..{sha}")))
        .transpose()?
        .unwrap_or(0);
    // Patch identity is advisory. A failed comparison must not block a merge.
    let equivalent = if fast_forward || commits.is_empty() {
        Some(vec![])
    } else {
        git(root, &["cherry", "--abbrev=64", &target_hash, &source.hash])
            .ok()
            .map(|raw| {
                text(&raw)
                    .lines()
                    .filter_map(|line| line.strip_prefix("- ").map(str::to_owned))
                    .collect()
            })
    };
    let plan = Plan {
        source,
        target,
        target_hash,
        location,
        checkout_from,
        result,
        conflict,
    };
    Ok(Preview {
        plan,
        commits,
        files,
        conflicts,
        equivalent,
        fast_forward,
        own,
        blocker,
        upstream,
        behind,
    })
}

pub fn merge_head(repo: &Repository) -> Result<Option<String>> {
    if resolve_repository(&repo.path)? != repo.path {
        return Err(Error::new("Repository spostato."));
    }
    match git(
        &repo.path,
        &["rev-parse", "--verify", "--quiet", "MERGE_HEAD"],
    ) {
        Ok(bytes) => Ok(Some(text(&bytes).trim().into())),
        Err(e) if e.code == Some(1) => Ok(None),
        Err(e) => Err(e),
    }
}
pub fn abort(repo: &Repository, expected: &str, head: &str) -> Result<()> {
    if merge_head(repo)?.as_deref() != Some(expected) || oid(&repo.path, "HEAD")? != head {
        return Err(Error::new("Merge cambiato o già terminato."));
    }
    git(&repo.path, &["merge", "--abort"])?;
    Ok(())
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Strategy {
    Auto,
    Merge,
    Squash,
}

pub fn execute(
    repo: &Repository,
    plan: Plan,
    strategy: Strategy,
    allow_conflict: bool,
) -> Result<Outcome> {
    let check = preview(repo, plan.source.clone(), plan.target.clone())?;
    if check.plan != plan {
        return Err(Error::new("Anteprima scaduta. Ricalcola il merge."));
    }
    if let Some(reason) = check.blocker {
        return Err(Error::new(reason));
    }
    if check.commits.is_empty() {
        return Err(Error::new("Nessun commit da integrare."));
    }
    let squash = matches!(strategy, Strategy::Squash);
    if plan.conflict && (!allow_conflict || squash) {
        return Err(Error::new(
            "Conflitti previsti. Serve una conferma esplicita per il merge normale.",
        ));
    }
    let path = &plan.location;
    if plan.checkout_from.is_some() {
        switch_branch(repo, &plan.target)?;
    }
    clean(path)?;
    if oid(path, "HEAD")? != plan.target_hash
        || text(&git(path, &["symbolic-ref", "HEAD"])?).trim()
            != format!("refs/heads/{}", plan.target)
    {
        return Err(Error::new("Destinazione cambiata. Aggiorna e riprova."));
    }
    let name = plan
        .source
        .reference
        .as_deref()
        .map(|r| r.splitn(3, '/').nth(2).unwrap_or(r))
        .unwrap_or(&plan.source.hash[..10]);
    let message = format!("Merge {name} into {}", plan.target);
    let mut args = vec![
        "-c",
        "submodule.recurse=false",
        "-c",
        "merge.autoStash=false",
        "merge",
        "--no-edit",
        "--no-autostash",
        "--no-overwrite-ignore",
        "--no-rerere-autoupdate",
    ];
    if squash {
        args.extend(["--squash", "--ff"]);
    } else {
        args.extend([
            "--no-squash",
            "--commit",
            if matches!(strategy, Strategy::Merge) {
                "--no-ff"
            } else {
                "--ff"
            },
            "-m",
            &message,
        ]);
    }
    args.extend(["--", &plan.source.hash]);
    let destination = Repository {
        path: path.clone(),
        name: None,
    };
    if let Err(error) = git(path, &args) {
        if merge_head(&destination)?.as_deref() == Some(&plan.source.hash) {
            return Ok(Outcome {
                path: path.clone(),
                head: plan.target_hash,
                conflict: true,
                cleanup: false,
            });
        }
        return Err(Error::new(format!(
            "Merge in {path} non completato. {error}"
        )));
    }
    if squash {
        git(
            path,
            &[
                "commit",
                "-m",
                &format!("Squash {name} into {}", plan.target),
            ],
        )
        .map_err(|e| {
            Error::new(format!(
                "Squash in staging in {path}. Commit non riuscito. {e}"
            ))
        })?;
    }
    let head = oid(path, "HEAD")?;
    let cleanup = !squash
        && plan.source.reference.as_deref().is_some_and(|r| {
            r.starts_with("refs/heads/") && !matches!(r, "refs/heads/main" | "refs/heads/master")
        });
    Ok(Outcome {
        path: path.clone(),
        head,
        conflict: false,
        cleanup,
    })
}

// Cleanup is separately requested, never implicit. Verify ancestry and both
// reviewed tips again even if the UI has already refreshed after integration.
pub fn cleanup(
    repo: &Repository,
    plan: Plan,
    head: &str,
    tree: Option<Worktree>,
    approval: Option<worktrees::removal::Approval>,
) -> Result<()> {
    let root = &repo.path;
    let source = plan
        .source
        .reference
        .as_deref()
        .and_then(|r| r.strip_prefix("refs/heads/"))
        .ok_or_else(|| Error::new("Serve un branch locale."))?;
    let dest = format!("refs/heads/{}", plan.target);
    if matches!(source, "main" | "master")
        || source == plan.target
        || source.starts_with('-')
        || !branches(repo)?.contains(&plan.target)
        || oid(root, &dest)? != head
    {
        return Err(Error::new("Destinazione cambiata o branch protetto."));
    }
    source_hash(root, &plan.source)?;
    git(
        root,
        &["merge-base", "--is-ancestor", &plan.source.hash, head],
    )
    .map_err(|_| Error::new("Branch non integrato nella destinazione."))?;
    worktrees::verify(root, &plan.location)?;
    if text(&git(&plan.location, &["symbolic-ref", "HEAD"])?).trim() != dest {
        return Err(Error::new("La destinazione ha cambiato branch."));
    }
    let current = worktrees::list(root)?;
    let used = current.iter().find(|t| t.branch.as_deref() == Some(source));
    if used != tree.as_ref() {
        return Err(Error::new("Worktree cambiato. Aggiorna e verifica."));
    }
    if let Some(tree) = tree {
        if tree.path == plan.location || tree.path == *root {
            return Err(Error::new("Worktree attivo."));
        }
        // git branch -d checks the configured upstream first. Avoid removing
        // the worktree if we already know this check would refuse deletion.
        if let Ok(upstream) = oid(root, &format!("{source}@{{upstream}}")) {
            git(
                root,
                &["merge-base", "--is-ancestor", &plan.source.hash, &upstream],
            )
            .map_err(|_| {
                Error::new(
                    "Il branch ha commit assenti dal suo upstream. Worktree e branch conservati.",
                )
            })?;
        }
        worktrees::manage(repo, worktrees::Management::Remove {
            tree,
            approval,
            active: Some(root.clone()),
        })?;
    }
    let message = if used.is_some() {
        "Cartella rimossa. Branch conservato."
    } else {
        "Branch conservato."
    };
    git(&plan.location, &["branch", "-d", "--", source])
        .map_err(|e| Error::new(format!("{message} Git ha rifiutato la rimozione. {e}")))?;
    Ok(())
}
