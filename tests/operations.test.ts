import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { mkdtemp, mkdir, writeFile, readFile, rm, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { getHistoryPage, native, getStatus } from './native';
import { branchSync, graphLookup } from '../src/shared/graph-view';
import type { CommitSummary, GraphIndex, StashEntry } from '../src/shared/types';
const exec = promisify(execFile);
const env = {
  ...process.env,
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_SYSTEM: '/dev/null',
  GIT_AUTHOR_NAME: 'RepoPeek Test',
  GIT_AUTHOR_EMAIL: 'test@localhost',
  GIT_COMMITTER_NAME: 'RepoPeek Test',
  GIT_COMMITTER_EMAIL: 'test@localhost',
};
async function git(root: string, ...args: string[]) {
  return (
    await exec(
      '/usr/bin/git',
      [
        '-c',
        'core.hooksPath=/dev/null',
        '-c',
        'commit.gpgsign=false',
        '-c',
        'tag.gpgsign=false',
        '-C',
        root,
        ...args,
      ],
      { env },
    )
  ).stdout.trim();
}
async function setup(t: TestContext) {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), 'repopeek-operations-')));
  t.after(() => rm(root, { recursive: true, force: true }));
  const work = path.join(root, 'work'),
    remote = path.join(root, 'remote.git'),
    file = path.join(root, 'settings.json');
  await mkdir(work);
  await mkdir(remote);
  await git(work, 'init', '-b', 'main');
  await git(remote, 'init', '--bare', '-b', 'main');
  await git(work, 'config', 'user.name', 'RepoPeek Test');
  await git(work, 'config', 'user.email', 'test@localhost');
  await git(work, 'config', 'core.hooksPath', '/dev/null');
  await git(work, 'config', 'commit.gpgsign', 'false');
  await writeFile(path.join(work, 'file.txt'), 'base\n');
  await writeFile(path.join(work, '.gitignore'), '*.ignored\n');
  await git(work, 'add', '.');
  await git(work, 'commit', '-m', 'Initial');
  await git(work, 'remote', 'add', 'origin', remote);
  await native('service', file, 'add', [work]);
  const call = <T = void>(method: string, ...args: unknown[]) =>
    native<T>('service', file, method, work, ...args);
  const graph = () => native<GraphIndex>('getGraphIndex', { path: work });
  const details = (...hashes: string[]) =>
    native<CommitSummary[]>('graphCommitDetails', { path: work }, hashes);
  const peer = async () => {
    const directory = path.join(root, 'peer');
    await git(root, 'clone', remote, directory);
    await git(directory, 'config', 'user.name', 'Peer');
    await git(directory, 'config', 'user.email', 'peer@localhost');
    return directory;
  };
  const commit = async (directory: string, content: string) => {
    await writeFile(path.join(directory, 'file.txt'), content);
    await git(directory, 'add', '.');
    await git(directory, 'commit', '-m', content.trim());
    return git(directory, 'rev-parse', 'HEAD');
  };
  return { root, work, remote, file, call, peer, commit, graph, details };
}

test('push publishes only the current branch, establishes upstream, and ignores matching/mirror/tag defaults', async (t) => {
  const f = await setup(t);
  await git(f.work, 'branch', 'other');
  await git(f.work, 'tag', '-a', 'v-test', '-m', 'Not part of branch push');
  await git(f.work, 'config', 'push.default', 'matching');
  await git(f.work, 'config', 'push.followTags', 'true');
  await git(f.work, 'config', 'remote.origin.mirror', 'true');
  await git(f.work, 'config', 'remote.origin.push', '+refs/heads/*:refs/heads/*');
  await f.call('push');
  assert.equal(await git(f.remote, 'for-each-ref', '--format=%(refname)'), 'refs/heads/main');
  assert.equal(await git(f.work, 'rev-parse', '--abbrev-ref', '@{upstream}'), 'origin/main');
  const hash = await f.commit(f.work, 'local update\n');
  await f.call('push');
  assert.equal(await git(f.remote, 'rev-parse', 'refs/heads/main'), hash);
});

