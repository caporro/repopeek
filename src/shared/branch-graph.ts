import { buildCommitGraph, GRAPH_COLOR_COUNT } from './commit-graph';
import type { GraphRow } from './commit-graph';
import { graphBadges } from './graph-view';
import type { GraphBadge } from './graph-view';
import type { GraphCommitMeta } from './types';

interface BranchLane {
  column: number;
  color: number;
  name: string;
}

export interface BranchBadge extends GraphBadge {
  lane?: BranchLane;
}

export interface BranchSegment extends BranchLane {
  part: 'wip' | 'through' | 'head' | 'tip' | 'join' | 'root';
}

export interface BranchRow extends GraphRow {
  badges?: BranchBadge[];
  segments?: BranchSegment[];
}

interface Options {
  current: string;
  pin?: string;
  pending?: boolean;
  head?: string;
}

// Only simultaneous branches need separate columns. Keep both endpoints
// clear of existing edges and reuse the space as soon as the paths end.
function availableLane(rows: BranchRow[], first: number, last: number, color: number) {
  const columns = new Set<number>();
  const colors = new Set<number>();
  let column = 1;
  for (let i = first; i <= last; i++) {
    const row = rows[i];
    column = Math.max(column, row.column + 1);
    colors.add(row.color);
    for (const edge of row.edges) {
      column = Math.max(column, edge.from + 1, edge.to + 1);
      colors.add(edge.color);
    }
    for (const segment of row.segments ?? []) {
      columns.add(segment.column);
      colors.add(segment.color);
    }
  }
  while (columns.has(column)) column++;
  for (let i = 0; i < GRAPH_COLOR_COUNT && colors.has(color); i++) {
    color = (color + 1) % GRAPH_COLOR_COUNT;
  }
  return { column, color };
}

/**
 * The commit graph remains the source of truth for parent edges. A branch whose
 * tip is already on another branch's path gets a parallel marker along just the
 * first-parent edge. It says nothing about when the branch was created.
 */
export function buildBranchGraph(commits: GraphCommitMeta[], options: Options) {
  const { current, pin, pending, head } = options;
  const positions = new Map<string, number>();
  const firstParents = new Set<string>();
  const labels = new Map<number, BranchBadge[]>();
  const shared: { index: number; badge: BranchBadge }[] = [];
  let pinnedHash: string | undefined;
  let sharedWip: BranchBadge | undefined;
  commits.forEach((commit, index) => {
    positions.set(commit.hash, index);
    if (commit.parents.length) firstParents.add(commit.parents[0]);
    if (!commit.branches.length && !commit.remoteBranches.length && !commit.tags.length) return;
    const badges: BranchBadge[] = graphBadges(commit, current, pin);
    labels.set(index, badges);
    const pinned = badges.find((badge) => badge.pinned);
    if (pinned) pinnedHash = commit.hash;
    // A natural tip (including a merge's side parent) already owns its lane.
    const native = pinned ?? (firstParents.has(commit.hash) ? undefined : badges[0]);
    for (const badge of badges) {
      if (badge.kind === 'tag' || badge === native) continue;
      if (pending && badge.current && commit.hash === head) sharedWip = badge;
      shared.push({ index, badge });
    }
  });

  const withWip = pending && !sharedWip;
  const graph = buildCommitGraph(
    withWip ? [{ hash: 'wip', parents: head ? [head] : [] }, ...commits] : commits,
    pinnedHash,
  );
  const rows: BranchRow[] = graph.rows;
  if (sharedWip) rows.unshift({ hash: 'wip', column: 0, color: 0, edges: [] });
  const offset = pending ? 1 : 0;
  for (const [index, badges] of labels) rows[index + offset].badges = badges;

  let nextColor = 2;
  for (const { index, badge } of shared) {
    const tip = index + offset;
    const first = badge === sharedWip ? 0 : tip;
    const last = (positions.get(commits[index].parents[0]) ?? index) + offset;
    const lane = { ...availableLane(rows, first, last, nextColor), name: badge.name };
    nextColor = (lane.color + 1) % GRAPH_COLOR_COUNT;
    badge.lane = lane;
    graph.columns = Math.max(graph.columns, lane.column + 1);
    const add = (i: number, part: BranchSegment['part']) => {
      (rows[i].segments ??= []).push({ ...lane, part });
    };
    if (badge === sharedWip) {
      rows[0].column = lane.column;
      rows[0].color = lane.color;
      add(0, 'wip');
      for (let i = 1; i < tip; i++) add(i, 'through');
      add(tip, 'head');
    }
    add(tip, tip === last ? 'root' : 'tip');
    for (let i = tip + 1; i < last; i++) add(i, 'through');
    if (tip < last) add(last, 'join');
  }
  function rowForHash(hash: string) {
    const index = positions.get(hash);
    return index === undefined ? undefined : rows[index + offset];
  }
  return { rows, columns: graph.columns, rowForHash };
}
