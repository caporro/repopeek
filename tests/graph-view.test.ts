import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  ancestors,
  branchSync,
  filterGraph,
  graphBadges,
  graphLookup,
  reconcileCommit,
  resolvePin,
} from '../src/shared/graph-view';
import type { GraphIndex, GraphCommitMeta } from '../src/shared/types';

function entry(
  hash: string,
  parents: string[],
  branches: string[] = [],
  remoteBranches: string[] = [],
  tags: string[] = [],
): GraphCommitMeta {
  return { hash, parents, branches, remoteBranches, tags, author: 'Ada', subject: hash, authoredAt: '' };
}
const index: GraphIndex = {
  head: 'a',
  defaultBranch: 'main',
  upstreams: { main: 'origin/main', work: 'origin/work', other: 'refs/heads/main' },
  pushTargets: { main: 'fork/main' },
  commits: [
    entry('a', ['b', 'side'], ['main', 'other']),
    entry('r', ['b'], [], ['origin/main']),
    entry('z', ['side'], ['work'], ['origin/work'], ['v2']),
    entry('b', ['base']),
    entry('side', ['base'], [], [], ['v1']),
    entry('base', []),
  ],
};
const lookup = graphLookup(index);
test('refresh moves remote labels, keeps loaded files and drops unreachable selections', () => {
  const selected = {
    ...index.commits[2],
    body: 'Already loaded',
    changes: [],
    files: { modified: 0, added: 0, deleted: 0 },
  };
  assert.equal(reconcileCommit(selected, lookup.byHash), selected);
  const moved = new Map(lookup.byHash);
  moved.set('z', entry('z', ['side'], ['work'], [], ['v2']));
  const refreshed = reconcileCommit(selected, moved);
  assert.deepEqual(refreshed?.remoteBranches, []);
  assert.equal(refreshed?.files, selected.files);
  assert.equal(refreshed?.body, selected.body);
  moved.delete('z');
  assert.equal(reconcileCommit(selected, moved), undefined);
});
test('graph compares actual reachability, including merges, upstream, and a different push target', () => {
  assert.deepEqual(branchSync(index, lookup, 'main'), {
    upstream: 'origin/main',
    pushTarget: 'fork/main',
    ahead: 2,
    behind: 1,
  });
  assert.equal(branchSync(index, lookup, 'work').ahead, 0);
  assert.equal(branchSync(index, lookup, 'other').behind, 0);
  assert.doesNotThrow(() => branchSync(index, lookup, 'constructor'));
  assert.equal(branchSync(index, lookup, 'constructor').upstream, undefined);
  const missing = { ...index, upstreams: { main: 'origin/missing' } };
  assert.equal(branchSync(missing, lookup, 'main').ahead, undefined);
});
test('local, tracking branch, another remote and tag remain visible at one SHA', () => {
  const shared = entry('same', [], ['topic'], ['origin/topic', 'origin/v2.0'], ['v2.0.24-full']);
  const badges = graphBadges(shared, 'topic', 'refs/remotes/origin/v2.0');
  assert.deepEqual(
    badges.map((b) => b.name),
    ['topic', 'origin/v2.0', 'origin/topic', 'v2.0.24-full'],
  );
  assert(badges[0].current);
  assert(badges[1].pinned);
  assert.equal(badges[2].pinned, false);
  assert.equal(badges[3].kind, 'tag');
  assert.deepEqual(
    graphBadges(index.commits[0], 'other').map((b) => b.name),
    ['other', 'main'],
  );
  assert.deepEqual(
    graphBadges(entry('same', [], ['feature'], [], ['feature'])).map((b) => b.kind),
    ['branch', 'tag'],
  );
});
test('solo follows all parents, strips other labels, and supports a tag tip', () => {
  const solo = (ref: string) => filterGraph(index, lookup, 'main', { solo: [ref], hidden: [] });
  const result = solo('refs/heads/main');
  assert.deepEqual(
    result.commits.map((c) => c.hash),
    ['a', 'b', 'side', 'base'],
  );
  assert.deepEqual(result.commits[0].branches, ['main']);
  assert.equal(result.showCurrent, true);
  assert.deepEqual(
    solo('refs/tags/v1').commits.map((c) => c.hash),
    ['side', 'base'],
  );
  assert.equal(solo('refs/remotes/origin/main').showCurrent, false);
  assert.deepEqual(index.commits[0].branches, ['main', 'other']);
});
test('hide removes only exclusive history, preserves other tips and detached HEAD', () => {
  const hidden = ['refs/heads/work', 'refs/remotes/origin/work', 'refs/heads/other'];
  const filtered = filterGraph(index, lookup, 'main', { hidden, solo: [] });
  assert.deepEqual(
    filtered.commits.map((c) => c.hash),
    ['a', 'r', 'b', 'side', 'base'],
  );
  assert.deepEqual(filtered.commits[0].branches, ['main']);
  const detached = filterGraph({ ...index, head: 'z' }, lookup, 'Detached · z', { hidden, solo: [] });
  assert.ok(detached.commits.some((c) => c.hash === 'z'));
  assert.equal(
    filterGraph(index, lookup, 'main', { hidden: [], solo: ['refs/heads/gone'] }).commits.length,
    6,
  );
});
test('pin follows the chosen ref or repository default, explicit unpin remains unpinned', () => {
  assert.equal(resolvePin(lookup.tips, undefined, 'main', 'work'), 'refs/heads/main');
  assert.equal(
    resolvePin(lookup.tips, 'refs/remotes/origin/work', 'main', 'work'),
    'refs/remotes/origin/work',
  );
  assert.equal(resolvePin(lookup.tips, null, 'main', 'work'), undefined);
  assert.equal(resolvePin(lookup.tips, 'refs/heads/old', undefined, 'work'), 'refs/heads/work');
  assert.equal(ancestors(lookup.byHash, ['a', 'r']).size, 5);
});

test('unknown parents, cycles, stale filters and inherited branch names never invent upstreams', () => {
  const byHash = new Map([
    ['a', entry('a', ['b', 'unknown'])],
    ['b', entry('b', ['a'])],
  ]);
  assert.deepEqual([...ancestors(byHash, ['a'])], ['a', 'b']);
  const inherited = {
    ...index,
    upstreams: Object.create({ topic: 'origin/main' }),
    pushTargets: Object.create({ topic: 'fork/main' }),
  };
  assert.deepEqual(branchSync(inherited, lookup, 'topic'), { upstream: undefined, pushTarget: undefined });
  const detached = filterGraph(index, lookup, 'detached', {
    hidden: ['refs/heads/gone'],
    solo: ['refs/heads/missing'],
  });
  assert.equal(detached.showCurrent, true);
  assert.deepEqual(detached.commits, index.commits);
});
