import { ancestors, type GraphLookup } from './graph-view';

export const hosts = ['wn4', 'wn5'] as const;
export type Host = (typeof hosts)[number];
export interface Container {
  name: string;
  service: string;
  expected: 'running' | 'suspended' | null;
  state: string;
  health: string | null;
  image: string | null;
  digest: string | null;
  version: string | null;
  sourceSha: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  restarts: number | null;
  exitCode: number | null;
  cpuPercent: number | null;
  memoryUsedBytes: number | null;
  memoryLimitBytes: number | null;
  networkRxBytes: number | null;
  networkTxBytes: number | null;
  blockReadBytes: number | null;
  blockWriteBytes: number | null;
}
export interface HostStatus {
  schema: 1;
  host: Host;
  observedAt: string;
  cpuPercent: number | null;
  memoryUsedBytes: number | null;
  memoryTotalBytes: number | null;
  diskUsedBytes: number | null;
  diskTotalBytes: number | null;
  services: Container[];
}
export interface ReleaseRun {
  id: number;
  headSha: string;
  headBranch: string | null;
  status: string;
  conclusion: string | null;
  updatedAt: string;
  event: string;
}

export const snapshotLifetime = 5 * 60_000;
export const liveInterval = 5_000;
export function isFresh(at?: number, now = Date.now()) {
  return at !== undefined && at <= now && now - at < snapshotLifetime;
}
export interface Snapshot<T> {
  value?: T;
  received?: number;
  busy?: boolean;
  error?: string;
}

// Reads only local storage on construction. Expiration never starts a request.
// Subscribers share the same in-flight request, including a dialog reopened mid-read.
export class RemoteSource<T> {
  private snapshot: Snapshot<T> = {};
  private listeners = new Set<() => void>();
  private pending?: Promise<void>;
  private generation = 0;
  constructor(
    private key: string,
    private valid: (value: T) => boolean,
  ) {
    try {
      const saved = JSON.parse(localStorage.getItem(key) || 'null');
      if (Number.isFinite(saved?.received) && valid(saved.value))
        this.snapshot = {
          value: saved.value,
          received: saved.received,
          ...(saved.failed ? { error: 'L’ultima richiesta non è riuscita.' } : {}),
        };
    } catch {
      /* Corrupt or unavailable storage is a cache miss. */
    }
  }
  get = () => this.snapshot;
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };
  private update(next: Snapshot<T>) {
    this.snapshot = next;
    for (const fn of this.listeners) fn();
  }
  clear() {
    this.generation++;
    this.pending = undefined;
    try {
      localStorage.removeItem(this.key);
    } catch {
      /* In-memory only. */
    }
    this.update({});
  }
  read(load: () => Promise<T>, force = false, partial = false): Promise<void> {
    if (this.pending) return this.pending;
    if (!force && !this.snapshot.error && isFresh(this.snapshot.received)) return Promise.resolve();
    const generation = this.generation;
    this.pending = Promise.resolve()
      .then(load)
      .then((value) => {
        if (generation !== this.generation) return;
        if (!this.valid(value)) throw new Error('Dati remoti non validi.');
        const next = { value, received: partial ? this.snapshot.received : Date.now() };
        try {
          localStorage.setItem(this.key, JSON.stringify(next));
        } catch {
          /* In-memory only. */
        }
        this.update(next);
      })
      .catch((error) => {
        if (generation !== this.generation) return;
        const { value, received } = this.snapshot;
        if (received !== undefined) {
          // Persist only the failed state, never error contents or credentials.
          try {
            localStorage.setItem(this.key, JSON.stringify({ value, received, failed: true }));
          } catch {
            /* In-memory only. */
          }
        }
        this.update({
          value,
          received,
          busy: false,
          error: error instanceof Error ? error.message : String(error),
        });
      })
      .finally(() => {
        if (generation === this.generation) this.pending = undefined;
      });
    this.update({ ...this.snapshot, busy: true });
    return this.pending;
  }
}

