import { outgoingGroups, projectCounts, type Inventory, type Outgoing } from '../src/shared/project-counts';
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { mkdtemp, mkdir, writeFile, readFile, rename, rm, realpath, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { getHistoryPage, native, getLocalStatus, getStatus } from './native';
import { branchSync, graphLookup } from '../src/shared/graph-view';
import type {
  MergePreview,
  RemovalReview,
  MergeOutcome,
  AppState,
  PushPlan,
  RepositoryOverview,
  CommitSummary,
  DiffResult,
  GraphIndex,
  StashEntry,
} from '../src/shared/types';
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

async function prepareBranch(work: string, file: string) {
  await git(work, 'switch', '-c', 'feature/update');
  await writeFile(path.join(work, file), 'branch version\n');
  // The target branch can track a path that main ignores.
  await git(work, 'add', '-f', '--', file);
  await git(work, 'commit', '-m', 'Branch change');
  await git(work, 'switch', 'main');
}

async function makeLocalChanges(work: string) {
  await writeFile(path.join(work, 'file.txt'), 'staged version\n');
  await git(work, 'add', 'file.txt');
  await writeFile(path.join(work, 'file.txt'), 'working version\n');
  await writeFile(path.join(work, 'notes.txt'), 'local notes\n');
  await writeFile(path.join(work, 'local.ignored'), 'ignored content\n');
}

async function assertLocalChanges(work: string) {
  assert.equal(await git(work, 'show', ':file.txt'), 'staged version');
  assert.equal(await readFile(path.join(work, 'file.txt'), 'utf8'), 'working version\n');
  assert.equal(await readFile(path.join(work, 'notes.txt'), 'utf8'), 'local notes\n');
  assert.equal(await readFile(path.join(work, 'local.ignored'), 'utf8'), 'ignored content\n');
}

test('switching to a different commit preserves compatible local changes', async (t) => {
  const { work, call } = await setup(t);
  await prepareBranch(work, 'feature.txt');
  await makeLocalChanges(work);
  const target = await git(work, 'rev-parse', 'feature/update');

  await call('switchBranch', 'feature/update');

  const status = await getStatus({ path: work });
  assert.equal(status.branch, 'feature/update');
  assert.equal(status.head, target);
  assert.deepEqual(status.changes.map((change) => change.key).sort(), [
    'staged:file.txt',
    'working:file.txt',
    'working:notes.txt',
  ]);
  assert.equal(await readFile(path.join(work, 'feature.txt'), 'utf8'), 'branch version\n');
  await assertLocalChanges(work);
});

for (const [kind, file] of [
  ['tracked', 'file.txt'],
  ['untracked', 'notes.txt'],
  ['ignored', 'local.ignored'],
]) {
  test(`switching branches preserves HEAD, index and files on ${kind} path collisions`, async (t) => {
    const { work, call } = await setup(t);
    await prepareBranch(work, file);
    await makeLocalChanges(work);
    const before = await getStatus({ path: work });
    assert.equal(before.branch, 'main');
    const index = await git(work, 'ls-files', '--stage');

    await assert.rejects(call('switchBranch', 'feature/update'), /would be overwritten/);

    assert.deepEqual(await getStatus({ path: work }), before);
    assert.equal(await git(work, 'ls-files', '--stage'), index);
    await assertLocalChanges(work);
  });
}

test('switching to a remote-only branch does not create a local tracking branch', async (t) => {
  const { work, call } = await setup(t);
  await git(work, 'update-ref', 'refs/remotes/origin/preview', 'HEAD');
  await assert.rejects(call('switchBranch', 'preview'), /Branch locale non disponibile/);
  assert.equal(await git(work, 'branch', '--show-current'), 'main');
  assert.equal(await git(work, 'branch', '--list', 'preview'), '');
});

test('a temporarily unavailable repository rejects writes and recovers its three file versions', async (t) => {
  const { root, work, call } = await setup(t);
  const moved = path.join(root, 'moved');
  await makeLocalChanges(work);
  const before = await getLocalStatus({ path: work });
  assert.equal(before.state, 'dirty');
  await rename(work, moved);
  assert.equal((await getLocalStatus({ path: work })).state, 'unavailable');
  const missing = await call<DiffResult>('diff', 'working:file.txt');
  assert.equal(missing.type, 'message');
  assert.equal(missing.reason, 'unavailable');
  await assert.rejects(call('stage'), /Cartella o Git non disponibile/);
  await assert.rejects(call('stash', 'Paused', true), /Repository non disponibile/);
  await assert.rejects(readFile(path.join(work, 'file.txt')), { code: 'ENOENT' });

  await rename(moved, work);
  assert.deepEqual(await getLocalStatus({ path: work }), before);
  await assertLocalChanges(work);
  const head = await git(work, 'rev-parse', 'HEAD');
  const key = `commit:${head}:file.txt`;
  await assert.rejects(call('commitDiff', head.slice(0, 7), key), /Commit o file non valido/);
  const committed = await call<DiffResult>('commitDiff', head, key);
  assert.equal(committed.type, 'text');
  assert.equal(committed.modified, 'base\n');
  const working = await call<DiffResult>('diff', 'working:file.txt');
  assert.equal(working.type, 'text');
  assert.equal(working.original, 'staged version\n');
  assert.equal(working.modified, 'working version\n');
});

test('push refuses ambiguous or missing destinations, then tracks the sole remaining remote', async (t) => {
  const { root, work, remote, call } = await setup(t);
  const other = path.join(root, 'other.git');
  await git(root, 'init', '--bare', other);
  await git(work, 'remote', 'rename', 'origin', 'team');
  await git(work, 'remote', 'add', 'other', other);
  await assert.rejects(call('push'), /remoto univoco/);
  await git(work, 'config', 'remote.pushDefault', 'former');
  await assert.rejects(call('push'), /remoto configurato.*non è disponibile/);
  for (const repo of [remote, other]) assert.equal(await git(repo, 'for-each-ref'), '');
  assert.equal(await git(work, 'for-each-ref', '--format=%(upstream)', 'refs/heads/main'), '');

  await git(work, 'config', '--unset', 'remote.pushDefault');
  await git(work, 'remote', 'remove', 'other');
  await assert.doesNotReject(call('push'));
  assert.equal(await git(remote, 'rev-parse', 'main'), await git(work, 'rev-parse', 'HEAD'));
  assert.equal(await git(work, 'rev-parse', '--abbrev-ref', '@{upstream}'), 'team/main');
});

test('push and pull refuse a tag as upstream without changing either repository', async (t) => {
  const { work, remote, call, commit } = await setup(t);
  await call('push');
  const published = await git(remote, 'rev-parse', 'main');
  await git(remote, 'tag', 'release', published);
  await git(work, 'config', 'branch.main.merge', 'refs/tags/release');
  const local = await commit(work, 'local only\n');
  await assert.rejects(call('push'), /push richiede un branch remoto/);
  await assert.rejects(call('pull'), /pull richiede un branch remoto/);
  assert.equal(await git(work, 'rev-parse', 'HEAD'), local);
  assert.equal(await git(work, 'config', 'branch.main.merge'), 'refs/tags/release');
  assert.equal(await git(remote, 'rev-parse', 'refs/tags/release'), published);
  assert.equal(await git(remote, 'rev-parse', 'main'), published);
});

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
  for (const method of ['fetch', 'push', 'pull', 'switchBranch', 'stash', 'stashes', 'restoreStash'])
    await assert.rejects(
      native('service', f.file, method, f.remote, ...(method === 'push' ? [] : ['value', true])),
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

test('stash refuses internal submodule edits without losing the staged submodule update', async (t) => {
  const { root, work, commit, call } = await setup(t);
  const source = path.join(root, 'source');
  const module = path.join(work, 'module');
  await git(root, 'init', '-b', 'main', source);
  const old = await commit(source, 'original\n');
  await git(work, '-c', 'protocol.file.allow=always', 'submodule', 'add', source, 'module');
  await git(work, 'commit', '-m', 'Add module');
  const next = await commit(module, 'update\n');
  await git(work, 'add', 'module');
  const staged = await call<DiffResult>('diff', 'staged:module');
  assert.equal(staged.type, 'message');
  assert.equal(staged.reason, 'submodule');
  assert(staged.message.includes(`HEAD: ${old}\nStaging: ${next}`));

  await writeFile(path.join(module, 'notes.txt'), 'unsaved\n');
  await assert.rejects(call('stash', 'With notes', true), /interne ai submodule/);
  assert.equal(await readFile(path.join(module, 'notes.txt'), 'utf8'), 'unsaved\n');
  await rm(path.join(module, 'notes.txt'));
  await writeFile(path.join(module, 'file.txt'), 'draft\n');
  await assert.rejects(call('stash', 'Tracked only', false), /interne ai submodule/);
  assert.equal(await readFile(path.join(module, 'file.txt'), 'utf8'), 'draft\n');
  assert.equal(await git(work, 'rev-parse', 'HEAD:module'), old);
  assert.equal(await git(work, 'rev-parse', ':module'), next);
  assert.deepEqual(await call('stashes'), []);
});

test('a stale stash selection never restores a dropped entry or its replacement', async (t) => {
  const { work, call } = await setup(t);
  await makeLocalChanges(work);
  const limit = '📦'.repeat(120);
  await assert.rejects(call('stash', limit + 'x', true), /Messaggio stash/);
  await assertLocalChanges(work);
  await call('stash', limit, true);
  const [selected] = await call<StashEntry[]>('stashes');
  assert(selected.subject.endsWith(limit));
  await git(work, 'stash', 'drop', selected.reference);
  await writeFile(path.join(work, 'file.txt'), 'replacement\n');
  await call('stash', 'Replacement', true);
  const [current] = await call<StashEntry[]>('stashes');
  assert.equal(current.reference, selected.reference);
  assert.notEqual(current.hash, selected.hash);
  await assert.rejects(call('restoreStash', selected.hash), /Stash non più disponibile/);
  assert.equal((await getStatus({ path: work })).state, 'clean');
  assert.equal(await readFile(path.join(work, 'file.txt'), 'utf8'), 'base\n');
  assert.deepEqual(await call('stashes'), [current]);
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

test('stash and branch switching preserve an unfinished merge even without conflicts', async (t) => {
  const f = await setup(t);
  await git(f.work, 'checkout', '-b', 'feature');
  await writeFile(path.join(f.work, 'feature.txt'), 'feature');
  await git(f.work, 'add', '.');
  await git(f.work, 'commit', '-m', 'Feature');
  await git(f.work, 'checkout', 'main');
  await git(f.work, 'merge', '--no-commit', '--no-ff', 'feature');
  const mergeHead = await git(f.work, 'rev-parse', 'MERGE_HEAD');
  const index = await git(f.work, 'ls-files', '--stage');
  await assert.rejects(f.call('stash', 'Keep merge', true), /operazione Git in corso/);
  await assert.rejects(f.call('switchBranch', 'feature'), /operazione Git in corso/);
  assert.equal(await git(f.work, 'branch', '--show-current'), 'main');
  assert.equal(await git(f.work, 'ls-files', '--stage'), index);
  assert.equal(await git(f.work, 'rev-parse', 'MERGE_HEAD'), mergeHead);
  assert.equal(await readFile(path.join(f.work, 'feature.txt'), 'utf8'), 'feature');
});

test('push to a differently named upstream requires consent bound to branch, commit and target', async (t) => {
  const f = await setup(t);
  await f.call('push');
  await git(f.work, 'switch', '-c', 'newsletter', 'origin/main');
  const before = await git(f.remote, 'rev-parse', 'main');
  await f.commit(f.work, 'ready');
  const plan = await f.call<PushPlan>('pushPlan');
  assert.equal(plan.source, 'newsletter');
  assert.equal(plan.target, 'main');
  await assert.rejects(f.call('push'), /Conferma/);
  await git(f.work, 'config', 'branch.newsletter.merge', 'refs/heads/another');
  await assert.rejects(f.call('push', plan), /cambiati/);
  await git(f.work, 'config', 'branch.newsletter.merge', 'refs/heads/main');
  const after = await f.commit(f.work, 'new change');
  await assert.rejects(f.call('push', plan), /cambiati/);
  assert.equal(await git(f.remote, 'rev-parse', 'main'), before);
  await f.call('push', await f.call('pushPlan'));
  assert.equal(await git(f.remote, 'rev-parse', 'main'), after);
});
test('checkout remote, tag, hash and local branch with explicit tracking and stale ref protection', async (t) => {
  const f = await setup(t);
  await f.call('push');
  const hash = await git(f.work, 'rev-parse', 'HEAD');
  const req = { hash, track: false, existing: false };
  const remote = { ...req, reference: 'refs/remotes/origin/main' };
  await git(f.work, 'tag', '-a', 'release', '-m', 'test');
  const next = await f.commit(f.work, 'second');
  await assert.rejects(f.call('checkout', { ...remote, hash: next }), /cambiato/);
  await f.call('checkout', remote);
  assert.equal(await git(f.work, 'branch', '--show-current'), '');
  assert.equal(await git(f.work, 'rev-parse', 'HEAD'), hash);
  await f.call('checkout', { ...remote, newBranch: 'unlinked' });
  assert.equal(await git(f.work, 'for-each-ref', '--format=%(upstream)', 'refs/heads/unlinked'), '');
  await f.call('checkout', { ...remote, newBranch: 'linked', track: true });
  assert.equal(await git(f.work, 'rev-parse', '--abbrev-ref', '@{upstream}'), 'origin/main');
  await f.call('checkout', { ...req, hash: next });
  await f.call('checkout', { ...req, reference: 'refs/tags/release' });
  assert.equal(await git(f.work, 'rev-parse', 'HEAD'), hash);
  await assert.rejects(f.call('checkout', { ...req, newBranch: '-x' }), /non valido/);
  await assert.rejects(f.call('checkout', { ...req, hash: 'HEAD~1' }), /non valido/);
  await writeFile(path.join(f.work, 'file.txt'), 'edited');
  await assert.rejects(f.call('checkout', { ...req, hash: next }), /overwritten/);
  assert.equal(await readFile(path.join(f.work, 'file.txt'), 'utf8'), 'edited');
});
test('linked worktrees share refs but preserve independent changes, locks and cleanup protections', async (t) => {
  const f = await setup(t);
  const hash = await git(f.work, 'rev-parse', 'HEAD');
  const trees = async () => (await f.call<AppState>('refresh')).worktrees[f.work];
  const directory = path.join(f.root, 'directory with spaces');
  await f.call('push');
  const request = {
    hash,
    reference: 'refs/remotes/origin/main',
    directory,
    newBranch: 'feature/tree',
    track: true,
    existing: false,
  };
  assert.equal(await f.call('checkout', request), directory);
  const [main, tree] = await trees();
  assert.equal(tree.branch, 'feature/tree');
  assert.equal(await git(directory, 'rev-parse', '--abbrev-ref', '@{upstream}'), 'origin/main');
  await assert.rejects(f.call('openWorktree', f.remote), /non disponibile/);
  await assert.rejects(f.call('checkout', request), /cartella nuova/);
  await assert.rejects(f.call('manageWorktree', { kind: 'remove', tree: main }), /principale/);
  await assert.rejects(f.call('switchBranch', 'feature/tree'), /worktree/);
  await f.call('manageWorktree', { kind: 'lock', tree });
  const locked = (await trees())[1];
  assert.equal(locked.locked, '');
  await assert.rejects(f.call('manageWorktree', { kind: 'remove', tree }), /cambiato/);
  await assert.rejects(f.call('manageWorktree', { kind: 'remove', tree: locked }), /bloccato/);
  await f.call('manageWorktree', { kind: 'unlock', tree: locked });
  for (const name of ['extra', 'secret.ignored']) {
    await writeFile(path.join(directory, name), 'keep me');
    if (name === 'extra') {
      assert.equal((await f.call<RepositoryOverview>('openWorktree', directory)).changedFiles, 1);
      assert.deepEqual(await f.call('worktreeChanges'), { [f.work]: 0, [directory]: 1 });
    }
    await assert.rejects(f.call('manageWorktree', { kind: 'remove', tree }), /bloccata/);
    assert.equal(await readFile(path.join(directory, name), 'utf8'), 'keep me');
    await rm(path.join(directory, name));
  }
  await f.call('manageWorktree', { kind: 'remove', tree });
  assert.equal((await trees()).length, 1);
  assert.equal(await git(f.work, 'rev-parse', 'feature/tree'), hash);
  await f.call('checkout', {
    hash,
    reference: 'refs/heads/feature/tree',
    existing: true,
    directory,
    track: false,
  });
  assert.equal(await git(directory, 'branch', '--show-current'), 'feature/tree');
  await rename(directory, directory + '-moved');
  const stale = (await trees())[1];
  assert.ok(stale.prunable);
  await assert.rejects(f.call('manageWorktree', { kind: 'prune', trees: [tree] }), /cambiato/);
  await mkdir(directory);
  await assert.rejects(f.call('manageWorktree', { kind: 'prune', trees: [stale] }), /presente/);
  await rm(directory, { recursive: true });
  await f.call('manageWorktree', { kind: 'prune', trees: [stale] });
  assert.equal((await trees()).length, 1);
  assert.equal(await git(f.work, 'rev-parse', 'feature/tree'), hash);
});
test('worktree removal reviews generated files recursively without following package symlinks', async (t) => {
  const f = await setup(t);
  const directory = path.join(f.root, 'builds');
  await writeFile(path.join(f.work, '.git', 'info', 'exclude'), 'node_modules/\ndist/\n');
  await git(f.work, 'worktree', 'add', '-b', 'topic', directory);
  const tree = (await f.call<AppState>('refresh')).worktrees[f.work][1];
  const review = () => f.call<RemovalReview>('worktreeRemovalReview', tree);
  assert.equal((await review()).snapshot, null);
  await mkdir(path.join(directory, 'dist'));
  await writeFile(path.join(directory, 'dist', 'asset with spaces.js'), 'test');
  await mkdir(path.join(directory, 'node_modules'));
  await symlink(f.work, path.join(directory, 'node_modules', 'local'));
  const result = await review();
  assert.equal(result.blocker, null);
  assert.deepEqual(result.generated, ['dist/asset with spaces.js', 'node_modules/local']);
  assert.deepEqual(result.attention, []);
  assert.ok(result.snapshot);
  const request = {
    kind: 'remove',
    tree,
    active: f.work,
    approval: { snapshot: result.snapshot, important: false },
  };
  await assert.rejects(f.call('manageWorktree', { kind: 'remove', tree }), /bloccata/);
  await assert.rejects(f.call('manageWorktree', { ...request, active: directory }), /altro worktree/);
  await writeFile(path.join(directory, 'extra'), 'save');
  assert.match((await review()).blocker!, /modifiche/);
  await assert.rejects(f.call('manageWorktree', request), /bloccata/);
  await rm(path.join(directory, 'extra'));
  await f.call('manageWorktree', request);
  assert.equal(await git(f.work, 'branch', '--list', 'topic'), 'topic');
  assert.equal(await readFile(path.join(f.work, 'file.txt'), 'utf8'), 'base\n');
  await assert.rejects(realpath(directory), /ENOENT/);
});

test('private and unknown ignored files require explicit approval tied to the current inventory', async (t) => {
  const f = await setup(t);
  const directory = path.join(f.root, 'review');
  await writeFile(path.join(f.work, '.git', 'info', 'exclude'), 'dist/\n.env*\n');
  await git(f.work, 'worktree', 'add', '-b', 'review', directory);
  const tree = (await f.call<AppState>('refresh')).worktrees[f.work][1];
  const review = () => f.call<RemovalReview>('worktreeRemovalReview', tree);
  const remove = (snapshot: string | null, important: boolean) =>
    f.call('manageWorktree', { kind: 'remove', tree, approval: { snapshot, important } });
  await mkdir(path.join(directory, 'dist'));
  await writeFile(path.join(directory, 'dist', 'app.js'), 'asset');
  const before = await review();
  await writeFile(path.join(directory, 'dist', '.env.local'), 'private');
  await writeFile(path.join(directory, 'dist', 'data.sqlite'), 'db');
  await writeFile(path.join(directory, 'user.ignored'), 'local');
  await assert.rejects(remove(before.snapshot, true), /bloccata/);
  const current = await review();
  assert.deepEqual(current.attention, ['dist/.env.local', 'dist/data.sqlite', 'user.ignored']);
  assert.ok(!JSON.stringify(current).includes('private'));
  await assert.rejects(remove(current.snapshot, false), /esplicitamente/);
  await writeFile(path.join(directory, 'dist', '.env.local'), 'changed');
  await assert.rejects(remove(current.snapshot, true), /bloccata/);
  assert.equal(await readFile(path.join(directory, 'dist', '.env.local'), 'utf8'), 'changed');
  await remove((await review()).snapshot, true);
  await assert.rejects(realpath(directory), /ENOENT/);
});

test('detached worktree with a unique commit must be preserved', async (t) => {
  const f = await setup(t);
  const hash = await git(f.work, 'rev-parse', 'HEAD');
  const directory = path.join(f.root, 'detached');
  await f.call('checkout', { hash, directory, track: false, existing: false });
  await f.commit(directory, 'private change');
  const tree = (await f.call<AppState>('refresh')).worktrees[f.work][1];
  assert.equal(tree.branch, null);
  await assert.rejects(f.call('manageWorktree', { kind: 'remove', tree }), /non è salvato/);
  await git(directory, 'branch', 'saved');
  await f.call('manageWorktree', { kind: 'remove', tree });
});

test('merge preview is isolated, validates source, dirty destination and reviewed target, then fast-forwards and cleans up', async (t) => {
  const f = await setup(t);
  const base = await git(f.work, 'rev-parse', 'HEAD');
  await git(f.work, 'switch', '-c', 'topic');
  const hash = await f.commit(f.work, 'topic');
  await git(f.work, 'switch', 'main');
  const source = { hash, reference: 'refs/heads/topic' };
  const preview = () => f.call<MergePreview>('previewMerge', source, 'main');
  const p = await preview();
  assert.equal(p.fastForward, true);
  assert.deepEqual(p.files, ['file.txt']);
  assert.deepEqual(p.commits, [[hash, 'topic']]);
  assert.equal(await git(f.work, 'rev-parse', 'HEAD'), base);
  await writeFile(path.join(f.work, 'extra'), 'pending');
  await assert.rejects(f.call('executeMerge', p.plan, 'auto'), /Salva/);
  await rm(path.join(f.work, 'extra'));
  await git(f.work, 'branch', '-f', 'topic', base);
  await assert.rejects(f.call('executeMerge', p.plan, 'auto'), /cambiata/);
  await git(f.work, 'branch', '-f', 'topic', hash);
  await assert.rejects(f.call('executeMerge', { ...p.plan, targetHash: hash }, 'auto'), /scaduta/);
  const outcome = await f.call<MergeOutcome>('executeMerge', p.plan, 'auto');
  assert.equal(outcome.head, hash);
  assert.equal(await git(f.work, 'rev-parse', 'HEAD'), hash);
  assert.equal(await git(f.work, 'rev-parse', 'topic'), hash);
  await f.call('cleanupMerge', p.plan, hash);
  assert.equal(await git(f.work, 'branch', '--list', 'topic'), '');
  assert.equal(await git(f.remote, 'branch', '--list'), '');
});

test('preview locates the target worktree, refuses conflicting squash and lets the user abort a conflicted merge', async (t) => {
  const f = await setup(t);
  await git(f.work, 'branch', 'topic');
  const directory = path.join(f.root, 'target');
  await git(f.work, 'worktree', 'add', directory, 'topic');
  const hash = await f.commit(f.work, 'first');
  const before = await f.commit(directory, 'second');
  const objectCount = await git(f.work, 'count-objects', '-v');
  const p = await f.call<MergePreview>('previewMerge', { hash, reference: 'refs/heads/main' }, 'topic');
  assert.equal(await git(f.work, 'count-objects', '-v'), objectCount);
  assert.equal(p.plan.location, directory);
  assert.equal(p.plan.conflict, true);
  assert.deepEqual(p.conflicts, ['file.txt']);
  await assert.rejects(f.call('executeMerge', p.plan, 'squash', true), /Conflitti/);
  await assert.rejects(f.call('executeMerge', p.plan, 'auto', false), /Conflitti/);
  assert.equal(await git(directory, 'status', '--porcelain'), '');
  const out = await f.call<MergeOutcome>('executeMerge', p.plan, 'auto', true);
  assert.equal(out.conflict, true);
  assert.equal(await git(f.work, 'rev-parse', 'HEAD'), hash);
  await native('service', f.file, 'add', [directory]);
  await assert.rejects(native('service', f.file, 'abortMerge', directory, before, before), /cambiato/);
  await native('service', f.file, 'abortMerge', directory, hash, before);
  assert.equal(await git(directory, 'status', '--porcelain'), '');
  assert.equal(await git(directory, 'rev-parse', 'HEAD'), before);
});
for (const strategy of ['merge', 'squash', 'auto']) {
  test('merge strategy ' + strategy + ' switches only after approval and preserves source', async (t) => {
    const f = await setup(t);
    await git(f.work, 'switch', '-c', 'topic');
    const hash = await f.commit(f.work, 'first');
    const p = await f.call<MergePreview>('previewMerge', { hash, reference: 'refs/heads/topic' }, 'main');
    assert.equal(p.plan.checkoutFrom, 'topic');
    assert.equal(await git(f.work, 'branch', '--show-current'), 'topic');
    const outcome = await f.call<MergeOutcome>('executeMerge', p.plan, strategy);
    assert.equal(await git(f.work, 'branch', '--show-current'), 'main');
    assert.equal(
      (await git(f.work, 'rev-list', '--parents', '-1', 'HEAD')).split(' ').length,
      strategy === 'merge' ? 3 : 2,
    );
    assert.equal(await git(f.work, 'rev-parse', 'topic'), hash);
    assert.equal(outcome.head === hash, strategy === 'auto');
    assert.equal(outcome.cleanup, strategy !== 'squash');
    assert.equal(await git(f.work, 'status', '--porcelain'), '');
  });
}

test('outgoing shows unpublished branches without a worktree, shared commits and detached heads only once', async (t) => {
  const f = await setup(t);
  await git(f.work, 'push', '-u', 'origin', 'main');
  await git(f.work, 'switch', '-c', 'old');
  await git(f.work, 'push', '-u', 'origin', 'old');
  const shared = await f.commit(f.work, 'Shared → documentazione');
  await git(f.work, 'switch', '-c', 'topic');
  const tip = await f.commit(f.work, 'Deploy');
  await git(f.work, 'switch', 'main');
  const child = path.join(f.root, 'detached');
  await git(f.work, 'worktree', 'add', '--detach', child, shared);
  const detached = await f.commit(child, 'Audio');
  const all = await native<GraphIndex>('getGraphIndex', { path: f.work }, true);
  assert.ok(all.commits.some((c) => c.hash === detached));
  assert.ok(!(await f.graph()).commits.some((c) => c.hash === detached));
  const [detail] = await f.details(detached);
  assert.equal(detail.subject, 'Audio');
  const diff = await native<DiffResult>('getCommitDiff', { path: f.work }, detached, detail.changes[0].key);
  assert.equal(diff.type, 'text');
  const read = async () => {
    const data = await f.call<Outgoing>('outgoing');
    const summary = projectCounts(await f.call<Inventory>('inventory'), data.trees);
    assert.deepEqual(new Set(data.commits.map(([h]) => h)), new Set(summary.outgoing));
    return outgoingGroups(data);
  };
  const { groups, total } = await read();
  assert.equal(total, 3);
  const old = groups.find((g) => g.branch === 'old')!;
  assert.equal(old.upstream, 'origin/old');
  assert.equal(old.tree, undefined);
  assert.equal(old.commits[0].owners, 3);
  assert.equal(old.commits[0].subject, 'Shared → documentazione');
  const topic = groups.find((g) => g.branch === 'topic')!;
  assert.equal(topic.upstream, '');
  assert.deepEqual(
    topic.commits.map((c) => c.hash),
    [tip, shared],
  );
  assert.deepEqual(
    groups.find((g) => !g.branch)?.commits.map((c) => c.hash),
    [detached, shared],
  );
  await f.call('push');
  assert.equal((await read()).total, 3);
  await git(f.work, 'push', 'origin', 'topic:other-name');
  assert.equal((await read()).total, 1);
  await git(f.work, 'push', 'origin', detached + ':refs/heads/audio');
  assert.equal((await read()).total, 0);
});

test('inventory resolves annotated tags, remote-only commits and linked worktree changes', async (t) => {
  const f = await setup(t);
  const base = await git(f.work, 'rev-parse', 'HEAD');
  await git(f.work, 'tag', '-a', 'release', '-m', 'release');
  await git(f.work, 'push', '-u', 'origin', 'main');
  const peer = await f.peer();
  const hash = await f.commit(peer, 'remote only');
  await git(peer, 'push');
  await git(f.work, 'fetch');
  const directory = path.join(f.root, 'child');
  await git(f.work, 'worktree', 'add', '-b', 'topic', directory);
  await writeFile(path.join(directory, 'changed'), 'pending');
  const data = await f.call<Inventory>('inventory');
  const state = await f.call<AppState>('refresh');
  const s = projectCounts(data, state.worktrees[f.work]);
  assert.deepEqual(
    data.refs.find(([r]) => r === 'refs/heads/main'),
    ['refs/heads/main', base, 'refs/remotes/origin/main'],
  );
  assert.ok(data.refs.some(([ref, oid]) => ref === 'refs/tags/release' && oid === base));
  assert.equal(s.bases[0].hash, base);
  assert.equal(s.bases[0].count, 1);
  assert.equal(s.trees[f.work].behind, 1);
  assert.equal(s.trees[directory].files, 1);
  assert.equal(s.local, 0);
  const preview = await f.call<MergePreview>(
    'previewMerge',
    { hash, reference: 'refs/remotes/origin/main' },
    'main',
  );
  assert.equal(preview.behind, 1);
  assert.equal(preview.blocker, null);
  const out = await f.call<MergeOutcome>('executeMerge', preview.plan, 'auto');
  assert.equal(out.head, hash);
  assert.equal(out.cleanup, false);
});
test('non-fast-forward merge keeps both parents, cleanup protects ignored files and requires the exact source tree', async (t) => {
  const f = await setup(t);
  const directory = path.join(f.root, 'linked');
  await git(f.work, 'worktree', 'add', '-b', 'topic', directory);
  const hash = await f.commit(directory, 'first');
  await writeFile(path.join(f.work, 'other'), 'main');
  await git(f.work, 'add', 'other');
  await git(f.work, 'commit', '-m', 'main');
  const main = await git(f.work, 'rev-parse', 'HEAD');
  const preview = await f.call<MergePreview>('previewMerge', { hash, reference: 'refs/heads/topic' }, 'main');
  assert.equal(preview.fastForward, false);
  assert.equal(preview.plan.conflict, false);
  assert.deepEqual(preview.files, ['file.txt']);
  const result = await f.call<MergeOutcome>('executeMerge', preview.plan, 'auto');
  assert.equal(await git(f.work, 'rev-list', '--parents', '-1', 'HEAD'), [result.head, main, hash].join(' '));
  const tree = (await f.call<AppState>('refresh')).worktrees[f.work][1];
  await assert.rejects(f.call('cleanupMerge', preview.plan, result.head), /Worktree cambiato/);
  const file = path.join(directory, 'local.ignored');
  await writeFile(file, 'preserve');
  await assert.rejects(f.call('cleanupMerge', preview.plan, result.head, tree), /bloccata/);
  assert.equal(await readFile(file, 'utf8'), 'preserve');
  const { snapshot } = await f.call<RemovalReview>('worktreeRemovalReview', tree);
  await assert.rejects(
    f.call('cleanupMerge', preview.plan, result.head, tree, { snapshot, important: false }),
    /esplicitamente/,
  );
  assert.equal(await readFile(file, 'utf8'), 'preserve');
  await f.call('cleanupMerge', preview.plan, result.head, tree, { snapshot, important: true });
  assert.equal(await git(f.work, 'branch', '--list', 'topic'), '');
  assert.equal((await f.call<AppState>('refresh')).worktrees[f.work].length, 1);
});

test('resolving a conflict with our original file still allows completing the merge without staged differences', async (t) => {
  const f = await setup(t);
  await git(f.work, 'switch', '-c', 'topic');
  const hash = await f.commit(f.work, 'incoming');
  await git(f.work, 'switch', 'main');
  const before = await f.commit(f.work, 'our content');
  const p = await f.call<MergePreview>('previewMerge', { hash, reference: 'refs/heads/topic' }, 'main');
  await f.call('executeMerge', p.plan, 'auto', true);
  await writeFile(path.join(f.work, 'file.txt'), 'our content');
  await git(f.work, 'add', 'file.txt');
  assert.equal(await git(f.work, 'status', '--porcelain'), '');
  await native('commitStaged', { path: f.work }, 'Keep our version');
  assert.equal(await git(f.work, 'show', '-s', '--format=%P', 'HEAD'), before + ' ' + hash);
  assert.equal(await f.call('mergeHead'), null);
});

test('merge preview distinguishes equivalent patches and a net zero merge from ancestry', async (t) => {
  const f = await setup(t);
  await git(f.work, 'switch', '-c', 'topic');
  const hash = await f.commit(f.work, 'content from topic');
  await git(f.work, 'switch', 'main');
  await git(f.work, 'cherry-pick', '--no-commit', hash);
  await git(f.work, 'commit', '-m', 'same patch under another name');
  const preview = await f.call<MergePreview>('previewMerge', { hash, reference: 'refs/heads/topic' }, 'main');
  assert.deepEqual(preview.equivalent, [hash]);
  assert.equal(preview.commits.length, 1);
  assert.deepEqual(preview.files, []);
  assert.equal(preview.plan.conflict, false);
});

test('M51 forty details preserve requested order, duplicates and the forty-first are rejected', async (t) => {
  const f = await setup(t);
  for (let i = 1; i <= 40; i++) await git(f.work, 'commit', '--allow-empty', '-m', 'batch ' + i);
  const all = (await git(f.work, 'rev-list', 'HEAD')).split('\n');
  const selected = all.slice(0, 40).reverse();
  const result = f.details(...selected);
  await assert.doesNotReject(result);
  assert.deepEqual(
    (await result).map((c) => c.hash),
    selected,
  );
  await assert.rejects(f.details(...all), /Elenco dei commit/);
  await assert.rejects(f.details(all[0], all[0]), /Elenco dei commit/);
  assert.deepEqual(await f.details(), []);
});

test('M53 stash validates UTF-16 boundaries before writing and keeps the entry after restore', async (t) => {
  const f = await setup(t);
  const title = '📝'.repeat(120);
  await makeLocalChanges(f.work);
  for (const invalid of [title + 'x', 'multi\nline']) {
    await assert.rejects(f.call('stash', invalid, true), /Messaggio stash/);
    assert.deepEqual(await f.call('stashes'), []);
  }
  await assertLocalChanges(f.work);
  await assert.doesNotReject(f.call('stash', title, true));
  const [entry] = await f.call<StashEntry[]>('stashes');
  assert.ok(entry.subject.endsWith(title));
  await f.call('restoreStash', entry.hash);
  await assertLocalChanges(f.work);
  assert.deepEqual(await f.call('stashes'), [entry]);
});

test('M61 checkout refuses reserved names, invalid tracking and internal destinations before writing', async (t) => {
  const f = await setup(t);
  const hash = await git(f.work, 'rev-parse', 'HEAD');
  const req = { hash, track: false, existing: false, reference: 'refs/heads/main' };
  for (const newBranch of ['HEAD', '-bad', 'x..y'])
    await assert.rejects(f.call('checkout', { ...req, newBranch }), /Nome branch non valido/);
  await assert.rejects(f.call('checkout', { ...req, track: true, newBranch: 'topic' }), /tracking/);
  await assert.rejects(f.call('checkout', { ...req, existing: true }), /branch locale libero/);
  await assert.rejects(
    f.call('checkout', { ...req, directory: path.join(f.work, '.git', 'bad') }),
    /interna|interni/,
  );
  await assert.rejects(f.call('checkout', { ...req, hash: 'abc' }), /commit non valido/);
  assert.equal(await git(f.work, 'branch', '--format=%(refname:short)'), 'main');
  assert.equal(await git(f.work, 'rev-parse', 'HEAD'), hash);
  assert.equal((await f.call<AppState>('refresh')).worktrees[f.work].length, 1);
});

test('M62 worktree review distinguishes private names, empty output, nested repositories and active tabs', async (t) => {
  const f = await setup(t);
  const directory = path.join(f.root, 'review');
  await writeFile(path.join(f.work, '.git', 'info', 'exclude'), 'dist/\n');
  await git(f.work, 'worktree', 'add', '-b', 'topic', directory);
  const [main, tree] = (await f.call<AppState>('refresh')).worktrees[f.work];
  assert.match((await f.call<RemovalReview>('worktreeRemovalReview', main)).blocker!, /principale/);
  await assert.rejects(
    f.call('manageWorktree', { kind: 'remove', tree, active: directory }),
    /altro worktree/,
  );
  const output = path.join(directory, 'dist');
  await mkdir(path.join(output, 'empty'), { recursive: true });
  for (const name of ['private_key.backup', 'credentials.json', '.ssh', 'archive.SQL', 'file.env.local'])
    await writeFile(path.join(output, name), 'fixture contents');
  const review = () => f.call<RemovalReview>('worktreeRemovalReview', tree);
  const snapshot = await review();
  assert.deepEqual(snapshot.generated, ['dist/empty/']);
  assert.deepEqual(snapshot.attention, [
    'dist/.ssh',
    'dist/archive.SQL',
    'dist/credentials.json',
    'dist/file.env.local',
    'dist/private_key.backup',
  ]);
  assert.ok(!JSON.stringify(snapshot).includes('fixture contents'));
  await mkdir(path.join(output, '.git'));
  await assert.rejects(review(), /annidato/);
  assert.equal(await readFile(path.join(output, 'private_key.backup'), 'utf8'), 'fixture contents');
});

test('partial fetch records the first update in Git, leaves files intact and recovers on retry', async (t) => {
  const f = await setup(t);
  await f.call('push');
  const base = await git(f.work, 'rev-parse', 'HEAD');
  const peer = await f.peer();
  const next = await f.commit(peer, 'remote update');
  await git(peer, 'push');
  const missing = path.join(f.root, 'missing.git');
  await git(f.work, 'remote', 'add', 'z-second', missing);
  await makeLocalChanges(f.work);
  await assert.rejects(f.call('fetch'), /missing\.git|remote repository/);
  assert.equal(await git(f.work, 'rev-parse', 'origin/main'), next);
  assert.equal(await git(f.work, 'for-each-ref', 'refs/remotes/z-second/'), '');
  assert.equal(await git(f.work, 'rev-parse', 'HEAD'), base);
  await assertLocalChanges(f.work);
  await git(f.work, 'remote', 'set-url', 'z-second', f.remote);
  await f.call('fetch');
  for (const remote of ['origin', 'z-second'])
    assert.equal(await git(f.work, 'rev-parse', remote + '/main'), next);
  assert.equal(await git(f.work, 'rev-parse', 'HEAD'), base);
  await assertLocalChanges(f.work);
});

test('rejected push preserves both tips until a verified retry and does not publish other refs', async (t) => {
  const f = await setup(t);
  await f.call('push');
  const base = await git(f.remote, 'rev-parse', 'main');
  const next = await f.commit(f.work, 'next');
  await git(f.work, 'branch', 'private');
  const hook = path.join(f.remote, 'hooks', 'pre-receive');
  await writeFile(hook, '#!/bin/sh\necho fixture-denied >&2\nexit 1\n', { mode: 0o700 });
  await assert.rejects(f.call('push'), /fixture-denied|hook declined/);
  assert.equal(await git(f.remote, 'rev-parse', 'main'), base);
  assert.equal(await git(f.work, 'rev-parse', 'HEAD'), next);
  await rm(hook);
  await f.call('push');
  assert.equal(await git(f.remote, 'rev-parse', 'main'), next);
  assert.equal(await git(f.remote, 'for-each-ref', '--format=%(refname)', 'refs/heads'), 'refs/heads/main');
});

test('an already integrated hash and missing or stale merge sources cannot move the target', async (t) => {
  const f = await setup(t);
  const hash = await git(f.work, 'rev-parse', 'HEAD');
  const preview = (source: object, target = 'main') => f.call<MergePreview>('previewMerge', source, target);
  await assert.rejects(preview({ hash: 'x' }), /Origine non valida/);
  await assert.rejects(preview({ hash }, 'absent'), /destinazione|Destinazione/);
  await assert.rejects(preview({ hash, reference: 'refs/heads/main' }), /coincidono|divers|stesso/);
  const p = await preview({ hash });
  assert.deepEqual(p.commits, []);
  await assert.rejects(f.call('executeMerge', p.plan, 'auto'), /Nessun commit da integrare/);
  await git(f.work, 'switch', '-c', 'other');
  const orphan = await f.commit(f.work, 'unreachable');
  await git(f.work, 'switch', 'main');
  await git(f.work, 'branch', '-D', 'other');
  await assert.rejects(preview({ hash: orphan }), /non raggiungibile/);
  assert.equal(await git(f.work, 'rev-parse', 'HEAD'), hash);
  assert.equal(await git(f.work, 'status', '--porcelain'), '');
});
