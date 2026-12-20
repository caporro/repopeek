import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildBranchGraph } from '../src/shared/branch-graph';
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

test('linear, fast-forwarded and coincident tips have their own lanes without new commits or parents', () => {
  const { rows, columns } = buildBranchGraph(ops.commits, { ...options, pin: auto });
  const original = buildCommitGraph(ops.commits, 'prod');
  assert.deepEqual(
    rows.map(({ badges, segments, ...row }) => row),
    original.rows,
  );
  assert.deepEqual(
    rows.slice(0, 3).map((row) => row.column),
    [1, 0, 0],
  );
  assert.deepEqual(
    rows[0].badges?.map((b) => b.name),
    ['work', 'origin/work'],
  );
  assert.notEqual(rows[0].badges?.[1].lane?.column, rows[0].column);
  assert.equal(rows[1].segments?.[0].part, 'join');
  assert.equal(rows[3].segments?.length, 1);
  const lanes = rows[4].badges!.map((b) => b.lane!);
  assert.deepEqual(
    lanes.map((lane) => lane.name),
    ['deploy', 'ui', 'board'],
  );
  assert.equal(new Set([rows[4].column, ...rows[4].segments!.map((s) => s.column)]).size, 5);
  assert.equal(new Set([rows[4].color, ...rows[4].segments!.map((s) => s.color)]).size, 5);
  assert.equal(columns, 5);
  assert.deepEqual(
    rows[5].segments?.map((s) => s.column),
    lanes.map((l) => l.column),
  );
  assert.equal(rows[6].segments, undefined);
  assert.equal(rows[7].segments?.[0].part, 'root');
});

test('manual pin, no pin and hidden branches do not collapse other visible tips', () => {
  for (const pin of [undefined, 'refs/heads/main', 'refs/heads/ui']) {
    const { rows } = buildBranchGraph(ops.commits, { ...options, pin });
    assert(rows[1].badges?.[0].lane);
    assert(rows[3].badges?.[0].lane);
    assert.equal(new Set(rows[4].badges?.map((b) => b.lane?.column ?? rows[4].column)).size, 3);
  }
  const visible = filterGraph(ops, lookup, 'work', { hidden: ['refs/heads/ui'], solo: [] });
  const filtered = buildBranchGraph(visible.commits, { ...options, pin: auto });
  assert.deepEqual(
    filtered.rows[4].badges?.map((b) => b.name),
    ['deploy', 'board'],
  );
  const solo = filterGraph(ops, lookup, 'work', { hidden: [], solo: ['refs/heads/ui'] });
  assert.equal(buildBranchGraph(solo.commits, options).columns, 1);
});

test('a new topic at the same SHA as origin/main has a separate lane all the way up to WIP', () => {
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
  assert.equal(rows[0].hash, 'wip');
  assert.equal(rows[2].badges?.[1].pinned, true);
  assert.equal(rows[2].column, 0);
  assert.equal(rows[2].badges?.[0].lane?.column, rows[0].column);
  assert.notEqual(rows[0].column, rows[1].column);
  assert.notEqual(rows[0].column, rows[2].column);
  assert.deepEqual(
    rows.flatMap((r) => r.segments!.map((s) => s.part)),
    ['wip', 'through', 'head', 'tip', 'join'],
  );
  assert(rows.every((r) => r.segments!.every((s) => s.color === rows[0].color)));
});

test('natural merge lanes, interleaved histories and the shared commit are kept distinct', () => {
  const commits = [
    commit('merge', ['a', 'feature'], ['main']),
    commit('a', ['root'], ['topic']),
    commit('feature', ['root'], ['feature']),
    commit('root', []),
  ];
  const { rows } = buildBranchGraph(commits, { ...options, pin: 'refs/heads/main' });
  assert.equal(rows[0].edges.length, 2);
  assert.equal(rows[2].badges?.[0].lane, undefined);
  assert.equal(rows[2].segments?.[0].part, 'through');
  assert.equal(rows[2].segments?.[0].column, rows[1].badges?.[0].lane?.column);
  assert.notEqual(rows[2].segments?.[0].column, rows[2].column);
  assert.equal(rows[3].segments?.[0].part, 'join');
});

test('width depends on simultaneous branches, and ordinary WIP follows the active branch', () => {
  const commits = Array.from({ length: 300 }, (_, i) =>
    commit(String(i), i === 299 ? [] : [String(i + 1)], [String(i)]),
  );
  const graph = buildBranchGraph(commits, {
    current: '0',
    pending: true,
    head: '0',
    pin: 'refs/heads/1',
  });
  assert.equal(graph.columns, 3);
  assert.equal(graph.rows[0].column, graph.rows[1].column);
  assert.equal(graph.rows[0].color, graph.rows[1].color);
  assert.equal(graph.rows[0].edges.length, 1);
});

test('WorkLume: all four labels have a position, just one real commit and no synthetic tag lane', () => {
  const local = 'codex/worklume-test-https';
  const commits = [
    commit('12947ba', ['7493f52'], [local], ['origin/' + local, 'origin/v2.0'], ['v2.0.24-full']),
    commit('7493f52', ['left', 'right']),
    commit('left', ['base']),
    commit('right', ['base']),
    commit('base', []),
  ];
  const graph = buildBranchGraph(commits, { current: 'fix' });
  const row = graph.rowForHash('12947ba')!;
  assert.equal(graph.rows.length, commits.length);
  assert.equal(row.badges?.length, 4);
  assert.equal(new Set(row.badges?.map((b) => b.lane?.color ?? row.color)).size, 3);
  assert.equal(new Set(row.badges?.map((b) => b.lane?.column ?? row.column)).size, 3);
  assert.equal(row.badges?.at(-1)?.lane, undefined);
  assert.equal(row.badges?.at(-1)?.kind, 'tag');
  assert.equal(graphRowHeight(row), badgeCenter(3) + 14);
  assert.equal(graph.rows[1].edges.filter((e) => e.start === 'node').length, 2);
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
