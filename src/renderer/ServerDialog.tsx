import { useCallback, useEffect, useRef, useState } from 'react';
import { hosts, containerState, type Container, type Host, type HostStatus } from '../shared/monitor';
import { resourceWarning } from '../shared/host-monitor';
import { monitor, useHostAccess, machines, useSnapshot, useLive, usePoll, foreground } from './remote-data';
import { RemoteDialog, SampleTime, Reload, instant } from './MonitorUI';
import { Icon } from './ui';

function bytes(n: number | null) {
  if (n == null || !Number.isFinite(n)) return '—';
  const power = Math.max(0, Math.min(4, Math.floor(Math.log2(n || 1) / 10)));
  return (
    (n / 1024 ** power).toLocaleString('it-IT', { maximumFractionDigits: 1 }) +
    ' ' +
    ['B', 'KiB', 'MiB', 'GiB', 'TiB'][power]
  );
}
function percent(n: number | null) {
  return n == null || !Number.isFinite(n)
    ? '—'
    : n.toLocaleString('it-IT', { maximumFractionDigits: 1 }) + '%';
}
function uptime(started: string | null, at: string) {
  if (!started) return '—';
  const s = Math.floor((Date.parse(at) - Date.parse(started)) / 1000);
  if (!Number.isFinite(s) || s < 0) return '—';
  if (s < 60) return s + ' s';
  if (s < 3600) return Math.floor(s / 60) + ' min';
  if (s < 86400) return Math.floor(s / 3600) + ' h ' + (Math.floor(s / 60) % 60) + ' m';
  return Math.floor(s / 86400) + ' g ' + (Math.floor(s / 3600) % 24) + ' h';
}
function Meter({ label, value, total }: { label: string; value: number | null; total?: number | null }) {
  const ratio = total === undefined ? value : total && value != null ? (100 * value) / total : null;
  return (
    <div className="machine-meter">
      <strong>{label}</strong>
      <span>{total === undefined ? percent(value) : bytes(value) + ' / ' + bytes(total)}</span>
      <div>
        <i
          className={ratio != null && ratio >= resourceWarning ? 'warn' : ''}
          style={{ width: Math.min(100, Math.max(0, ratio ?? 0)) + '%' }}
        />
      </div>
    </div>
  );
}

function ServiceRow({ c, at }: { c: Container; at: string }) {
  const [expanded, setExpanded] = useState(false);
  const state = containerState(c);
  const active = c.state === 'running';
  return (
    <>
      <tr className="service-row" onClick={() => setExpanded(!expanded)}>
        <td>
          <button aria-expanded={expanded} title={c.name}>
            <Icon name={expanded ? 'up' : 'down'} size={13} />
            <span>{c.name}</span>
          </button>
        </td>
        <td>
          <span className={'monitor-state ' + state.tone}>
            <i />
            {state.label}
          </span>
        </td>
        <td title={c.image ?? undefined}>
          <code>{c.version || c.digest?.slice(7, 19) || '—'}</code>
        </td>
        <td>{active ? percent(c.cpuPercent) : '—'}</td>
        <td>{active ? bytes(c.memoryUsedBytes) : '—'}</td>
        <td>{active ? uptime(c.startedAt, at) : c.exitCode != null ? 'Exit ' + c.exitCode : '—'}</td>
      </tr>
      {expanded && (
        <tr>
          <td className="container-details" colSpan={6}>
            <dl>
              <div>
                <dt>Servizio</dt>
                <dd>{c.service}</dd>
              </div>
              <div>
                <dt>Stato Docker</dt>
                <dd>
                  {c.state}
                  {c.health ? ' · ' + c.health : ''}
                </dd>
              </div>
              <div>
                <dt>Stato previsto</dt>
                <dd>
                  {c.expected === 'suspended'
                    ? 'Sospeso'
                    : c.expected === 'running'
                      ? 'Attivo'
                      : 'Non definito'}
                </dd>
              </div>
              <div>
                <dt>Riavvii</dt>
                <dd>{c.restarts ?? '—'}</dd>
              </div>
              <div>
                <dt>Avvio</dt>
                <dd>{instant(c.startedAt)}</dd>
              </div>
              <div>
                <dt>Arresto</dt>
                <dd>{instant(c.finishedAt)}</dd>
              </div>
              <div>
                <dt>Codice di uscita</dt>
                <dd>{c.exitCode ?? '—'}</dd>
              </div>
              <div>
                <dt>Limite RAM</dt>
                <dd>{bytes(c.memoryLimitBytes)}</dd>
              </div>
              <div>
                <dt>Rete ricevuta / inviata</dt>
                <dd>
                  {bytes(c.networkRxBytes)} / {bytes(c.networkTxBytes)}
                </dd>
              </div>
              <div>
                <dt>Disco letto / scritto</dt>
                <dd>
                  {bytes(c.blockReadBytes)} / {bytes(c.blockWriteBytes)}
                </dd>
              </div>
              <div className="wide">
                <dt>Immagine</dt>
                <dd>{c.image ?? '—'}</dd>
              </div>
              <div className="wide">
                <dt>Digest</dt>
                <dd>{c.digest ?? '—'}</dd>
              </div>
              <div className="wide">
                <dt>Commit</dt>
                <dd>{c.sourceSha ?? '—'}</dd>
              </div>
            </dl>
          </td>
        </tr>
      )}
    </>
  );
}

