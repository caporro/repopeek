import { test } from 'node:test';
import assert from 'node:assert/strict';
import { projectCounts, type Inventory } from '../src/shared/project-counts';
import { topicName } from '../src/shared/unmerged';

function inventory(
  topology: string,
  refs: Record<string, string>,
  githubRepo: string | null = null,
): Inventory {
  return {
    topology,
    githubRepo,
    files: {},
    refs: Object.entries(refs).map(([name, hash]) => ['refs/' + name, hash, '']),
  };
}

test('count work once across overlapping branches and aliases, including remote-only tips', () => {
  const data = inventory('c b\nb a\nd a\na', {
    'heads/main': 'a',
    'remotes/origin/main': 'a',
    'heads/old': 'a',
    'tags/extra': 'c',
    'remotes/origin/topic': 'c',
    'heads/topic': 'c',
    'heads/sub': 'b',
    'remotes/origin/other': 'd',
    'heads/alias': 'd',
  });
  const result = projectCounts(data, []).integration;
  assert.deepEqual(result.groups.map(topicName), ['topic', 'sub', 'origin/other', 'alias']);
  assert.deepEqual(result.groups[1].containedIn, ['topic']);
  assert.equal(result.groups[0].refs.length, 2);
  assert.equal(result.groups[0].published, 2);
  assert.equal(result.total, 3);
  assert.equal(result.independent, 2);
  assert.ok(!result.solo.includes('refs/heads/old'));
  assert.ok(result.solo.includes('refs/heads/main'));
  assert.ok(result.solo.includes('refs/remotes/origin/other'));
});

test('pushing leaves a topic visible, integrating it on either side of main clears it', () => {
  const data = inventory('merge a b\nb a\na', { 'heads/main': 'a', 'heads/topic': 'b' });
  assert.equal(projectCounts(data, []).integration.groups[0].published, 0);
  data.refs.push(['refs/remotes/origin/topic', 'b', '']);
  const pushed = projectCounts(data, []);
  assert.equal(pushed.local, 0);
  assert.equal(pushed.integration.groups.length, 1);
  data.refs.push(['refs/remotes/origin/main', 'merge', '']);
  const remote = projectCounts(data, []).integration;
  assert.equal(remote.groups.length, 0);
  assert.deepEqual(remote.incoming, ['main']);
  data.refs[0][1] = 'merge';
  data.refs.at(-1)![1] = 'a';
  const local = projectCounts(data, []).integration;
  assert.equal(local.total, 0);
  assert.deepEqual(local.incoming, []);
});

test('service follows both lines, flags ambiguous targets and keeps diverged refs distinct', () => {
  const data = inventory(
    't x\nu y\ns base\nx base\ny base\nbase',
    {
      'heads/v1.7': 'x',
      'heads/v2.0': 'y',
      'heads/topic': 't',
      'remotes/origin/topic': 'u',
      'heads/unsure': 's',
    },
    'caporro/service',
  );
  const result = projectCounts(data, []).integration;
  assert.deepEqual(result.groups.map(topicName), ['topic', 'origin/topic', 'unsure']);
  assert.deepEqual(
    result.groups.map((g) => g.target),
    ['v1.7', 'v2.0', undefined],
  );
  assert.equal(result.total, 3);
  assert.equal(projectCounts(data, [], undefined, ['deleted']).integration.ready, false);
  assert.deepEqual(projectCounts(data, [], undefined, ['topic', 'v2.0']).integration.groups.map(topicName), [
    'unsure',
  ]);
});

test('no arbitrary target for repositories with multiple nonstandard branches', () => {
  const data = inventory('x\ny', { 'heads/a': 'x', 'heads/b': 'y' });
  assert.equal(projectCounts(data, []).integration.ready, false);
  assert.equal(projectCounts(data, [], undefined, ['b']).integration.groups[0].name, 'a');
});

test('symbolic remote HEAD is never offered as a merge source even when its tip is ahead', () => {
  const result = projectCounts(
    inventory('c a\nb a\na', { 'heads/master': 'a', 'remotes/origin/HEAD': 'c', 'remotes/team/topic': 'b' }),
    [],
  ).integration;
  assert.deepEqual(result.targets, ['master']);
  assert.deepEqual(result.groups.map(topicName), ['team/topic']);
  assert.equal(result.total, 1);
  assert.deepEqual(result.solo, ['refs/heads/master', 'refs/remotes/team/topic']);
});
