import { useEffect, useMemo, useState } from 'react';
import {
  projectCounts,
  type Inventory,
  type Production,
  type Pending,
  type Summary,
} from '../shared/project-counts';
import { runningVersions, isFresh } from '../shared/monitor';
import type { AppState, Worktree } from '../shared/types';
import { machines, useSnapshot } from './remote-data';
import { Icon } from './ui';
import './ProjectCounts.css';

const targetsKey = (path: string) => 'repopeek.integrationTargets.' + path;
const ignoredKey = (path: string) => 'repopeek.ignoredDeployCommits.' + path;
function readList(key: string): string[] | undefined {
  try {
    const value = JSON.parse(localStorage.getItem(key) || 'null');
    if (Array.isArray(value) && value.every((item) => typeof item === 'string')) return value;
  } catch {
    /* Use defaults when storage is unavailable. */
  }
}

// Each loaded inventory has a single cached result. Refreshing another project
// or repainting a server indicator must not walk its commit graph again.
function counter(record: Inventory, trees: Worktree[], path: string, revision: string) {
  const saved = readList(targetsKey(path));
  const excluded = readList(ignoredKey(path));
  let previous: { key: string; value: Summary } | undefined;
  return {
    record,
    revision,
    get summary() {
      return previous?.value;
    },
    read(files: Inventory['files'], production?: Production, targets = saved, ignored = excluded) {
      const key = JSON.stringify([files, production, targets, ignored]);
      if (previous?.key === key) return previous.value;
      const value = projectCounts({ ...record, files }, trees, production, targets, ignored);
      previous = { key, value };
      return value;
    },
  };
}

export function useProjectCounts(state?: AppState) {
  const wn4 = useSnapshot(machines.wn4),
    wn5 = useSnapshot(machines.wn5);
  const [data, setData] = useState<Record<string, ReturnType<typeof counter> | null>>({});
  const [preferences, setPreferences] = useState<Record<string, string[]>>({});
  function save(key: string, values: string[]) {
    if (values.length) localStorage.setItem(key, JSON.stringify(values));
    else localStorage.removeItem(key);
    setPreferences((prev) => ({ ...prev, [key]: values }));
  }
  const revision = state?.refreshedAt;
  useEffect(() => {
    if (!state) return;
    let cancelled = false;
    const queue = state.settings.repositories.map((r) => r.path);
    const paths = new Set(queue);
    setData((prev) => Object.fromEntries(Object.entries(prev).filter(([path]) => paths.has(path))));
    const { worktrees, refreshedAt } = state;
    async function load() {
      while (!cancelled && queue.length) {
        const path = queue.shift()!;
        const result = await window.repopeek.inventory(path).catch(() => null);
        const trees = worktrees[path];
        const entry = result && trees ? counter(result, trees, path, refreshedAt) : null;
        if (!cancelled) setData((prev) => ({ ...prev, [path]: entry }));
      }
    }
    void load();
    void load();
    return () => {
      cancelled = true;
    };
  }, [revision]);
  const fresh4 = isFresh(wn4.received),
    fresh5 = isFresh(wn5.received);
  const { counts, sidebarCounts } = useMemo(() => {
    const result: Record<string, Summary | null> = {};
    const previous: Record<string, Summary> = {};
    if (state)
      for (const { path } of state.settings.repositories) {
        const entry = data[path];
        // Only the sidebar may reuse an earlier summary. Never combine an old
        // commit graph with file counts from the new refresh.
        if (entry && entry.revision !== state.refreshedAt) {
          if (entry.summary && state.worktrees[path]?.length) previous[path] = entry.summary;
          continue;
        }
        const record = entry?.record;
        if (!record || !entry) {
          if (entry === null) result[path] = null;
          continue;
        }
        const prod = runningVersions(record.githubRepo ?? undefined, { wn4, wn5 }).find((v) =>
          v.label.startsWith('Prod ·'),
        );
        const files = { ...record.files };
        const trees = state.worktrees[path];
        if (!trees) {
          result[path] = null;
          continue;
        }
        for (const status of state.statuses)
          if (status.state !== 'unavailable' && trees.some((t) => t.path === status.repository.path))
            files[status.repository.path] = status.changedFiles;
        result[path] = entry.read(
          files,
          prod && {
            sha: prod.sha,
            version: prod.container.version,
            stale: !!prod.error || !isFresh(prod.received),
          },
          preferences[targetsKey(path)],
          preferences[ignoredKey(path)],
        );
      }
    return { counts: result, sidebarCounts: { ...previous, ...result } };
  }, [data, state, wn4, wn5, fresh4, fresh5, preferences]);
  return {
    counts,
    sidebarCounts,
    setTargets: (path: string, targets: string[]) => save(targetsKey(path), targets),
    setIgnored: (path: string, hashes: string[]) => save(ignoredKey(path), hashes),
  };
}

