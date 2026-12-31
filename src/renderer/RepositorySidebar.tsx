import { useEffect, useId, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { TreeList, type Popup } from './Worktrees';
import type { Repository, RepositoryOverview, Worktree } from '../shared/types';
import { ProjectState } from './ProjectCounts';
import type { Summary } from '../shared/project-counts';
import { Icon } from './ui';

const displayName = (repo: Repository) => repo.name || repo.path.split('/').pop();

export function RepositorySidebar({
  statuses,
  worktrees,
  counts,
  selectedRoot,
  onOpen,
  onManage,
  selected,
  mutating,
  onSelect,
  onRename,
  onRemove,
  reorder,
}: {
  statuses: RepositoryOverview[];
  worktrees: Record<string, Worktree[]>;
  counts: Record<string, Summary | null>;
  selectedRoot?: string;
  onOpen: (root: string, path: string) => void;
  onManage: (root: string, action: Popup) => void;
  selected?: string;
  mutating: boolean;
  onSelect: (path: string) => void;
  onRename: (repository: Repository) => void;
  onRemove: (path: string) => void;
  reorder: (paths: string[]) => Promise<void>;
}) {
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [dragged, setDragged] = useState<string>();
  const [dropTarget, setDropTarget] = useState<{ path: string; before: boolean }>();
  const [menu, setMenu] = useState<{ path: string; style: CSSProperties }>();
  const menuId = useId();
  const menuRoot = useRef<HTMLDivElement>(null);
  const dragPath = useRef<string | undefined>(undefined);

  useEffect(() => {
    if (!menu) return;
    const dismissOutside = (event: Event) => {
      if (!menuRoot.current?.contains(event.target as Node)) setMenu(undefined);
    };
    const dismiss = () => setMenu(undefined);
    document.addEventListener('pointerdown', dismissOutside);
    document.addEventListener('focusin', dismissOutside);
    window.addEventListener('resize', dismiss);
    return () => {
      document.removeEventListener('pointerdown', dismissOutside);
      document.removeEventListener('focusin', dismissOutside);
      window.removeEventListener('resize', dismiss);
    };
  }, [menu]);

  const clearDrag = () => {
    dragPath.current = undefined;
    setDragged(undefined);
    setDropTarget(undefined);
  };
  const move = (from: number, to: number) => {
    if (to < 0 || to >= statuses.length || from === to || mutating) return;
    const paths = statuses.map((status) => status.repository.path);
    const [moved] = paths.splice(from, 1);
    paths.splice(to, 0, moved);
    void reorder(paths);
  };
  return (
    <nav className="repository-sidebar" aria-label="Repository" onScroll={() => setMenu(undefined)}>
      <div className="repository-strips">
        {statuses.map((status, index) => {
          const repo = status.repository,
            summary = counts[repo.path],
            pending = status.state === 'dirty' || summary?.files;
          const trees = worktrees[repo.path] ?? [];
          const active = selectedRoot === repo.path;
          const visible = expanded[repo.path] ?? false;
          const menuOpen = menu?.path === repo.path;
          const nameState =
            status.state === 'unavailable'
              ? 'unavailable'
              : pending
                ? 'dirty'
                : summary?.bases.some((b) => b.count) ||
                    summary?.other ||
                    summary?.outgoing.some((hash) => !summary.deploy.get(hash)?.ignored)
                  ? 'ahead'
                  : 'clean';
          return (
            <article
              key={repo.path}
              className={`repo-strip ${active ? 'selected' : ''} ${dragged === repo.path ? 'dragging' : ''} ${dropTarget?.path === repo.path ? (dropTarget.before ? 'drop-before' : 'drop-after') : ''}`}
              aria-label={`Repository ${displayName(repo)}`}
              tabIndex={0}
              onClick={(event) => {
                if (!(event.target as Element).closest('button, .repo-menu')) onSelect(repo.path);
              }}
              onKeyDown={(event) => {
                if (event.target === event.currentTarget && (event.key === 'Enter' || event.key === ' ')) {
                  event.preventDefault();
                  onSelect(repo.path);
                }
              }}
              onDragOver={(event) => {
                if (!dragPath.current || dragPath.current === repo.path || mutating) return;
                event.preventDefault();
                event.dataTransfer.dropEffect = 'move';
                const bounds = event.currentTarget.getBoundingClientRect();
                setDropTarget({ path: repo.path, before: event.clientY < bounds.y + bounds.height / 2 });
              }}
              onDragLeave={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget as Node | null))
                  setDropTarget(undefined);
              }}
              onDrop={(event) => {
                event.preventDefault();
                const from = dragPath.current;
                clearDrag();
                if (!from || from === repo.path || mutating) return;
                const bounds = event.currentTarget.getBoundingClientRect();
                const paths = statuses.map((item) => item.repository.path).filter((path) => path !== from);
                paths.splice(
                  paths.indexOf(repo.path) + (event.clientY < bounds.y + bounds.height / 2 ? 0 : 1),
                  0,
                  from,
                );
                void reorder(paths);
              }}
            >
              <div className="repo-info">
                <div className="repo-name-row">
                  <h2 className={`repo-name ${nameState}`} title={repo.path}>
                    <button
                      className="repo-select"
                      aria-label={`Seleziona repository ${displayName(repo)}`}
                      aria-pressed={active}
                      onClick={() => onSelect(repo.path)}
                    >
                      {displayName(repo)}
                    </button>
                  </h2>
                  {trees.length > 1 && (
                    <button
                      className="tree-toggle"
                      title="Mostra o nascondi worktree"
                      aria-expanded={visible}
                      aria-label={'Worktree di ' + displayName(repo)}
                      onClick={() => setExpanded((old) => ({ ...old, [repo.path]: !visible }))}
                    >
                      <Icon name={visible ? 'up' : 'down'} size={11} />
                      {trees.filter((t) => t.available && t.prunable === null).length}
                      {trees.some((t) => t.prunable !== null) && ' !'}
                    </button>
                  )}
                  <div
                    className="repo-menu"
                    ref={menuOpen ? menuRoot : undefined}
                    onKeyDown={(event) => {
                      if (menuOpen && event.key === 'Escape') {
                        menuRoot.current?.querySelector<HTMLButtonElement>('.repo-menu-trigger')?.focus();
                        setMenu(undefined);
                      }
                    }}
                  >
                    <button
                      className="icon-button repo-menu-trigger"
                      aria-label={`Azioni per ${displayName(repo)}`}
                      aria-expanded={menuOpen}
                      aria-controls={menuOpen ? menuId : undefined}
                      title="Azioni repository · trascina per riordinare"
                      disabled={mutating}
                      draggable={!mutating}
                      onClick={(event) => {
                        if (menuOpen) {
                          setMenu(undefined);
                          return;
                        }
                        const bounds = event.currentTarget.getBoundingClientRect();
                        const roomBelow = window.innerHeight - bounds.bottom;
                        setMenu({
                          path: repo.path,
                          style: {
                            right: window.innerWidth - bounds.right,
                            ...(roomBelow >= 136
                              ? { top: bounds.bottom + 4 }
                              : {
                                  bottom: window.innerHeight - bounds.top + 4,
                                }),
                          },
                        });
                      }}
                      onKeyDown={(event) => {
                        if (!menuOpen && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
                          event.preventDefault();
                          move(index, index + (event.key === 'ArrowUp' ? -1 : 1));
                        }
                      }}
                      onDragStart={(event) => {
                        if (mutating) {
                          event.preventDefault();
                          return;
                        }
                        setMenu(undefined);
                        dragPath.current = repo.path;
                        setDragged(repo.path);
                        event.dataTransfer.effectAllowed = 'move';
                        event.dataTransfer.setData('application/x-repopeek-repository', repo.path);
                      }}
                      onDragEnd={clearDrag}
                    >
                      <Icon name="more" size={16} />
                    </button>
                    {menuOpen && (
                      <div
                        id={menuId}
                        className="repo-menu-panel"
                        role="group"
                        aria-label={`Azioni per ${displayName(repo)}`}
                        style={menu.style}
                        onClickCapture={(event) => {
                          if (!(event.target as Element).closest('button')) return;
                          menuRoot.current?.querySelector<HTMLButtonElement>('.repo-menu-trigger')?.focus();
                          setMenu(undefined);
                        }}
                      >
                        <button disabled={mutating || index === 0} onClick={() => move(index, index - 1)}>
                          <Icon name="up" size={14} />
                          Sposta su
                        </button>
                        <button
                          disabled={mutating || index === statuses.length - 1}
                          onClick={() => move(index, index + 1)}
                        >
                          <Icon name="down" size={14} />
                          Sposta giù
                        </button>
                        <button disabled={mutating} onClick={() => onRename(repo)}>
                          <Icon name="edit" size={14} />
                          Rinomina
                        </button>
                        <button
                          className="remove-repository"
                          disabled={mutating}
                          onClick={() => onRemove(repo.path)}
                        >
                          <Icon name="remove" size={14} />
                          Rimuovi dalla lista
                        </button>
                      </div>
                    )}
                  </div>
                </div>
                <div className="repo-state-row">
                  <div className="repo-state-metadata">
                    <p className="repo-branch" title={status.branch}>
                      <Icon name="branch" size={14} />
                      <span className="branch-name">{status.branch || 'Non disponibile'}</span>
                    </p>
                    <ProjectState
                      summary={summary}
                      disabled={mutating}
                      onDeploy={(line) =>
                        onManage(repo.path, { type: 'deploy', name: displayName(repo) || repo.path, line })
                      }
                      onUnmerged={() =>
                        onManage(repo.path, { type: 'unmerged', name: displayName(repo) || repo.path })
                      }
                      onOutgoing={() =>
                        onManage(repo.path, { type: 'outgoing', name: displayName(repo) || repo.path })
                      }
                    />
                  </div>
                </div>
              </div>
              {trees.length > 1 && visible && (
                <TreeList
                  pending={summary?.trees}
                  trees={trees}
                  current={active ? selected : undefined}
                  disabled={mutating}
                  onOpen={(path) => onOpen(repo.path, path)}
                  onManage={(popup) => onManage(repo.path, popup)}
                />
              )}
            </article>
          );
        })}
      </div>
    </nav>
  );
}
