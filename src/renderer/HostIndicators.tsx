import { hosts, type Host } from '../shared/monitor';
import { hostIndicator } from '../shared/host-monitor';
import { instant } from './MonitorUI';
import { machines, useHostAccess, useSnapshot } from './remote-data';

type Props = { onOpen: (host: Host) => void };

function HostIndicator({ host, onOpen }: Props & { host: Host }) {
  const access = useHostAccess();
  const snapshot = useSnapshot(machines[host]);
  const { tone, label, details } = hostIndicator(access, host, snapshot);
  const name = host.toUpperCase();
  const lines = [
    name + ' · ' + (snapshot.busy ? 'Aggiornamento in corso…' : label),
    snapshot.value && 'Ultima lettura · ' + instant(snapshot.value.observedAt),
    ...details.slice(0, 4),
    details.length > 4 && 'Altre segnalazioni · ' + (details.length - 4),
  ].filter(Boolean);
  return (
    <button
      type="button"
      className={'host-indicator monitor-state ' + tone}
      data-host={host}
      aria-label={lines.join(' · ')}
      title={lines.join('\n')}
      aria-haspopup="dialog"
      aria-busy={!!snapshot.busy}
      onClick={() => onOpen(host)}
    >
      {snapshot.busy ? <span className="spinner" aria-hidden="true" /> : <i aria-hidden="true" />}
      <span>{name}</span>
    </button>
  );
}

export function HostIndicators({ onOpen }: Props) {
  return (
    <div className="host-indicators" role="group" aria-label="Stato server">
      {hosts.map((host) => (
        <HostIndicator host={host} key={host} onOpen={onOpen} />
      ))}
    </div>
  );
}
