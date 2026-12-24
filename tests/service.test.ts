import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, realpath, rm, mkdir, writeFile, readFile, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { native, SettingsStore } from './native';
import type { AddResult, AppState, RepositoryStatus, Settings } from '../src/shared/types';
const exec = promisify(execFile);

test('native commands require registered repositories and validate mutation and preference input', async (t) => {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), 'repopeek-service-')));
  t.after(() => rm(root, { recursive: true, force: true }));
  const repo = path.join(root, 'repo'),
    file = path.join(root, 'settings.json');
  await mkdir(repo);
  await exec('/usr/bin/git', ['-C', repo, 'init', '-b', 'main']);
  await writeFile(path.join(repo, 'file.txt'), 'working\n');
  const call = <T>(method: string, ...args: unknown[]) => native<T>('service', file, method, ...args);
  await assert.rejects(call('diff', repo, 'working:file.txt'), /Repository non presente/);
  const added = await call<AddResult>('add', [repo, repo]);
  assert.equal(added.settings.repositories.length, 1);
  assert.equal(added.rejected.length, 1);
  assert.equal((await call<AppState>('refresh')).statuses[0].state, 'dirty');
  for (const target of [
    { path: '../outside', kind: 'file' },
    { path: '/absolute', kind: 'file' },
    { path: 'file.txt', kind: 'other' },
    { path: 'file.txt', kind: 'file', command: 'anything' },
  ]) {
    await assert.rejects(call('stage', repo, target));
  }
  await assert.rejects(call('preferences', { theme: null }));
  await assert.rejects(call('preferences', { theme: 'dark', command: 'anything' }));
  await assert.rejects(
    call('preferences', { selectedRepository: '/unregistered' }),
    /Repository non presente/,
  );
  const settings = await call<Settings>('rename', repo, '  Native  ');
  assert.equal(settings.repositories[0].name, 'Native');
  await call('remove', repo);
  await assert.rejects(call('stage', repo, { path: 'file.txt', kind: 'file' }), /Repository non presente/);
});

test('before the first commit, failed Git operations leave the index and newer draft recoverable', async (t) => {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), 'repopeek-unborn-')));
  t.after(() => rm(root, { recursive: true, force: true }));
  const repo = path.join(root, 'repo');
  const file = path.join(root, 'settings.json');
  await mkdir(repo);
  const git = async (...args: string[]) => (await exec('/usr/bin/git', ['-C', repo, ...args])).stdout;
  await git('init', '-b', 'main');
  await native('service', file, 'add', [repo]);
  const call = <T>(method: string, ...args: unknown[]) => native<T>('service', file, method, repo, ...args);
  const draft = path.join(repo, 'draft.txt');
  await writeFile(draft, 'first version\n');
  const staged = await call<RepositoryStatus>('stage');
  assert.deepEqual(
    staged.changes.map((change) => change.key),
    ['staged:draft.txt'],
  );
  await writeFile(draft, 'newer version\n');
  for (const command of [() => call('push'), () => call('pull'), () => call('stash', 'Save draft', true)]) {
    await assert.rejects(command(), /primo commit/);
    assert.equal(await git('show', ':draft.txt'), 'first version\n');
    assert.equal(await readFile(draft, 'utf8'), 'newer version\n');
  }
  assert.deepEqual(await call('stashes'), []);
  const unstaged = await call<RepositoryStatus>('unstage');
  assert.equal(unstaged.head, undefined);
  assert.deepEqual(
    unstaged.changes.map((change) => change.kind),
    ['untracked'],
  );
  await assert.rejects(call('unstage'), /non è più presente nello staging/);
  assert.equal(await git('ls-files', '--stage'), '');
  assert.equal(await readFile(draft, 'utf8'), 'newer version\n');
});

