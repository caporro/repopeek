import {
  containerState,
  hosts,
  hostSource,
  isFresh,
  type Host,
  type HostStatus,
  type Snapshot,
} from './monitor';

interface HostAccess {
  configured?: Host[];
  error?: string;
}

interface MonitorAPI {
  configuredHosts(): Promise<Host[]>;
  hostStatus(host: Host, retryAccess: boolean): Promise<HostStatus>;
}

// One source per machine, shared by the graph, title bar, releases and inventory.
// Keychain metadata is kept in memory only. Tokens never pass through this store.
export class HostMonitor {
  readonly machines = { wn4: hostSource('wn4'), wn5: hostSource('wn5') };
  private access: HostAccess = {};
  private listeners = new Set<() => void>();
  private checking?: Promise<Host[] | undefined>;
  private checkedAt?: number;
  private attempted: Partial<Record<Host, number>> = {};
  constructor(private api: MonitorAPI) {}

  getAccess = () => this.access;
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };

  private update(access: HostAccess) {
    this.access = access;
    this.checkedAt = Date.now();
    for (const fn of this.listeners) fn();
  }

  configuredHosts() {
    if (this.checking) return this.checking;
    const request = Promise.resolve()
      .then(() => this.api.configuredHosts())
      .then((ids) => {
        if (this.checking !== request) return;
        const configured = hosts.filter((host) => ids.includes(host));
        for (const host of hosts) {
          const sample = this.machines[host].get();
          if (!configured.includes(host) && (sample.value || sample.busy || sample.error)) {
            this.machines[host].clear();
            delete this.attempted[host];
          }
        }
        this.update({ configured });
        return configured;
      })
      .catch((error) => {
        if (this.checking === request)
          this.update({ error: error instanceof Error ? error.message : String(error) });
        return undefined;
      })
      .finally(() => {
        if (this.checking === request) this.checking = undefined;
      });
    this.checking = request;
    return request;
  }

  tokenChanged(host: Host, enabled: boolean) {
    // Invalidate any check or sample begun before the credential changed.
    this.checking = undefined;
    this.machines[host].clear();
    delete this.attempted[host];
    const configured = hosts.filter((id) => (id === host ? enabled : this.access.configured?.includes(id)));
    this.update({ configured });
  }

  read(host: Host, mode: 'cached' | 'automatic' | 'manual' = 'cached') {
    if (!this.access.configured?.includes(host)) return Promise.resolve();
    return this.machines[host].read(() => {
      this.attempted[host] = Date.now();
      return this.api.hostStatus(host, mode === 'manual');
    }, mode !== 'cached');
  }

  async refresh(reason: 'startup' | 'manual' | 'focus') {
    const configured =
      reason === 'focus' && isFresh(this.checkedAt) ? this.access.configured : await this.configuredHosts();
    if (!configured) return;
    await Promise.all(
      configured.map((host) => {
        // Frequent app switches must not hammer an offline host either.
        if (
          reason === 'focus' &&
          (isFresh(this.machines[host].get().received) || isFresh(this.attempted[host]))
        )
          return;
        return this.read(host, reason === 'manual' ? 'manual' : 'automatic');
      }),
    );
  }
}

export const resourceWarning = 90;

export function hostIndicator(
  access: HostAccess,
  host: Host,
  sample: Snapshot<HostStatus>,
  now = Date.now(),
) {
  if (access.error) return { tone: 'warn', label: 'Accesso non verificato', details: [access.error] };
  if (!access.configured) return { tone: 'muted', label: 'Verifica accesso…', details: [] };
  if (!access.configured.includes(host)) return { tone: 'muted', label: 'Da configurare', details: [] };
  if (sample.error) return { tone: 'bad', label: 'Lettura non riuscita', details: [sample.error] };
  const status = sample.value;
  if (!status) return { tone: 'muted', label: 'In attesa di dati', details: [] };
  const details: string[] = [];
  if (!isFresh(sample.received, now)) details.push('Dati da aggiornare');
  const percent = (used: number | null, total: number | null) =>
    used != null && total && total > 0 ? (100 * used) / total : null;
  const resources = {
    CPU: status.cpuPercent,
    RAM: percent(status.memoryUsedBytes, status.memoryTotalBytes),
    Disco: percent(status.diskUsedBytes, status.diskTotalBytes),
  };
  for (const [name, value] of Object.entries(resources)) {
    if (value != null && value >= resourceWarning) details.push(name + ' al ' + Math.round(value) + '%');
  }
  for (const service of status.services) {
    const state = containerState(service);
    if (state.tone === 'warn' || state.tone === 'bad') details.push(service.name + ' · ' + state.label);
  }
  return details.length
    ? { tone: 'warn', label: 'Da verificare', details }
    : { tone: 'ok', label: 'Aggiornato', details };
}
