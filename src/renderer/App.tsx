import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import type {
  AppState,
  Change,
  ChangeTarget,
  CommitSummary,
  DiffResult,
  Repository,
  RepositoryOverview,
  RepositoryStatus,
  Settings,
} from '../shared/types';
import { version } from '../../package.json';
import { WorktreeActions, type Popup } from './Worktrees';
import { availableTrees, worktreeSelection } from '../shared/worktree-tabs';
import { useProjectCounts } from './ProjectCounts';
import { WorktreeTabs } from './WorktreeTabs';
import { RepositorySidebar } from './RepositorySidebar';
import { ServerDialog } from './ServerDialog';
import { HostIndicators } from './HostIndicators';
import { monitor } from './remote-data';
import type { Host } from '../shared/monitor';
import { reconcileCommit } from '../shared/graph-view';
import type { GraphLookup } from '../shared/graph-view';
import type { BranchRow } from '../shared/branch-graph';
import { CommitGraph } from './CommitGraph';
import { GitToolbar } from './GitToolbar';
import type { GitOperation } from './GitToolbar';
import { StashDialog } from './StashDialog';
import { RepositoryDetail } from './RepositoryDetail';
import type { CommitDraft } from './RepositoryDetail';
const CodeDiff = lazy(() => import('./CodeDiff').then((module) => ({ default: module.CodeDiff })));
import { Icon } from './ui';
import { getCurrentWindow } from '@tauri-apps/api/window';
const basename = (value: string) => value.split('/').pop() || value;
const displayName = (repo: Repository) => repo.name || basename(repo.path);
const errorMessage = (error: unknown) =>
  error instanceof Error
    ? error.message.replace(/^Error invoking remote method '[^']+': Error: /, '')
    : String(error);
type Detail = { path: string; key: string; commit?: CommitSummary };
type PendingMove = { id: number; repository: string; target?: ChangeTarget };
const containsPath = (target: ChangeTarget, path: string) =>
  target.path === path || (target.kind === 'directory' && path.startsWith(`${target.path}/`));
const overlaps = (left?: ChangeTarget, right?: ChangeTarget) =>
  !left || !right || containsPath(left, right.path) || containsPath(right, left.path);
const emptyDraft: CommitDraft = { summary: '', body: '' };