const validSha = (hash: string) => typeof hash === 'string' && /^[a-f0-9]{40}$/.test(hash);
export function hostSource(host: Host) {
  return new RemoteSource<HostStatus>(
    'repopeek.host.1.' + host,
    (value) =>
      value?.schema === 1 &&
      value.host === host &&
      Number.isFinite(Date.parse(value.observedAt)) &&
      Array.isArray(value.services) &&
      value.services.every(
        (c) =>
          typeof c?.name === 'string' &&
          typeof c.service === 'string' &&
          typeof c.state === 'string' &&
          (!c.sourceSha || validSha(c.sourceSha)) &&
          [c.health, c.image, c.digest, c.version, c.startedAt, c.finishedAt].every(
            (s) => s == null || typeof s === 'string',
          ),
      ),
  );
}
export function runSource(slug: string) {
  return new RemoteSource<ReleaseRun[]>(
    'repopeek.runs.1.' + slug,
    (runs) =>
      Array.isArray(runs) &&
      runs.every(
        (r) =>
          validSha(r?.headSha) &&
          Number.isFinite(r.id) &&
          Number.isFinite(Date.parse(r.updatedAt)) &&
          typeof r.status === 'string' &&
          [r.headBranch, r.conclusion, r.event].every((s) => s == null || typeof s === 'string'),
      ),
  );
}

export function containerState(c: Container) {
  if (c.expected === 'suspended' && ['exited', 'created', 'missing', 'paused'].includes(c.state))
    return { tone: 'muted', label: 'Sospeso' };
  if (c.state === 'running') {
    if (c.expected === 'suspended') return { tone: 'warn', label: 'Attivo inatteso' };
    if (c.health === 'unhealthy') return { tone: 'bad', label: 'Unhealthy' };
    if (c.health === 'starting') return { tone: 'warn', label: 'In avvio' };
    return { tone: 'ok', label: c.health === 'healthy' ? 'Healthy' : 'Attivo' };
  }
  const names: Record<string, string> = {
    paused: 'In pausa',
    created: 'Creato',
    missing: 'Assente',
    exited: 'Fermo',
    restarting: 'Riavvio',
    dead: 'Errore',
    removing: 'Rimozione',
  };
  const failed = c.state === 'dead' || c.expected === 'running' || !!c.exitCode;
  return { tone: failed ? 'bad' : 'muted', label: Object.hasOwn(names, c.state) ? names[c.state] : c.state };
}

type Target = { host: Host; service: string; label: string };
const targets: Record<string, Target[]> = {
  'caporro/kinetios': [{ host: 'wn4', service: 'kinetios-api', label: 'Prod · Backend' }],
  'caporro/kinetios-ops': [{ host: 'wn4', service: 'kinetios-ops', label: 'Prod · Ops' }],
  'caporro/lume': [{ host: 'wn4', service: 'lume', label: 'Prod · Lume' }],
  'caporro/medicinemax': [{ host: 'wn4', service: 'medicinemax', label: 'Prod · MedicineMax' }],
  'caporro/loadmission': [{ host: 'wn5', service: 'loadmission', label: 'Prod · LoadMission' }],
  'caporro/service': [
    { host: 'wn4', service: 'worklume-prod', label: 'Prod · WorkLume' },
    { host: 'wn4', service: 'worklume-test', label: 'Test · WorkLume' },
    { host: 'wn4', service: 'worklume-dev', label: 'Dev · WorkLume' },
  ],
};
export function projectTargets(slug?: string): Target[] {
  return slug && Object.hasOwn(targets, slug) ? targets[slug] : [];
}

export function runningVersions(slug: string | undefined, snapshots: Record<Host, Snapshot<HostStatus>>) {
  return projectTargets(slug).flatMap((target) => {
    const { value, received, error } = snapshots[target.host];
    if (!value) return [];
    return value.services.flatMap((container) => {
      if (container.service !== target.service || container.state !== 'running' || !container.sourceSha)
        return [];
      return [
        { ...target, container, sha: container.sourceSha, observedAt: value.observedAt, received, error },
      ];
    });
  });
}

// Compare the full DAG. A newer deployment on a different branch isn't 'zero pending commits'.
export function releaseDistance(byHash: GraphLookup['byHash'], head: string | undefined, sha: string) {
  if (!head || !byHash.has(head) || !byHash.has(sha)) return 'SHA fuori grafo';
  if (head === sha) return 'HEAD';
  const ours = ancestors(byHash, [head]);
  if (!ours.has(sha)) return ancestors(byHash, [sha]).has(head) ? 'HEAD indietro' : 'Storie divergenti';
  return '+' + (ours.size - ancestors(byHash, [sha]).size) + ' commit';
}
