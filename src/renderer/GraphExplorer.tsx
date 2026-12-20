import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { graphReferences, searchCommitHashes, toggleGraphFilter } from '../shared/graph-explorer';
import type { GraphCommitMeta } from '../shared/types';
import { Icon } from './ui';
import './GraphExplorer.css';

type Props = {
  topicMode: boolean;
  topicCount?: number;
  onTopics: () => void;
  commits: GraphCommitMeta[];
  head?: string;
  pinned?: string;
  hidden: string[];
  solo: string[];
  onPin: (ref: string | undefined) => void;
  onFilter: (hidden: string[], solo: string[]) => void;
  onJump: (hash: string) => void;
};

const groups = { branch: 'Locali', remote: 'Remoti', tag: 'Tag' };

function ExplorerIcon({ name }: { name: 'hidden' | 'visible' | 'search' | 'head' }) {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {(name === 'visible' || name === 'hidden') && (
        <>
          <path d="M2 12Q12 -3 22 12Q12 27 2 12Z" />
          <circle cx="12" cy="12" r="3" />
          {name === 'hidden' && <path d="M3 3l18 18" />}
        </>
      )}
      {name === 'search' && (
        <>
          <circle cx="10" cy="10" r="7" />
          <path d="m15 15 6 6" />
        </>
      )}
      {name === 'head' && (
        <>
          <circle cx="12" cy="12" r="8" />
          <path d="M2 12h5m5-10v5m10 5h-5m-5 10v-5" />
        </>
      )}
    </svg>
  );
}

function GraphSearch({ commits, onJump }: Pick<Props, 'commits' | 'onJump'>) {
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [result, setResult] = useState('');
  const hits = useMemo(() => searchCommitHashes(commits, query), [commits, query]);
  const index = hits.indexOf(result);

  function navigate(backwards: boolean) {
    if (!hits.length) return;
    const next = backwards ? (index <= 0 ? hits.length - 1 : index - 1) : (index + 1) % hits.length;
    setResult(hits[next]);
    onJump(hits[next]);
    input.current?.focus();
  }

  useEffect(() => {
    function find(event: KeyboardEvent) {
      if (
        !(event.metaKey || event.ctrlKey) ||
        event.altKey ||
        event.shiftKey ||
        event.key.toLowerCase() !== 'f'
      )
        return;
      const field = input.current;
      if (
        !field?.getClientRects().length ||
        event.defaultPrevented ||
        document.querySelector('[aria-modal="true"], dialog[open]')
      )
        return;
      if (
        event.target !== field &&
        event.target instanceof Element &&
        event.target.closest('textarea,input,select,[contenteditable="true"]')
      )
        return;
      event.preventDefault();
      field.focus();
      field.select();
    }
    window.addEventListener('keydown', find);
    return () => window.removeEventListener('keydown', find);
  }, []);

  return (
    <div className="graph-search" role="search" aria-label="Cronologia">
      <ExplorerIcon name="search" />
      <input
        ref={input}
        type="search"
        placeholder="Cerca nella cronologia"
        aria-label="Cerca nella cronologia"
        aria-keyshortcuts="Meta+f Control+f"
        title="Cerca titolo, autore, hash, branch o tag (⌘F). Invio e ⇧Invio per navigare."
        autoComplete="off"
        autoCapitalize="off"
        spellCheck={false}
        value={query}
        onChange={(event) => {
          setQuery(event.target.value);
          setResult('');
        }}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === 'Escape') {
            event.preventDefault();
            setQuery('');
            setResult('');
          } else if (['Enter', 'ArrowDown', 'ArrowUp'].includes(event.key)) {
            event.preventDefault();
            navigate(event.key === 'ArrowUp' || (event.key === 'Enter' && event.shiftKey));
          }
        }}
      />
      {query.trim() && (
        <>
          <span role="status">
            {hits.length ? (index < 0 ? hits.length : `${index + 1}/${hits.length}`) : 'Nessuno'}
          </span>
          <button
            type="button"
            disabled={!hits.length}
            aria-label="Risultato precedente"
            title="Precedente (⇧Invio)"
            onClick={() => navigate(true)}
          >
            <Icon name="up" />
          </button>
          <button
            type="button"
            disabled={!hits.length}
            aria-label="Risultato successivo"
            title="Successivo (Invio)"
            onClick={() => navigate(false)}
          >
            <Icon name="down" />
          </button>
        </>
      )}
    </div>
  );
}

