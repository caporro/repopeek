use crate::{
    error::{Error, Result},
    git::{git, resolve_repository, text, valid_hash},
    models::Repository,
    operations::BranchConfig,
    worktrees::{self, Worktree},
};
use serde::Serialize;
use std::collections::HashMap;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Inventory {
    github_repo: Option<String>,
    refs: Vec<Ref>,
    topology: String,
    files: HashMap<String, usize>,
}

type Ref = (String, String, String);

fn references(root: &str) -> Result<Vec<Ref>> {
    if resolve_repository(root)? != root {
        return Err(Error::new("Repository non disponibile."));
    }
    let raw = text(&git(
        root,
        &[
            "for-each-ref",
            "--sort=-version:refname",
            "--sort=-creatordate",
            "--format=%(refname)%00%(objectname)%00%(*objectname)%00%(upstream)%00%(symref)",
            "refs/heads",
            "refs/remotes",
            "refs/tags",
        ],
    )?);
    let mut refs = vec![];
    for line in raw.lines() {
        let fields: Vec<_> = line.split('\0').collect();
        let [name, oid, peeled, upstream, sym] = fields.as_slice() else {
            return Err(Error::new("Riferimento non valido."));
        };
        if !sym.is_empty() {
            continue;
        }
        let hash = if peeled.is_empty() { *oid } else { *peeled };
        if valid_hash(hash) {
            refs.push((name.to_string(), hash.to_owned(), upstream.to_string()));
        }
    }
    Ok(refs)
}

#[derive(Serialize)]
pub struct Outgoing {
    refs: Vec<Ref>,
    trees: Vec<Worktree>,
    commits: Vec<(String, Vec<String>, String)>,
}

// Only the open dialog needs titles. Exclude published history in Git, including
// commits published under a different branch name.
pub fn outgoing(repo: &Repository) -> Result<Outgoing> {
    let root = &repo.path;
    let refs = references(root)?;
    let trees = worktrees::list(root)?;
    let mut args = vec![
        "log",
        "--topo-order",
        "--no-patch",
        "--no-notes",
        "--no-show-signature",
        "--no-color",
        "--no-decorate",
        "-z",
        "--format=%H%x00%P%x00%s",
        "--branches",
    ];
    args.extend(worktrees::detached(&trees));
    args.extend(["--not", "--remotes", "--"]);
    let output = text(&git(root, &args)?);
    let mut fields = output.split_terminator('\0');
    let mut commits = vec![];
    while let Some(hash) = fields.next() {
        let (Some(parents), Some(title)) = (fields.next(), fields.next()) else {
            return Err(Error::new("Elenco dei commit locali non valido."));
        };
        commits.push((
            hash.to_owned(),
            parents.split_whitespace().map(String::from).collect(),
            title.to_owned(),
        ));
    }
    Ok(Outgoing {
        refs,
        trees,
        commits,
    })
}

// Ship only commit edges (no messages, identities or file bodies) to the
// sidebar. A new server snapshot can then change the baseline without Git I/O.
pub fn read(repo: &Repository) -> Result<Inventory> {
    let root = &repo.path;
    let refs = references(root)?;
    let github_repo = BranchConfig::read(root)?.github_repo();
    let trees = worktrees::list(root)?;
    let mut args = vec![
        "rev-list",
        "--topo-order",
        "--parents",
        "--branches",
        "--remotes",
        "--tags",
    ];
    args.extend(worktrees::detached(&trees));
    args.push("--");
    let topology = text(&git(root, &args)?);
    let files = if trees.len() > 1 {
        worktrees::changes(root)?
    } else {
        HashMap::new()
    };
    Ok(Inventory {
        github_repo,
        refs,
        topology,
        files,
    })
}
