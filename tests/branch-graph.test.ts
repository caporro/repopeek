import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildBranchGraph, expandBadges } from '../src/shared/branch-graph';
import { graphOffsets, graphRowHeight, rowAt, badgeCenter } from '../src/shared/graph-layout';
import { buildCommitGraph } from '../src/shared/commit-graph';
import { filterGraph, graphLookup, resolvePin } from '../src/shared/graph-view';
import type { GraphCommitMeta, GraphIndex } from '../src/shared/types';

function commit(
  hash: string,
  parents: string[],
  branches: string[] = [],
  remoteBranches: string[] = [],
  tags: string[] = [],
): GraphCommitMeta {
  return { hash, parents, branches, remoteBranches, tags, subject: hash, author: '', authoredAt: '' };
}

const ops: GraphIndex = {
  head: 'work',
  defaultBranch: 'main',
  upstreams: { work: 'origin/work', main: 'origin/main', deploy: 'origin/main' },
  pushTargets: {},
  commits: [
    commit('work', ['prod'], ['work'], ['origin/work']),
    commit('prod', ['middle'], [], ['origin/main'], ['v3']),
    commit('middle', ['meta']),
    commit('meta', ['deploy'], ['meta'], [], ['v2']),
    commit('deploy', ['docs'], ['deploy', 'ui', 'board']),
    commit('docs', ['release']),
    commit('release', ['base'], [], [], ['v1']),
    commit('base', [], ['main']),
  ],
};
const lookup = graphLookup(ops);
const options = { current: 'work' };
const auto = resolvePin(lookup.tips, undefined, lookup.defaultBranch, options.current);

test('a stale local main leaves the default lane to origin/main while the pin remains overridable', () => {
  assert.equal(auto, 'refs/remotes/origin/main');
  assert.equal(resolvePin(lookup.tips, 'refs/heads/main', lookup.defaultBranch, 'work'), 'refs/heads/main');
  assert.equal(resolvePin(lookup.tips, null, lookup.defaultBranch, 'work'), undefined);
  for (const parents of [['prod'], ['other']]) {
    const local = commit('local', parents, ['main']);
    const remote = commit('prod', ['other'], [], ['origin/main']);
    const index = graphLookup({ ...ops, commits: [local, remote, commit('other', [])] });
    assert.equal(index.defaultBranch, 'main');
  }
});

test('labels never add columns or parent edges even on a long linear history', () => {
  for (const pin of [auto, undefined, 'refs/heads/main', 'refs/heads/ui']) {
    const graph = buildBranchGraph(ops.commits, { ...options, pin });
    const raw = buildCommitGraph(ops.commits, pin ? lookup.tips.get(pin) : undefined);
    assert.deepEqual(
      graph.rows.map(({ badges, ...row }) => row),
      raw.rows,
    );
    assert.equal(graph.columns, raw.columns);
    assert.deepEqual(
      graph.rows[4].badges?.map((b) => b.name),
      pin === 'refs/heads/ui' ? ['ui', 'deploy', 'board'] : ['deploy', 'ui', 'board'],
    );
    assert.equal(graph.rows[0].badges?.length, 1);
    assert.equal(graph.rows[0].badges?.[0].remote?.name, 'origin/work');
    assert.equal(graphRowHeight(graph.rows[0]), 28);
  }
  const commits = Array.from({ length: 300 }, (_, i) =>
    commit(String(i), i === 299 ? [] : [String(i + 1)], [String(i)], ['origin/' + i]),
  );
  assert.equal(buildBranchGraph(commits, options).columns, 1);
});

test('LoadMission: two independent tips stay visible until their common parent on pinned main', () => {
  const commits = [
    commit('audit', ['main'], ['audit'], ['origin/audit']),
    commit('tests', ['main'], ['tests'], ['origin/tests']),
    commit('main', [], ['main'], ['origin/main']),
  ];
  const { rows, columns } = buildBranchGraph(commits, { current: 'audit', pin: 'refs/heads/main' });
  assert.equal(columns, 3);
  assert.deepEqual(
    rows.map((r) => r.column),
    [1, 2, 0],
  );
  assert.deepEqual(
    rows.map((r) => r.badges?.length),
    [1, 1, 1],
  );
  assert.deepEqual(
    rows[2].edges.map((e) => [e.from, e.to, e.end]),
    [
      [1, 0, 'node'],
      [2, 0, 'node'],
    ],
  );
});

test('Lume: a real merge keeps two parents and three references on two labels', () => {
  const commits = [
    commit('merge', ['a', 'b'], ['deploy', 'main'], ['origin/main']),
    commit('a', ['base']),
    commit('b', ['base']),
    commit('base', []),
  ];
  const graph = buildBranchGraph(commits, { current: 'main', pin: 'refs/remotes/origin/main' });
  const row = graph.rows[0];
  assert.equal(row.column, 0);
  assert.equal(graph.columns, 2);
  assert.equal(row.edges.length, 2);
  assert.deepEqual(
    row.badges?.map((b) => b.name),
    ['main', 'deploy'],
  );
  assert.equal(row.badges?.[0].remote?.pinned, true);
  assert.equal(row.badges?.[0].current, true);
  assert.deepEqual(
    expandBadges(row.badges!).map((b) => b.name),
    ['main', 'origin/main', 'deploy'],
  );
});

