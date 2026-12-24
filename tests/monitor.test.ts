import { test } from 'node:test';
import { HostMonitor, hostIndicator } from '../src/shared/host-monitor';
import assert from 'node:assert/strict';
import {
  type Container,
  type HostStatus,
  type Host,
  RemoteSource,
  hostSource,
  runSource,
  containerState,
  isFresh,
  projectTargets,
  releaseDistance,
  runningVersions,
  snapshotLifetime,
} from '../src/shared/monitor';

const sha = 'a'.repeat(40);
const example: Container = {
  name: 'kinetios-api',
  service: 'kinetios-api',
  state: 'running',
  expected: 'running',
  health: 'healthy',
  sourceSha: sha,
  image: null,
  digest: null,
  version: 'v1.0.0',
  startedAt: null,
  finishedAt: null,
  restarts: 0,
  exitCode: null,
  cpuPercent: 0,
  memoryUsedBytes: 10,
  memoryLimitBytes: null,
  networkTxBytes: null,
  networkRxBytes: null,
  blockReadBytes: null,
  blockWriteBytes: null,
};
const host: HostStatus = {
  schema: 1,
  host: 'wn4',
  observedAt: '2026-12-11T00:00:00Z',
  cpuPercent: 12,
  memoryUsedBytes: 100,
  memoryTotalBytes: 200,
  diskUsedBytes: 0,
  diskTotalBytes: 200,
  services: [example],
};
const data = new Map<string, string>();
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: {
    getItem: (k: string) => data.get(k),
    setItem: (k: string, v: string) => data.set(k, v),
    removeItem: (k: string) => data.delete(k),
  },
});

