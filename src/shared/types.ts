import type { Host, HostStatus, ReleaseRun } from './monitor';
export type Section = 'staged' | 'working' | 'commit';
export type ChangeKind = 'modified' | 'added' | 'deleted' | 'renamed' | 'untracked' | 'conflict';
export type FileView = 'list' | 'tree';
export type Theme = 'system' | 'dark' | 'light';

export interface Repository {
  path: string;
  name?: string;
}
export interface Preferences {
  selectedRepository?: string;
  theme: Theme;
  fileView?: FileView;
}
export interface Settings {
  version: 1;
  repositories: Repository[];
  preferences: Preferences;
}
export interface LineStats {
  added: number;
  deleted: number;
  unavailable: number;
}
export interface FileCounts {
  modified: number;
  added: number;
  deleted: number;
}
export interface Change {
  key: string;
  path: string;
  previousPath?: string;
  section: Section;
  kind: ChangeKind;
  lines?: LineStats;
  submodule?: { commitChanged: boolean; modified: boolean; untracked: boolean };
}
export interface RepositoryStatus {
  repository: Repository;
  state: 'clean' | 'dirty' | 'unavailable';
  branch: string;
  head?: string;
  changes: Change[];
  changedFiles: number;
  error?: string;
  statsError?: string;
}
export interface GraphCommitMeta {
  hash: string;
  subject: string;
  parents: string[];
  branches: string[];
  remoteBranches: string[];
  tags: string[];
  author: string;
  authoredAt: string;
}
export interface GraphIndex {
  githubRepo?: string;
  head?: string;
  defaultBranch?: string;
  commits: GraphCommitMeta[];
  upstreams: Record<string, string>;
  pushTargets: Record<string, string>;
}
export interface CommitSummary extends GraphCommitMeta {
  body: string;
  files: FileCounts;
  changes: Change[];
}
export interface HistoryCursor {
  offset: number;
  revision: string;
}
export interface HistoryPage {
  commits: CommitSummary[];
  branches: string[];
  head?: string;
  nextCursor?: HistoryCursor;
}
export type DeploymentStatus =
  { state: 'tagged'; tag: string; ahead: number } | { state: 'untagged' | 'unborn' | 'unavailable' };
export interface RepositoryOverview extends RepositoryStatus {
  commits: CommitSummary[];
  deployment: DeploymentStatus;
  historyError?: string;
}
export type DiffResult =
  | {
      type: 'text';
      original: string;
      modified: string;
      originalLabel: string;
      modifiedLabel: string;
      note?: string;
    }
  | { type: 'conflict'; content: string; message: string }
  | { type: 'message'; reason: 'binary' | 'large' | 'unavailable' | 'submodule'; message: string };
export interface Worktree {
  path: string;
  main: boolean;
  head: string | null;
  branch: string | null;
  locked: string | null;
  prunable: string | null;
  available: boolean;
}
export type MergeSource = { reference?: string; hash: string };
export type MergePlan = {
  source: MergeSource;
  target: string;
  targetHash: string;
  location: string;
  checkoutFrom: string | null;
  result: string;
  conflict: boolean;
};
export type MergePreview = {
  plan: MergePlan;
  commits: [string, string][];
  files: string[];
  conflicts: string[];
  equivalent: string[] | null;
  fastForward: boolean;
  own: number;
  blocker: string | null;
  upstream: string | null;
  behind: number;
};
export type MergeOutcome = { path: string; head: string; conflict: boolean; cleanup: boolean };
export type MergeStrategy = 'auto' | 'merge' | 'squash';
export interface PushPlan {
  path: string;
  source: string;
  remote: string;
  target: string;
  head: string;
}
export interface Checkout {
  hash: string;
  reference?: string;
  newBranch?: string;
  track: boolean;
  directory?: string;
  existing: boolean;
}
export type RemovalReview = {
  blocker: string | null;
  generated: string[];
  attention: string[];
  snapshot: string | null;
};
export type RemovalApproval = { snapshot: string; important: boolean };
export type Management =
  | { kind: 'lock' | 'unlock' | 'finder'; tree: Worktree }
  | { kind: 'remove'; tree: Worktree; active: string; approval?: RemovalApproval }
  | { kind: 'prune'; trees: Worktree[] };
