import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import type { CommitSummary, RepositoryOverview } from '../shared/types';
import { buildBranchGraph, type BranchRow } from '../shared/branch-graph';
import { graphOffsets, graphRowHeight, rowAt, rowHeight } from '../shared/graph-layout';
import type { GraphLookup } from '../shared/graph-view';
import { ancestors, branchSync, filterGraph, graphLookup, noFilters, resolvePin } from '../shared/graph-view';
import { summarizeChanges } from '../shared/change-summary';
import { GraphExplorer } from './GraphExplorer';
import { GraphColumns, graphDimensions, useGraphLayout } from './GraphColumns';
import { GraphNode, laneColor, RowRefs } from './GraphRow';
import { useCommitDetails, useGraphIndex } from './graph-data';
import { FileCounters, Icon } from './ui';
import { RuntimeBadge, VersionBar, useVersions } from './Releases';
import type { Host } from '../shared/monitor';

function SyncStatus({ sync }: { sync: ReturnType<typeof branchSync> }) {
  const { upstream, pushTarget, ahead, behind } = sync;
  const target = upstream?.replace(/^refs\/heads\//, '');
  const push = pushTarget && pushTarget !== upstream ? 'Push → ' + pushTarget : '';
  const label = !target
    ? 'Senza upstream'
    : ahead === undefined
      ? 'Riferimento assente'
      : '↑' + ahead + ' ↓' + behind;
  const explanation =
    ahead === undefined ? label : ahead + ' commit locali, ' + behind + ' sul riferimento di confronto';
  return (
    <span
      className={'graph-sync' + (behind ? ' behind' : ahead === 0 ? ' synced' : '')}
      title={[target, explanation, push, 'Confronto locale · usa Fetch per aggiornare i riferimenti remoti']
        .filter(Boolean)
        .join(' · ')}
    >
      <strong>{label}</strong>
      {target && <span>{target}</span>}
      {push && <span className="graph-push-target">{push}</span>}
    </span>
  );
}

const initialCount = 40;
const pageSize = 20;

export function CommitGraph({
  status,
  openServer,
  refreshedAt,
  visible,
  switchingDisabled,
  selected,
  onSelectedRow,
  onIndex,
  onSelect,
  onLocal,
  onSwitchBranch,
}: {
  status: RepositoryOverview;
  openServer: (host: Host) => void;
  refreshedAt: string;
  visible: boolean;
  switchingDisabled: boolean;
  selected?: CommitSummary;
  onSelectedRow: (row?: BranchRow) => void;
  onIndex: (byHash: GraphLookup['byHash']) => void;
  onSelect: (commit: CommitSummary) => void;
  onLocal: () => void;
  onSwitchBranch: (name: string) => void;
}) {
  const path = status.repository.path;
  const { index, loading, error, reload } = useGraphIndex(status, refreshedAt);
  const lookup = useMemo(() => graphLookup(index), [index]);
  const versions = useVersions(index.githubRepo);
  const { layout, update } = useGraphLayout(path);
  const [filters, setFilters] = useState(noFilters);
  const [highlight, setHighlight] = useState<string>();
  const [jumpTo, setJumpTo] = useState<string>();
  const [limit, setLimit] = useState(initialCount);
  const [viewport, setViewport] = useState({ top: 0, height: 800, width: 800 });
  const scroll = useRef<HTMLDivElement>(null);
  const more = useRef<HTMLButtonElement>(null);
  const centerTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const cancelCenter = () => clearTimeout(centerTimer.current);
  useEffect(() => cancelCenter, [visible, index, filters]);
  const branch = status.branch;
  const head = index.head;
  const available = status.state !== 'unavailable';
  const switchDisabled =
    switchingDisabled || !available || loading || status.changes.some((c) => c.kind === 'conflict');
  const sync = useMemo(() => branchSync(index, lookup, branch), [index, lookup, branch]);
  const pinned = resolvePin(lookup.tips, layout.pin, lookup.defaultBranch, branch);
  const view = useMemo(() => filterGraph(index, lookup, branch, filters), [index, lookup, branch, filters]);
  const effectivePin = pinned && view.visible(pinned) ? pinned : undefined;
  const pinnedHash = effectivePin ? lookup.tips.get(effectivePin) : undefined;
  const commits = view.commits;
  const pending = status.state === 'dirty' && view.showCurrent;
  const offset = pending ? 1 : 0;
  const graph = useMemo(
    () =>
      buildBranchGraph(commits, {
        current: branch,
        pin: effectivePin,
        pending,
        head,
      }),
    [commits, branch, effectivePin, pending, head],
  );
  const selectedRow = selected && graph.rowForHash(selected.hash);
  useLayoutEffect(() => onSelectedRow(selectedRow), [selectedRow, onSelectedRow]);
  const offsets = useMemo(() => graphOffsets(graph.rows), [graph]);
  const dimensions = graphDimensions(layout, graph.columns, viewport.width);
  const related = useMemo(
    () => (highlight ? ancestors(lookup.byHash, [highlight]) : undefined),
    [highlight, lookup],
  );
  const count = Math.min(limit, commits.length);
  const hasMore = count < commits.length;
  const first = Math.min(count, Math.max(0, rowAt(offsets, viewport.top) - offset - 1));
  const last = rowAt(offsets, viewport.top + viewport.height) - offset + 2;
  const nearby = useMemo(
    () => commits.slice(Math.max(0, first - 4), Math.min(count, last + 4)),
    [commits, first, count, last],
  );
  const details = useCommitDetails(path, status.commits, nearby, lookup.byHash, onSelect);
  const selectedHash = details.waiting ?? selected?.hash;
  // Keep the DOM bounded even after jumping to a distant commit in one step.
  const start = count <= 100 ? 0 : Math.min(count, Math.max(0, first - 20));
  const end = count <= 100 ? count : Math.min(count, last + 20);
  const failure = error || details.error;

  useLayoutEffect(() => {
    const root = scroll.current!;
    const measure = () => {
      if (!root.clientHeight) return;
      setViewport({ top: root.scrollTop, height: root.clientHeight, width: root.clientWidth });
    };
    const onScroll = () => {
      cancelCenter();
      setHighlight(undefined);
      measure();
    };
    const observer = new ResizeObserver(measure);
    observer.observe(root);
    root.addEventListener('scroll', onScroll);
    measure();
    return () => {
      observer.disconnect();
      root.removeEventListener('scroll', onScroll);
    };
  }, []);
  useEffect(() => {
    const root = scroll.current,
      target = more.current;
    if (!visible || !hasMore || loading || !root || !target) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) setLimit(limit + pageSize);
      },
      { root, rootMargin: '0px 0px 120px 0px' },
    );
    observer.observe(target);
    return () => observer.disconnect();
  }, [visible, hasMore, limit, loading, commits]);
  useEffect(() => {
    if (!available || loading || error) return;
    onIndex(lookup.byHash);
    setFilters((previous) => {
      const valid = (ref: string) => lookup.tips.has(ref);
      if (previous.hidden.every(valid) && previous.solo.every(valid)) return previous;
      return { hidden: previous.hidden.filter(valid), solo: previous.solo.filter(valid) };
    });
    setHighlight(undefined);
  }, [lookup, loading, error, available, onIndex]);
  const previousBranch = useRef(branch);
  useLayoutEffect(() => {
    if (previousBranch.current === branch) return;
    previousBranch.current = branch;
    details.cancel();
    setFilters(noFilters);
    setHighlight(undefined);
    scroll.current!.scrollTop = 0;
    setJumpTo(status.state === 'clean' ? status.head : undefined);
  }, [branch, status.head, status.state]);

  function jump(hash: string) {
    cancelCenter();
    if (!lookup.byHash.has(hash)) return;
    if (!commits.some((c) => c.hash === hash)) setFilters(noFilters);
    setJumpTo(hash);
  }
  function center(position: number) {
    const root = scroll.current!;
    const index = position + offset;
    const middle = (offsets[index] + offsets[index + 1]) / 2;
    root.scrollTop = Math.max(0, middle - (root.clientHeight - rowHeight) / 2);
    setViewport({ top: root.scrollTop, height: root.clientHeight, width: root.clientWidth });
  }
  useLayoutEffect(() => {
    if (!jumpTo || loading || !visible || !scroll.current) return;
    const position = commits.findIndex((c) => c.hash === jumpTo);
    if (position < 0) {
      setJumpTo(undefined);
      return;
    }
    if (position >= limit) {
      setLimit(Math.ceil((position + 1) / pageSize) * pageSize);
      return;
    }
    center(position);
    setJumpTo(undefined);
    void details.choose(lookup.byHash.get(jumpTo)!);
  }, [jumpTo, loading, visible, limit, commits, lookup, offset, offsets]);

  function filter(hidden: string[], solo: string[]) {
    const next = { hidden, solo };
    setFilters(next);
    setHighlight(undefined);
    setJumpTo(undefined);
    details.cancel();
    scroll.current!.scrollTop = 0;
    const filtered = filterGraph(index, lookup, branch, next);
    if (selected ? !filtered.commits.some((c) => c.hash === selected.hash) : !filtered.showCurrent) {
      if (filtered.showCurrent && status.state === 'dirty') onLocal();
      else if (filtered.commits.length) void details.choose(lookup.byHash.get(filtered.commits[0].hash)!);
    }
  }

  return (
    <section className="history-graph" aria-label="Grafo dei commit">
      <header className="repository-heading">
        <strong title={status.repository.path}>{status.repository.name || path.split('/').pop()}</strong>
        {!loading && !error && head && lookup.branches.includes(branch) && <SyncStatus sync={sync} />}
        <label className="branch-picker">
          <Icon name="branch" size={13} />
          <select
            aria-label="Cambia branch"
            title={'Cambia branch · ' + branch}
            value={branch}
            disabled={switchDisabled || !lookup.branches.some((b) => b !== branch)}
            onChange={(event) => onSwitchBranch(event.target.value)}
          >
            {!lookup.branches.includes(branch) && (
              <option value={branch} disabled>
                {branch || 'Non disponibile'}
              </option>
            )}
            {lookup.branches.map((b) => (
              <option key={b} value={b}>
                {b}
              </option>
            ))}
          </select>
        </label>
      </header>
      {index.githubRepo && (
        <VersionBar
          key={index.githubRepo}
          slug={index.githubRepo}
          path={path}
          byHash={lookup.byHash}
          head={head}
          jump={jump}
          openServer={openServer}
          versions={versions}
        />
      )}
      <GraphExplorer
        commits={index.commits}
        head={head}
        pinned={pinned}
        hidden={filters.hidden}
        solo={filters.solo}
        onJump={jump}
        onFilter={filter}
        onPin={(ref) => update({ pin: ref ?? null })}
      />
      {failure && (
        <div className="graph-error">
          <span role="alert">{failure}</span>
          <button className="text-button" onClick={reload}>
            Ricarica cronologia
          </button>
        </div>
      )}
      <div className="graph-scroll" ref={scroll} aria-busy={loading}>
        <div
          className={
            'graph-table' +
            (viewport.width - dimensions.refs - dimensions.graph < 340 ? ' compact-commits' : '')
          }
          style={dimensions.style}
        >
          <GraphColumns
            layout={layout}
            update={update}
            columns={graph.columns}
            width={viewport.width}
            pinned={effectivePin}
            onJump={() => pinnedHash && jump(pinnedHash)}
          />
          {start > 0 && <div aria-hidden="true" style={{ height: offsets[start + offset] }} />}
          {graph.rows.slice(start ? start + offset : 0, end + offset).map((row, i) => {
            const wip = row.hash === 'wip';
            const position = start ? start + i : i - offset;
            const commit = wip ? undefined : commits[position];
            const isSelected = wip ? !selectedHash : selectedHash === row.hash;
            const badges = row.badges ?? [];
            const merge = !!commit && commit.parents.length > 1;
            const isHead = head === row.hash;
            const dim = related && !related.has(row.hash);
            const counts = wip ? summarizeChanges(status.changes) : details.cache.get(row.hash)?.files;
            return (
              <div
                key={row.hash}
                data-hash={row.hash}
                data-column={row.column}
                className={[
                  'graph-row',
                  isSelected && 'selected',
                  wip && 'wip-row',
                  row.pinned && 'is-pinned',
                  merge && 'merge-row',
                  badges.length > 1 && 'multi-ref',
                  dim && 'unrelated',
                  related && !dim && 'related',
                ]
                  .filter(Boolean)
                  .join(' ')}
                style={
                  {
                    '--lane-color': laneColor(row.color),
                    height: graphRowHeight(row),
                    '--ref-lines': badges.length,
                  } as CSSProperties
                }
                title={
                  commit
                    ? [commit.hash, commit.subject, commit.author].join('\n')
                    : 'Modifiche locali: Working e Staged'
                }
                onClick={(event) => {
                  setJumpTo(undefined);
                  cancelCenter();
                  if (commit) {
                    void details.choose(lookup.byHash.get(row.hash)!);
                    // Keep the label under the pointer until a possible double click.
                    if ((event.target as Element).closest('.ref-badge')) {
                      if (event.detail === 0) center(position);
                      else if (event.detail === 1)
                        centerTimer.current = setTimeout(() => center(position), 600);
                    }
                  } else {
                    details.cancel();
                    onLocal();
                  }
                }}
              >
                <button
                  type="button"
                  className="graph-row-select"
                  aria-pressed={isSelected}
                  aria-label={
                    commit
                      ? (merge ? 'Merge ' : 'Commit ') + commit.subject + ' ' + row.hash.slice(0, 7)
                      : 'Commit da fare'
                  }
                />
                {commit ? (
                  <RowRefs
                    badges={badges}
                    head={isHead}
                    onSwitch={
                      switchDisabled
                        ? undefined
                        : (name) => {
                            cancelCenter();
                            details.cancel();
                            setHighlight(undefined);
                            onSwitchBranch(name);
                          }
                    }
                    highlight={(active) => setHighlight(active ? row.hash : undefined)}
                  />
                ) : (
                  <span className="graph-refs">
                    <span className="ref-badge branch">
                      <Icon name="branch" size={12} />
                      <span>{branch}</span>
                    </span>
                  </span>
                )}
                <GraphNode
                  row={row}
                  width={dimensions.graph}
                  spacing={dimensions.spacing}
                  pending={wip}
                  merge={merge}
                  linked={wip || isHead || !!badges.length}
                />
                <span className="graph-message">
                  {versions.length > 0 && (
                    <RuntimeBadge versions={versions.filter((v) => v.sha === row.hash)} />
                  )}
                  <span className="graph-subject">
                    {commit ? (
                      commit.subject || '(senza messaggio)'
                    ) : (
                      <>
                        <span className="pending-badge">WIP</span> Modifiche locali
                      </>
                    )}
                  </span>
                  {commit && <span className="graph-hash">{commit.hash.slice(0, 7)}</span>}
                  {details.waiting === row.hash ? (
                    <span className="spinner" />
                  ) : (
                    counts && <FileCounters counts={counts} />
                  )}
                </span>
              </div>
            );
          })}
          {end < count && (
            <div aria-hidden="true" style={{ height: offsets[count + offset] - offsets[end + offset] }} />
          )}
        </div>
        {!available && <p className="panel-message">{status.error}</p>}
        {!loading && !failure && available && !commits.length && (
          <p className="panel-message">
            {index.commits.length ? 'Nessun commit visibile con questi filtri.' : 'Nessun commit.'}
          </p>
        )}
        {loading && (
          <div className="history-loading" role="status">
            <span className="spinner" />
            Caricamento commit…
          </div>
        )}
        {hasMore && (
          <button ref={more} className="load-history text-button" onClick={() => setLimit(limit + pageSize)}>
            Carica altri commit
          </button>
        )}
      </div>
      <footer className="graph-footer">
        <span>
          {count} di {commits.length} commit
          {commits.length !== index.commits.length ? ' · filtro attivo' : ''}
        </span>
        <span>
          {highlight
            ? 'Cronologia evidenziata'
            : 'Clic per selezionare · doppio clic sul branch per cambiare'}
        </span>
      </footer>
    </section>
  );
}
