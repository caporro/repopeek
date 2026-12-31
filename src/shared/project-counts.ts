import { unmergedBranches, type IntegrationSummary } from './unmerged';
import type { Worktree } from './types';
import { availableTrees } from './worktree-tabs';

export type Inventory = {
  githubRepo: string | null;
  refs: [string, string, string][];
  topology: string;
  files: Record<string, number>;
};
export type Production = { sha: string; version?: string | null; stale?: boolean };
export type Pending = {
  files?: number;
  local: number;
  behind?: number;
  ahead?: number;
  upstream?: string;
  detached: boolean;
};
export type Baseline = {
  label: string;
  hash: string;
  count: number;
  ignored: number;
  prod: boolean;
  line?: string;
  stale?: boolean;
};
export type Summary = {
  integration: IntegrationSummary;
  bases: Baseline[];
  other: number;
  otherIgnored: number;
  deploy: Map<string, { parents: string[]; line?: string; ignored: boolean }>;
  local: number;
  files: number;
  incomplete: boolean;
  unknownProd: boolean;
  trees: Record<string, Pending>;
  outgoing: string[];
};

// Save exactly the pending hashes the user reviewed. Moving a branch, a tag
// or the production baseline must never extend an earlier exclusion.
export function ignoredThrough(summary: Summary, hash: string): string[] {
  const line = summary.deploy.get(hash)?.line;
  const stack = [hash];
  const visited = new Set<string>();
  const ignored = new Set<string>();
  while (stack.length) {
    const current = stack.pop()!;
    const commit = summary.deploy.get(current);
    if (!commit || visited.has(current)) continue;
    visited.add(current);
    if (commit.line === line) ignored.add(current);
    stack.push(...commit.parents);
  }
  for (const [sha, commit] of summary.deploy) if (commit.ignored) ignored.add(sha);
  return [...ignored];
}

export function restoreLine(summary: Summary, line?: string) {
  return [...summary.deploy].filter(([, c]) => c.ignored && c.line !== line).map(([hash]) => hash);
}
const heads = 'refs/heads/',
  remotes = 'refs/remotes/',
  tags = 'refs/tags/';

export type Outgoing = {
  refs: Inventory['refs'];
  trees: Worktree[];
  commits: [hash: string, parents: string[], subject: string][];
};