export function App() {
  const [state, setState] = useState<AppState>();
  // Keep the open worktree separate from saved cards. Only this extra overview
  // is appended to the configured repositories when refreshing.
  const [tabs] = useState(() => worktreeSelection(() => window.localStorage));
  const [allRoot, setAllRoot] = useState<string>();
  const [openingTree, setOpeningTree] = useState(false);
  const firstLoad = useRef(true);
  const navigation = useRef(0);
  const linked = useRef<{ root: string; path: string } | undefined>(undefined);
  const [popup, setPopup] = useState<{ root: string; path: string; action: Popup }>();
  const [activeRepository, setActiveRepository] = useState<string>();
  const [sources, setSources] = useState<Record<string, CommitSummary | undefined>>({});
  const [selectedRow, setSelectedRow] = useState<BranchRow>();
  const [drafts, setDrafts] = useState<Record<string, CommitDraft>>({});
  const [detail, setDetail] = useState<Detail>();
  const [diff, setDiff] = useState<DiffResult>();
  const [loadingDiff, setLoadingDiff] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [mutating, setMutating] = useState(false);
  const [gitOperation, setGitOperation] = useState<{ path: string; kind: GitOperation }>();
  const [gitMessage, setGitMessage] = useState<{ path: string; text: string }>();
  const [stashPath, setStashPath] = useState<string>();
  const [server, setServer] = useState<Host | 'auto'>();
  const [pendingMoves, setPendingMoves] = useState<PendingMove[]>([]);
  const [error, setError] = useState('');
  const [rename, setRename] = useState<{ repository: Repository; name: string }>();
  const refreshBusy = useRef(false),
    refreshAgain = useRef(false),
    mutationBusy = useRef(false);
  const settingsRevision = useRef(0);
  const moveRevision = useRef(0);
  const moveQueue = useRef<Promise<void>>(Promise.resolve());
  const pendingMovesRef = useRef<PendingMove[]>([]);
  const dirtyRepositories = useRef(new Set<string>());
  const knownRepositories = useRef(new Set<string>());
  knownRepositories.current = new Set(state?.statuses.map((status) => status.repository.path));
  const statsTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const returnFocus = useRef<HTMLElement | null>(null);
  const requestedPath = activeRepository ?? state?.settings.preferences.selectedRepository;
  const current =
    state?.statuses.find((status) => status.repository.path === requestedPath) ?? state?.statuses[0];
  const currentPath = current?.repository.path;
  const [merging, setMerging] = useState<{ path: string; expected: string; head: string }>();
  const currentHead = current?.head;
  useEffect(() => {
    let live = true;
    setMerging(undefined);
    if (currentPath && currentHead)
      void window.repopeek
        .mergeHead(currentPath)
        .then((expected) => {
          if (live && expected) {
            setMerging({ path: currentPath, head: currentHead, expected });
            setSources((prev) => (prev[currentPath] ? { ...prev, [currentPath]: undefined } : prev));
          }
        })
        .catch((e) => {
          if (live) setError(errorMessage(e));
        });
    return () => {
      live = false;
    };
  }, [currentPath, currentHead, state?.refreshedAt]);
  const rootStatuses = state?.statuses.slice(0, state.settings.repositories.length) ?? [];
  const currentRoot =
    linked.current?.path === currentPath && linked.current ? linked.current.root : currentPath;
  const trees = currentRoot ? (state?.worktrees[currentRoot] ?? []) : [];
  const all = !!currentRoot && allRoot === currentRoot && availableTrees(trees).length > 1;
  const [activeGraph, setActiveGraph] = useState<{ path: string; byHash: GraphLookup['byHash'] }>();
  const reconcileGraph = useCallback(
    (byHash: GraphLookup['byHash']) => {
      if (!currentPath) return;
      setActiveGraph({ path: currentPath, byHash });
      setSources((previous) => {
        const old = previous[currentPath];
        if (!old) return previous;
        const commit = reconcileCommit(old, byHash);
        return commit === old ? previous : { ...previous, [currentPath]: commit };
      });
      setDetail((old) =>
        old?.path === currentPath && old.commit && !byHash.has(old.commit.hash) ? undefined : old,
      );
    },
    [currentPath],
  );
  const activeMerge =
    merging && merging.path === currentPath && merging.head === currentHead ? merging : undefined;
  const source =
    current && current.state !== 'unavailable'
      ? (sources[current.repository.path] ??
        (current.state === 'clean' && !activeMerge
          ? current.commits.find((commit) => commit.hash === current.head)
          : undefined))
      : undefined;
  const visibleDetail = current?.state !== 'unavailable' && detail?.path === currentPath ? detail : undefined;
  const selected = (visibleDetail?.commit?.changes ?? current?.changes)?.find(
    (change) => change.key === visibleDetail?.key,
  );
  const refresh = useCallback(async () => {
    if (refreshBusy.current) {
      refreshAgain.current = true;
      return;
    }
    refreshBusy.current = true;
    moveRevision.current++;
    clearTimeout(statsTimer.current);
    setRefreshing(true);
    try {
      do {
        refreshAgain.current = false;
        await moveQueue.current;
        const revision = settingsRevision.current;
        const localRevision = moveRevision.current;
        const next = await window.repopeek.refresh();
        const initialRoot = firstLoad.current
          ? (next.settings.preferences.selectedRepository ?? next.settings.repositories[0]?.path)
          : undefined;
        if (initialRoot) {
          const path = tabs.restore(initialRoot, next.worktrees[initialRoot]);
          if (path !== initialRoot) linked.current = { root: initialRoot, path };
        }
        const child = linked.current;
        if (child && !next.statuses.some((s) => s.repository.path === child.path)) {
          try {
            next.statuses.push(await window.repopeek.openWorktree(child.root, child.path));
          } catch (e) {
            if (linked.current === child) {
              linked.current = undefined;
              if (next.worktrees[child.root]?.length) tabs.save(child.root, child.root);
              setPopup(undefined);
              setActiveRepository(child.root);
              if (next.worktrees[child.root]) setError(errorMessage(e));
            }
          }
        }
        if (revision !== settingsRevision.current || localRevision !== moveRevision.current) {
          refreshAgain.current = true;
          continue;
        }
        firstLoad.current = false;
        if (initialRoot && tabs.isAll(initialRoot)) setAllRoot(initialRoot);
        setState(next);
        dirtyRepositories.current.clear();
        setActiveRepository(
          (old) =>
            linked.current?.path ??
            (next.statuses.some((status) => status.repository.path === old)
              ? old
              : (next.settings.preferences.selectedRepository ?? next.statuses[0]?.repository.path)),
        );
        setSources((previous) =>
          Object.fromEntries(
            next.statuses.map((status) => {
              const old = previous[status.repository.path];
              return [
                status.repository.path,
                old ? (status.commits.find((commit) => commit.hash === old.hash) ?? old) : undefined,
              ];
            }),
          ),
        );
      } while (refreshAgain.current);
    } catch (error) {
      setError(errorMessage(error));
    } finally {
      refreshBusy.current = false;
      setRefreshing(false);
    }
  }, [tabs]);
  // Never await network or Keychain work inside the Git refresh/mutation queue.
  const refreshAll = useCallback(
    (reason: 'startup' | 'manual' | 'focus') => {
      void refresh();
      void monitor.refresh(reason);
    },
    [refresh],
  );
  const mutate = useCallback(
    async (action: () => Promise<unknown>, refreshOnError = false) => {
      if (mutationBusy.current) return false;
      mutationBusy.current = true;
      moveRevision.current++;
      setMutating(true);
      setError('');
      try {
        await moveQueue.current;
        await action();
        await refresh();
        return true;
      } catch (error) {
        if (refreshOnError) await refresh();
        setError(errorMessage(error));
        return false;
      } finally {
        mutationBusy.current = false;
        setMutating(false);
      }
    },
    [refresh],
  );
  const add = useCallback(
    () =>
      mutate(async () => {
        const result = await window.repopeek.addRepositories();
        if (result.rejected.length)
          setError(result.rejected.map((item) => `${basename(item.path)}: ${item.message}`).join('\n'));
      }),
    [mutate],
  );
  useEffect(() => {
    refreshAll('startup');
    const unsubscribe = window.repopeek.onRefresh(() => refreshAll('manual'));
    const unsubscribeFocus = window.repopeek.onRefocus(() => refreshAll('focus'));
    const unsubscribeAdd = window.repopeek.onAddRepositories(() => void add());
    return () => {
      unsubscribe();
      unsubscribeFocus();
      unsubscribeAdd();
    };
  }, [refreshAll, add]);
  useEffect(() => {
    let active = true;
    setDiff(undefined);
    if (!visibleDetail || !selected) {
      setLoadingDiff(false);
      return;
    }
    setLoadingDiff(true);
    const request = visibleDetail.commit
      ? window.repopeek.getCommitDiff(visibleDetail.path, visibleDetail.commit.hash, selected.key)
      : window.repopeek.getDiff(visibleDetail.path, selected.key);
    void request
      .then((result) => {
        if (active) setDiff(result);
      })
      .catch((error) => {
        if (active) setDiff({ type: 'message', reason: 'unavailable', message: errorMessage(error) });
      })
      .finally(() => {
        if (active) setLoadingDiff(false);
      });
    return () => {
      active = false;
    };
  }, [
    visibleDetail?.path,
    visibleDetail?.key,
    visibleDetail?.commit?.hash,
    selected?.key,
    state?.refreshedAt,
    visibleDetail,
  ]);
  const applyLocalStatus = useCallback(
    (status: RepositoryStatus, target?: ChangeTarget | null, revision?: number) => {
      setState((old) => {
        if (!old || (revision !== undefined && revision !== moveRevision.current)) return old;
        return {
          ...old,
          statuses: old.statuses.map((previous) => {
            if (previous.repository.path !== status.repository.path) return previous;
            const invalidated = new Set(
              target
                ? previous.changes
                    .filter((change) => containsPath(target, change.path))
                    .flatMap((change) => [change.path, change.previousPath].filter(Boolean))
                : [],
            );
            return {
              ...previous,
              ...status,
              repository: previous.repository,
              head: status.head,
              error: status.error,
              statsError: status.statsError,
              changes: status.changes.map((change) => ({
                ...change,
                lines:
                  change.lines ??
                  (target !== null &&
                  !invalidated.has(change.path) &&
                  (!target || !containsPath(target, change.path))
                    ? previous.changes.find((entry) => entry.key === change.key && entry.kind === change.kind)
                        ?.lines
                    : undefined),
              })),
            };
          }),
        };
      });
    },
    [],
  );
  const scheduleStats = useCallback(
    function schedule() {
      clearTimeout(statsTimer.current);
      statsTimer.current = setTimeout(async () => {
        if (pendingMovesRef.current.length || mutationBusy.current || refreshBusy.current) {
          schedule();
          return;
        }
        const revision = moveRevision.current;
        const paths = [...dirtyRepositories.current].filter((path) => knownRepositories.current.has(path));
        dirtyRepositories.current.clear();
        await Promise.all(
          paths.map(async (path) => {
            try {
              const status = await window.repopeek.getLocalStatus(path);
              if (revision === moveRevision.current) applyLocalStatus(status, undefined, revision);
              else if (knownRepositories.current.has(path)) dirtyRepositories.current.add(path);
            } catch (error) {
              if (revision === moveRevision.current && knownRepositories.current.has(path))
                setError(errorMessage(error));
            }
          }),
        );
        if (dirtyRepositories.current.size) schedule();
      }, 350);
    },
    [applyLocalStatus],
  );
  useEffect(
    () => () => {
      clearTimeout(statsTimer.current);
      moveRevision.current++;
    },
    [],
  );
  const updateSettings = (settings: Settings) => {
    settingsRevision.current++;
    setState((old) => (old ? { ...old, settings } : old));
  };
  const openTree = async (
    root: string,
    path: string,
    mode: 'single' | 'all' | 'wip' | 'restore' = 'single',
    action?: Popup,
  ) => {
    if (mutationBusy.current || pendingMovesRef.current.length) return;
    setPopup(undefined);
    const revision = ++navigation.current;
    const same = path === currentPath && root === currentRoot;
    const aggregate = mode === 'restore' ? tabs.isAll(root) : mode !== 'single';
    const selectView = () => {
      if (mode !== 'restore') tabs.setAll(root, aggregate);
      setAllRoot(aggregate ? root : undefined);
      if (mode === 'wip') setSources((old) => ({ ...old, [path]: undefined }));
      setDetail(undefined);
    };
    setOpeningTree(false);
    if (same) {
      selectView();
      return;
    }
    setError('');
    let child: RepositoryOverview | undefined;
    if (path !== root) {
      setOpeningTree(true);
      try {
        child = await window.repopeek.openWorktree(root, path);
        if (revision !== navigation.current) return;
        if (child.state === 'unavailable') throw new Error('Worktree non disponibile.');
      } catch (e) {
        if (revision !== navigation.current) return;
        setError(errorMessage(e));
        if (mode === 'wip') {
          void refresh();
          return;
        }
        path = root;
        child = undefined;
        void refresh();
      } finally {
        if (revision === navigation.current) setOpeningTree(false);
      }
    }
    settingsRevision.current++;
    linked.current = child ? { root, path } : undefined;
    tabs.save(root, path);
    setState((old) => {
      if (!old) return old;
      const statuses = old.statuses.slice(0, old.settings.repositories.length);
      if (child && !statuses.some((s) => s.repository.path === path)) statuses.push(child);
      return { ...old, statuses };
    });
    setActiveRepository(path);
    if (action) setPopup({ root, path, action });
    selectView();
    setStashPath(undefined);
    if (root !== currentRoot)
      void window.repopeek
        .savePreferences({ selectedRepository: root })
        .then(updateSettings)
        .catch((e) => setError(errorMessage(e)));
  };
  const selectRepository = (root: string) =>
    void openTree(root, tabs.restore(root, state?.worktrees[root]), 'restore');
  const selectSource = (commit?: CommitSummary) => {
    if (!currentPath) return;
    setSources((old) => ({ ...old, [currentPath]: commit }));
    setDetail(undefined);
  };
  const openDetail = (change: Change) => {
    if (!currentPath) return;
    returnFocus.current = document.activeElement as HTMLElement;
    setDetail({ path: currentPath, key: change.key, commit: source });
  };
  const moveChange = (
    status: RepositoryOverview,
    section: 'working' | 'staged',
    targetPath?: string,
    kind?: 'file' | 'directory',
  ) => {
    const path = status.repository.path;
    const target = targetPath && kind ? { path: targetPath, kind } : undefined;
    if (
      mutationBusy.current ||
      pendingMovesRef.current.some((move) => move.repository === path && overlaps(move.target, target))
    )
      return;
    const selectedPath = detail?.path === path && !detail.commit ? selected?.path : undefined;
    const affected =
      selectedPath &&
      (!targetPath ||
        selectedPath === targetPath ||
        (kind === 'directory' && selectedPath.startsWith(`${targetPath}/`)));
    const action =
      section === 'working'
        ? targetPath && kind
          ? () => window.repopeek.stage(path, { path: targetPath, kind })
          : () => window.repopeek.stageAll(path)
        : targetPath && kind
          ? () => window.repopeek.unstage(path, { path: targetPath, kind })
          : () => window.repopeek.unstageAll(path);
    const job = { id: ++moveRevision.current, repository: path, target };
    const detailKey = detail?.key;
    pendingMovesRef.current = [...pendingMovesRef.current, job];
    setPendingMoves(pendingMovesRef.current);
    clearTimeout(statsTimer.current);
    setError('');
    moveQueue.current = moveQueue.current.then(async () => {
      try {
        const next = await action();
        applyLocalStatus(next, target ?? null);
        if (affected)
          setDetail((old) =>
            old?.path === path && !old.commit && old.key === detailKey
              ? { ...old, key: `${section === 'working' ? 'staged' : 'working'}:${selectedPath}` }
              : old,
          );
      } catch (error) {
        setError(errorMessage(error));
      } finally {
        pendingMovesRef.current = pendingMovesRef.current.filter((pending) => pending.id !== job.id);
        setPendingMoves(pendingMovesRef.current);
        dirtyRepositories.current.add(path);
        scheduleStats();
      }
    });
  };
  const createCommit = async () => {
    if (!current) return;
    const path = current.repository.path,
      draft = drafts[path] ?? emptyDraft;
    const message = draft.summary.trim() + (draft.body.trim() ? `\n\n${draft.body.trim()}` : '');
    if (await mutate(() => window.repopeek.commit(path, message))) {
      setDrafts((old) => ({ ...old, [path]: emptyDraft }));
      setDetail((old) => (old?.path === path ? undefined : old));
      setSources((old) => ({ ...old, [path]: undefined }));
    }
  };
  const runGitOperation = async (path: string, kind: GitOperation, action: () => Promise<void>) => {
    if (mutationBusy.current || refreshBusy.current || pendingMovesRef.current.length) return false;
    setGitOperation({ path, kind });
    setGitMessage(undefined);
    try {
      const success = await mutate(action, true);
      if (success) {
        if (kind !== 'fetch') {
          setDetail((old) => (old?.path === path ? undefined : old));
          setSources((old) => ({ ...old, [path]: undefined }));
        }
        const messages: Record<GitOperation, string> = {
          fetch: 'Fetch completato.',
          push: 'Push completato.',
          pull: 'Pull completato.',
          stash: 'Stash salvato.',
          restore: 'Stash ripristinato.',
          switch: 'Checkout completato.',
          worktree: 'Worktree creato.',
        };
        setGitMessage({ path, text: messages[kind] });
      }
      return success;
    } finally {
      setGitOperation(undefined);
    }
  };
  const back = () => {
    setDetail(undefined);
    requestAnimationFrame(
      () => returnFocus.current?.isConnected && returnFocus.current.focus({ preventScroll: true }),
    );
  };
  const reorder = async (paths: string[]) => {
    if (mutationBusy.current || pendingMovesRef.current.length) return;
    const focused = document.activeElement as HTMLElement | null;
    mutationBusy.current = true;
    setMutating(true);
    setError('');
    try {
      const settings = await window.repopeek.reorderRepositories(paths);
      settingsRevision.current++;
      setState((old) =>
        old
          ? {
              ...old,
              settings,
              statuses: [
                ...settings.repositories.flatMap((repo) =>
                  old.statuses.filter((status) => status.repository.path === repo.path),
                ),
                ...old.statuses.slice(old.settings.repositories.length),
              ],
            }
          : old,
      );
    } catch (error) {
      setError(errorMessage(error));
      void refresh();
    } finally {
      mutationBusy.current = false;
      setMutating(false);
      requestAnimationFrame(() => {
        const target =
          focused instanceof HTMLButtonElement && focused.disabled
            ? focused.closest('.repo-strip')?.querySelector<HTMLElement>('.repo-menu-trigger')
            : focused;
        if (target?.isConnected) target.focus({ preventScroll: true });
      });
    }
  };
  const busy = openingTree || mutating || refreshing || pendingMoves.length > 0;
  const showPopup = (action?: Popup, root = currentRoot) =>
    setPopup(action && root && currentPath ? { root, path: currentPath, action } : undefined);
  const switchBranch = (branch: string) => {
    if (!currentPath || busy) return;
    const tree = trees.find((t) => t.path !== currentPath && t.branch === branch);
    if (tree) {
      showPopup({ type: 'occupied', tree });
      return;
    }
    showPopup();
    void runGitOperation(currentPath, 'switch', () => window.repopeek.switchBranch(currentPath, branch));
  };
  const preparePush = async () => {
    if (!currentPath || busy) return;
    const revision = navigation.current;
    try {
      const plan = await window.repopeek.pushPlan(currentPath);
      if (navigation.current !== revision) return;
      if (plan.source !== plan.target) showPopup({ type: 'push', plan });
      else void runGitOperation(currentPath, 'push', () => window.repopeek.push(currentPath, plan));
    } catch (e) {
      setError(errorMessage(e));
    }
  };
  const { counts, sidebarCounts, setTargets, setIgnored } = useProjectCounts(state);
  const [integrationRoot, setIntegrationRoot] = useState<string>();
  const dirtyCount = rootStatuses.filter(
    (s) => counts[s.repository.path]?.files || s.state === 'dirty',
  ).length;
  return (
    <div className="app-shell">
      <header
        className="titlebar"
        onMouseDown={(event) => {
          if (event.button === 0 && !(event.target as Element).closest('button,select,input,textarea'))
            void getCurrentWindow().startDragging();
        }}
      >
        <div className="brand">
          <span className="brand-mark">
            <Icon name="branch" size={18} />
          </span>
          <strong>RepoPeek</strong>
          <span className="version" aria-label={`Versione ${version}`}>
            v{version}
          </span>
        </div>
        <div className="titlebar-right">
          <HostIndicators onOpen={setServer} />
          <button
            className="monitor-button open-servers"
            onClick={() => setServer('auto')}
            aria-haspopup="dialog"
          >
            <Icon name="server" size={15} /> Server
          </button>
          <button
            className={`refresh-button ${refreshing ? 'is-refreshing' : ''}`}
            onClick={() => refreshAll('manual')}
            disabled={refreshing}
            title="Aggiorna repository e server configurati (⌘R)"
          >
            <Icon name="refresh" />
            {refreshing ? 'Aggiornamento…' : 'Aggiorna'}
            <kbd>⌘R</kbd>
          </button>
          <button className="primary-button" onClick={() => void add()} disabled={mutating}>
            <Icon name="plus" size={15} />
            Aggiungi repository
          </button>
        </div>
      </header>
      {(error || state?.warning) && (
        <div className="notice" role="alert">
          <span>{error || state?.warning}</span>
          {error && (
            <button onClick={() => setError('')} aria-label="Chiudi messaggio">
              ×
            </button>
          )}
        </div>
      )}
      {!state ? (
        <main className="empty workspace-empty">
          <span className="spinner" />
          <p>Caricamento repository…</p>
        </main>
      ) : !state.statuses.length ? (
        <main className="empty welcome workspace-empty">
          <div className="peek-symbol">
            <span>−</span>
            <span>+</span>
          </div>
          <h2>Un’occhiata ai tuoi repository.</h2>
          <p>Aggiungi le cartelle Git che vuoi tenere sotto controllo.</p>
          <button className="primary-button" disabled={mutating} onClick={() => void add()}>
            <Icon name="plus" />
            Scegli cartelle
          </button>
        </main>
      ) : (
        <main className="workspace" aria-label="Repository selezionato">
          <RepositorySidebar
            statuses={rootStatuses}
            counts={sidebarCounts}
            worktrees={state.worktrees}
            selectedRoot={currentRoot}
            onOpen={(root, path) => void openTree(root, path)}
            onManage={(root, action) => {
              if (
                (action.type === 'outgoing' || action.type === 'unmerged' || action.type === 'deploy') &&
                root !== currentRoot
              )
                void openTree(root, tabs.restore(root, state.worktrees[root]), 'restore', action);
              else showPopup(action, root);
            }}
            selected={currentPath}
            mutating={mutating || pendingMoves.length > 0}
            onSelect={selectRepository}
            onRename={(repository) => setRename({ repository, name: repository.name ?? '' })}
            onRemove={(path) => void mutate(() => window.repopeek.removeRepository(path))}
            reorder={reorder}
          />
          {current && (
            <>
              <div className="repository-center">
                <GitToolbar
                  onAbort={
                    activeMerge
                      ? () =>
                          showPopup({ type: 'abort', head: activeMerge.head, expected: activeMerge.expected })
                      : undefined
                  }
                  status={current}
                  busy={busy}
                  operation={
                    gitOperation && gitOperation.path === currentPath ? gitOperation.kind : undefined
                  }
                  message={gitMessage && gitMessage.path === currentPath ? gitMessage.text : undefined}
                  onFetch={() =>
                    void runGitOperation(current.repository.path, 'fetch', () =>
                      window.repopeek.fetch(current.repository.path),
                    )
                  }
                  onPush={() => void preparePush()}
                  onPull={() =>
                    void runGitOperation(current.repository.path, 'pull', () =>
                      window.repopeek.pull(current.repository.path),
                    )
                  }
                  onStash={() => {
                    setError('');
                    setStashPath(current.repository.path);
                  }}
                />
                <WorktreeTabs
                  all={all}
                  pending={counts[currentRoot!]?.trees}
                  trees={trees}
                  selected={current.repository.path}
                  disabled={mutating || pendingMoves.length > 0}
                  onSelect={(path) =>
                    void openTree(
                      currentRoot!,
                      path ?? current.repository.path,
                      path === null ? 'all' : 'single',
                    )
                  }
                  onManage={(tree) => showPopup({ type: 'tree', tree })}
                />
                <div id="worktree-panel" className="graph-container" hidden={!!visibleDetail}>
                  <CommitGraph
                    key={JSON.stringify([current.repository.path, all])}
                    all={all}
                    project={counts[currentRoot!]}
                    onlyTopics={integrationRoot === currentRoot}
                    setOnlyTopics={(value) => setIntegrationRoot(value ? currentRoot : undefined)}
                    onWip={(path) => void openTree(currentRoot!, path, 'wip')}
                    openServer={setServer}
                    status={current}
                    refreshedAt={state.refreshedAt}
                    visible={!visibleDetail}
                    switchingDisabled={busy}
                    selected={source}
                    onSelectedRow={setSelectedRow}
                    onIndex={reconcileGraph}
                    onSelect={selectSource}
                    onLocal={() => selectSource()}
                    onSwitchBranch={switchBranch}
                    trees={trees}
                    onPopup={showPopup}
                  />
                </div>
                {visibleDetail && (
                  <section className="diff-panel workspace-diff" aria-label="Diff del file">
                    <div className="detail-toolbar">
                      <button className="back-button" onClick={back}>
                        <Icon name="back" />
                        Torna al grafo
                      </button>
                      <span className="readonly">
                        <Icon name="lock" size={12} />
                        SOLA LETTURA
                      </span>
                    </div>
                    <div className="diff-heading">
                      <div className="diff-filename">
                        <strong>{selected ? basename(selected.path) : 'File non disponibile'}</strong>
                        {selected && (
                          <span className="section-pill">
                            {selected.section === 'commit'
                              ? 'Commit'
                              : selected.section === 'working'
                                ? 'Working'
                                : 'Staged'}
                          </span>
                        )}
                      </div>
                      <p title={selected?.path}>
                        {selected?.previousPath
                          ? `${selected.previousPath} → ${selected.path}`
                          : selected?.path}
                      </p>
                    </div>
                    {loadingDiff ? (
                      <div className="empty">
                        <span className="spinner" />
                        <p>Caricamento diff…</p>
                      </div>
                    ) : selected && diff ? (
                      <Suspense fallback={<div className="empty">Caricamento diff…</div>}>
                        <CodeDiff result={diff} file={selected.path} />
                      </Suspense>
                    ) : (
                      <div className="empty">
                        <p>Il file non presenta più modifiche o non è disponibile.</p>
                        <button className="text-button" onClick={back}>
                          Torna al grafo
                        </button>
                      </div>
                    )}
                  </section>
                )}
              </div>
              <RepositoryDetail
                merging={!!activeMerge}
                key={current.repository.path}
                status={current}
                commit={source}
                graphRow={selectedRow}
                selected={selected?.key}
                mutating={mutating || openingTree}
                moving={pendingMoves.length > 0}
                pendingMove={(path, kind) =>
                  pendingMoves.some(
                    (move) =>
                      move.repository === current.repository.path && overlaps(move.target, { path, kind }),
                  )
                }
                draft={drafts[current.repository.path] ?? emptyDraft}
                onDraft={(draft) => setDrafts((old) => ({ ...old, [current.repository.path]: draft }))}
                onSelect={openDetail}
                onMove={(section, path, kind) => void moveChange(current, section, path, kind)}
                onMoveAll={(section) => void moveChange(current, section)}
                onCommit={() => void createCommit()}
              />
            </>
          )}
        </main>
      )}
      <footer className="statusbar">
        <span>
          {rootStatuses.length} repository <span className="status-divider">/</span>
          {dirtyCount} con modifiche
        </span>
        <span>
          {refreshing
            ? 'Aggiornamento in corso…'
            : state
              ? `Repository locali aggiornati alle ${new Date(state.refreshedAt).toLocaleTimeString('it-IT')}`
              : ''}
        </span>
      </footer>
      {popup && popup.path === currentPath && state && (
        <WorktreeActions
          mutate={mutate}
          key={popup.action.type === 'outgoing' ? state.refreshedAt : popup.action.type}
          popup={popup.action}
          project={counts[popup.root]}
          graph={activeGraph && activeGraph.path === currentPath ? activeGraph.byHash : undefined}
          setTargets={(targets) => setTargets(popup.root, targets)}
          saveIgnored={(hashes) => {
            try {
              setIgnored(popup.root, hashes);
            } catch {
              setError('Impossibile salvare le esclusioni sul Mac. Conteggio deploy invariato.');
            }
            showPopup();
          }}
          showGraph={() => {
            setDetail(undefined);
            setIntegrationRoot(popup.root);
            showPopup();
          }}
          root={popup.root}
          path={currentPath}
          currentBranch={current?.branch ?? ''}
          trees={state.worktrees[popup.root] ?? []}
          disabled={busy}
          show={(action) => showPopup(action, popup.root)}
          open={(path) => void openTree(popup.root, path)}
          switchBranch={switchBranch}
          fail={(e) => {
            showPopup();
            setError(errorMessage(e));
          }}
          manage={(request) => {
            showPopup();
            void mutate(() => window.repopeek.manageWorktree(popup.root, request), true);
          }}
          checkout={async (request) => {
            showPopup();
            const revision = navigation.current;
            let created: string | null = null;
            const ok = await runGitOperation(
              currentPath,
              request.directory ? 'worktree' : 'switch',
              async () => {
                created = await window.repopeek.checkout(currentPath, request);
              },
            );
            if (ok && created && revision === navigation.current) void openTree(popup.root, created);
          }}
          push={(plan) => {
            showPopup();
            void runGitOperation(currentPath, 'push', () => window.repopeek.push(currentPath, plan));
          }}
        />
      )}
      {server && (
        <ServerDialog initial={server === 'auto' ? undefined : server} onClose={() => setServer(undefined)} />
      )}
      {stashPath && state?.statuses.find((status) => status.repository.path === stashPath) && (
        <StashDialog
          key={stashPath}
          status={state.statuses.find((status) => status.repository.path === stashPath)!}
          refreshedAt={state.refreshedAt}
          busy={mutating || refreshing || pendingMoves.length > 0}
          error={error}
          onSave={(message, includeUntracked) =>
            runGitOperation(stashPath, 'stash', () =>
              window.repopeek.stash(stashPath, message, includeUntracked),
            )
          }
          onRestore={(hash) =>
            runGitOperation(stashPath, 'restore', () => window.repopeek.restoreStash(stashPath, hash))
          }
          onClose={() => {
            setStashPath(undefined);
            requestAnimationFrame(() =>
              document.querySelector<HTMLButtonElement>('.git-toolbar [aria-haspopup="dialog"]')?.focus(),
            );
          }}
        />
      )}
      {rename && (
        <div className="modal-backdrop">
          <form
            className="rename-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="rename-title"
            onSubmit={(event) => {
              event.preventDefault();
              const value = rename;
              void mutate(async () => {
                await window.repopeek.renameRepository(value.repository.path, value.name);
                setRename(undefined);
              });
            }}
            onKeyDown={(event) => {
              if (event.key === 'Escape') setRename(undefined);
            }}
          >
            <h2 id="rename-title">Nome del repository</h2>
            <p>Lascia vuoto per usare il nome della cartella.</p>
            <input
              autoFocus
              aria-label="Nome del repository"
              maxLength={120}
              value={rename.name}
              onChange={(e) => setRename({ ...rename, name: e.target.value })}
            />
            <div>
              <button type="button" onClick={() => setRename(undefined)}>
                Annulla
              </button>
              <button className="primary-button" disabled={mutating}>
                Salva
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
