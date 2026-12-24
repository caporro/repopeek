import { chromium, webkit, expect } from 'playwright/test';
import { native } from '../native.ts';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import assert from 'node:assert/strict';

export const check = expect.configure({ timeout: 30000 });
const base = 'http://repopeek.test';
const dir = process.env.RP_COVERAGE_DIR;
const dist = path.resolve(dir ?? '.', 'dist/renderer');
const commands = {
  rename_repository: ['rename', 'name'],
  remove_repository: ['remove'],
  get_diff: ['diff', 'key'],
  get_commit_diff: ['commitDiff', 'hash', 'key'],
  stage: ['stage', 'target'],
  unstage: ['unstage', 'target'],
  stage_all: ['stage'],
  unstage_all: ['unstage'],
  push_plan: ['pushPlan'],
  push: ['push', 'confirmed'],
  fetch: ['fetch'],
  pull: ['pull'],
  merge_head: ['mergeHead'],
  inventory: ['inventory'],
  outgoing: ['outgoing'],
  stash: ['stash', 'message', 'includeUntracked'],
  get_stashes: ['stashes'],
  restore_stash: ['restoreStash', 'hash'],
  switch_branch: ['switchBranch', 'branch'],
  checkout: ['checkout', 'request'],
  manage_worktree: ['manageWorktree', 'request'],
  worktree_removal_review: ['worktreeRemovalReview', 'tree'],
  preview_merge: ['previewMerge', 'source', 'target'],
  execute_merge: ['executeMerge', 'plan', 'strategy', 'allowConflict'],
  abort_merge: ['abortMerge', 'expected', 'head'],
  cleanup_merge: ['cleanupMerge', 'plan', 'head', 'tree', 'approval'],
};
const reads = {
  get_graph_index: ['getGraphIndex', 'allWorktrees'],
  graph_commit_details: ['graphCommitDetails', 'hashes'],
  get_history: ['getHistoryPage', 'cursor'],
  get_local_status: ['getLocalStatus'],
  commit: ['commitStaged', 'message'],
};

