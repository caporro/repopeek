import type { BranchRow } from './branch-graph';

export const rowHeight = 28;
export const badgeStep = 21;

export function badgeCenter(index: number) {
  return rowHeight / 2 + index * badgeStep;
}

export function graphRowHeight(row: BranchRow) {
  return rowHeight + Math.max(0, (row.badges?.length ?? 0) - 1) * badgeStep;
}

// Prefix sums keep scrolling, virtual spacers and deep jumps in the same
// coordinate system. Only commits with multiple references get extra height.
export function graphOffsets(rows: BranchRow[]) {
  const offsets = new Float64Array(rows.length + 1);
  for (let i = 0; i < rows.length; i++) offsets[i + 1] = offsets[i] + graphRowHeight(rows[i]);
  return offsets;
}

export function rowAt(offsets: Float64Array, y: number) {
  let lo = 0;
  let hi = offsets.length - 1;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (offsets[mid + 1] <= y) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}
