import { test } from 'node:test';
import assert from 'node:assert/strict';
import { availableTrees, tabLabel, treeWips, worktreeSelection } from '../src/shared/worktree-tabs';
import type { Worktree } from '../src/shared/types';

const tree = (path: string): Worktree => ({
  path,
  main: false,
  head: '184f4595',
  branch: null,
  available: true,
  locked: null,
  prunable: null,
});
const a = tree('/code/service'),
  b = tree('/other/service'),
  x = tree('/0547/service'),
  y = tree('/1917/service');
function storage() {
  const data = new Map<string, string>();
  return () => ({
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => data.set(k, v),
    removeItem: (k: string) => data.delete(k),
  });
}
test('each project restores its selected path on restart even after changing branch', () => {
  const store = storage();
  const first = worktreeSelection(store);
  first.save(a.path, x.path);
  first.save(b.path, y.path);
  const second = worktreeSelection(store);
  assert.equal(second.restore(a.path, [a, { ...x, branch: 'new-name' }]), x.path);
  assert.equal(second.restore(b.path, [b, y]), y.path);
  second.save(a.path, a.path);
  assert.equal(worktreeSelection(store).restore(a.path, [a, x]), a.path);
  assert.equal(worktreeSelection(store).restore(b.path, [b, y]), y.path);
});
test('unavailable, stale or unrelated checkouts cannot become active tabs', () => {
  const store = storage();
  const tabs = worktreeSelection(store);
  for (const invalid of [{ ...x, available: false }, { ...x, prunable: 'missing' }, y]) {
    tabs.save(a.path, x.path);
    assert.equal(tabs.restore(a.path, [a, invalid]), a.path);
    assert.equal(worktreeSelection(store).restore(a.path, [a, x]), a.path);
  }
  assert.deepEqual(availableTrees([a, { ...x, prunable: 'gone' }, { ...y, available: false }]), [a]);
  assert.notEqual(tabLabel(x, [x, y]), tabLabel(y, [x, y]));
});
test('a session still remembers tabs without persistent storage', () => {
  const tabs = worktreeSelection(() => {
    throw new Error('unavailable');
  });
  tabs.save(a.path, x.path);
  tabs.setAll(a.path, true);
  assert.equal(tabs.isAll(a.path), true);
  assert.equal(tabs.restore(a.path, [a, x]), x.path);
  assert.equal(tabs.restore(b.path, [b, y]), b.path);
});

test('all and single views persist independently of each project’s active checkout', () => {
  const store = storage();
  const first = worktreeSelection(store);
  first.save(a.path, x.path);
  first.setAll(a.path, true);
  first.save(b.path, y.path);
  const second = worktreeSelection(store);
  assert.equal(second.isAll(a.path), true);
  assert.equal(second.restore(a.path, [a, x]), x.path);
  assert.equal(second.isAll(b.path), false);
  assert.equal(second.restore(b.path, [b, y]), y.path);
  assert.equal(second.restore(a.path, [a, y]), a.path);
  assert.equal(second.isAll(a.path), true);
  second.setAll(b.path, true);
  second.setAll(a.path, false);
  assert.equal(worktreeSelection(store).isAll(a.path), false);
  assert.equal(worktreeSelection(store).isAll(b.path), true);
});

test('WIPs use each available path, actual active file count and disambiguated detached labels', () => {
  const stats = { files: 2, local: 0, detached: true };
  const rows = treeWips(
    [a, x, y, { ...b, prunable: 'missing' }],
    {
      [a.path]: stats,
      [b.path]: stats,
      [x.path]: stats,
      [y.path]: stats,
    },
    { path: a.path, files: 0 },
  );
  assert.deepEqual(
    rows.map((w) => w.path),
    [x.path, y.path],
  );
  assert.notEqual(rows[0].label, rows[1].label);
  assert.equal(rows[1].files, 2);
  assert.equal(treeWips([a, x], undefined, { path: x.path, files: 1, head: 'new' })[0].head, 'new');
});

test('storage read failure falls back to one tab, then in-memory choices take precedence', () => {
  const session = worktreeSelection(() => {
    throw Error('disabled');
  });
  assert.equal(session.isAll(a.path), false);
  session.setAll(a.path, true);
  assert.equal(session.isAll(a.path), true);
  assert.equal(session.isAll(b.path), false);
  assert.deepEqual(
    treeWips(
      [{ ...a, head: '00000000' }],
      { [a.path]: { files: 2, local: 0, detached: true } },
      { path: b.path, files: 0 },
    ).map((wip) => wip.head),
    [undefined],
  );
});
