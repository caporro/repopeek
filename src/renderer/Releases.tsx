import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  projectTargets,
  isFresh,
  runningVersions,
  releaseDistance,
  containerState,
  type Host,
  type ReleaseRun,
} from '../shared/monitor';
import type { GraphLookup } from '../shared/graph-view';
import {
  machines,
  monitor,
  releaseSource,
  readHost,
  useLive,
  usePoll,
  foreground,
  useSnapshot,
} from './remote-data';
import { RemoteDialog, Reload, SampleTime, instant } from './MonitorUI';
import { Icon } from './ui';

export function useVersions(slug?: string) {
  const wn4 = useSnapshot(machines.wn4);
  const wn5 = useSnapshot(machines.wn5);
  return useMemo(() => runningVersions(slug, { wn4, wn5 }), [slug, wn4, wn5]);
}
type Versions = ReturnType<typeof useVersions>;
function label(item: Versions[number]) {
  return [
    item.label,
    item.container.version,
    item.host.toUpperCase(),
    containerState(item.container).label,
    instant(item.observedAt),
  ]
    .filter(Boolean)
    .join(' · ');
}

export function RuntimeBadge({ versions }: { versions: Versions }) {
  if (!versions.length) return null;
  const old = versions.some((i) => !isFresh(i.received) || i.error);
  return (
    <span className={'runtime-badge' + (old ? ' old' : '')} title={versions.map(label).join('\n')}>
      <Icon name="server" size={11} />
      {versions.map((i) => i.label.split(' · ')[0]).join(' / ')}
      {old ? ' *' : ''}
    </span>
  );
}

interface VersionProps {
  slug: string;
  path: string;
  byHash: GraphLookup['byHash'];
  head?: string;
  jump: (hash: string) => void;
  openServer: (host: Host) => void;
  versions: Versions;
}
export function VersionBar(props: VersionProps) {
  const [open, setOpen] = useState(false);
  const { slug, byHash, head, jump, versions } = props;
  const summaries = useMemo(
    () => versions.map((v) => ({ ...v, distance: releaseDistance(byHash, head, v.sha) })),
    [versions, byHash, head],
  );
  const host = projectTargets(slug)[0]?.host;
  return (
    <div className="runtime-bar">
      <button
        className="open-releases"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
        title="Consulta le esecuzioni GitHub Actions di questo progetto"
      >
        <Icon name="remote" size={13} />
        Rilasci
      </button>
      {summaries.map((v) => {
        const old = !!v.error || !isFresh(v.received);
        return (
          <button
            key={v.host + v.container.name}
            disabled={!byHash.has(v.sha)}
            title={label(v) + ' · ' + v.sha + ' · ' + v.distance}
            onClick={() => jump(v.sha)}
          >
            <span className={'monitor-state ' + (old ? 'muted' : containerState(v.container).tone)}>
              <i />
              {v.label}
            </span>
            <code>{v.container.version ?? v.sha.slice(0, 7)}</code>
            <span>{v.distance}</span>
          </button>
        );
      })}
      {host && (
        <button
          className="runtime-time"
          title="Apri lo stato della macchina"
          onClick={() => props.openServer(host)}
        >
          <Icon name="server" size={12} />
          {host.toUpperCase()}
          {summaries.length > 0 && (
            <span>
              {instant(summaries[0].observedAt)}
              {summaries[0].error || !isFresh(summaries[0].received) ? ' · da aggiornare' : ''}
            </span>
          )}
        </button>
      )}
      {open && <ReleaseDialog {...props} onClose={() => setOpen(false)} />}
    </div>
  );
}

