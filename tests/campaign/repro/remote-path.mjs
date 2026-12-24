// Standalone regression reproducer. Always use two disposable, local bare remotes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { native } from '../../native.ts';

test('changing the path of a reviewed remote must invalidate the plan before any push', async (t) => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'rp-plan-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const [work, first, second] = ['work', 'first.git', 'second.git'].map((name) => path.join(root, name));
  const git = (cwd, ...args) =>
    execFileSync('/usr/bin/git', ['-C', cwd, '-c', 'core.hooksPath=/dev/null', ...args], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
  const service = (method, ...args) => native('service', path.join(root, 'settings.json'), method, ...args);
  for (const bare of [first, second]) git(root, 'init', '--bare', '-b', 'release', bare);
  git(root, 'init', '-b', 'topic', work);
  git(work, 'config', 'user.name', 'Test');
  git(work, 'config', 'user.email', 'test@localhost');
  git(work, 'commit', '--no-gpg-sign', '--allow-empty', '-m', 'Reviewed');
  git(work, 'remote', 'add', 'origin', first);
  git(work, 'config', 'branch.topic.remote', 'origin');
  git(work, 'config', 'branch.topic.merge', 'refs/heads/release');
  await service('add', [work]);
  const plan = await service('pushPlan', work);
  assert.equal(plan.target, 'release');
  assert.equal(plan.head, git(work, 'rev-parse', 'HEAD'));
  git(work, 'remote', 'set-url', 'origin', second);
  const outcome = await service('push', work, plan).then(
    () => 'accepted',
    (e) => e.message,
  );
  assert.deepEqual(
    [first, second].map((repo) => git(repo, 'for-each-ref', '--format=%(refname)')),
    ['', ''],
    'An obsolete confirmation must not write either remote',
  );
  assert.match(outcome, /destinazione|cambiat/i);
});
