import type { CommitSummary, GraphCommitMeta, GraphIndex } from './types';
import { graphReferences } from './graph-explorer';

export interface GraphFilters {
  hidden: string[];
  solo: string[];
}
export const noFilters: GraphFilters = { hidden: [], solo: [] };

export function graphLookup(index: GraphIndex) {
  const tips = new Map<string, string>();
  const branches: string[] = [];
  for (const { ref, name, kind, hash } of graphReferences(index.commits)) {
    tips.set(ref, hash);
    if (kind === 'branch') branches.push(name);
  }
  const byHash = new Map(index.commits.map((commit) => [commit.hash, commit]));
  // Pushing a topic directly to origin/main can leave main behind. Only move
  // the automatic pin if all local commits are already on the remote branch.
  let defaultBranch = index.defaultBranch;
  if (defaultBranch) {
    const local = tips.get('refs/heads/' + defaultBranch);
    const remote = tips.get('refs/remotes/origin/' + defaultBranch);
    if (local && remote && local !== remote && ancestors(byHash, [remote]).has(local))
      defaultBranch = 'origin/' + defaultBranch;
  }
  return { tips, branches, byHash, defaultBranch };
}
export type GraphLookup = ReturnType<typeof graphLookup>;

// A fetch can move a label or remove the last reachable path to a commit.
// Retain the immutable file list, never the decorations of an earlier snapshot.
export function reconcileCommit(selected: CommitSummary, byHash: GraphLookup['byHash']) {
  const current = byHash.get(selected.hash);
  if (!current) return undefined;
  for (const field of ['branches', 'remoteBranches', 'tags'] as const) {
    const old = selected[field];
    if (old.length !== current[field].length || old.some((name, i) => name !== current[field][i]))
      return { ...selected, ...current };
  }
  return selected;
}

export function resolvePin(
  tips: Map<string, string>,
  preference: string | null | undefined,
  defaultBranch: string | undefined,
  current: string,
) {
  if (preference === null) return undefined;
  if (preference && tips.has(preference)) return preference;
  return [
    ...(defaultBranch ? ['refs/heads/' + defaultBranch, 'refs/remotes/' + defaultBranch] : []),
    'refs/heads/' + current,
  ].find((ref) => tips.has(ref));
}

// Visit each commit only once, including both sides of merges. Avoid recursion on long histories.
export function ancestors(byHash: Map<string, GraphCommitMeta>, roots: Iterable<string>) {
  const stack = [...roots];
  const visited = new Set<string>();
  while (stack.length) {
    const hash = stack.pop()!;
    const commit = byHash.get(hash);
    if (!commit || visited.has(hash)) continue;
    visited.add(hash);
    for (const parent of commit.parents) stack.push(parent);
  }
  return visited;
}

export function filterGraph(
  index: GraphIndex,
  lookup: GraphLookup,
  branch: string,
  filters: GraphFilters,
  detachedHeads: string[] = [],
) {
  const hidden = new Set(filters.hidden.filter((ref) => lookup.tips.has(ref)));
  const solo = new Set(filters.solo.filter((ref) => lookup.tips.has(ref)));
  const visible = (ref: string) => !hidden.has(ref) && (!solo.size || solo.has(ref));
  const detached = !lookup.tips.has('refs/heads/' + branch);
  const showCurrent = detached ? !solo.size : visible('refs/heads/' + branch);
  if (!hidden.size && !solo.size) return { commits: index.commits, showCurrent, visible };
  const roots = new Set<string>();
  for (const [ref, hash] of lookup.tips) {
    // Tags decorate existing lines. They create a separate traversal only in Solo mode.
    if (visible(ref) && (solo.size || !ref.startsWith('refs/tags/'))) roots.add(hash);
  }
  if (showCurrent && index.head) roots.add(index.head);
  if (!solo.size) for (const hash of detachedHeads) roots.add(hash);
  const reachable = ancestors(lookup.byHash, roots);
  const commits = index.commits
    .filter(({ hash }) => reachable.has(hash))
    .map((commit) => ({
      ...commit,
      branches: commit.branches.filter((name) => visible('refs/heads/' + name)),
      remoteBranches: commit.remoteBranches.filter((name) => visible('refs/remotes/' + name)),
      tags: commit.tags.filter((name) => visible('refs/tags/' + name)),
    }));
  return { commits, showCurrent, visible };
}

function mapping(record: Record<string, string>, branch: string) {
  return Object.hasOwn(record, branch) ? record[branch] : undefined;
}

export function branchSync(index: GraphIndex, lookup: GraphLookup, branch: string) {
  const upstream = mapping(index.upstreams, branch);
  const pushTarget = mapping(index.pushTargets, branch);
  const local = lookup.tips.get('refs/heads/' + branch);
  const tracking =
    upstream && lookup.tips.get(upstream.startsWith('refs/heads/') ? upstream : 'refs/remotes/' + upstream);
  if (!local || !tracking) return { upstream, pushTarget };
  if (local === tracking) return { upstream, pushTarget, ahead: 0, behind: 0 };
  const ours = ancestors(lookup.byHash, [local]);
  const theirs = ancestors(lookup.byHash, [tracking]);
  let common = 0;
  for (const hash of ours) if (theirs.has(hash)) common++;
  return { upstream, pushTarget, ahead: ours.size - common, behind: theirs.size - common };
}

export interface GraphBadge {
  name: string;
  kind: 'branch' | 'remote' | 'tag';
  current?: boolean;
  pinned?: boolean;
}

// Refs stay individually addressable even when a local and its upstream agree.
export function graphBadges(commit: GraphCommitMeta, current?: string, pin?: string) {
  const badges: GraphBadge[] = commit.branches.map((name) => ({
    name,
    kind: 'branch',
    current: name === current,
    pinned: pin === 'refs/heads/' + name,
  }));
  for (const name of commit.remoteBranches)
    badges.push({ name, kind: 'remote', pinned: pin === 'refs/remotes/' + name });
  for (const name of commit.tags) badges.push({ name, kind: 'tag' });
  const rank = (badge: GraphBadge) => (badge.current ? 0 : badge.pinned ? 1 : 2);
  return badges.sort((a, b) => rank(a) - rank(b));
}