test('repository selection survives a reorder and clears only when the selected repo is removed', async (t) => {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), 'repopeek-selection-')));
  t.after(() => rm(root, { recursive: true, force: true }));
  const file = path.join(root, 'settings.json');
  const first = path.join(root, 'first');
  const second = path.join(root, 'second');
  for (const repo of [first, second]) await exec('/usr/bin/git', ['init', '-b', 'main', repo]);
  const call = <T>(method: string, ...args: unknown[]) => native<T>('service', file, method, ...args);
  const added = await call<AddResult>('add', [first, path.join(root, 'missing'), second]);
  assert.deepEqual(
    added.rejected.map((r) => r.path),
    [path.join(root, 'missing')],
  );
  const preferences = { selectedRepository: second, theme: 'dark', fileView: 'tree' };
  await call('preferences', preferences);
  const label = '🌱'.repeat(60);
  await call('rename', second, label);
  await call('reorder', [second, first]);
  const saved = await readFile(file);
  await assert.rejects(call('rename', second, label + 'x'), /Nome non valido/);
  await assert.rejects(call('reorder', [second, second]), /lista dei repository è cambiata/);
  assert.deepEqual(await readFile(file), saved);
  const { settings } = await call<AppState>('refresh');
  assert.deepEqual(settings.preferences, preferences);
  assert.deepEqual(settings.repositories, [{ path: second, name: label }, { path: first }]);
  await call('remove', first);
  assert.deepEqual((await call<AppState>('refresh')).settings.preferences, preferences);
  await assert.rejects(call('remove', first), /Repository non presente/);
  await call('rename', second, '  ');
  assert.deepEqual((await call<AppState>('refresh')).settings.repositories, [{ path: second }]);
  await call('remove', second);
  assert.deepEqual((await call<AppState>('refresh')).settings, {
    version: 1,
    repositories: [],
    preferences: { theme: 'dark', fileView: 'tree' },
  });
});

test('native settings preserve invalid optional values and write private atomic files', async (t) => {
  const root = await mkdtemp(path.join(tmpdir(), 'repopeek-private-settings-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const file = path.join(root, 'settings.json');
  const invalid = JSON.stringify({
    version: 1,
    repositories: [{ path: '/project', name: null }],
    preferences: { theme: 'system' },
  });
  await writeFile(file, invalid);
  const invalidStore = new SettingsStore(file);
  await invalidStore.load();
  assert.match(invalidStore.warning!, /preservato/);
  await assert.rejects(invalidStore.update((current) => current));
  assert.equal(await readFile(file, 'utf8'), invalid);
  await rm(file);
  const store = new SettingsStore(file);
  await store.load();
  await store.update((current) => ({ ...current, repositories: [{ path: '/project' }] }));
  assert.equal((await stat(file)).mode & 0o777, 0o600);
});

test('M44 rename counts UTF-16 units before trimming and invalid input cannot replace the last name', async (t) => {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), 'repopeek-rename-')));
  t.after(() => rm(root, { recursive: true, force: true }));
  await exec('/usr/bin/git', ['init', '-b', 'main', root]);
  const file = path.join(root, '.git', 'settings.json');
  await native('service', file, 'add', [root]);
  const rename = (name: string) => native<Settings>('service', file, 'rename', root, name);
  const valid = '📝'.repeat(60);
  await assert.doesNotReject(rename(valid));
  for (const name of [valid + ' ', 'bad\nname', '\t']) {
    await assert.rejects(rename(name), /Nome non valido/);
    assert.equal((await new SettingsStore(file).load()).repositories[0].name, valid);
  }
  assert.deepEqual((await rename('  ')).repositories, [{ path: root }]);
});

test('M45 stale keys use a byte limit and malformed requests cannot select a different repository', async (t) => {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), 'repopeek-keys-')));
  t.after(() => rm(root, { recursive: true, force: true }));
  const file = path.join(root, 'settings.json');
  const diff = (key: string) => native('service', file, 'diff', root, key);
  const max = 'è'.repeat(16384);
  await assert.rejects(diff(max), /Repository non presente/);
  for (const invalid of [max + 'a', 'a\0b']) await assert.rejects(diff(invalid), /File non valido/);
  await assert.rejects(native('service', file, 'commitDiff', root, 'bad', 'key'), /Commit o file non valido/);
  await assert.rejects(native('service', file, 'stash', root, 'title', 'yes'), /Opzione stash non valida/);
  await assert.rejects(native('service', file, 'unknown'), /Metodo sconosciuto/);
  await assert.rejects(readFile(file), { code: 'ENOENT' });
});
