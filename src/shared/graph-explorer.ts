import type { GraphCommitMeta } from './types';

export type GraphReference = {
  ref: string;
  name: string;
  kind: 'branch' | 'remote' | 'tag';
  hash: string;
};

const kinds = [
  ['branches', 'branch', 'refs/heads/'],
  ['remoteBranches', 'remote', 'refs/remotes/'],
  ['tags', 'tag', 'refs/tags/'],
] as const;

/** Keep the graph's order and return a shared tip just once, even if several refs match. */
export function searchCommitHashes(commits: GraphCommitMeta[], query: string): string[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [];
  const matches = (value: string) => value.toLowerCase().includes(needle);
  const results: string[] = [];
  for (const commit of commits) {
    if (
      matches(commit.hash) ||
      matches(commit.subject) ||
      matches(commit.author) ||
      kinds.some(([field]) => commit[field].some(matches))
    )
      results.push(commit.hash);
  }
  return results;
}

export function graphReferences(commits: GraphCommitMeta[]): GraphReference[] {
  const refs: GraphReference[] = [];
  for (const commit of commits) {
    for (const [field, kind, prefix] of kinds) {
      for (const name of commit[field]) refs.push({ ref: prefix + name, name, kind, hash: commit.hash });
    }
  }
  const collator = new Intl.Collator('it', { numeric: true });
  return refs.sort((a, b) => a.kind.localeCompare(b.kind) || collator.compare(a.name, b.name));
}

/** A ref cannot be hidden and soloed at the same time. Leave the other choices intact. */
export function toggleGraphFilter(hidden: string[], solo: string[], ref: string, action: 'hide' | 'solo') {
  const without = (items: string[]) => items.filter((item) => item !== ref);
  const toggle = (items: string[]) => (items.includes(ref) ? without(items) : [...items, ref]);
  return {
    hidden: action === 'hide' ? toggle(hidden) : without(hidden),
    solo: action === 'solo' ? toggle(solo) : without(solo),
  };
}
