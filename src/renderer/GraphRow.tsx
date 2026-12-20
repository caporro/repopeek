import type { CSSProperties } from 'react';
import { GRAPH_COLOR_COUNT } from '../shared/commit-graph';
import type { GraphEdge, GraphRow } from '../shared/commit-graph';
import type { BranchBadge, BranchRow, BranchSegment } from '../shared/branch-graph';
import type { GraphCommitMeta } from '../shared/types';
import { Icon } from './ui';
import { badgeCenter, graphRowHeight } from '../shared/graph-layout';
import { graphBadges } from '../shared/graph-view';

export function laneColor(color: number) {
  return 'var(--lane-' + (color % GRAPH_COLOR_COUNT) + ')';
}

function badgeKey(badge: BranchBadge) {
  return badge.kind + ':' + badge.name;
}

function badgeStyle(color: number | undefined) {
  return { '--lane-color': color === undefined ? 'var(--muted)' : laneColor(color) } as CSSProperties;
}

function BadgeLabel({ item }: { item: BranchBadge }) {
  return (
    <>
      {item.current && <Icon name="check" size={12} />}
      {item.pinned && <Icon name="pin" size={11} />}
      <Icon name={item.kind === 'branch' ? 'local' : item.kind} size={12} />
      <span>{item.name}</span>
    </>
  );
}

// Always retain the full commit metadata. A filtered-out ref has no visible
// lane and is deliberately muted instead of inheriting another ref's color.
export function CommitRefs({
  commit,
  head,
  row,
}: {
  commit: GraphCommitMeta;
  head?: string;
  row?: BranchRow;
}) {
  const visible = row?.hash === commit.hash ? (row.badges ?? []) : [];
  const keys = new Set(visible.map(badgeKey));
  const other: BranchBadge[] = graphBadges(commit).filter((item) => !keys.has(badgeKey(item)));
  return (
    <span className="graph-refs all-refs">
      {head === commit.hash && !visible.some((b) => b.current) && (
        <span className="head-badge" title="HEAD">
          HEAD
        </span>
      )}
      {[...visible, ...other].map((item) => (
        <span
          className={'ref-badge ' + item.kind}
          key={badgeKey(item)}
          data-ref-key={badgeKey(item)}
          style={badgeStyle(keys.has(badgeKey(item)) ? (item.lane?.color ?? row?.color) : undefined)}
          title={item.name}
        >
          <BadgeLabel item={item} />
        </span>
      ))}
    </span>
  );
}

interface RefsProps {
  badges: BranchBadge[];
  head: boolean;
  onSwitch?: (name: string) => void;
  highlight: (active: boolean) => void;
}

export function RowRefs({ badges, head, onSwitch, highlight }: RefsProps) {
  return (
    <span className="graph-refs">
      {head && !badges.some((b) => b.current) && (
        <span className="head-badge" title="HEAD">
          HEAD
        </span>
      )}
      <span className="ref-group">
        {badges.map((item) => {
          const switchable = item.kind === 'branch' && !item.current && onSwitch;
          const kind =
            item.kind === 'branch' ? 'Branch locale' : item.kind === 'remote' ? 'Branch remoto' : 'Tag';
          const title = [
            kind + ' ' + item.name,
            item.current && 'HEAD',
            item.pinned && 'Fissato',
            item.lane && 'Rombo sul commit condiviso',
            switchable && 'Doppio clic per cambiare branch',
          ]
            .filter(Boolean)
            .join(' · ');
          return (
            <button
              type="button"
              className={'ref-badge ' + item.kind}
              style={item.lane ? badgeStyle(item.lane.color) : undefined}
              key={badgeKey(item)}
              data-ref-key={badgeKey(item)}
              data-branch={item.kind === 'branch' ? item.name : undefined}
              aria-label={'Seleziona ' + kind.toLowerCase() + ' ' + item.name}
              title={title}
              onMouseEnter={() => highlight(true)}
              onMouseLeave={() => highlight(false)}
              onFocus={() => highlight(true)}
              onBlur={() => highlight(false)}
              onDoubleClick={
                switchable
                  ? (event) => {
                      event.stopPropagation();
                      onSwitch(item.name);
                    }
                  : undefined
              }
            >
              <BadgeLabel item={item} />
            </button>
          );
        })}
      </span>
    </span>
  );
}

function pathFor(
  edge: GraphEdge,
  x: (column: number) => number,
  row: GraphRow,
  linked: boolean,
  middle: number,
  height: number,
) {
  if (edge.from === edge.to) {
    const start = edge.start === 'node' ? middle : 0;
    const end = edge.end === 'node' ? middle : height;
    return `M${x(edge.from)} ${start} V${end}`;
  }
  // Draw both curves starting at the node. Separate the arms of a fork
  // when they share the same side, including a label entering from the left.
  const outgoing = edge.start === 'node';
  const node = x(row.column);
  const lane = x(outgoing ? edge.to : edge.from);
  const side = Math.sign(lane - node);
  const split =
    (linked && side < 0) ||
    row.edges.some(
      (other) =>
        (outgoing ? other.end === 'node' : other.start === 'node') &&
        Math.sign((outgoing ? other.from : other.to) - row.column) === side,
    );
  const direction = outgoing ? 1 : -1;
  const y = middle + (split ? direction * 3.5 : 0);
  const r = Math.min(8, Math.abs(lane - node) / 2);
  return `M${node} ${middle} Q${node + side * 3} ${y} ${node + side * 5} ${y} H${lane - side * r} Q${lane} ${y} ${lane} ${y + direction * r} V${outgoing ? height : 0}`;
}