function outcome(r: ReleaseRun) {
  const key = r.conclusion ?? r.status;
  const labels: Record<string, string> = {
    success: 'Riuscito',
    skipped: 'Saltato',
    failure: 'Fallito',
    cancelled: 'Annullato',
    pending: 'In attesa',
    queued: 'In coda',
    in_progress: 'In corso',
    waiting: 'In attesa',
    timed_out: 'Scaduto',
    action_required: 'Azione richiesta',
  };
  return {
    label: Object.hasOwn(labels, key) ? labels[key] : key,
    tone:
      key === 'success'
        ? 'ok'
        : key === 'failure' || key === 'timed_out'
          ? 'bad'
          : r.status === 'completed'
            ? 'muted'
            : 'warn',
  };
}
function ReleaseDialog({
  slug,
  path,
  byHash,
  jump,
  versions,
  onClose,
}: VersionProps & { onClose: () => void }) {
  const source = releaseSource(slug);
  const snapshot = useSnapshot(source);
  const runs = snapshot.value ?? [];
  const [following, follow] = useState<number>();
  const { live, setLive } = useLive();
  const refresh = useCallback(
    (force = true) => source.read(() => window.repopeek.releaseRuns(path, slug), force),
    [source, path, slug],
  );
  useEffect(() => {
    if (foreground()) void refresh(false);
  }, [refresh]);
  const checkRun = useCallback(
    (id: number) =>
      source.read(
        async () => {
          const [updated] = await window.repopeek.releaseRuns(path, slug, id);
          if (updated?.id !== id) throw new Error('Esecuzione non disponibile.');
          return (source.get().value ?? []).map((r) => (r.id === id ? updated : r));
        },
        true,
        true,
      ),
    [source, path, slug],
  );
  const poll = useCallback(() => {
    if (following) void checkRun(following);
  }, [checkRun, following]);
  const current = runs.find((r) => r.id === following);
  usePoll(live && !!current && current.status !== 'completed', poll);
  const [notice, setNotice] = useState('');
  useEffect(() => {
    if (!live) return;
    const timer = setTimeout(() => {
      setLive(false);
      setNotice('Monitoraggio interrotto dopo 30 minuti. Puoi riprendere con Segui.');
    }, 30 * 60_000);
    return () => clearTimeout(timer);
  }, [live, following, setLive]);
  useEffect(() => {
    if (!live || snapshot.busy) return;
    if (snapshot.error || !current) {
      if (!current) setNotice('Esecuzione assente dall’elenco aggiornato. Monitoraggio interrotto.');
      setLive(false);
      return;
    }
    if (current.status !== 'completed') return;
    // A final observation is allowed only for a run the user explicitly followed.
    const host = projectTargets(slug)[0]?.host;
    if (!host || !foreground()) {
      setLive(false);
      return;
    }
    let active = true;
    monitor
      .configuredHosts()
      .then((ids) => {
        if (active && foreground() && ids?.includes(host)) void readHost(host, true);
      })
      .finally(() => {
        if (active) setLive(false);
      });
    const cancel = () => {
      active = false;
    };
    window.addEventListener('blur', cancel, { once: true });
    return () => {
      active = false;
      window.removeEventListener('blur', cancel);
    };
  }, [snapshot, live, current, setLive, slug]);
  return (
    <RemoteDialog title="Rilasci" subtitle={slug + ' · GitHub Actions'} onClose={onClose}>
      <div className="monitor-toolbar">
        <SampleTime snapshot={snapshot} />
        {live && (
          <button className="monitor-button" aria-pressed="true" onClick={() => setLive(false)}>
            <Icon name="pulse" />
            Interrompi · 5 s
          </button>
        )}
        <Reload
          busy={snapshot.busy}
          onClick={() => {
            setNotice('');
            void refresh();
          }}
        />
      </div>
      {notice && (
        <p className="monitor-error" role="status">
          {notice}
        </p>
      )}
      {snapshot.error && (
        <p role="alert" className="monitor-error">
          {snapshot.error}
        </p>
      )}
      <div className="monitor-scroll">
        <table className="monitor-table releases">
          <thead>
            <tr>
              <th>Esecuzione</th>
              <th>Riferimento</th>
              <th>Commit</th>
              <th>Esito workflow</th>
              <th>Aggiornato</th>
              <th>Azioni</th>
            </tr>
          </thead>
          <tbody>
            {runs.map((r) => {
              const state = outcome(r);
              const installed = versions.filter((v) => v.sha === r.headSha);
              return (
                <tr key={r.id}>
                  <td>#{r.id}</td>
                  <td title={r.headBranch ?? r.event}>
                    <code>{r.headBranch ?? r.event}</code>
                  </td>
                  <td>
                    <button
                      className="jump-run"
                      disabled={!byHash.has(r.headSha)}
                      title={byHash.has(r.headSha) ? 'Vai al commit' : 'SHA fuori dal grafo locale'}
                      onClick={() => {
                        onClose();
                        jump(r.headSha);
                      }}
                    >
                      {r.headSha.slice(0, 7)}
                    </button>
                    <RuntimeBadge versions={installed} />
                  </td>
                  <td>
                    <span className={'monitor-state ' + state.tone}>
                      <i />
                      {state.label}
                    </span>
                  </td>
                  <td>{instant(r.updatedAt)}</td>
                  <td>
                    {r.status !== 'completed' && (
                      <button
                        className="monitor-button"
                        aria-pressed={live && current === r}
                        onClick={() => {
                          const start = !live || following !== r.id;
                          setNotice('');
                          follow(r.id);
                          setLive(start);
                          if (start) void checkRun(r.id);
                        }}
                      >
                        {live && current === r ? 'Ferma' : 'Segui'}
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {!runs.length && (
          <p className="monitor-empty">
            {snapshot.busy
              ? 'Lettura da GitHub…'
              : snapshot.error
                ? 'Nessun dato salvato.'
                : 'Nessuna esecuzione del workflow di rilascio.'}
          </p>
        )}
      </div>
      <footer>
        Ultime 15 esecuzioni. L’esito riguarda il workflow. Le etichette Prod e Test indicano SHA osservati
        sui server.
      </footer>
    </RemoteDialog>
  );
}