export async function fixture(t, id, setup = () => {}, engine = 'chromium') {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'rp-ui-')));
  const file = path.join(root, 'settings.json'),
    work = path.join(root, 'demo'),
    remote = path.join(root, 'remote.git');
  const git = (...args) =>
    execFileSync('/usr/bin/git', ['-C', work, ...args], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
  const write = (name, body) => fs.writeFileSync(path.join(work, name), body + '\n');
  const service = (...args) => native('service', file, ...args);
  const errors = [],
    pending = new Set(),
    calls = [],
    snapshots = [];
  const state = { work, remote, git, write, root, file, calls, service, choose: [work], mock: {} };
  let browser,
    finished = false;
  t.after(async () => {
    if (!finished && browser?.contexts()[0]?.pages()[0])
      t.diagnostic(
        (
          await browser
            .contexts()[0]
            .pages()[0]
            .locator('body')
            .innerText({ timeout: 2000 })
            .catch(() => '')
        ).slice(-600),
      );
    await browser?.close();
    await Promise.allSettled([...pending]);
    fs.rmSync(root, { recursive: true, force: true });
  });
  fs.mkdirSync(work);
  git('init', '-b', 'main');
  for (const [key, value] of Object.entries({
    'user.email': 'test@localhost',
    'user.name': 'Test',
    'commit.gpgsign': 'false',
    'core.hooksPath': '/dev/null',
  }))
    git('config', key, value);
  write('code.ts', 'export const value = 1;');
  git('add', '.');
  git('commit', '-m', 'Initial');
  git('init', '-b', 'release', '--bare', remote);
  git('remote', 'add', 'origin', remote);
  git('push', '-u', 'origin', 'main:release');
  await setup(state);
  const opened = new Map();
  async function invoke(cmd, a = {}) {
    calls.push(cmd);
    if (Object.hasOwn(state.mock, cmd)) return state.mock[cmd](a);
    switch (cmd) {
      case 'configured_hosts':
        return [];
      case 'refresh':
        return service('refresh');
      case 'open_worktree':
        assert.equal(a.root, work);
        assert.equal(path.dirname(a.path), root);
        // The headless driver is stateless. Mirror only worktrees it has verified
        // in a second profile so later calls can exercise the same checkout.
        const overview = await service('openWorktree', a.root, a.path);
        if (!opened.has(a.path) && a.path !== work) {
          const linked = path.join(root, 'linked-' + opened.size + '.json');
          await native('service', linked, 'add', [a.path]);
          opened.set(a.path, linked);
        }
        return overview;

      case 'add_repositories':
        return service('add', state.choose);
      case 'reorder_repositories':
        return service('reorder', a.paths);
      case 'save_preferences':
        return service('preferences', a.preferences);
    }
    const registered = state.choose.includes(a.path) || opened.has(a.path);
    assert.ok(registered && path.dirname(a.path) === root, cmd);
    if (cmd === 'manage_worktree') assert.ok(['remove', 'lock', 'unlock', 'prune'].includes(a.request.kind));
    if (cmd === 'checkout' && a.request.directory) assert.equal(path.dirname(a.request.directory), root);
    const direct = Object.hasOwn(reads, cmd);
    const mapping = direct ? reads : commands;
    assert.ok(Object.hasOwn(mapping, cmd), cmd);
    const [method, ...keys] = mapping[cmd];
    const params = keys.map((k) => a[k]);
    while (params.length && params.at(-1) === undefined) params.pop();
    const data = await (direct
      ? native(method, { path: a.path }, ...params)
      : native('service', opened.get(a.path) ?? file, method, a.path, ...params));
    if (state.slug && ['get_graph_index', 'inventory'].includes(cmd)) data.githubRepo = state.slug;
    return data;
  }
  browser = await { chromium, webkit }[engine].launch({ headless: true });
  const context = await browser.newContext({
    viewport: { width: 1440, height: 920 },
    serviceWorkers: 'block',
  });
  await context.route('**/*', (route) => {
    const url = new URL(route.request().url());
    const asset = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
    if (url.origin === base && /^(index\.html|assets\/[\w.-]+)$/.test(asset))
      return route.fulfill({ path: path.join(dist, asset) });
    errors.push('Unexpected request: ' + url.pathname);
    return route.abort();
  });
  const page = await context.newPage();
  page.setDefaultTimeout(30000);
  page.on('pageerror', (e) => {
    // As in the native smoke, Monaco can cancel a pending edit on disposal.
    if (e.name !== 'Canceled' || e.message !== 'Canceled') errors.push(e.message);
  });
  await page.exposeFunction('bridge', (cmd, a) => {
    const task = invoke(cmd, a);
    pending.add(task);
    task.then(
      () => pending.delete(task),
      (e) => {
        pending.delete(task);
        if (!state.expectedError?.(cmd, e)) errors.push(cmd + ' ' + e.message);
      },
    );
    return task;
  });
  await page.addInitScript(() => {
    let seq = 0;
    window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
    window.__TAURI_INTERNALS__ = {
      transformCallback: () => ++seq,
      unregisterCallback() {},
      invoke: (cmd, args) =>
        cmd === 'plugin:event|listen' || cmd === 'plugin:event|unlisten'
          ? Promise.resolve(++seq)
          : window.bridge(cmd, args),
    };
  });
  const button = (name, scope = page) => scope.getByRole('button', { name, exact: true });
  const capture = async () => {
    if (dir) snapshots.push(await page.evaluate(() => globalThis.__coverage__));
  };
  const finish = async () => {
    await capture();
    assert.deepEqual(errors, []);
    finished = true;
    snapshots.forEach((v, i) => {
      assert.ok(v);
      fs.writeFileSync(path.join(dir, `ui-${id}-${i}.json`), JSON.stringify(v));
    });
  };
  t.after(() => {
    if (errors.length) t.diagnostic(errors.join('\n'));
  });
  await page.goto(base);
  return Object.assign(state, {
    page,
    button,
    finish,
    capture,
    toolbar: page.getByRole('toolbar', { name: 'Operazioni Git' }),
  });
}