test('push respects a separate push remote without changing the pull upstream', async (t) => {
  const f = await setup(t);
  await f.call('push');
  const original = await git(f.remote, 'rev-parse', 'main');
  const backup = path.join(f.root, 'backup.git');
  await mkdir(backup);
  await git(backup, 'init', '--bare');
  await git(f.work, 'remote', 'add', 'backup', backup);
  await git(f.work, 'config', 'branch.main.pushRemote', 'backup');
  const hash = await f.commit(f.work, 'fork update\n');
  const graph = await f.graph();
  assert.deepEqual(branchSync(graph, graphLookup(graph), 'main'), {
    upstream: 'origin/main',
    pushTarget: 'backup/main',
    ahead: 1,
    behind: 0,
  });
  await f.call('push');
  assert.equal(await git(backup, 'rev-parse', 'main'), hash);
  assert.equal(await git(f.remote, 'rev-parse', 'main'), original);
  assert.equal(await git(f.work, 'config', 'branch.main.remote'), 'origin');
  const [published, tracked] = await f.details(hash, original);
  assert.deepEqual(published.remoteBranches, ['backup/main']);
  assert.deepEqual(tracked.remoteBranches, ['origin/main']);
});

test('fetch exposes a 2/3 divergence in the graph without touching HEAD, index or working files', async (t) => {
  const f = await setup(t);
  await f.call('push');
  const peer = await f.peer();
  await f.commit(f.work, 'Local one\n');
  const local = await f.commit(f.work, 'Local two\n');
  await f.commit(peer, 'Remote one\n');
  await f.commit(peer, 'Remote two\n');
  const remote = await f.commit(peer, 'Remote three\n');
  await git(peer, 'push', 'origin', 'main');

  const before = await f.graph();
  assert.equal(branchSync(before, graphLookup(before), 'main').behind, 0);
  assert(!before.commits.some((c) => c.hash === remote));
  await writeFile(path.join(f.work, 'file.txt'), 'staged\n');
  await git(f.work, 'add', 'file.txt');
  await writeFile(path.join(f.work, 'file.txt'), 'working\n');
  await f.call('fetch');

  const graph = await f.graph();
  const lookup = graphLookup(graph);
  assert.equal(graph.head, local);
  assert.equal(lookup.tips.get('refs/remotes/origin/main'), remote);
  const sync = branchSync(graph, lookup, 'main');
  assert.equal(sync.ahead, 2);
  assert.equal(sync.behind, 3);
  assert.equal(
    await git(f.work, 'rev-list', '--left-right', '--count', 'HEAD...@{upstream}'),
    `${sync.ahead}\t${sync.behind}`,
  );
  const page = await getHistoryPage({ path: f.work });
  assert.deepEqual(
    graph.commits,
    page.commits.map(({ changes, body, files, ...meta }) => meta),
  );
  assert.deepEqual(
    await f.details(remote, local),
    [remote, local].map((hash) => page.commits.find((c) => c.hash === hash)),
  );
  assert.equal(await git(f.work, 'show', ':file.txt'), 'staged');
  assert.equal(await readFile(path.join(f.work, 'file.txt'), 'utf8'), 'working\n');
});

test('fetch invalidates stale graph details after an upstream rewrite, even with a tag on the old tip', async (t) => {
  const f = await setup(t);
  await f.call('push');
  const base = await git(f.work, 'rev-parse', 'HEAD');
  const peer = await f.peer();
  const old = await f.commit(peer, 'Old tip\n');
  await git(peer, 'push', 'origin', 'main');
  await f.call('fetch');
  await git(f.work, 'tag', 'saved-tip', old);
  const [detail] = await f.details(old);
  assert.deepEqual(detail.remoteBranches, ['origin/main']);
  assert.deepEqual(detail.tags, ['saved-tip']);

  await git(f.remote, 'update-ref', 'refs/heads/main', base, old);
  await f.call('fetch');
  const graph = await f.graph();
  assert.deepEqual(
    graph.commits.map((c) => c.hash),
    [base],
  );
  assert.deepEqual(graph.commits[0].remoteBranches, ['origin/main']);
  assert.equal(await git(f.work, 'rev-parse', 'saved-tip'), old);
  await assert.rejects(f.details(base, old), /Commit non raggiungibile/);
  assert.equal((await f.details(base))[0].hash, base);
});

