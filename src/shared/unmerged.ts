import type { Inventory } from './project-counts';

const heads = 'refs/heads/';
const remotes = 'refs/remotes/';

export type Topic = {
  name: string;
  hash: string;
  refs: string[];
  commits: string[];
  published: number;
  containedIn: string[];
  target?: string;
};

export function topicName(topic: Topic) {
  return topic.refs[0].startsWith(heads) ? topic.name : topic.refs[0].slice(remotes.length);
}

// Use the union of destination histories for the project total. A preview
// always compares against just one local destination.
export function unmergedBranches(
  data: Inventory,
  graph: Map<string, string[]>,
  published: Set<string>,
  requested?: string[],
) {
  const local = new Map(
    data.refs.filter(([ref]) => ref.startsWith(heads)).map(([ref, hash]) => [ref.slice(heads.length), hash]),
  );
  const available = [...local.keys()].sort();
  const standard = ['main', 'master'].find((b) => local.has(b));
  const lines = data.githubRepo === 'caporro/service' ? ['v1.7', 'v2.0'].filter((b) => local.has(b)) : [];
  const targets = requested?.length
    ? requested
    : lines.length
      ? lines
      : standard
        ? [standard]
        : available.length === 1
          ? available
          : [];
  const ready = targets.length > 0 && targets.every((t) => graph.has(local.get(t) ?? ''));
  const groups: Topic[] = [];
  const result = {
    available,
    targets,
    ready,
    groups,
    incoming: [] as string[],
    total: 0,
    independent: 0,
    solo: [] as string[],
  };
  if (!ready) return result;
  const integrated = new Map<string, string | null>();
  // Local merges awaiting push and merges already on origin are both integrated.
  const refs = new Map(data.refs.map(([ref, hash]) => [ref, hash]));
  for (const target of targets) {
    const remoteRef = remotes + 'origin/' + target;
    const remote = refs.get(remoteRef);
    const visited = new Set<string>();
    function include(tip: string) {
      const stack = [tip];
      while (stack.length) {
        const hash = stack.pop()!;
        if (visited.has(hash)) continue;
        visited.add(hash);
        integrated.set(hash, integrated.has(hash) ? null : target);
        for (const parent of graph.get(hash) ?? []) stack.push(parent);
      }
    }
    result.solo.push(heads + target);
    include(local.get(target)!);
    if (remote && graph.has(remote)) {
      result.solo.push(remoteRef);
      if (!visited.has(remote)) {
        result.incoming.push(target);
        include(remote);
      }
    }
  }

  const byName = new Map<string, Topic>();
  for (const [ref, hash] of data.refs) {
    if (integrated.has(hash) || !graph.has(hash)) continue;
    const isLocal = ref.startsWith(heads);
    if (!isLocal && !ref.startsWith(remotes)) continue;
    const name = isLocal ? ref.slice(heads.length) : ref.slice(ref.indexOf('/', remotes.length) + 1);
    if (name === 'HEAD') continue;
    const key = hash + ':' + name;
    let group = byName.get(key);
    if (!group) {
      group = { name, hash, refs: [], commits: [], published: 0, containedIn: [] };
      byName.set(key, group);
      groups.push(group);
    }
    if (isLocal) group.refs.unshift(ref);
    else group.refs.push(ref);
    result.solo.push(ref);
  }

  const tips = new Map(groups.map((g) => [g.hash, g]));
  const distinct = new Set<string>();
  for (const group of groups) {
    const stack = [group.hash];
    const seen = new Set<string>();
    const candidates = new Set<string>();
    while (stack.length) {
      const hash = stack.pop()!;
      if (seen.has(hash)) continue;
      seen.add(hash);
      if (integrated.has(hash)) {
        const owner = integrated.get(hash);
        if (owner) candidates.add(owner);
        continue;
      }
      const parents = graph.get(hash);
      if (!parents) continue;
      group.commits.push(hash);
      distinct.add(hash);
      if (published.has(hash)) group.published++;
      if (hash !== group.hash && tips.has(hash)) tips.get(hash)!.containedIn.push(topicName(group));
      for (const parent of parents) stack.push(parent);
    }
    group.target = targets.length === 1 ? targets[0] : candidates.size === 1 ? [...candidates][0] : undefined;
  }
  // Different branch names can point to the exact same tip.
  for (const group of groups) group.containedIn = tips.get(group.hash)!.containedIn;
  result.total = distinct.size;
  result.independent = [...tips.values()].filter((g) => !g.containedIn.length).length;
  return result;
}

export type IntegrationSummary = ReturnType<typeof unmergedBranches>;
