import assert from 'node:assert/strict';
import { test } from 'node:test';
import { graphReferences, searchCommitHashes, toggleGraphFilter } from '../src/shared/graph-explorer';
import type { GraphCommitMeta } from '../src/shared/types';

const commits: GraphCommitMeta[] = [
  {
    hash: '8e3cc21',
    subject: 'Fix (UI): pin',
    author: 'Claudio',
    authoredAt: '',
    parents: ['3ff2dc1'],
    branches: ['main', 'fix/12'],
    remoteBranches: ['origin/main'],
    tags: ['main', 'v0.1.0'],
  },
  {
    hash: '3ff2dc1',
    subject: 'Add UI [preview]',
    author: 'Zoë',
    authoredAt: '',
    parents: [],
    branches: ['fix/2'],
    remoteBranches: ['origin/fix/2'],
    tags: ['v0.0.2'],
  },
];

test('search finds a commit once by subject, author, abbreviated hash, branch, remote or tag', () => {
  for (const query of ['(ui)', ' ClaudIO ', '8E3CC', 'main', 'Origin/Mai', 'v0.1.0']) {
    assert.deepEqual(searchCommitHashes(commits, query), ['8e3cc21']);
  }
  for (const query of ['[pre', 'ZOË', 'FIX/2']) {
    assert.deepEqual(searchCommitHashes(commits, query), ['3ff2dc1']);
  }
  assert.deepEqual(searchCommitHashes(commits, 'ui'), ['8e3cc21', '3ff2dc1']);
  assert.deepEqual(searchCommitHashes(commits, '   '), []);
  assert.deepEqual(searchCommitHashes(commits, '.*'), []);
});

test('reference picker groups and sorts tips, preserving full names when a tag and branch match', () => {
  const refs = graphReferences(commits);
  assert.deepEqual(
    refs.map(({ ref }) => ref),
    [
      'refs/heads/fix/2',
      'refs/heads/fix/12',
      'refs/heads/main',
      'refs/remotes/origin/fix/2',
      'refs/remotes/origin/main',
      'refs/tags/main',
      'refs/tags/v0.0.2',
      'refs/tags/v0.1.0',
    ],
  );
  assert.deepEqual(refs[0], { ref: 'refs/heads/fix/2', kind: 'branch', name: 'fix/2', hash: '3ff2dc1' });
  assert.deepEqual(commits[0].branches, ['main', 'fix/12']);
});

test('Solo and Hide toggle independently while remaining mutually exclusive for each ref', () => {
  const branch = 'refs/heads/main';
  const remote = 'refs/remotes/origin/main';
  const tag = 'refs/tags/main';
  const hidden = [branch, remote],
    solo = [tag];
  assert.deepEqual(toggleGraphFilter(hidden, solo, branch, 'solo'), {
    hidden: [remote],
    solo: [tag, branch],
  });
  assert.deepEqual(toggleGraphFilter(hidden, solo, tag, 'hide'), { hidden: [branch, remote, tag], solo: [] });
  assert.deepEqual(toggleGraphFilter(hidden, solo, branch, 'hide'), { hidden: [remote], solo });
  assert.deepEqual(toggleGraphFilter(hidden, solo, tag, 'solo'), { hidden, solo: [] });
  assert.deepEqual(hidden, [branch, remote]);
  assert.deepEqual(solo, [tag]);
});
