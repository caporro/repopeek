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

// Each loaded inventory has a single cached result. Refreshing another project
// or repainting a server indicator must not walk its commit graph again.
function counter(record: Inventory, trees: Worktree[]) {
  let previous: { key: string; value: Summary } | undefined;
  return {
    record,
    read(files: Inventory['files'], production?: Production) {
      const key = JSON.stringify([files, production]);
      if (previous?.key === key) return previous.value;
      const value = projectCounts({ ...record, files }, trees, production);
      previous = { key, value };
      return value;
    },
  };
}

export function useProjectCounts(state?: AppState) {
  const wn4 = useSnapshot(machines.wn4),
    wn5 = useSnapshot(machines.wn5);
  const [data, setData] = useState<Record<string, ReturnType<typeof counter> | null>>({});
  const revision = state?.refreshedAt;
  useEffect(() => {
    let cancelled = false;
    const queue = state?.settings.repositories.map((r) => r.path) ?? [];
    setData({});
    async function load() {
      while (!cancelled && queue.length) {
        const path = queue.shift()!;
        const result = await window.repopeek.inventory(path).catch(() => null);
        const trees = state?.worktrees[path];
        const entry = result && trees ? counter(result, trees) : null;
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
  return useMemo(() => {
    const result: Record<string, Summary | null> = {};
    if (state)
      for (const { path } of state.settings.repositories) {
        const entry = data[path];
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
        );
      }
    return result;
  }, [data, state, wn4, wn5, fresh4, fresh5]);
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
  onOutgoing,
  disabled,
}: {
  summary?: Summary | null;
  onOutgoing: () => void;
  disabled: boolean;
}) {
  if (!s) return <div className="project-empty">{s === null ? 'Conteggi non disponibili' : 'Calcolo…'}</div>;
  const title = [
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
              b.count + ' commit distinti fuori da questa versione',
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
            <strong className={b.count ? '' : 'aligned'}>{b.count || '✓'}</strong>
          </div>
        ))}
        {!!s.other && (
          <div
            className="project-base"
            title="Commit fuori dalle versioni di riferimento senza una linea univoca"
          >
            <span>Altre linee</span>
            <strong>{s.other}</strong>
          </div>
        )}
        {!s.bases.length && <span className="release-empty">Nessun tag</span>}
      </div>
      <span className="pending-counts" aria-label={title}>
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
