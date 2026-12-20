import { useLayoutEffect, useRef, useState } from 'react';
import { availableTrees, tabLabel } from '../shared/worktree-tabs';
import type { Worktree } from '../shared/types';
import { WorktreePending } from './ProjectCounts';
import type { Pending } from '../shared/project-counts';
import { Icon } from './ui';

export function WorktreeTabs({
  trees,
  pending,
  selected,
  all,
  disabled,
  onSelect,
  onManage,
}: {
  trees: Worktree[];
  pending?: Record<string, Pending>;
  selected: string;
  all: boolean;
  disabled: boolean;
  onSelect: (path: string | null) => void;
  onManage: (tree: Worktree) => void;
}) {
  const tabs = availableTrees(trees);
  const strip = useRef<HTMLDivElement>(null);
  const [overflow, setOverflow] = useState({ left: false, right: false });
  const paths = JSON.stringify(tabs.map((t) => [t.path, t.branch, t.head]));
  useLayoutEffect(() => {
    const el = strip.current;
    if (!el) return;
    const update = () => {
      const left = el.scrollLeft > 1;
      const right = el.scrollWidth - el.clientWidth - el.scrollLeft > 1;
      setOverflow((prev) => (prev.left === left && prev.right === right ? prev : { left, right }));
    };
    const reveal = () => {
      el.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      update();
    };
    reveal();
    const observer = new ResizeObserver(reveal);
    observer.observe(el);
    el.addEventListener('scroll', update);
    return () => {
      observer.disconnect();
      el.removeEventListener('scroll', update);
    };
  }, [all, selected, paths, pending]);
  if (tabs.length < 2) return null;
  const items = [null, ...tabs];
  const arrow = (direction: 'left' | 'right') => (
    <button
      type="button"
      className={'tab-scroll ' + direction}
      aria-label={direction === 'left' ? 'Scorri schede a sinistra' : 'Scorri schede a destra'}
      disabled={!overflow[direction]}
      onClick={() => {
        const el = strip.current!;
        el.scrollBy({ left: (direction === 'left' ? -1 : 1) * el.clientWidth * 0.8, behavior: 'smooth' });
      }}
    >
      <Icon name="back" size={14} />
    </button>
  );
  return (
    <div className="worktree-tabs">
      {arrow('left')}
      <div ref={strip} role="tablist" aria-label="Worktree del progetto">
        {items.map((tree, i) => {
          const active = tree ? !all && selected === tree.path : all;
          const label = tree ? tabLabel(tree, tabs) : 'Tutti i worktree';
          return (
            <button
              key={tree?.path ?? 'all'}
              data-active-tree={(all && selected === tree?.path) || undefined}
              type="button"
              role="tab"
              aria-selected={active}
              aria-controls="worktree-panel"
              title={
                tree
                  ? [
                      tree.main ? 'Principale' : tree.branch ? 'Worktree' : 'Detached HEAD',
                      tree.branch,
                      tree.path,
                      tree.locked !== null ? 'Bloccato' : '',
                      'Clic destro per gestire',
                    ]
                      .filter(Boolean)
                      .join('\n')
                  : 'Mostra le modifiche locali di tutti i worktree nello stesso grafo'
              }
              tabIndex={active ? 0 : -1}
              disabled={disabled}
              onClick={() => onSelect(tree?.path ?? null)}
              onContextMenu={(e) => {
                e.preventDefault();
                if (tree) onManage(tree);
              }}
              onKeyDown={(e) => {
                const next =
                  e.key === 'Home'
                    ? 0
                    : e.key === 'End'
                      ? items.length - 1
                      : e.key === 'ArrowRight'
                        ? (i + 1) % items.length
                        : e.key === 'ArrowLeft'
                          ? (i + items.length - 1) % items.length
                          : undefined;
                if (next === undefined) return;
                e.preventDefault();
                strip.current?.querySelectorAll('button')[next]?.focus();
                onSelect(items[next]?.path ?? null);
              }}
            >
              <Icon
                name={!tree ? 'layers' : tree.main ? 'local' : tree.branch ? 'branch' : 'commit'}
                size={13}
              />
              <span>{label}</span>
              {tree && <WorktreePending pending={pending?.[tree.path]} />}
              {tree && tree.locked !== null && <Icon name="lock" size={11} />}
            </button>
          );
        })}
      </div>
      {arrow('right')}
    </div>
  );
}