test('TTL is checked on demand and a clock change alone never calls the source', async (t) => {
  const now = 1500000000;
  t.mock.timers.enable({ apis: ['Date', 'setInterval', 'setTimeout'], now });
  assert.equal(isFresh(now + 1), false);
  let calls = 0;
  const load = async () => {
    calls++;
    return host;
  };
  const source = hostSource('wn4');
  assert.equal(calls, 0);
  await Promise.all([source.read(load), source.read(load), source.read(load, true)]);
  assert.equal(calls, 1);
  const reopened = hostSource('wn4');
  assert.deepEqual(reopened.get(), { received: now, value: host });
  t.mock.timers.tick(snapshotLifetime - 1);
  await reopened.read(load);
  assert.equal(calls, 1);
  t.mock.timers.tick(1);
  assert.equal(isFresh(reopened.get().received), false);
  t.mock.timers.tick(12 * 60 * 60 * 1000);
  assert.equal(calls, 1);
  await reopened.read(load);
  assert.equal(calls, 2);
  await reopened.read(load, true);
  assert.equal(calls, 3);
  assert.equal(hostSource('wn5').get().value, undefined);
  reopened.clear();
});
test('failed or cross-host requests keep the last valid observation; no automatic retry', async () => {
  const source = hostSource('wn4');
  await source.read(async () => host);
  const at = source.get().received;
  await source.read(async () => ({ ...host, host: 'wn5' }), true);
  assert.match(source.get().error!, /non validi/);
  await source.read(async () => {
    throw new Error('offline');
  });
  assert.equal(source.get().received, at);
  assert.equal(source.get().error, 'offline');
  assert.equal(source.get().value, host);
  const reopened = hostSource('wn4');
  assert.deepEqual(reopened.get().value, host);
  assert.equal(reopened.get().received, at);
  assert.ok(reopened.get().error);
  const retry = reopened.read(async () => host);
  assert.ok(reopened.get().error);
  await retry;
  assert.equal(reopened.get().error, undefined);
  source.clear();
});
test('removing a token clears the cache and invalidates any late read', async () => {
  const source = hostSource('wn4');
  let done!: (host: HostStatus) => void;
  const read = source.read(
    () =>
      new Promise((res) => {
        done = res;
      }),
  );
  await Promise.resolve();
  assert.equal(source.get().busy, true);
  source.clear();
  done(host);
  await read;
  assert.deepEqual(source.get(), {});
  assert.deepEqual(hostSource('wn4').get(), {});
});
test('corrupt persisted sources are ignored and storage failure does not break an observation', async () => {
  data.set('repopeek.host.1.wn4', '{');
  data.set('repopeek.runs.1.test', JSON.stringify({ received: 1, value: [{}] }));
  assert.deepEqual(hostSource('wn4').get(), {});
  assert.deepEqual(runSource('test').get(), {});
  const source = new RemoteSource('test', () => true);
  const original = globalThis.localStorage.setItem;
  globalThis.localStorage.setItem = () => {
    throw new Error('Quota');
  };
  try {
    await source.read(async () => host);
    assert.equal(source.get().value, host);
  } finally {
    globalThis.localStorage.setItem = original;
  }
});
test('show stopped, unhealthy, deliberately paused, missing and unmanaged containers separately', () => {
  assert.equal(containerState(example).tone, 'ok');
  assert.equal(containerState({ ...example, health: 'unhealthy' }).tone, 'bad');
  assert.equal(containerState({ ...example, state: 'exited', expected: 'suspended' }).tone, 'muted');
  assert.equal(containerState({ ...example, state: 'exited', expected: null, exitCode: 1 }).tone, 'bad');
  assert.equal(containerState({ ...example, state: 'missing' }).label, 'Assente');
  assert.equal(containerState({ ...example, state: 'exited' }).tone, 'bad');
  assert.equal(containerState({ ...example, expected: 'suspended' }).tone, 'warn');
});
test('match a running deployment by machine, service and full SHA, independently of CI or local tags', () => {
  const snapshots = { wn4: { value: host }, wn5: {} };
  assert.equal(runningVersions('caporro/kinetios', snapshots)[0].sha, sha);
  assert.deepEqual(projectTargets('constructor'), []);
  assert.deepEqual(runningVersions('other/kinetios', snapshots), []);
  assert.deepEqual(runningVersions('caporro/kinetios-ops', snapshots), []);
  for (const item of [
    { ...example, state: 'exited' },
    { ...example, sourceSha: null },
  ]) {
    assert.deepEqual(
      runningVersions('caporro/kinetios', { wn4: { value: { ...host, services: [item] } }, wn5: {} }),
      [],
    );
  }
  const both = ['worklume-test', 'worklume-prod'].map((service) => ({ ...example, name: service, service }));
  const labels = runningVersions('caporro/service', {
    wn4: { value: { ...host, services: both } },
    wn5: {},
  }).map((v) => v.label);
  assert.deepEqual(labels, ['Prod · WorkLume', 'Test · WorkLume']);
});
test('counts unique commits across merges and distinguishes divergent or unavailable history', () => {
  const commit = (hash: string, ...parents: string[]) => ({
    hash,
    parents,
    subject: '',
    author: '',
    authoredAt: '',
    branches: [],
    remoteBranches: [],
    tags: [],
  });
  const graph = new Map(
    [commit('A'), commit('B', 'A'), commit('C', 'A'), commit('D', 'B', 'C'), commit('E', 'D')].map((c) => [
      c.hash,
      c,
    ]),
  );
  assert.equal(releaseDistance(graph, 'E', 'A'), '+4 commit');
  assert.equal(releaseDistance(graph, 'D', 'D'), 'HEAD');
  assert.equal(releaseDistance(graph, 'B', 'C'), 'Storie divergenti');
  assert.equal(releaseDistance(graph, 'C', 'E'), 'HEAD indietro');
  assert.equal(releaseDistance(graph, 'E', 'F'), 'SHA fuori grafo');
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

test('startup and manual refresh force configured machines; refocus checks each cache at five minutes', async (t) => {
  data.clear();
  t.mock.timers.enable({ apis: ['Date'], now: 1500000000 });
  const calls: Host[] = [];
  let checks = 0;
  const api = {
    configuredHosts: async (): Promise<Host[]> => {
      checks++;
      return ['wn4', 'wn5'];
    },
    hostStatus: async (id: Host) => {
      calls.push(id);
      return { ...host, host: id };
    },
  };
  await hostSource('wn4').read(async () => host);
  const monitor = new HostMonitor(api);
  await Promise.all([monitor.refresh('startup'), monitor.refresh('focus'), monitor.refresh('startup')]);
  assert.deepEqual(calls, ['wn4', 'wn5']);
  assert.equal(checks, 1);
  t.mock.timers.tick(snapshotLifetime - 1);
  await monitor.refresh('focus');
  assert.equal(checks, 1);
  assert.equal(calls.length, 2);
  await monitor.read('wn5', 'manual');
  t.mock.timers.tick(1);
  await monitor.refresh('focus');
  assert.deepEqual(calls, ['wn4', 'wn5', 'wn5', 'wn4']);
  await monitor.refresh('manual');
  assert.deepEqual(calls.slice(4), ['wn4', 'wn5']);
  t.mock.timers.tick(12 * 60 * 60 * 1000);
  assert.equal(calls.length, 6);
});

test('both reads start together, a slow machine is shared, failures have a focus cooldown', async (t) => {
  data.clear();
  t.mock.timers.enable({ apis: ['Date'], now: 1500000000 });
  const slow = deferred<HostStatus>();
  const calls: Host[] = [];
  const monitor = new HostMonitor({
    configuredHosts: async () => ['wn4', 'wn5'],
    hostStatus: async (id) => {
      calls.push(id);
      if (id === 'wn4') return slow.promise;
      throw new Error('offline');
    },
  });
  const pending = monitor.refresh('startup');
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(calls, ['wn4', 'wn5']);
  assert(monitor.machines.wn4.get().busy);
  assert.equal(monitor.machines.wn5.get().error, 'offline');
  const manual = monitor.refresh('manual');
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(calls, ['wn4', 'wn5', 'wn5']);
  slow.resolve(host);
  await Promise.all([pending, manual]);
  await monitor.refresh('focus');
  assert.equal(calls.length, 3);
  assert.equal(monitor.machines.wn4.get().value, host);
  t.mock.timers.tick(snapshotLifetime);
  await monitor.refresh('focus');
  assert.deepEqual(calls.slice(3), ['wn4', 'wn5']);
});

test('unconfigured or removed hosts never get a read from stale configuration', async () => {
  data.clear();
  const lookup = deferred<Host[]>();
  let calls = 0;
  const monitor = new HostMonitor({
    configuredHosts: () => lookup.promise,
    hostStatus: async () => {
      calls++;
      return host;
    },
  });
  const startup = monitor.refresh('startup');
  monitor.tokenChanged('wn4', false);
  lookup.resolve(['wn4']);
  await startup;
  await monitor.read('wn4', 'manual');
  assert.equal(calls, 0);
  assert.deepEqual(monitor.getAccess().configured, []);
  monitor.tokenChanged('wn4', true);
  await monitor.read('wn4', 'manual');
  assert.equal(calls, 1);
  monitor.tokenChanged('wn4', false);
  assert.deepEqual(monitor.machines.wn4.get(), {});
  assert.equal(hostSource('wn4').get().value, undefined);
});

test('Keychain error stays local to the indicators; manual refresh recovers and updates access', async () => {
  data.clear();
  let locked = true;
  const calls: Host[] = [];
  const monitor = new HostMonitor({
    configuredHosts: async () => {
      if (locked) throw Error('Portachiavi');
      return ['wn4'];
    },
    hostStatus: async (id) => {
      calls.push(id);
      return host;
    },
  });
  await monitor.refresh('startup');
  assert.equal(calls.length, 0);
  assert.equal(hostIndicator(monitor.getAccess(), 'wn4', {}).tone, 'warn');
  locked = false;
  await monitor.refresh('manual');
  assert.deepEqual(calls, ['wn4']);
  assert.equal(hostIndicator(monitor.getAccess(), 'wn5', {}).tone, 'muted');
  assert.equal(hostIndicator(monitor.getAccess(), 'wn4', monitor.machines.wn4.get()).tone, 'ok');
});

test('only an explicit refresh can retry a denied Keychain read', async (t) => {
  data.clear();
  t.mock.timers.enable({ apis: ['Date'], now: 1500000000 });
  const retries: boolean[] = [];
  const monitor = new HostMonitor({
    configuredHosts: async () => ['wn4'],
    hostStatus: async (_, retryAccess) => {
      retries.push(retryAccess);
      if (!retryAccess) throw Error('Portachiavi');
      return host;
    },
  });
  await monitor.refresh('startup');
  t.mock.timers.tick(snapshotLifetime);
  await monitor.refresh('focus');
  await monitor.read('wn4');
  await monitor.read('wn4', 'automatic');
  await monitor.refresh('manual');
  await monitor.read('wn4', 'manual');
  assert.deepEqual(retries, [false, false, false, false, true, true]);
  assert.equal(monitor.machines.wn4.get().value, host);
});

test('header separates stale, failed and anomalous readings from expected suspension', () => {
  const now = 1500000000;
  const indicator = (value: HostStatus, received = now, error?: string) =>
    hostIndicator({ configured: ['wn4'] }, 'wn4', { value, received, error }, now);
  assert.equal(indicator(host).tone, 'ok');
  assert.equal(indicator(host, now - snapshotLifetime).tone, 'warn');
  assert.equal(indicator(host, now, 'Offline').tone, 'bad');
  const paused: Container = { ...example, expected: 'suspended', state: 'exited' };
  assert.equal(indicator({ ...host, services: [paused] }).tone, 'ok');
  const result = indicator({
    ...host,
    cpuPercent: 90,
    memoryUsedBytes: 182,
    diskUsedBytes: 194,
    services: [paused, { ...example, state: 'missing' }],
  });
  assert.equal(result.tone, 'warn');
  assert.deepEqual(result.details, ['CPU al 90%', 'RAM al 91%', 'Disco al 97%', 'kinetios-api · Assente']);
});

test('a partial run update does not renew the full list and invalid dates cannot overwrite it', async (t) => {
  data.clear();
  t.after(() => data.clear());
  t.mock.timers.enable({ apis: ['Date'], now: 100000 });
  const valid = {
    id: 7,
    headSha: sha,
    headBranch: null,
    status: 'in_progress',
    conclusion: null,
    event: 'push',
    updatedAt: '2026-03-29T01:15:00+01:00',
  };
  const runs = runSource('fixture/releases');
  await runs.read(async () => [valid]);
  t.mock.timers.tick(snapshotLifetime);
  const partial = { ...valid, status: 'completed' };
  await runs.read(async () => [partial], true, true);
  assert.equal(runs.get().received, 100000);
  assert.equal(isFresh(runs.get().received), false);
  assert.deepEqual(runSource('fixture/releases').get().value, [partial]);
  for (const malformed of [{ updatedAt: 'not-a-date' }, { headSha: 'bad' }, { id: NaN }]) {
    await runs.read(async () => [{ ...valid, ...malformed }], true);
    assert.match(runs.get().error!, /non validi/);
    assert.deepEqual(runSource('fixture/releases').get().value, [partial]);
  }
  await runs.read(async () => []);
  assert.deepEqual(runs.get(), { value: [], received: 100000 + snapshotLifetime });
});

test('host subscriptions stop after disposal and revocation affects only that host', async (t) => {
  data.clear();
  t.after(() => data.clear());
  const monitor = new HostMonitor({
    configuredHosts: async () => ['wn4', 'wn5'],
    hostStatus: async (id) => ({ ...host, host: id }),
  });
  let events = 0;
  const stop = monitor.subscribe(() => events++);
  await monitor.refresh('startup');
  assert.equal(events, 1);
  stop();
  monitor.tokenChanged('wn4', false);
  assert.deepEqual(monitor.getAccess().configured, ['wn5']);
  assert.equal(monitor.machines.wn5.get().value?.host, 'wn5');
  assert.equal(monitor.machines.wn4.get().value, undefined);
  monitor.tokenChanged('wn5', false);
  monitor.tokenChanged('wn4', true);
  assert.deepEqual(monitor.getAccess().configured, ['wn4']);
  assert.equal(events, 1);
});

test('a removed host ignores a pending failure and a new credential can get a fresh sample', async (t) => {
  data.clear();
  t.after(() => data.clear());
  const gate = deferred<void>();
  let loads = 0;
  const monitor = new HostMonitor({
    configuredHosts: async () => ['wn4'],
    hostStatus: async () => {
      if (++loads === 1) {
        await gate.promise;
        throw Error('obsolete-denial');
      }
      return host;
    },
  });
  await monitor.configuredHosts();
  const old = monitor.read('wn4', 'manual');
  await Promise.resolve();
  monitor.tokenChanged('wn4', true);
  await monitor.read('wn4', 'manual');
  gate.resolve();
  await old;
  assert.equal(loads, 2);
  assert.equal(monitor.machines.wn4.get().value, host);
  assert.equal(monitor.machines.wn4.get().error, undefined);
  assert.ok(!JSON.stringify([...data]).includes('obsolete-denial'));
  const snapshot = hostSource('wn4');
  let changes = 0;
  const stop = snapshot.subscribe(() => changes++);
  snapshot.clear();
  stop();
  snapshot.clear();
  assert.equal(changes, 1);
});

test('rechecking configuration clears a removed source while startup health remains a warning', async (t) => {
  data.clear();
  t.after(() => data.clear());
  let active: Host[] = ['wn4'];
  const monitor = new HostMonitor({ configuredHosts: async () => active, hostStatus: async () => host });
  await monitor.refresh('startup');
  active = [];
  await monitor.configuredHosts();
  assert.deepEqual(monitor.machines.wn4.get(), {});
  assert.equal(hostSource('wn4').get().value, undefined);
  assert.deepEqual(containerState({ ...example, health: 'starting' }), { tone: 'warn', label: 'In avvio' });
  assert.equal(containerState({ ...example, state: 'unknown', expected: null, exitCode: 0 }).tone, 'muted');
});