export function WorktreePending({ pending: p }: { pending?: Pending }) {
  if (!p)
    return (
      <span className="pending-counts" title="Stato non disponibile">
        …
      </span>
    );
  const divergence = !!p.ahead && !!p.behind;
  const missing = p.upstream && p.ahead === undefined;
  const ahead = p.ahead ?? p.local;
  const title = [
    p.files === undefined ? 'File non disponibili' : p.files + ' file da committare',
    p.local + ' commit assenti da tutti i remoti conosciuti',
    p.detached
      ? 'Detached HEAD · crea un branch per pubblicare'
      : p.upstream
        ? missing
          ? 'Riferimento non disponibile'
          : p.upstream + ' · ↑' + p.ahead + ' ↓' + p.behind
        : 'Senza upstream',
    'Usa Fetch per aggiornare i riferimenti',
  ].join('\n');
  return (
    <span className={'pending-counts' + (divergence ? ' divergent' : '')} title={title}>
      {p.files === undefined ? <b>?</b> : p.files > 0 && <b className="files">✎{p.files}</b>}
      {!!ahead && <b className="out">↑{ahead}</b>}
      {!!p.behind && <b className="incoming">↓{p.behind}</b>}
      {missing && <b>?</b>}
      {!missing && !p.behind && !ahead && p.files === 0 && <b className="ok">✓</b>}
    </span>
  );
}

export function ProjectState({
  summary: s,
  onDeploy,
  onOutgoing,
  onUnmerged,
  disabled,
}: {
  summary?: Summary | null;
  onDeploy: (line?: string) => void;
  onOutgoing: () => void;
  onUnmerged: () => void;
  disabled: boolean;
}) {
  if (!s) return <div className="project-empty">{s === null ? 'Conteggi non disponibili' : 'Calcolo…'}</div>;
  const { ready, groups, targets, total } = s.integration;
  const deployCount = (count: number, ignored: number, label: string, line?: string) => {
    if (!count && !ignored) return <strong className="aligned">✓</strong>;
    const hint = `Conteggio deploy · ${label} · ${count} da valutare · ${ignored} ignorati`;
    return (
      <button
        className="deploy-count"
        title={hint + ' · Gestisci commit'}
        aria-label={hint}
        aria-haspopup="dialog"
        disabled={disabled}
        onClick={() => onDeploy(line)}
      >
        {ignored > 0 && <s>{ignored}</s>}
        {count > 0 && <strong>{count}</strong>}
      </button>
    );
  };
  const branchTitle = ready
    ? groups.length + ' branch da integrare · ' + total + ' commit distinti fuori da ' + targets.join(' e ')
    : 'Scegli i branch di destinazione';
  const title = [
    branchTitle,
    s.local + ' commit locali assenti da tutti i remoti conosciuti',
    s.files + ' file da committare nei worktree',
    s.incomplete && 'Conteggio file incompleto',
    s.unknownProd && 'Commit di produzione fuori grafo. Uso il tag disponibile.',
    ...s.outgoing.slice(0, 8).map((h) => h.slice(0, 8)),
  ]
    .filter(Boolean)
    .join('\n');
  return (
    <div className="project-state" title={title}>
      <div className="project-bases">
        {s.bases.map((b) => (
          <div
            key={b.label}
            className="project-base"
            title={[
              (b.prod ? 'Produzione' : 'Ultimo tag') + ' · ' + b.label,
              b.hash,
              b.count +
                b.ignored +
                ' commit fuori versione · ' +
                b.ignored +
                ' ignorati nel conteggio deploy',
              b.stale && 'Ultimo rilevamento da aggiornare',
            ]
              .filter(Boolean)
              .join('\n')}
          >
            <Icon name={b.prod ? 'server' : 'tag'} size={12} />
            <span>
              {b.prod ? 'Prod · ' : ''}
              {b.label}
              {b.stale ? ' *' : ''}
            </span>
            {deployCount(b.count, b.ignored, b.label, b.line)}
          </div>
        ))}
        {!!(s.other || s.otherIgnored) && (
          <div
            className="project-base"
            title="Commit fuori dalle versioni di riferimento senza una linea univoca"
          >
            <span>Altre linee</span>
            {deployCount(s.other, s.otherIgnored, 'Altre linee', 'other')}
          </div>
        )}
        {!s.bases.length && <span className="release-empty">Nessun tag</span>}
      </div>
      <span className="pending-counts" aria-label={title}>
        <button
          className="project-unmerged"
          aria-haspopup="dialog"
          aria-label={branchTitle}
          title={branchTitle}
          disabled={disabled}
          onClick={onUnmerged}
        >
          <Icon name="branch" size={13} />
          {ready ? groups.length : '?'}
        </button>
        {s.local ? (
          <button
            className="out project-outgoing"
            aria-haspopup="dialog"
            title="Vedi i commit locali di tutti i branch e worktree"
            aria-label={'Mostra ' + s.local + ' commit locali del progetto'}
            disabled={disabled}
            onClick={onOutgoing}
          >
            ↑{s.local}
          </button>
        ) : (
          <b>↑0</b>
        )}
        <b className={s.files ? 'files' : ''}>
          ✎{s.files}
          {s.incomplete ? '?' : ''}
        </b>
      </span>
    </div>
  );
}