function Inventory({ status }: { status: HostStatus }) {
  const [filter, setFilter] = useState('all');
  const [order, setOrder] = useState<'name' | 'cpuPercent' | 'memoryUsedBytes'>('name');
  const [query, setQuery] = useState('');
  const list = status.services;
  const running = list.filter((c) => c.state === 'running').length;
  const missing = list.filter((c) => c.state === 'missing').length;
  const filtered = list
    .filter(
      (c) =>
        filter === 'all' ||
        (filter === 'running'
          ? c.state === 'running'
          : filter === 'missing'
            ? c.state === 'missing'
            : c.state !== 'running' && c.state !== 'missing'),
    )
    .filter((c) => (c.name + ' ' + c.service).toLowerCase().includes(query.trim().toLowerCase()))
    .sort(
      (a, b) => (order === 'name' ? 0 : (b[order] ?? -1) - (a[order] ?? -1)) || a.name.localeCompare(b.name),
    );
  return (
    <>
      <section className="machine-meters" aria-label="Risorse macchina">
        <Meter label="CPU" value={status.cpuPercent} />
        <Meter label="RAM" value={status.memoryUsedBytes} total={status.memoryTotalBytes} />
        <Meter label="Disco" value={status.diskUsedBytes} total={status.diskTotalBytes} />
      </section>
      <div className="inventory-controls">
        <strong>Docker</strong>
        {(
          [
            ['all', 'Tutti', list.length],
            ['running', 'Attivi', running],
            ['stopped', 'Fermi', list.length - running - missing],
            ['missing', 'Assenti', missing],
          ] as const
        ).map(([id, label, total]) => (
          <button key={id} aria-pressed={filter === id} onClick={() => setFilter(id)}>
            {label} <b>{total}</b>
          </button>
        ))}
        <input
          type="search"
          aria-label="Filtra container"
          placeholder="Cerca container"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      </div>
      <div className="monitor-scroll">
        <table className="monitor-table containers">
          <thead>
            <tr>
              <th aria-sort={order === 'name' ? 'ascending' : 'none'}>
                <button onClick={() => setOrder('name')}>Container {order === 'name' ? '↑' : ''}</button>
              </th>
              <th>Stato</th>
              <th>Versione / digest</th>
              <th aria-sort={order === 'cpuPercent' ? 'descending' : 'none'}>
                <button onClick={() => setOrder('cpuPercent')}>
                  CPU {order === 'cpuPercent' ? '↓' : ''}
                </button>
              </th>
              <th aria-sort={order === 'memoryUsedBytes' ? 'descending' : 'none'}>
                <button onClick={() => setOrder('memoryUsedBytes')}>
                  RAM {order === 'memoryUsedBytes' ? '↓' : ''}
                </button>
              </th>
              <th>Uptime / exit</th>
            </tr>
          </thead>
          <tbody>
            {filtered.map((c) => (
              <ServiceRow key={c.name} c={c} at={status.observedAt} />
            ))}
          </tbody>
        </table>
        {!filtered.length && <p className="monitor-empty">Nessun risultato.</p>}
      </div>
    </>
  );
}

