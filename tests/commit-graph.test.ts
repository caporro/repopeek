import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildCommitGraph, GRAPH_COLOR_COUNT } from '../src/shared/commit-graph';
import type { GraphCommit, GraphRow } from '../src/shared/commit-graph';

// Follow each parent edge through every intervening row, including shared paths.
function checkPaths(commits: GraphCommit[], rows: GraphRow[]) {
  rows.forEach((row, i) => {
    const parents = row.edges
      .filter((edge) => edge.start === 'node')
      .map((edge) => {
        assert.equal(edge.from, row.column);
        for (const next of rows.slice(i + 1)) {
          const incoming = next.edges.find((e) => e.start === 'top' && e.from === edge.to);
          assert(incoming, `missing edge after ${row.hash} to lane ${edge.to}`);
          assert.equal(incoming.color, edge.color);
          if (incoming.end === 'node') {
            assert.equal(incoming.to, next.column);
            return next.hash;
          }
          assert.equal(incoming.to, edge.to);
        }
        assert.fail(`unterminated edge after ${row.hash}`);
      });
    assert.deepEqual(parents, [...new Set(commits[i].parents)]);
  });
}

test('linear history and WIP keep a single lane connected to HEAD', () => {
  const graph = buildCommitGraph([
    { hash: 'wip', parents: ['head'] },
    { hash: 'head', parents: ['base'] },
    { hash: 'base', parents: [] },
  ]);
  assert.equal(graph.columns, 1);
  assert.deepEqual(
    graph.rows.map((row) => row.column),
    [0, 0, 0],
  );
  assert.equal(graph.rows[0].edges[0].start, 'node');
  assert.equal(graph.rows[1].edges[0].end, 'node');
  assert.equal(graph.rows[2].edges.length, 1);
});

test('merge parents occupy separate lanes and converge on the shared ancestor', () => {
  const graph = buildCommitGraph([
    { hash: 'merge', parents: ['main', 'feature'] },
    { hash: 'main', parents: ['base'] },
    { hash: 'feature', parents: ['base'] },
    { hash: 'base', parents: [] },
  ]);
  assert.equal(graph.columns, 2);
  assert.deepEqual(
    graph.rows.map((row) => row.column),
    [0, 0, 1, 0],
  );
  assert.deepEqual(
    graph.rows[0].edges.map((edge) => edge.to),
    [0, 1],
  );
  assert(graph.rows[2].edges.some((edge) => edge.start === 'node' && edge.from === 1 && edge.to === 0));
  assert.equal(graph.rows[3].color, graph.rows[0].color);
});

test('WIP stays connected to HEAD when another branch appears first; paging does not move existing nodes', () => {
  const firstPage = [
    { hash: 'wip', parents: ['head'] },
    { hash: 'remote', parents: ['remote-base'] },
    { hash: 'head', parents: ['base'] },
  ];
  const prefix = buildCommitGraph(firstPage);
  assert.deepEqual(
    prefix.rows.map((row) => row.column),
    [0, 1, 0],
  );
  const complete = buildCommitGraph([
    ...firstPage,
    { hash: 'remote-base', parents: ['base'] },
    { hash: 'base', parents: [] },
  ]);
  assert.deepEqual(complete.rows.slice(0, firstPage.length), prefix.rows);
  assert(complete.rows[1].edges.some((edge) => edge.from === 0 && edge.to === 0));
});

test('octopus merges and independent roots preserve every parent without duplicate lanes', () => {
  const graph = buildCommitGraph([
    { hash: 'merge', parents: ['a', 'b', 'c'] },
    { hash: 'independent', parents: [] },
    { hash: 'a', parents: ['base'] },
    { hash: 'b', parents: ['base'] },
    { hash: 'c', parents: ['base'] },
    { hash: 'base', parents: [] },
  ]);
  assert.equal(graph.columns, 4);
  assert.deepEqual(
    graph.rows[0].edges.map((edge) => edge.to),
    [0, 1, 2],
  );
  assert.equal(graph.rows.at(-1)!.column, 0);
});

test('pinned first parents stay on the left when side branches reach two ancestors first', () => {
  const commits = [
    { hash: 'main', parents: ['6314783', 'other-a', 'other-b'] },
    { hash: 'other-a', parents: ['1b1a004'] },
    { hash: 'other-b', parents: ['a5858ff'] },
    { hash: '6314783', parents: ['1b1a004'] },
    { hash: 'side', parents: ['base'] },
    { hash: '1b1a004', parents: ['a5858ff'] },
    { hash: 'a5858ff', parents: ['base', 'feature'] },
    { hash: 'feature', parents: ['base'] },
    { hash: 'base', parents: [] },
  ];
  const { rows } = buildCommitGraph(commits, 'main');
  checkPaths(commits, rows);
  assert.deepEqual(
    rows.filter((row) => row.pinned).map((row) => row.hash),
    ['main', '6314783', '1b1a004', 'a5858ff', 'base'],
  );
  for (const row of rows) {
    assert.equal(row.column === 0, row.pinned);
    if (row.pinned) assert.equal(row.color, rows[0].color);
  }
  for (const row of [rows[5], rows[6], rows[8]]) {
    assert(row.edges.some((e) => e.start === 'top' && e.from !== 0 && e.end === 'node' && e.to === 0));
  }
  for (let i = 1; i < commits.length; i++) {
    assert.deepEqual(buildCommitGraph(commits.slice(0, i), 'main').rows, rows.slice(0, i));
  }
});