export interface AppState {
  worktrees: Record<string, Worktree[]>;
  settings: Settings;
  statuses: RepositoryOverview[];
  warning?: string;
  refreshedAt: string;
}
export interface AddResult {
  settings: Settings;
  rejected: { path: string; message: string }[];
}
export type ChangeTarget = { path: string; kind: 'file' | 'directory' };
export interface StashEntry {
  hash: string;
  reference: string;
  subject: string;
}
export interface RepoPeekAPI {
  configuredHosts(): Promise<Host[]>;
  saveStatusToken(host: Host, token: string): Promise<void>;
  removeStatusToken(host: Host): Promise<void>;
  hostStatus(host: Host, retryAccess: boolean): Promise<HostStatus>;
  releaseRuns(path: string, slug: string, runId?: number): Promise<ReleaseRun[]>;
  refresh(): Promise<AppState>;
  addRepositories(): Promise<AddResult>;
  removeRepository(path: string): Promise<Settings>;
  reorderRepositories(paths: string[]): Promise<Settings>;
  renameRepository(path: string, name: string): Promise<Settings>;
  savePreferences(preferences: Partial<Preferences>): Promise<Settings>;
  getDiff(path: string, key: string): Promise<DiffResult>;
  getHistory(path: string, cursor?: HistoryCursor): Promise<HistoryPage>;
  getGraphIndex(path: string, allWorktrees?: boolean): Promise<GraphIndex>;
  graphCommitDetails(path: string, hashes: string[]): Promise<CommitSummary[]>;
  getCommitDiff(path: string, hash: string, key: string): Promise<DiffResult>;
  stage(path: string, target: ChangeTarget): Promise<RepositoryStatus>;
  unstage(path: string, target: ChangeTarget): Promise<RepositoryStatus>;
  stageAll(path: string): Promise<RepositoryStatus>;
  unstageAll(path: string): Promise<RepositoryStatus>;
  getLocalStatus(path: string): Promise<RepositoryStatus>;
  commit(path: string, message: string): Promise<void>;
  mergeHead(path: string): Promise<string | null>;
  previewMerge(path: string, source: MergeSource, target: string): Promise<MergePreview>;
  executeMerge(
    path: string,
    plan: MergePlan,
    strategy: MergeStrategy,
    allowConflict: boolean,
  ): Promise<MergeOutcome>;
  abortMerge(path: string, expected: string, head: string): Promise<void>;
  cleanupMerge(
    path: string,
    plan: MergePlan,
    head: string,
    tree?: Worktree,
    approval?: RemovalApproval,
  ): Promise<void>;
  pushPlan(path: string): Promise<PushPlan>;
  push(path: string, confirmed?: PushPlan): Promise<void>;
  inventory(path: string): Promise<import('./project-counts').Inventory>;
  outgoing(path: string): Promise<import('./project-counts').Outgoing>;
  openWorktree(root: string, path: string): Promise<RepositoryOverview>;
  checkout(path: string, request: Checkout): Promise<string | null>;
  worktreeRemovalReview(path: string, tree: Worktree): Promise<RemovalReview>;
  manageWorktree(path: string, request: Management): Promise<void>;
  chooseParent(): Promise<string | null>;
  fetch(path: string): Promise<void>;
  pull(path: string): Promise<void>;
  switchBranch(path: string, branch: string): Promise<void>;
  getStashes(path: string): Promise<StashEntry[]>;
  stash(path: string, message: string, includeUntracked: boolean): Promise<void>;
  restoreStash(path: string, hash: string): Promise<void>;
  onRefresh(callback: () => void): () => void;
  onRefocus(callback: () => void): () => void;
  onStopLive(callback: () => void): () => void;
  onAddRepositories(callback: () => void): () => void;
}