test('filters act on local and remote refs separately and a fetch can split the pair', () => {
  for (const hidden of ['refs/heads/work', 'refs/remotes/origin/work']) {
    const view = filterGraph(ops, lookup, 'work', { hidden: [hidden], solo: [] });
    const labels = buildBranchGraph(view.commits, options).rows[0].badges!;
    assert.deepEqual(
      labels.map((b) => b.name),
      [hidden.startsWith('refs/heads/') ? 'origin/work' : 'work'],
    );
    assert(!labels[0].remote);
  }
  const split = buildBranchGraph(
    [commit('new', ['old'], ['work']), commit('old', [], [], ['origin/work'])],
    options,
  );
  assert.equal(split.columns, 1);
  assert.deepEqual(
    split.rows.map((r) => r.badges?.[0].name),
    ['work', 'origin/work'],
  );
});

test('WIP on a shared commit follows its actual HEAD even when the pinned name differs', () => {
  const commits = [
    commit('other', ['tip'], ['other']),
    commit('tip', ['base'], ['topic'], ['origin/main']),
    commit('base', []),
  ];
  const { rows } = buildBranchGraph(commits, {
    current: 'topic',
    pin: 'refs/remotes/origin/main',
    pending: true,
    head: 'tip',
  });
  assert.deepEqual(
    rows.map((r) => r.column),
    [0, 1, 0, 0],
  );
  assert.equal(rows[2].badges?.[1].pinned, true);
  assert.equal(rows[0].hash, 'wip');
  assert.equal(rows[0].edges.length, 1);
  assert.equal(rows[2].edges.filter((e) => e.end === 'node').length, 2);
});

test('independent WIPs sharing a pinned HEAD converge without swallowing a different branch', () => {
  const commits = [commit('topic', ['main'], ['topic']), commit('main', [], ['main', 'other'])];
  const graph = buildBranchGraph(commits, {
    current: 'main',
    pin: 'refs/heads/main',
    worktrees: [
      { path: '/main', head: 'main' },
      { path: '/topic', head: 'topic' },
      { path: '/other', head: 'main' },
    ],
  });
  assert.deepEqual(
    graph.rows.map((r) => r.hash),
    ['wip:/main', 'wip:/topic', 'wip:/other', 'topic', 'main'],
  );
  assert.deepEqual(
    graph.rows.map((r) => r.column),
    [0, 1, 2, 1, 0],
  );
  assert.equal(graph.rowForHash('main')!.edges.filter((e) => e.end === 'node').length, 3);
  assert.equal(graph.rowForHash('topic')!.edges.filter((e) => e.end === 'node').length, 1);
  assert.equal(graph.rowForHash('main')!.badges!.length, 2);
});

test('same-name tags, different names, and additional remotes remain individually visible', () => {
  const local = 'codex/worklume-test-https';
  const commits = [
    commit('tip', [], [local], ['origin/' + local, 'fork/' + local, 'origin/v2.0'], ['v2.0.24-full', local]),
  ];
  const graph = buildBranchGraph(commits, { current: 'fix', pin: 'refs/remotes/origin/' + local });
  const row = graph.rowForHash('tip');
  assert.ok(row);
  assert.equal(graph.rowForHash('missing'), undefined);
  assert.equal(graph.columns, 1);
  assert.equal(row.badges?.length, 5);
  assert.equal(row.badges?.[0].remote?.pinned, true);
  assert.deepEqual(
    row.badges?.map((b) => b.kind),
    ['branch', 'remote', 'remote', 'tag', 'tag'],
  );
  assert.equal(graphRowHeight(row), badgeCenter(4) + 14);
});
test('variable-height lookup tracks row boundaries, WIP and jumps across long histories', () => {
  const commits = Array.from({ length: 500 }, (_, i) =>
    commit(
      String(i),
      i === 499 ? [] : [String(i + 1)],
      i % 7 === 0 ? ['a' + i, 'b' + i] : [],
      [],
      i % 5 === 0 ? ['r' + i] : [],
    ),
  );
  const graph = buildBranchGraph(commits, { current: 'a0', pending: true, head: '0' });
  const offsets = graphOffsets(graph.rows);
  assert.equal(rowAt(offsets, -1), 0);
  assert.equal(graph.rowForHash('420'), graph.rows[421]);
  assert.equal(graph.rowForHash('not-found'), undefined);
  assert.equal(graphRowHeight(graph.rows[0]), 28);
  graph.rows.forEach((row, i) => {
    assert.equal(rowAt(offsets, offsets[i]), i);
    assert.equal(rowAt(offsets, offsets[i + 1] - 0.5), i);
    assert.equal(offsets[i + 1] - offsets[i], graphRowHeight(row));
  });
  assert.equal(rowAt(offsets, offsets.at(-1)!), graph.rows.length);
  assert.equal(rowAt(graphOffsets([]), 100), 0);
});
