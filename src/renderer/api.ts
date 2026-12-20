import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import type { RepoPeekAPI } from '../shared/types';
function subscribe(event: string, callback: () => void) {
  let disposed = false;
  let unsubscribe: (() => void) | undefined;
  void listen(event, callback).then((stop) => {
    if (disposed) stop();
    else unsubscribe = stop;
  });
  return () => {
    disposed = true;
    unsubscribe?.();
  };
}
export const api: RepoPeekAPI = {
  configuredHosts: () => invoke('configured_hosts'),
  saveStatusToken: (host, token) => invoke('save_status_token', { host, token }),
  removeStatusToken: (host) => invoke('remove_status_token', { host }),
  hostStatus: (host, retryAccess) => invoke('host_status', { host, retryAccess }),
  releaseRuns: (path, slug, runId) => invoke('release_runs', { path, slug, runId }),
  refresh: () => invoke('refresh'),
  addRepositories: () => invoke('add_repositories'),
  removeRepository: (path) => invoke('remove_repository', { path }),
  reorderRepositories: (paths) => invoke('reorder_repositories', { paths }),
  renameRepository: (path, name) => invoke('rename_repository', { path, name }),
  savePreferences: (preferences) => invoke('save_preferences', { preferences }),
  getDiff: (path, key) => invoke('get_diff', { path, key }),
  getHistory: (path, cursor) => invoke('get_history', { path, cursor }),
  getGraphIndex: (path, allWorktrees = false) => invoke('get_graph_index', { path, allWorktrees }),
  graphCommitDetails: (path, hashes) => invoke('graph_commit_details', { path, hashes }),
  getCommitDiff: (path, hash, key) => invoke('get_commit_diff', { path, hash, key }),
  stage: (path, target) => invoke('stage', { path, target }),
  unstage: (path, target) => invoke('unstage', { path, target }),
  stageAll: (path) => invoke('stage_all', { path }),
  unstageAll: (path) => invoke('unstage_all', { path }),
  getLocalStatus: (path) => invoke('get_local_status', { path }),
  commit: (path, message) => invoke('commit', { path, message }),
  mergeHead: (path) => invoke('merge_head', { path }),
  previewMerge: (path, source, target) => invoke('preview_merge', { path, source, target }),
  executeMerge: (path, plan, strategy, allowConflict) =>
    invoke('execute_merge', { path, plan, strategy, allowConflict }),
  abortMerge: (path, expected, head) => invoke('abort_merge', { path, expected, head }),
  cleanupMerge: (path, plan, head, tree, approval) =>
    invoke('cleanup_merge', { path, plan, head, tree, approval }),
  pushPlan: (path) => invoke('push_plan', { path }),
  push: (path, confirmed) => invoke('push', { path, confirmed }),
  inventory: (path) => invoke('inventory', { path }),
  outgoing: (path) => invoke('outgoing', { path }),
  openWorktree: (root, path) => invoke('open_worktree', { root, path }),
  checkout: (path, request) => invoke('checkout', { path, request }),
  worktreeRemovalReview: (path, tree) => invoke('worktree_removal_review', { path, tree }),
  manageWorktree: (path, request) => invoke('manage_worktree', { path, request }),
  chooseParent: () => invoke('choose_parent'),
  fetch: (path) => invoke('fetch', { path }),
  pull: (path) => invoke('pull', { path }),
  switchBranch: (path, branch) => invoke('switch_branch', { path, branch }),
  getStashes: (path) => invoke('get_stashes', { path }),
  stash: (path, message, includeUntracked) => invoke('stash', { path, message, includeUntracked }),
  restoreStash: (path, hash) => invoke('restore_stash', { path, hash }),
  onRefresh: (callback) => subscribe('repopeek:refresh-requested', callback),
  onRefocus: (callback) => subscribe('repopeek:refocused', callback),
  onStopLive: (callback) => subscribe('repopeek:stop-live', callback),
  onAddRepositories: (callback) => subscribe('repopeek:add-requested', callback),
};
window.repopeek = api;
