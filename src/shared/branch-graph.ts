import { buildCommitGraph, type GraphRow } from './commit-graph';
import { graphBadges, type GraphBadge } from './graph-view';
import type { GraphCommitMeta } from './types';

export interface BranchBadge extends GraphBadge {
  remote?: GraphBadge;
}
export interface BranchRow extends GraphRow {
  badges?: BranchBadge[];
}
interface Options {
  current: string;
  pin?: string;
  pending?: boolean;
  worktrees?: { path: string; head?: string }[];
  head?: string;
}

// Pair only same-name refs on this exact commit, after visibility filters.
// Keep both identities so pinning, checkout and context actions stay independent.
function groupBadges(badges: GraphBadge[]): BranchBadge[] {
  const local = new Map(badges.filter((b) => b.kind === 'branch').map((b) => [b.name, b]));
  const remote = new Map(badges.filter((b) => b.kind === 'remote').map((b) => [b.name, b]));
  const groups: BranchBadge[] = [];
  const seen = new Set<string>();
  for (const badge of badges) {
    const branch =
      badge.kind === 'branch'
        ? badge
        : badge.kind === 'remote' && badge.name.startsWith('origin/')
          ? local.get(badge.name.slice(7))
          : undefined;
    if (!branch) {
      groups.push(badge);
      continue;
    }
    if (seen.has(branch.name)) continue;
    seen.add(branch.name);
    const match = remote.get('origin/' + branch.name);
    groups.push(match ? { ...branch, remote: match } : branch);
  }
  return groups;
}
export function expandBadges(badges: BranchBadge[]): GraphBadge[] {
  return badges.flatMap((b) => (b.remote ? [b, b.remote] : [b]));
}

export function buildBranchGraph(
  commits: GraphCommitMeta[],
  { current, pin, pending, head, worktrees }: Options,
) {
  const positions = new Map<string, number>();
  const labels = new Map<number, BranchBadge[]>();
  let pinnedHash: string | undefined;
  const wips =
    worktrees?.map((t) => ({ hash: 'wip:' + t.path, parents: t.head ? [t.head] : [] })) ??
    (pending ? [{ hash: 'wip', parents: head ? [head] : [] }] : []);
  const offset = wips.length;
  commits.forEach((commit, index) => {
    const position = index + offset;
    positions.set(commit.hash, position);
    if (!commit.branches.length && !commit.remoteBranches.length && !commit.tags.length) return;
    const refs = graphBadges(commit, current, pin);
    if (refs.some((b) => b.pinned)) pinnedHash = commit.hash;
    labels.set(position, groupBadges(refs));
  });
  const graph = buildCommitGraph(offset ? [...wips, ...commits] : commits, pinnedHash);
  const rows: BranchRow[] = graph.rows;
  for (const [position, badges] of labels) rows[position].badges = badges;
  function rowForHash(hash: string) {
    const position = positions.get(hash);
    return position === undefined ? undefined : rows[position];
  }
  return { rows, columns: graph.columns, rowForHash };
}