test('pull rejects dirty files, then fast-forwards the configured branch despite rebase/autostash defaults', async (t) => {
  const f = await setup(t);
  await f.call('push');
  const peer = await f.peer();
  const old = await git(f.work, 'rev-parse', 'HEAD');
  const next = await f.commit(peer, 'remote update\n');
  await git(peer, 'push', 'origin', 'main');
  await writeFile(path.join(f.work, 'untracked.txt'), 'preserve');
  await assert.rejects(f.call('pull'), /commit o uno stash/);
  assert.equal(await git(f.work, 'rev-parse', 'HEAD'), old);
  assert.equal(await readFile(path.join(f.work, 'untracked.txt'), 'utf8'), 'preserve');
  await rm(path.join(f.work, 'untracked.txt'));
  await git(f.work, 'config', 'pull.rebase', 'true');
  await git(f.work, 'config', 'pull.ff', 'false');
  await git(f.work, 'config', 'rebase.autoStash', 'true');
  await f.call('pull');
  assert.equal(await git(f.work, 'rev-parse', 'HEAD'), next);
  assert.equal(await readFile(path.join(f.work, 'file.txt'), 'utf8'), 'remote update\n');
  assert.equal((await getStatus({ path: f.work })).state, 'clean');
});

test('divergent pull and rejected push preserve local HEAD, remote HEAD and the working tree', async (t) => {
  const f = await setup(t);
  await f.call('push');
  const peer = await f.peer();
  const local = await f.commit(f.work, 'local branch\n');
  const remote = await f.commit(peer, 'remote branch\n');
  await git(peer, 'push', 'origin', 'main');
  await assert.rejects(f.call('pull'));
  assert.equal(await git(f.work, 'rev-parse', 'HEAD'), local);
  assert.equal(await git(f.work, 'rev-parse', 'origin/main'), remote);
  await assert.rejects(f.call('push'));
  assert.equal(await git(f.remote, 'rev-parse', 'main'), remote);
  assert.equal(await readFile(path.join(f.work, 'file.txt'), 'utf8'), 'local branch\n');
  assert.equal((await getStatus({ path: f.work })).state, 'clean');
});

test('operations reject unknown repositories, missing remotes/upstreams, detached HEAD and invalid stash inputs', async (t) => {
  const f = await setup(t);
  for (const method of ['fetch', 'push', 'pull', 'stash', 'stashes', 'restoreStash'])
    await assert.rejects(
      native('service', f.file, method, f.remote, 'value', true),
      /Repository non presente/,
    );
  await assert.rejects(f.call('pull'), /senza upstream/);
  await git(f.work, 'remote', 'remove', 'origin');
  await assert.rejects(f.call('fetch'), /Nessun remoto configurato/);
  await assert.rejects(f.call('push'), /remoto univoco/);
  await writeFile(path.join(f.work, 'file.txt'), 'change\n');
  for (const message of ['x'.repeat(241), 'invalid\nmessage', '\0'])
    await assert.rejects(f.call('stash', message, true), /Messaggio stash/);
  await f.call('stash', 'Valid', true);
  for (const hash of ['--all', '0'.repeat(40)])
    await assert.rejects(f.call('restoreStash', hash), /Stash non più disponibile/);
  await git(f.work, 'checkout', '--detach');
  await assert.rejects(f.call('push'), /HEAD detached/);
  await assert.rejects(f.call('pull'), /HEAD detached/);
});

