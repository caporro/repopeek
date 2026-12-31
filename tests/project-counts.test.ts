import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ignoredThrough,
  restoreLine,
  outgoingGroups,
  projectCounts,
  type Inventory,
} from '../src/shared/project-counts';
import type { Worktree } from '../src/shared/types';

const tree = (path: string, head: string, branch: string | null = path): Worktree => ({
  path,
  head,
  branch,
  main: false,
  available: true,
  locked: null,
  prunable: null,
});
const data: Inventory = {
  githubRepo: 'caporro/kinetios-ops',
  topology: 'audit prod\ntests feature\nfeature prod\nprod root\nroot',
  refs: [
    ['refs/tags/v0.1.30', 'feature', ''],
    ['refs/tags/v0.1.29', 'prod', ''],
    ['refs/heads/Audit', 'audit', ''],
    ['refs/heads/test', 'tests', 'refs/remotes/origin/feature'],
    ['refs/heads/feature', 'feature', 'refs/remotes/origin/feature'],
    ['refs/remotes/origin/feature', 'feature', ''],
    ['refs/remotes/origin/main', 'prod', ''],
  ],
  files: { Audit: 1, test: 2 },
};
const trees = [tree('Audit', 'audit'), tree('test', 'tests')];
test('a merged ancestor appears once per branch, and a missing upstream stays visible', () => {
  const { groups, total } = outgoingGroups({
    refs: [
      ['refs/heads/topic', 'merge', 'refs/remotes/origin/gone'],
      ['refs/heads/old', 'shared', ''],
    ],
    trees: [],
    commits: [
      ['merge', ['a', 'b'], 'Merge'],
      ['a', ['shared'], 'First'],
      ['b', ['shared'], 'Second'],
      ['shared', [], 'Base'],
    ],
  });
  assert.equal(total, 4);
  assert.equal(groups[0].missing, true);
  assert.equal(groups[0].upstream, 'origin/gone');
  assert.equal(groups[0].commits.length, 4);
  assert.equal(groups[0].commits[3].owners, 2);
});
test('production takes priority over newer tag, unique commits across all branches and independent pending files', () => {
  const s = projectCounts(data, trees, { sha: 'prod', version: 'v0.1.29' });
  assert.equal(s.bases[0].count, 3);
  assert.equal(s.bases[0].prod, true);
  assert.equal(s.local, 2);
  assert.equal(s.files, 3);
  assert.equal(s.trees.Audit.local, 1);
  assert.equal(s.trees.test.ahead, 1);
  assert.equal(s.trees.test.behind, 0);
  const published: Inventory = {
    ...data,
    refs: [
      ...data.refs,
      ['refs/remotes/origin/Audit', 'audit', ''],
      ['refs/remotes/origin/test', 'tests', ''],
    ],
  };
  const after = projectCounts(published, trees, { sha: 'prod' });
  assert.equal(after.bases[0].count, 3);
  assert.equal(after.local, 0);
  assert.equal(after.trees.test.ahead, 1);
});
test('newest tag fallback, unknown production, no available baseline, detached work and unavailable files', () => {
  const s = projectCounts(data, trees, { sha: 'missing' });
  assert.equal(s.unknownProd, true);
  assert.equal(s.bases[0].label, 'v0.1.30');
  assert.equal(s.bases[0].count, 2);
  const noTag = projectCounts(
    {
      ...data,
      topology: 'detached audit\n' + data.topology,
      refs: data.refs.filter(([r]) => !r.startsWith('refs/tags/')),
    },
    [...trees, tree('preview', 'detached', null)],
  );
  assert.equal(noTag.bases.length, 0);
  assert.equal(noTag.incomplete, true);
  assert.equal(noTag.trees.preview.detached, true);
  assert.equal(noTag.trees.preview.local, 2);
  assert.equal(noTag.local, 3);
});
test('divergent upstream and merge parents have distinct counts, tags alone do not introduce work', () => {
  const s = projectCounts(
    {
      ...data,
      topology: 'orphan root\nmerge audit tests\n' + data.topology,
      refs: [
        ...data.refs,
        ['refs/heads/all', 'merge', 'refs/remotes/origin/main'],
        ['refs/heads/topic', 'audit', 'refs/remotes/origin/feature'],
        ['refs/tags/old', 'orphan', ''],
      ],
    },
    [tree('topic', 'audit'), tree('all', 'merge')],
    { sha: 'prod' },
  );
  assert.equal(s.bases[0].count, 4);
  assert.deepEqual(new Set(ignoredThrough(s, 'merge')), new Set(['merge', 'audit', 'tests', 'feature']));
  assert.equal(s.trees.topic.ahead, 1);
  assert.equal(s.trees.topic.behind, 1);
  assert.equal(s.trees.all.ahead, 4);
  assert.equal(s.local, 3);
});
test('WorkLume separates production, latest other-line tag, unrelated forks and cross-line merge', () => {
  const s = projectCounts(
    {
      githubRepo: 'caporro/service',
      topology: 'mixed x y\nx one\ny two\nother root\none root\ntwo root\nroot',
      files: {},
      refs: [
        ['refs/tags/v1.7.19', 'x', ''],
        ['refs/tags/v1.7.18', 'one', ''],
        ['refs/tags/v2.0.24-full', 'two', ''],
        ['refs/heads/other', 'other', ''],
        ['refs/heads/mix', 'mixed', ''],
        ['refs/remotes/origin/v1.7', 'x', ''],
        ['refs/heads/v2.0', 'y', ''],
      ],
    },
    [],
    { sha: 'one', version: 'v1.7.18' },
  );
  assert.deepEqual(
    s.bases.map((b) => [b.label, b.prod, b.count]),
    [
      ['v1.7.18', true, 1],
      ['v2.0.24-full', false, 1],
    ],
  );
  assert.equal(s.other, 2);
  assert.deepEqual(ignoredThrough(s, 'mixed'), ['mixed']);
  assert.deepEqual(ignoredThrough(s, 'x'), ['x']);
});