// Each local tip owns its unpublished ancestors, including both sides of merges.
// Only the dialog needs these memberships. The sidebar counts each hash once.
export function outgoingGroups({ refs, trees, commits }: Outgoing) {
  const known = new Set(refs.map(([ref]) => ref));
  const branches = refs.filter(([ref]) => ref.startsWith(heads));
  const sources = branches.map(([ref, hash, upstream]) => {
    const branch = ref.slice(heads.length);
    return {
      branch,
      hash,
      tree: trees.find((t) => t.branch === branch),
      upstream: upstream.replace(/^refs\/(heads|remotes)\//, ''),
      missing: !!upstream && !known.has(upstream),
    };
  });
  const detached = availableTrees(trees).flatMap((tree) =>
    !tree.branch && tree.head ? [{ branch: null, hash: tree.head, tree, upstream: '', missing: false }] : [],
  );
  const local = new Map(
    commits.map(([hash, parents, subject]) => [hash, { hash, parents, subject, owners: 0 }]),
  );
  const groups = [...sources, ...detached]
    .filter((s) => local.has(s.hash))
    .map((source) => ({
      ...source,
      commits: [] as Array<{ hash: string; subject: string; owners: number }>,
    }));
  const owners = new Map<string, Set<(typeof groups)[number]>>();
  function add(hash: string, group: (typeof groups)[number]) {
    if (!local.has(hash)) return;
    if (!owners.has(hash)) owners.set(hash, new Set());
    owners.get(hash)!.add(group);
  }
  for (const group of groups) add(group.hash, group);
  // Git returns children before parents. A shared ancestor is listed once per
  // containing branch even if there are several paths to it.
  for (const commit of local.values()) {
    const members = owners.get(commit.hash);
    if (!members) throw new Error('I branch sono cambiati. Aggiorna il progetto.');
    commit.owners = members.size;
    for (const group of members) {
      group.commits.push(commit);
      for (const parent of commit.parents) add(parent, group);
    }
    owners.delete(commit.hash);
  }
  return { groups, branches: sources.map((s) => s.branch), total: local.size };
}

// Git supplies children before parents. Sets of commit IDs keep overlapping
// local branches, remote tips and merge parents from counting a commit twice.
export function projectCounts(
  data: Inventory,
  trees: Worktree[],
  production?: Production,
  targets?: string[],
  ignoredHashes: string[] = [],
): Summary {
  const graph = new Map<string, string[]>();
  for (const row of data.topology.trim().split('\n')) {
    const [sha, ...parents] = row.split(' ');
    if (sha) graph.set(sha, parents);
  }
  function history(roots: string[], stop?: Set<string>) {
    const stack = [...roots],
      seen = new Set<string>();
    while (stack.length) {
      const sha = stack.pop()!;
      if (seen.has(sha) || stop?.has(sha)) continue;
      const parents = graph.get(sha);
      if (!parents) continue;
      seen.add(sha);
      for (const parent of parents) stack.push(parent);
    }
    return seen;
  }
  const refs = new Map(data.refs.map(([ref, hash, upstream]) => [ref, { hash, upstream }]));
  const tips = (prefix: string) => data.refs.filter(([ref]) => ref.startsWith(prefix)).map(([, sha]) => sha);
  const remoteHistory = history(tips(remotes));
  const open = availableTrees(trees);
  const working = tips(heads);
  for (const t of open) if (!t.branch && t.head) working.push(t.head);
  const local = history(working, remoteHistory);
  const reachable = new Set([...remoteHistory, ...local]);
  const summary: Summary = {
    integration: unmergedBranches(data, graph, remoteHistory, targets),
    bases: [],
    other: 0,
    otherIgnored: 0,
    deploy: new Map(),
    files: 0,
    local: local.size,
    trees: {},
    incomplete: false,
    unknownProd: !!production && !graph.has(production.sha),
    outgoing: [...local],
  };
  for (const t of open) {
    const up = t.branch ? refs.get(heads + t.branch)?.upstream : undefined;
    const target = up && refs.get(up)?.hash;
    const sha = t.head ?? '';
    const pending: Pending = {
      files: data.files[t.path],
      local: history([sha], remoteHistory).size,
      detached: !t.branch,
    };
    if (up) pending.upstream = up.replace(/^refs\/(heads|remotes)\//, '');
    if (target) {
      if (target === sha) {
        pending.ahead = 0;
        pending.behind = 0;
      } else {
        const theirs = history([target]);
        pending.ahead = history([sha], theirs).size;
        pending.behind = history([target], history([sha])).size;
      }
    }
    summary.trees[t.path] = pending;
    if (pending.files === undefined) summary.incomplete = true;
    else summary.files += pending.files;
  }

  const prod = production && !summary.unknownProd ? production : undefined;
  const versions = data.refs.filter(([ref, hash]) => ref.startsWith(tags) && graph.has(hash));
  const base = (line?: string): Baseline | undefined => {
    const matches = ([ref]: string[]) => !line || ref.startsWith(tags + line + '.') || ref === tags + line;
    const tag = versions.find(matches);
    if (
      prod &&
      (!line || prod.version?.startsWith(line + '.') || versions.some((v) => matches(v) && v[1] === prod.sha))
    ) {
      return {
        line,
        prod: true,
        label: prod.version || prod.sha.slice(0, 8),
        hash: prod.sha,
        count: 0,
        ignored: 0,
        stale: prod.stale,
      };
    }
    if (tag)
      return { line, prod: false, label: tag[0].slice(tags.length), hash: tag[1], count: 0, ignored: 0 };
  };
  const split = data.githubRepo === 'caporro/service' ? ['v1.7', 'v2.0'] : [];
  for (const line of split) {
    const b = base(line);
    if (b) summary.bases.push(b);
  }
  if (summary.bases.length !== 2 || (prod && !summary.bases.some((b) => b.prod))) {
    const b = base();
    summary.bases = b ? [b] : [];
  }
  if (!summary.bases.length) return summary;
  const ignored = new Set(ignoredHashes);
  const excluded = history(summary.bases.map((b) => b.hash));
  function record(sha: string, parents: string[], baseline?: Baseline) {
    const skip = ignored.has(sha);
    summary.deploy.set(sha, { parents, line: baseline ? baseline.line : 'other', ignored: skip });
    if (baseline) baseline[skip ? 'ignored' : 'count']++;
    else if (skip) summary.otherIgnored++;
    else summary.other++;
  }
  if (summary.bases.length === 1) {
    for (const [sha, parents] of graph)
      if (reachable.has(sha) && !excluded.has(sha)) record(sha, parents, summary.bases[0]);
    return summary;
  }

  // Seed each line from its release and explicit local/remote line tips.
  // Propagate lineage down to topics. Ambiguous histories stay separate.
  const masks = new Map<string, number>();
  summary.bases.forEach((b, i) => {
    const anchors = [b.hash];
    for (const name of [heads + b.line, remotes + 'origin/' + b.line]) {
      const tip = refs.get(name);
      if (tip) anchors.push(tip.hash);
    }
    for (const sha of history(anchors)) masks.set(sha, (masks.get(sha) ?? 0) | (1 << i));
  });
  for (const sha of [...graph.keys()].reverse()) {
    if (excluded.has(sha) || !reachable.has(sha)) continue;
    let mask = masks.get(sha) ?? 0;
    if (!mask)
      for (const p of graph.get(sha)!) {
        const inherited = masks.get(p) ?? 0;
        if (inherited !== 3) mask |= inherited;
      }
    masks.set(sha, mask);
  }
  for (const [sha, parents] of graph) {
    if (excluded.has(sha) || !reachable.has(sha)) continue;
    const mask = masks.get(sha);
    record(sha, parents, mask === 1 || mask === 2 ? summary.bases[mask - 1] : undefined);
  }
  return summary;
}
