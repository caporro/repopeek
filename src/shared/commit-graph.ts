export const GRAPH_COLOR_COUNT = 12;

export interface GraphCommit {
  hash: string;
  parents: string[];
}
export interface GraphEdge {
  readonly from: number;
  readonly to: number;
  readonly color: number;
  readonly start: 'top' | 'node';
  readonly end: 'node' | 'bottom';
}
export interface GraphRow {
  hash: string;
  column: number;
  color: number;
  pinned?: boolean;
  edges: GraphEdge[];
}
interface Lane {
  hash: string;
  color: number;
  through: GraphEdge;
}

/** Allocate stable lanes in child-before-parent order, including unloaded parents. */
export function buildCommitGraph(
  commits: GraphCommit[],
  pinnedHash?: string,
): { rows: GraphRow[]; columns: number } {
  const lanes: (Lane | undefined)[] = [];
  let nextPinned = pinnedHash;
  const firstFree = pinnedHash ? 1 : 0;
  let nextColor = firstFree;
  let columns = 1;
  const freeColumn = () => {
    let free = firstFree;
    while (lanes[free]) free++;
    return free;
  };
  // Prefer a new color, then one of the least-used colors in a wide graph.
  const allocateColor = (column: number) => {
    if (pinnedHash && column === 0) return 0;
    const usage = Array<number>(GRAPH_COLOR_COUNT).fill(0);
    for (const lane of lanes) if (lane) usage[lane.color]++;
    const palette = GRAPH_COLOR_COUNT - firstFree;
    const start = nextColor;
    let best = start;
    for (let i = 1; i < palette; i++) {
      const candidate = firstFree + ((start - firstFree + i) % palette);
      if (usage[candidate] < usage[best]) best = candidate;
    }
    nextColor = firstFree + ((best - firstFree + 1) % palette);
    return best;
  };

  const rows = commits.map((commit) => {
    const pinned =
      !!nextPinned &&
      (commit.hash === nextPinned ||
        (!lanes[0] &&
          (commit.hash === 'wip' || commit.hash.startsWith('wip:')) &&
          commit.parents[0] === nextPinned));
    if (pinned) nextPinned = commit.parents[0];
    let column = pinned ? 0 : lanes.findIndex((lane) => lane?.hash === commit.hash);
    if (column < 0) column = freeColumn();
    const color = lanes[column]?.color ?? allocateColor(column);
    const edges: GraphEdge[] = [];
    lanes.forEach((lane, index) => {
      if (!lane) return;
      if (lane.hash === commit.hash) {
        edges.push({ from: index, to: column, color: lane.color, start: 'top', end: 'node' });
        lanes[index] = undefined;
      } else {
        // All rows crossed by this lane can share one immutable vertical segment.
        edges.push(lane.through);
      }
    });
    [...new Set(commit.parents)].forEach((hash, index) => {
      // Another branch may have reached a pinned ancestor before the first-parent
      // walk gets there. Carry the paths separately until they meet at that node.
      // No previous row needs changing, even if the ancestor is on the next page.
      const keepPinned = index === 0 && (pinned || hash === nextPinned);
      let target = keepPinned
        ? -1
        : lanes.findIndex((lane, i) => lane?.hash === hash && !(pinnedHash && index === 0 && i === 0));
      if (target < 0) {
        target = index === 0 ? column : freeColumn();
        const laneColor = index === 0 ? color : allocateColor(target);
        lanes[target] = {
          hash,
          color: laneColor,
          through: { from: target, to: target, color: laneColor, start: 'top', end: 'bottom' },
        };
      }
      edges.push({ from: column, to: target, color: lanes[target]!.color, start: 'node', end: 'bottom' });
    });
    columns = Math.max(columns, lanes.length, column + 1);
    while (lanes.length && !lanes.at(-1)) lanes.pop();
    return { hash: commit.hash, column, color, pinned, edges };
  });
  return { rows, columns };
}