test('zero files are known, equal tips have exact zero divergence and unavailable trees are excluded', () => {
  const clean = tree('feature', 'feature');
  const unavailable = { ...tree('external', 'wrong'), available: false };
  const result = projectCounts({ ...data, files: { feature: 0, external: 99 } }, [clean, unavailable]);
  assert.equal(result.incomplete, false);
  assert.equal(result.files, 0);
  assert.deepEqual(result.trees, {
    feature: { local: 0, files: 0, upstream: 'origin/feature', ahead: 0, behind: 0, detached: false },
  });
});

test('a detached checkout owns its commits, and a snapshot with orphans has to be reread', () => {
  const detached = tree('separate', 'child', null);
  const outgoing = outgoingGroups({
    trees: [detached],
    refs: [],
    commits: [['child', ['published'], 'pending']],
  });
  assert.equal(outgoing.total, 1);
  assert.equal(outgoing.groups[0].branch, null);
  assert.equal(outgoing.groups[0].tree, detached);
  assert.throws(
    () => outgoingGroups({ trees: [], refs: [], commits: [['orphan', [], 'lost tip']] }),
    /Aggiorna/,
  );
});

test('ignoring through a commit follows ancestry, leaves Git counts intact and never hides new work', () => {
  const prod = { sha: 'prod' };
  const initial = projectCounts(data, trees, prod);
  const ignored = ignoredThrough(initial, 'tests');
  assert.deepEqual(new Set(ignored), new Set(['feature', 'tests']));
  const result = projectCounts(data, trees, prod, undefined, ignored);
  assert.deepEqual(restoreLine(result), []);
  assert.deepEqual(new Set(ignoredThrough(result, 'audit')), new Set(['feature', 'tests', 'audit']));
  assert.equal(result.bases[0].count, 1);
  assert.equal(result.bases[0].ignored, 2);
  assert.equal(result.bases[0].hash, 'prod');
  assert.deepEqual(result.outgoing, initial.outgoing);
  assert.deepEqual(result.integration, initial.integration);
  assert.deepEqual(result.trees, initial.trees);
  assert.equal(result.files, initial.files);
  const next = projectCounts(
    {
      ...data,
      topology: 'new tests\n' + data.topology,
      refs: [...data.refs, ['refs/heads/next', 'new', '']],
    },
    trees,
    prod,
    undefined,
    ignored,
  );
  assert.equal(next.bases[0].count, 2);
  assert.equal(projectCounts(data, trees, { sha: 'tests' }, undefined, ignored).bases[0].ignored, 0);
  assert.equal(projectCounts(data, trees, prod, undefined, ['gone']).bases[0].count, 3);
});