function branchPath(
  row: BranchRow,
  segment: BranchSegment,
  x: (col: number) => number,
  middle: number,
  height: number,
) {
  const { column, part } = segment;
  const tip = badgeCenter(row.badges?.findIndex((b) => b.lane?.column === column) ?? 0);
  const right = x(column);
  if (part === 'through') return `M${right} 0 V${height}`;
  if (part === 'head') return `M${right} 0 V${tip}`;
  if (part === 'tip' || part === 'wip') return `M${right} ${tip} V${height}`;

  // Spread coincident tips into a fan. At a root there is no parent row,
  // so turn back to the same commit in the bottom half of the row.
  const peers = row.segments!.filter((s) => s.part === part);
  const rank = peers.filter((s) => s.column < column).length;
  const inset = peers.length === 1 ? 4 : 10 - (rank * 9) / (peers.length - 1);
  const y = part === 'root' ? height - 12 + inset : middle - inset;
  const left = x(row.column);
  const radius = Math.min(8, (right - left) / 2);
  return `M${right} ${part === 'root' ? tip : 0} Q${right} ${y} ${right - radius} ${y} H${left + radius} Q${left + 4} ${y} ${left} ${middle}`;
}

export function GraphNode({
  row,
  width,
  spacing,
  pending,
  merge,
  linked,
}: {
  row: BranchRow;
  width: number;
  spacing: number;
  pending: boolean;
  merge: boolean;
  linked: boolean;
}) {
  const x = (col: number) => 16 + col * spacing;
  const height = graphRowHeight(row);
  const badges = row.badges ?? [];
  const native = badges.findIndex((b) => !b.lane && b.kind !== 'tag');
  const middle = badgeCenter(Math.max(0, native));
  const last = badgeCenter(badges.length - 1);
  return (
    <svg className="graph-lanes" width={width} height={height} aria-hidden="true">
      {linked && !badges.length && (
        <path
          d={'M0 ' + middle + ' H' + x(row.column)}
          fill="none"
          stroke="var(--lane-color)"
          strokeWidth="1.5"
          opacity=".65"
        />
      )}
      {badges.map((item, index) => {
        const y = badgeCenter(index);
        const target = x(item.lane?.column ?? row.column);
        return (
          <path
            key={badgeKey(item)}
            data-ref-link={badgeKey(item)}
            d={`M0 ${y} H${target}`}
            fill="none"
            stroke={laneColor(item.lane?.color ?? row.color)}
            strokeWidth="1.5"
            opacity=".65"
          />
        );
      })}
      {last > middle && badges.at(-1)?.kind === 'tag' && (
        <path
          d={`M${x(row.column)} ${middle} V${last}`}
          stroke="var(--lane-color)"
          strokeWidth="1.5"
          opacity=".65"
        />
      )}
      {row.edges.map((edge, index) => (
        <path
          key={index}
          d={pathFor(edge, x, row, linked, middle, height)}
          fill="none"
          stroke={laneColor(edge.color)}
          strokeWidth="2"
          strokeDasharray={pending ? '3 2' : undefined}
        />
      ))}
      {row.segments?.map((segment) => {
        const { column, color, name, part } = segment;
        const right = x(column);
        const tip = part === 'tip' || part === 'root';
        const y = badgeCenter(badges.findIndex((item) => item.lane?.column === column));
        return (
          <g key={column + part} stroke={laneColor(color)} strokeWidth={2} fill="none">
            <path
              d={branchPath(row, segment, x, middle, height)}
              strokeDasharray={pending ? '3 2' : undefined}
            />
            {tip && (
              <rect
                className="branch-tip"
                data-tip={name}
                x={right - 4}
                y={y - 4}
                width="8"
                height="8"
                rx="1"
                transform={`rotate(45 ${right} ${y})`}
                fill="var(--panel)"
              >
                <title>
                  {name} · Commit condiviso {row.hash.slice(0, 7)}
                </title>
              </rect>
            )}
          </g>
        );
      })}
      {badges.map(
        (item, index) =>
          item.kind === 'tag' &&
          badgeCenter(index) !== middle && (
            <path
              key={badgeKey(item)}
              data-tag={item.name}
              transform={`translate(${x(row.column)} ${badgeCenter(index)})`}
              d="M-5 -4 H1 L5 0 L1 4 H-5 Z"
              stroke="var(--lane-color)"
              strokeWidth="1.8"
              strokeLinejoin="round"
              fill="var(--panel)"
            >
              <title>{item.name}</title>
            </path>
          ),
      )}
      <circle
        cx={x(row.column)}
        cy={middle}
        r={pending ? 7 : merge ? 4.8 : 5}
        fill={merge ? 'var(--lane-color)' : 'var(--panel)'}
        stroke="var(--lane-color)"
        strokeWidth={merge ? 0 : pending ? 2 : 2.6}
        strokeDasharray={pending ? '3 2' : undefined}
      />
    </svg>
  );
}
