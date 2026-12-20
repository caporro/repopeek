import { useEffect, useRef, useState } from 'react';
import { outgoingGroups } from '../shared/project-counts';
import { tabLabel } from '../shared/worktree-tabs';
import type { Worktree } from '../shared/types';
import type { Point, Popup } from './Worktrees';
import { Icon } from './ui';

type Props = {
  root: string;
  path: string;
  name: string;
  trees: Worktree[];
  disabled: boolean;
  show: (action: Popup) => void;
  open: (path: string) => void;
  close: () => void;
  switchBranch: (branch: string) => void;
};

type Result = ReturnType<typeof outgoingGroups>;
export function OutgoingPanel({ root, path, name, trees, disabled, show, open, close, switchBranch }: Props) {
  const [data, setData] = useState<Result>();
  const [error, setError] = useState('');
  const [preparing, setPreparing] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    let live = true;
    window.repopeek
      .outgoing(root)
      .then(outgoingGroups)
      .then((value) => {
        if (live) setData(value);
      })
      .catch((e) => {
        if (live) setError(String(e));
      });
    return () => {
      live = false;
    };
  }, [root]);
  async function push(branch: string, hash: string) {
    setPreparing(true);
    try {
      const plan = await window.repopeek.pushPlan(path);
      if (!heading.current) return;
      if (plan.source !== branch || plan.head !== hash)
        throw new Error('Il branch è cambiato. Aggiorna il progetto.');
      show({ type: 'push', plan });
    } catch (e) {
      setError(String(e));
      setPreparing(false);
    }
  }
  const busy = disabled || preparing;
  return (
    <>
      <h2 ref={heading} id="tree-title">
        Commit solo locali · {name}
      </h2>
      {!data && !error && <p role="status">Lettura dei branch…</p>}
      {data && (
        <>
          <p>
            <strong>
              {data.total} commit {data.total === 1 ? 'distinto' : 'distinti'}
            </strong>{' '}
            · Assenti da tutti i branch remoti conosciuti. Usa Fetch per aggiornare i riferimenti.
          </p>
          {data.groups.some((g) => g.commits.some((c) => c.owners > 1)) && (
            <p>Un commit condiviso compare in più righe e conta una sola volta nel totale.</p>
          )}
          <div className="outgoing-list">
            {data.groups.map((group) => {
              const { branch, tree, hash, upstream, missing } = group;
              const active = tree?.path === path;
              const label = branch ?? tabLabel(tree!, trees);
              const point: Point = branch
                ? { kind: 'branch', name: branch, hash }
                : { kind: 'commit', hash, name: hash.slice(0, 8) };
              const canCompare = data.branches.length > (branch ? 1 : 0);
              return (
                <section key={branch ? 'branch:' + branch : 'tree:' + tree!.path} aria-label={label}>
                  <h3>
                    <Icon name="branch" size={14} />
                    {label} {active && <small>Attivo</small>}
                  </h3>
                  <p title={tree?.path}>
                    {branch
                      ? upstream
                        ? 'Upstream · ' + upstream + (missing ? ' (non disponibile)' : '')
                        : 'Senza upstream'
                      : 'Detached HEAD'}
                    {' · '}
                    {tree
                      ? tree.available && tree.prunable === null
                        ? 'Worktree aperto'
                        : 'Worktree non disponibile'
                      : 'Senza worktree'}
                  </p>
                  <OutgoingList commits={group.commits} />
                  <div className="tree-tools">
                    {branch && active && (
                      <button disabled={busy} onClick={() => void push(branch, hash)}>
                        Push…
                      </button>
                    )}
                    {tree && !active && (
                      <button
                        disabled={busy || !tree.available || tree.prunable !== null}
                        onClick={() => open(tree.path)}
                      >
                        Apri worktree
                      </button>
                    )}
                    {branch && !tree && (
                      <>
                        <button
                          disabled={busy}
                          title={'Cambia branch in ' + path}
                          onClick={() => switchBranch(branch)}
                        >
                          Passa al branch
                        </button>
                        <button
                          disabled={busy}
                          onClick={() => show({ type: 'checkout', point, worktree: true, mode: 'existing' })}
                        >
                          Crea worktree…
                        </button>
                      </>
                    )}
                    {!branch && active && (
                      <button
                        disabled={busy}
                        onClick={() => show({ type: 'checkout', point, worktree: false, mode: 'new' })}
                      >
                        Crea branch…
                      </button>
                    )}
                    {(branch || active) && canCompare && (
                      <button
                        disabled={busy}
                        onClick={() =>
                          show({
                            type: 'integrate',
                            point,
                            branches: data.branches.filter((b) => b !== branch),
                            compare: true,
                          })
                        }
                      >
                        Confronta e integra…
                      </button>
                    )}
                  </div>
                </section>
              );
            })}
          </div>
        </>
      )}
      {error && (
        <p className="caution" role="alert">
          {error}
        </p>
      )}
      <footer>
        <p>Il push riguarda solo il branch attivo.</p>
        <button disabled={preparing} onClick={close}>
          Chiudi
        </button>
      </footer>
    </>
  );
}

function OutgoingList({ commits }: Pick<Result['groups'][number], 'commits'>) {
  const [limit, setLimit] = useState(10);
  return (
    <>
      <ul>
        {commits.slice(0, limit).map(({ hash, subject, owners }) => (
          <li key={hash}>
            <code title={hash}>{hash.slice(0, 8)}</code>
            <span>{subject || '(senza titolo)'}</span>
            {owners > 1 && <small>Condiviso ×{owners}</small>}
          </li>
        ))}
      </ul>
      {commits.length > limit && (
        <button onClick={() => setLimit(limit + 50)}>Mostra altri commit ({commits.length - limit})</button>
      )}
    </>
  );
}