function TokenForm({
  host,
  configured,
  onChange,
  onCancel,
}: {
  host: Host;
  configured: boolean;
  onChange: (enabled: boolean, visible: boolean) => void;
  onCancel: () => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [removing, setRemoving] = useState(false);
  async function save(remove: boolean) {
    if (busy) return;
    if (remove && !removing) {
      setRemoving(true);
      return;
    }
    const field = input.current!;
    setBusy(true);
    setError('');
    try {
      if (remove) await window.repopeek.removeStatusToken(host);
      else await window.repopeek.saveStatusToken(host, field.value.trim());
      field.value = '';
      monitor.tokenChanged(host, !remove);
      onChange(!remove, field.isConnected);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <form
      className="token-form"
      onSubmit={(e) => {
        e.preventDefault();
        void save(false);
      }}
    >
      <Icon name="lock" size={23} />
      <h3>{configured ? 'Gestisci accesso' : 'Collega ' + host.toUpperCase()}</h3>
      <p>
        Usa il token di sola lettura di {host}.kinetios.com. RepoPeek lo conserva nel Portachiavi del Mac.
      </p>
      <label>
        STATUS_TOKEN
        <input
          aria-label="STATUS_TOKEN"
          ref={input}
          type="password"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          required
          maxLength={128}
          minLength={43}
          disabled={busy}
          onChange={() => setRemoving(false)}
          placeholder={configured ? 'Nuovo token' : 'Token di sola lettura'}
        />
      </label>
      {error && <p role="alert">{error}</p>}
      <div>
        {configured && (
          <button type="button" className="forget-token" disabled={busy} onClick={() => void save(true)}>
            {removing ? 'Conferma rimozione' : 'Rimuovi accesso'}
          </button>
        )}
        {configured && (
          <button type="button" className="monitor-button" disabled={busy} onClick={onCancel}>
            Annulla
          </button>
        )}
        <button className="primary-button" disabled={busy}>
          Salva e aggiorna
        </button>
      </div>
    </form>
  );
}

function HostView({ host, configured }: { host: Host; configured: boolean }) {
  const [editing, setEditing] = useState(false);
  const source = machines[host];
  const snapshot = useSnapshot(source);
  const { live, setLive } = useLive();
  const refresh = useCallback(() => void monitor.read(host, 'automatic'), [host]);
  useEffect(() => {
    // This component mounts only on deliberate panel opening or host selection.
    if (configured && foreground()) void monitor.read(host);
  }, [host, configured]);
  useEffect(() => {
    if (snapshot.error && !snapshot.busy) setLive(false);
  }, [snapshot.error, snapshot.busy]);
  usePoll(live, refresh);
  if (!configured || editing)
    return (
      <TokenForm
        host={host}
        configured={configured}
        onCancel={() => setEditing(false)}
        onChange={(enabled, visible) => {
          setEditing(false);
          if (enabled && visible && foreground()) refresh();
        }}
      />
    );
  return (
    <>
      <div className="monitor-toolbar">
        <SampleTime snapshot={snapshot} observed={snapshot.value?.observedAt} />
        <button
          className="monitor-button"
          onClick={() => {
            setLive(false);
            setEditing(true);
          }}
          disabled={snapshot.busy}
        >
          <Icon name="lock" size={13} />
          Accesso
        </button>
        <button
          className="monitor-button"
          aria-pressed={live}
          onClick={() => {
            setLive(!live);
            if (!live) refresh();
          }}
          title="Aggiorna ogni 5 secondi finché il pannello resta in primo piano"
        >
          <Icon name="pulse" />
          Live · 5 s
        </button>
        <Reload onClick={() => void monitor.read(host, 'manual')} busy={snapshot.busy} />
      </div>
      {snapshot.error && (
        <p role="alert" className="monitor-error">
          {snapshot.error}
        </p>
      )}
      {snapshot.value ? (
        <Inventory status={snapshot.value} />
      ) : (
        <p className="monitor-empty">
          {snapshot.busy ? 'Raccolta dello stato Docker…' : 'Nessun campione disponibile.'}
        </p>
      )}
      <footer>Le metriche sono riferite all’ultima lettura. Seleziona un container per i dettagli.</footer>
    </>
  );
}

export function ServerDialog({ onClose, initial }: { onClose: () => void; initial?: Host }) {
  const { configured, error } = useHostAccess();
  const [selection, setHost] = useState(initial ?? configured?.[0]);
  const host = selection ?? configured?.[0] ?? 'wn4';
  useEffect(() => {
    void monitor.configuredHosts();
  }, []);
  return (
    <RemoteDialog title="Server" subtitle="Macchine e container Docker" onClose={onClose}>
      {error && (
        <p className="monitor-error" role="alert">
          {error}
        </p>
      )}
      {configured ? (
        <>
          <nav className="machine-switch" aria-label="Macchina">
            {hosts.map((id) => (
              <button key={id} aria-pressed={id === host} onClick={() => setHost(id)}>
                <Icon name="server" />
                <strong>{id.toUpperCase()}</strong>
                {configured.includes(id) ? id + '.kinetios.com' : 'Da configurare'}
              </button>
            ))}
          </nav>
          <HostView key={host} host={host} configured={configured.includes(host)} />
        </>
      ) : (
        !error && <p className="monitor-empty">Verifica accessi locali…</p>
      )}
    </RemoteDialog>
  );
}
