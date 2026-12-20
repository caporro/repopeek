import type { CSSProperties } from 'react';
import { GRAPH_COLOR_COUNT } from '../shared/commit-graph';
import type { GraphEdge, GraphRow } from '../shared/commit-graph';
import { expandBadges, type BranchBadge, type BranchRow } from '../shared/branch-graph';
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
  const visible = row?.hash === commit.hash ? expandBadges(row.badges ?? []) : [];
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
          style={badgeStyle(keys.has(badgeKey(item)) ? row?.color : undefined)}
          title={item.name}
        >
          <BadgeLabel item={item} />
        </span>
      ))}
    </span>
  );
}

export function BranchPin({
  name,
  reference,
  active,
  onPin,
}: {
  name: string;
  reference: string;
  active: boolean;
  onPin: (ref?: string) => void;
}) {
  const title = (active ? 'Sgancia ' : 'Fissa a sinistra ') + name;
  return (
    <button
      type="button"
      className="ref-pin"
      aria-label={title}
      title={title}
      aria-pressed={active}
      onClick={(event) => {
        event.stopPropagation();
        onPin(active ? undefined : reference);
      }}
    >
      <Icon name="pin" size={15} />
    </button>
  );
}

interface RefsProps {
  topicCounts?: Map<string, number>;
  badges: BranchBadge[];
  occupied: Map<string, string>;
  head: boolean;
  onPin: (ref?: string) => void;
  onSwitch?: (name: string) => void;
  highlight: (active: boolean) => void;
}

export function RowRefs({ topicCounts, badges, occupied, head, onPin, onSwitch, highlight }: RefsProps) {
  return (
    <span className="graph-refs">
      {head && !badges.some((b) => b.current) && (
        <span className="head-badge" title="HEAD">
          HEAD
        </span>
      )}
      <span className="ref-group">
        {badges.map((item) => {
          const used = item.kind === 'branch' && occupied.get(item.name);
          const switchable = item.kind === 'branch' && !item.current && onSwitch;
          const kind =
            item.kind === 'branch' ? 'Branch locale' : item.kind === 'remote' ? 'Branch remoto' : 'Tag';
          const pinned = item.pinned ? item : item.remote?.pinned ? item.remote : undefined;
          const ref = (item.kind === 'branch' ? 'refs/heads/' : 'refs/remotes/') + item.name;
          const pending = item.kind !== 'tag' && topicCounts?.get(ref);
          const title = [
            pending && pending + ' commit fuori dalle destinazioni',
            kind + ' ' + item.name,
            item.remote && 'Allineato a ' + item.remote.name,
            item.current && 'HEAD',
            pinned && 'Fissato · ' + pinned.name,
            used ? 'In uso in ' + used : switchable && 'Doppio clic per cambiare branch',
            'Clic destro per le azioni',
          ]
            .filter(Boolean)
            .join(' · ');
          return (
            <span
              className={'ref-badge ' + item.kind}
              key={badgeKey(item)}
              data-ref-key={badgeKey(item)}
              onMouseEnter={() => highlight(true)}
              onMouseLeave={() => highlight(false)}
              onFocus={() => highlight(true)}
              onBlur={() => highlight(false)}
            >
              {item.kind !== 'tag' && (
                <BranchPin name={pinned?.name ?? item.name} reference={ref} active={!!pinned} onPin={onPin} />
              )}
              {item.remote && (
                <button
                  type="button"
                  className="ref-origin"
                  data-ref-key={badgeKey(item.remote)}
                  aria-label={'Seleziona branch remoto ' + item.remote.name}
                  title={item.remote.name + ' · Clic destro per le azioni sul remoto'}
                >
                  <Icon name="remote" size={13} />
                </button>
              )}
              <button
                type="button"
                className="ref-name"
                data-branch={item.kind === 'branch' ? item.name : undefined}
                aria-label={'Seleziona ' + kind.toLowerCase() + ' ' + item.name}
                title={title}
                onDoubleClick={
                  switchable
                    ? (event) => {
                        event.stopPropagation();
                        onSwitch(item.name);
                      }
                    : undefined
                }
              >
                {used && <Icon name="folder" size={12} />}
                {item.current && <Icon name="check" size={12} />}
                <Icon name={item.kind === 'branch' ? 'local' : item.kind} size={12} />
                <span>{item.name}</span>
                {!!pending && <b className="topic-count">+{pending}</b>}
              </button>
            </span>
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
  // Fan out paths sharing the same side so each incoming branch remains
  // visible all the way to the common node, even on a single-height row.
  const peers = row.edges.filter(
    (other) =>
      other.start === edge.start &&
      other.end === edge.end &&
      Math.sign((outgoing ? other.to : other.from) - row.column) === side,
  );
  const farther = peers.filter(
    (other) => Math.abs(x(outgoing ? other.to : other.from) - node) > Math.abs(lane - node),
  ).length;
  const shift = (split ? 3.5 : 0) + (peers.length > 1 ? (farther / (peers.length - 1)) * 5 : 0);
  const y = middle + direction * shift;
  const r = Math.min(8, Math.abs(lane - node) / 2, middle - shift);
  return `M${node} ${middle} Q${node + side * 3} ${y} ${node + side * 5} ${y} H${lane - side * r} Q${lane} ${y} ${lane} ${y + direction * r} V${outgoing ? height : 0}`;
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
  const middle = height / 2;
  const node = x(row.column);
  const grouped = badges.length > 1;
  return (
    <svg className="graph-lanes" width={width} height={height} aria-hidden="true">
      {linked && (
        <g fill="none" stroke="var(--lane-color)" strokeWidth="1.5" opacity=".65">
          <path data-node-link="" d={`M${grouped ? 6 : 0} ${middle} H${node}`} />
          {grouped && (
            <>
              <path d={`M6 ${badgeCenter(0)} V${badgeCenter(badges.length - 1)}`} />
              {badges.map((item, i) => (
                <path key={badgeKey(item)} data-ref-link={badgeKey(item)} d={`M0 ${badgeCenter(i)} H6`} />
              ))}
            </>
          )}
        </g>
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
