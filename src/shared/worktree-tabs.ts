import type { Worktree } from './types';
import type { Pending } from './project-counts';

export function availableTrees(trees: Worktree[]) {
  return trees.filter((tree) => tree.available && tree.prunable === null);
}

// The checkout path stays constant when a branch changes. Different worktrees
// can have the same HEAD, and multiple projects can have the same folder name.
export function worktreeSelection(storage: () => Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>) {
  const cache = new Map<string, string>();
  const modes = new Map<string, boolean>();
  const key = (root: string) => 'repopeek.worktree.' + root;
  const modeKey = (root: string) => 'repopeek.worktreeMode.' + root;
  // The aggregate tab still has a concrete checkout for diffs, staging and Git.
  function setAll(root: string, all: boolean) {
    modes.set(root, all);
    try {
      if (all) storage().setItem(modeKey(root), 'all');
      else storage().removeItem(modeKey(root));
    } catch {
      /* Retain the in-memory preference. */
    }
  }
  function isAll(root: string) {
    if (!modes.has(root)) {
      try {
        modes.set(root, storage().getItem(modeKey(root)) === 'all');
      } catch {
        return false;
      }
    }
    return modes.get(root)!;
  }
  function save(root: string, path: string) {
    cache.set(root, path);
    try {
      if (root === path) storage().removeItem(key(root));
      else storage().setItem(key(root), path);
    } catch {
      /* Keep the session choice when WebKit storage is unavailable. */
    }
  }
  function restore(root: string, trees: Worktree[] | undefined) {
    let path = cache.get(root);
    if (!path) {
      try {
        path = storage().getItem(key(root)) ?? undefined;
      } catch {
        return root;
      }
    }
    if (!path || path === root) return root;
    if (!trees?.length) return root;
    if (availableTrees(trees).some((t) => t.path === path)) return path;
    save(root, root);
    return root;
  }
  return { save, restore, isAll, setAll };
}

export function treeWips(
  trees: Worktree[],
  pending: Record<string, Pending> | undefined,
  active: { path: string; files: number; head?: string },
) {
  const open = availableTrees(trees);
  return open.flatMap((tree) => {
    const current = tree.path === active.path;
    const files = current ? active.files : pending?.[tree.path]?.files;
    if (!files) return [];
    const head = current ? active.head : tree.head;
    return [
      {
        path: tree.path,
        label: tabLabel(tree, open),
        branch: tree.branch,
        head: head && !/^0+$/.test(head) ? head : undefined,
        files,
      },
    ];
  });
}

export function tabLabel(tree: Worktree, trees: Worktree[]) {
  if (tree.branch) return tree.branch;
  const parts = tree.path.split('/');
  const peers = trees.filter((t) => !t.branch && t.path !== tree.path);
  let length = 1;
  while (
    length < parts.length &&
    peers.some((t) => t.path.split('/').slice(-length).join('/') === parts.slice(-length).join('/'))
  )
    length++;
  return parts.slice(-length).join('/') + ' · ' + (tree.head?.slice(0, 7) ?? 'Detached');
}