function References({
  refs,
  hidden,
  solo,
  pinned,
  onPin,
  onFilter,
  onJump,
}: Props & { refs: ReturnType<typeof graphReferences> }) {
  const [query, setQuery] = useState('');

  const needle = query.trim().toLowerCase();
  const matches = refs.filter(({ name }) => name.toLowerCase().includes(needle));
  function filter(ref: string, action: 'solo' | 'hide') {
    const next = toggleGraphFilter(hidden, solo, ref, action);
    onFilter(next.hidden, next.solo);
  }
  return (
    <>
      <input
        type="search"
        autoFocus
        autoComplete="off"
        autoCapitalize="off"
        spellCheck={false}
        placeholder="Cerca branch o tag"
        aria-label="Cerca branch o tag"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && !event.nativeEvent.isComposing && matches.length)
            onJump((matches.find(({ name }) => name.toLowerCase() === needle) ?? matches[0]).hash);
        }}
      />
      <div className="graph-ref-list" key={needle}>
        {!matches.length && <p role="status">Nessun riferimento trovato</p>}
        {matches.map(({ name, ref, kind, hash }, i) => {
          const fixed = pinned === ref;
          const isolated = solo.includes(ref);
          const muted = hidden.includes(ref);
          const pinTitle = fixed ? 'Sgancia ' + name : 'Fissa a sinistra ' + name;
          const soloTitle = isolated ? 'Rimuovi da Solo ' + name : 'Solo ' + name;
          const hideTitle = muted ? 'Mostra ' + name : 'Nascondi ' + name;
          return (
            <div key={ref}>
              {matches[i - 1]?.kind !== kind && <h3>{groups[kind]}</h3>}
              <div className="graph-ref-entry" data-ref={ref}>
                <button
                  type="button"
                  data-action="jump"
                  title={`Vai a ${name} · ${hash.slice(0, 7)}`}
                  aria-label={`Vai a ${name}`}
                  onClick={() => onJump(hash)}
                >
                  <Icon name={kind === 'branch' ? 'local' : kind} size={13} />
                  <span>{name}</span>
                </button>
                {kind !== 'tag' && (
                  <button
                    type="button"
                    data-action="pin"
                    aria-pressed={fixed}
                    aria-label={pinTitle}
                    title={pinTitle}
                    onClick={() => onPin(fixed ? undefined : ref)}
                  >
                    <Icon name="pin" size={14} />
                  </button>
                )}
                <button
                  type="button"
                  data-action="solo"
                  aria-pressed={isolated}
                  aria-label={soloTitle}
                  title={soloTitle}
                  onClick={() => filter(ref, 'solo')}
                >
                  Solo
                </button>
                <button
                  type="button"
                  data-action="hide"
                  aria-pressed={muted}
                  aria-label={hideTitle}
                  title={hideTitle}
                  onClick={() => filter(ref, 'hide')}
                >
                  <ExplorerIcon name={muted ? 'hidden' : 'visible'} />
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </>
  );
}

export function GraphExplorer(props: Props) {
  const { commits, hidden, solo, head, onFilter, onJump, pinned, onPin } = props;
  const refs = useMemo(() => graphReferences(commits), [commits]);
  const branches = useMemo(() => refs.filter((r) => r.kind !== 'tag'), [refs]);
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const id = useId();
  const count = hidden.length + solo.length;
  function close() {
    setOpen(false);
    trigger.current?.focus();
  }
  useEffect(() => {
    if (!open) return;
    function dismiss(event: Event) {
      if (
        event.target instanceof Node &&
        !panel.current?.contains(event.target) &&
        !trigger.current?.contains(event.target)
      )
        setOpen(false);
    }
    document.addEventListener('pointerdown', dismiss);
    document.addEventListener('focusin', dismiss);
    return () => {
      document.removeEventListener('pointerdown', dismiss);
      document.removeEventListener('focusin', dismiss);
    };
  }, [open]);
  return (
    <div className="graph-explorer">
      <button
        type="button"
        className="graph-explorer-toggle"
        ref={trigger}
        aria-label="Branch e tag"
        aria-haspopup="dialog"
        aria-controls={open ? id : undefined}
        aria-expanded={open}
        title={
          count
            ? `Solo · ${solo.length} · Nascosti · ${hidden.length}`
            : 'Vai a un riferimento, fissa o filtra i branch'
        }
        onClick={() => setOpen(!open)}
      >
        <Icon name="branch" size={14} />
        {props.topicMode ? (
          <strong>Da integrare · {props.topicCount}</strong>
        ) : count ? (
          <strong>{solo.length ? 'Solo ' + solo.length : 'Nascosti ' + hidden.length}</strong>
        ) : (
          'Branch e tag'
        )}
        <Icon name="down" size={13} />
      </button>
      {open && (
        <div
          ref={panel}
          id={id}
          role="dialog"
          aria-label="Esplora branch e tag"
          className="graph-ref-panel"
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              event.preventDefault();
              close();
            }
          }}
        >
          <button
            type="button"
            className="graph-topics"
            disabled={props.topicCount === undefined}
            aria-pressed={props.topicMode}
            onClick={() => {
              props.onTopics();
              close();
            }}
          >
            <Icon name="branch" size={14} /> Solo branch da integrare{' '}
            {props.topicCount !== undefined && ' · ' + props.topicCount}
          </button>
          <References
            {...props}
            refs={refs}
            onJump={(hash) => {
              close();
              onJump(hash);
            }}
          />
        </div>
      )}
      {count > 0 && (
        <button
          type="button"
          className="graph-filter-reset"
          aria-label="Mostra tutti i riferimenti"
          title="Mostra tutti i riferimenti"
          onClick={() => onFilter([], [])}
        >
          ×
        </button>
      )}
      {branches.length > 0 && (
        <label
          className="pin-picker"
          title={
            pinned
              ? 'Fissato a sinistra · ' + pinned.replace(/^refs\/(heads|remotes)\//, '')
              : 'Fissa un branch a sinistra'
          }
        >
          <Icon name="pin" size={14} />
          <span>Fissato</span>
          <select
            aria-label="Branch fissato a sinistra"
            value={pinned ?? ''}
            onChange={(event) => onPin(event.target.value || undefined)}
          >
            <option value="">Nessuno</option>
            {(['branch', 'remote'] as const).map((kind) => (
              <optgroup key={kind} label={groups[kind]}>
                {branches
                  .filter((b) => b.kind === kind)
                  .map((b) => (
                    <option key={b.ref} value={b.ref}>
                      {b.name}
                    </option>
                  ))}
              </optgroup>
            ))}
          </select>
        </label>
      )}
      <GraphSearch commits={commits} onJump={onJump} />
      <button
        type="button"
        disabled={!head}
        title="Vai a HEAD"
        aria-label="Vai a HEAD"
        onClick={() => head && onJump(head)}
      >
        <ExplorerIcon name="head" />
        HEAD
      </button>
    </div>
  );
}