test('a pinned tip outside the first page leaves a reserved but empty lane', () => {
  const firstPage = [
    { hash: 'wip', parents: ['feature'] },
    { hash: 'feature', parents: ['main'] },
    { hash: 'separate', parents: [] },
  ];
  const prefix = buildCommitGraph(firstPage, 'main');
  assert.deepEqual(
    prefix.rows.map((row) => row.column),
    [1, 1, 2],
  );
  assert(prefix.rows.every((row) => row.edges.every((edge) => edge.from !== 0 && edge.to !== 0)));
  const commits = [...firstPage, { hash: 'main', parents: [] }];
  const { rows } = buildCommitGraph(commits, 'main');
  assert.deepEqual(rows.slice(0, firstPage.length), prefix.rows);
  assert.equal(rows[3].column, 0);
  checkPaths(commits, rows);
});

test('WIP shares the pinned HEAD lane while a remote child converges at HEAD', () => {
  const commits = [
    { hash: 'wip', parents: ['head'] },
    { hash: 'remote', parents: ['head'] },
    { hash: 'head', parents: ['base'] },
    { hash: 'base', parents: [] },
  ];
  const { rows } = buildCommitGraph(commits, 'head');
  assert.deepEqual(
    rows.map((row) => row.column),
    [0, 1, 0, 0],
  );
  assert.deepEqual(
    rows.map((row) => row.pinned),
    [true, false, true, true],
  );
  checkPaths(commits, rows);
});

test('colors rotate around occupied lanes after the palette wraps', () => {
  const commits: GraphCommit[] = [{ hash: 'tip', parents: ['root', 'long'] }];
  for (let i = 0; i < GRAPH_COLOR_COUNT * 3; i++) {
    commits.push({ hash: `topic-${i}`, parents: [] });
  }
  commits.push({ hash: 'long', parents: ['root'] }, { hash: 'root', parents: [] });
  for (const pin of [undefined, 'tip']) {
    const { rows } = buildCommitGraph(commits, pin);
    checkPaths(commits, rows);
    for (const row of rows.slice(1, -2)) {
      const palette = new Set([row.color, ...row.edges.map((edge) => edge.color)]);
      assert.equal(palette.size, 3);
    }
  }
});

test('an octopus merge exhausts distinct colors before sharing any', () => {
  const parents = Array.from({ length: GRAPH_COLOR_COUNT + 2 }, (_, i) => `parent-${i}`);
  const commits = [{ hash: 'main', parents }, ...parents.map((hash) => ({ hash, parents: [] }))];
  const { rows } = buildCommitGraph(commits, 'main');
  checkPaths(commits, rows);
  assert.equal(
    new Set(rows[0].edges.slice(0, GRAPH_COLOR_COUNT).map((edge) => edge.color)).size,
    GRAPH_COLOR_COUNT,
  );
  assert(rows.every((row) => row.color >= 0 && row.color < GRAPH_COLOR_COUNT));
});

test('a new branch reuses a free lane without moving a pending merge parent', () => {
  const graph = buildCommitGraph([
    { hash: 'merge', parents: ['first-root', 'pending'] },
    { hash: 'first-root', parents: [] },
    { hash: 'other', parents: ['pending'] },
    { hash: 'pending', parents: [] },
  ]);
  assert.equal(graph.columns, 2);
  assert.deepEqual(
    graph.rows.map((row) => row.column),
    [0, 0, 0, 1],
  );
  const other = graph.rows[2];
  assert.notEqual(other.color, graph.rows[1].color);
  assert(other.edges.some((edge) => edge.start === 'top' && edge.from === 1 && edge.to === 1));
  assert(other.edges.some((edge) => edge.start === 'node' && edge.from === 0 && edge.to === 1));
});

test('duplicate parents produce exactly one edge per identity and retain first-parent order', () => {
  const input = [
    { hash: 'merge', parents: ['left', 'left', 'right', 'left'] },
    { hash: 'left', parents: ['base'] },
    { hash: 'right', parents: ['base'] },
    { hash: 'base', parents: [] },
  ];
  const { rows, columns } = buildCommitGraph(input);
  assert.equal(columns, 2);
  checkPaths(input, rows);
  assert.deepEqual(
    rows[0].edges.map((e) => e.to),
    [0, 1],
  );
});

test('independent roots rotate palette in order and skip the reserved pinned color', () => {
  const input = Array.from({ length: GRAPH_COLOR_COUNT + 2 }, (_, i) => ({ hash: String(i), parents: [] }));
  for (const pinned of [undefined, 'later']) {
    const start = pinned ? 1 : 0;
    const { rows } = buildCommitGraph(input, pinned);
    assert.deepEqual(
      rows.map((r) => r.color),
      input.map((_, i) => start + (i % (GRAPH_COLOR_COUNT - start))),
    );
    assert.ok(rows.every((r) => r.column === start && r.edges.length === 0));
  }
});