test('stash and immutable-hash restore preserve index/working differences, binary untracked files and ignored files', async (t) => {
  const f = await setup(t);
  await writeFile(path.join(f.work, 'file.txt'), 'staged\n');
  await git(f.work, 'add', 'file.txt');
  await writeFile(path.join(f.work, 'file.txt'), 'working\n');
  const special = ':(glob)*\tnew\nfile';
  const bytes = Buffer.from([0, 1, 255, 3]);
  await writeFile(path.join(f.work, special), bytes);
  await writeFile(path.join(f.work, 'keep.ignored'), 'ignored');
  await f.call('stash', 'First stash', true);
  assert.equal((await getStatus({ path: f.work })).state, 'clean');
  assert.equal(await readFile(path.join(f.work, 'file.txt'), 'utf8'), 'base\n');
  await assert.rejects(readFile(path.join(f.work, special)));
  assert.equal(await readFile(path.join(f.work, 'keep.ignored'), 'utf8'), 'ignored');
  const [first] = await f.call<StashEntry[]>('stashes');
  assert.match(first.subject, /First stash/);
  await writeFile(path.join(f.work, 'second.txt'), 'second');
  await f.call('stash', 'Second stash', true);
  assert.equal((await f.call<StashEntry[]>('stashes'))[1].hash, first.hash);
  await f.call('restoreStash', first.hash);
  assert.equal(await git(f.work, 'show', ':file.txt'), 'staged');
  assert.equal(await readFile(path.join(f.work, 'file.txt'), 'utf8'), 'working\n');
  assert.deepEqual(await readFile(path.join(f.work, special)), bytes);
  await assert.rejects(readFile(path.join(f.work, 'second.txt')));
  assert.equal((await f.call<StashEntry[]>('stashes')).length, 2);
  await assert.rejects(f.call('restoreStash', first.hash), /salva le modifiche/);
});

test('stash can exclude untracked files and rejects an empty stash without changing saved entries', async (t) => {
  const f = await setup(t);
  await writeFile(path.join(f.work, 'loose.txt'), 'loose');
  await assert.rejects(f.call('stash', '', false), /Non ci sono modifiche/);
  await writeFile(path.join(f.work, 'file.txt'), 'tracked\n');
  await f.call('stash', '', false);
  assert.equal(await readFile(path.join(f.work, 'loose.txt'), 'utf8'), 'loose');
  assert.equal(await readFile(path.join(f.work, 'file.txt'), 'utf8'), 'base\n');
  assert.equal((await f.call<StashEntry[]>('stashes')).length, 1);
});

test('conflicted stash restore exposes conflicts and preserves the stash and HEAD', async (t) => {
  const f = await setup(t);
  await writeFile(path.join(f.work, 'file.txt'), 'stash version\n');
  await f.call('stash', 'Conflict fixture', true);
  const [entry] = await f.call<StashEntry[]>('stashes');
  const head = await f.commit(f.work, 'new committed version\n');
  await assert.rejects(f.call('restoreStash', entry.hash));
  assert.equal(await git(f.work, 'rev-parse', 'HEAD'), head);
  assert((await getStatus({ path: f.work })).changes.some((change) => change.kind === 'conflict'));
  assert.equal((await f.call<StashEntry[]>('stashes'))[0].hash, entry.hash);
  await assert.rejects(f.call('stash', '', true), /conflitti/);
});

test('stash cannot discard an unfinished merge even when no file conflicts remain', async (t) => {
  const f = await setup(t);
  await git(f.work, 'checkout', '-b', 'feature');
  await writeFile(path.join(f.work, 'feature.txt'), 'feature');
  await git(f.work, 'add', '.');
  await git(f.work, 'commit', '-m', 'Feature');
  await git(f.work, 'checkout', 'main');
  await git(f.work, 'merge', '--no-commit', '--no-ff', 'feature');
  const mergeHead = await git(f.work, 'rev-parse', 'MERGE_HEAD');
  await assert.rejects(f.call('stash', 'Keep merge', true), /operazione Git in corso/);
  assert.equal(await git(f.work, 'rev-parse', 'MERGE_HEAD'), mergeHead);
  assert.equal(await readFile(path.join(f.work, 'feature.txt'), 'utf8'), 'feature');
});
