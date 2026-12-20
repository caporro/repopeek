import { useEffect, useState } from 'react';
import type { MergePreview, MergeOutcome, MergeStrategy, Worktree } from '../shared/types';
import { IgnoredFiles, useRemovalReview } from './IgnoredFiles';
import type { Popup } from './Worktrees';

type Props = {
  popup: Extract<Popup, { type: 'integrate' }>;
  sourceRef?: string;
  currentBranch: string;
  path: string;
  trees: Worktree[];
  disabled: boolean;
  open: (path: string) => void;
  close: () => void;
  mutate: (action: () => Promise<unknown>, refreshOnError?: boolean) => Promise<boolean>;
};

export function MergeForm({
  popup,
  sourceRef,
  currentBranch,
  path,
  trees,
  disabled,
  open,
  close,
  mutate,
}: Props) {
  const { branches, point } = popup;
  const [target, setTarget] = useState(
    () => [currentBranch, 'main', 'master'].find((b) => branches.includes(b)) ?? branches[0],
  );
  const [compare, setCompare] = useState(popup.compare);
  const [strategy, setStrategy] = useState<MergeStrategy>('auto');
  const [allow, setAllow] = useState(false);
  const [preview, setPreview] = useState<MergePreview>();
  const [outcome, setOutcome] = useState<MergeOutcome>();
  const [error, setError] = useState('');
  const [confirm, setConfirm] = useState(false);
  const [removed, setRemoved] = useState(false);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let live = true;
    setPreview(undefined);
    setError('');
    setAllow(false);
    void window.repopeek
      .previewMerge(path, { reference: sourceRef, hash: point.hash }, target)
      .then((value) => {
        if (live) setPreview(value);
      })
      .catch((e) => {
        if (live) setError(String(e));
      });
    return () => {
      live = false;
    };
  }, [path, sourceRef, point.hash, target, revision]);
  function run(action: () => Promise<void>) {
    setError('');
    void mutate(async () => {
      try {
        await action();
      } catch (e) {
        setError(String(e));
        throw e;
      }
    }, true);
  }
  const plan = preview?.plan;
  const tree = trees.find((t) => t.branch === point.name);
  const protectedTree = tree && (tree.main || tree.path === path || tree.locked !== null || !tree.available);
  const removal = useRemovalReview(path, confirm && !removed && !protectedTree ? tree : undefined);
  const problems = error && (
    <p className="caution" role="alert">
      {error}
    </p>
  );
  if (outcome && plan)
    return (
      <div className="merge-form">
        <h2 id="tree-title">
          {outcome.conflict ? 'Merge in sospeso' : 'Merge completato'} · {target}
        </h2>
        <dl>
          <dt>Origine</dt>
          <dd>{point.name}</dd>
          <dt>Cartella</dt>
          <dd>{outcome.path}</dd>
          <dt>HEAD</dt>
          <dd>{outcome.head.slice(0, 12)}</dd>
        </dl>
        <p>
          {outcome.conflict
            ? 'Apri la destinazione per verificare i conflitti. Risolvi i file, aggiungili allo staging e completa il commit, oppure usa Annulla merge.'
            : 'Il risultato è locale. Puoi eseguire il push separatamente dalla destinazione.'}
        </p>
        {outcome.cleanup &&
          (removed ? (
            <p>Origine locale rimossa.</p>
          ) : protectedTree ? (
            <p>
              Conservo il branch di origine perché il worktree è principale, attivo, bloccato o indisponibile.
            </p>
          ) : confirm ? (
            <section>
              <p className="caution">
                Eliminare il branch locale {point.name}
                {tree ? ' e la cartella su disco ' + tree.path : ''}? Il remoto resta invariato.
              </p>
              {tree && removal.blocker !== null && (
                <p className="caution">{removal.blocker ?? 'Verifico il worktree…'}</p>
              )}
              {tree && <IgnoredFiles removal={removal} confirming />}
              <div className="tree-tools">
                <button disabled={disabled} onClick={() => setConfirm(false)}>
                  Conserva
                </button>
                <button
                  className="danger"
                  disabled={disabled || (!!tree && !removal.ready)}
                  onClick={() =>
                    run(async () => {
                      await window.repopeek.cleanupMerge(path, plan, outcome.head, tree, removal.approval);
                      setRemoved(true);
                    })
                  }
                >
                  Conferma eliminazione
                </button>
              </div>
            </section>
          ) : (
            <button className="danger" disabled={disabled} onClick={() => setConfirm(true)}>
              Elimina branch locale{tree ? ' e worktree' : ''}…
            </button>
          ))}
        {problems}
        <footer>
          <button disabled={disabled} onClick={close}>
            Chiudi
          </button>
          {path !== outcome.path && (
            <button className="primary-button" disabled={disabled} onClick={() => open(outcome.path)}>
              Apri destinazione
            </button>
          )}
        </footer>
      </div>
    );
  return (
    <div className="merge-form">
      <h2 id="tree-title">
        {compare ? 'Confronta' : 'Anteprima merge'} · {point.name} → {target}
      </h2>
      <label>
        Branch locale di destinazione
        <select
          value={target}
          disabled={disabled}
          onChange={(e) => {
            setTarget(e.target.value);
            setStrategy('auto');
            setPreview(undefined);
          }}
        >
          {branches.map((b) => (
            <option key={b} value={b}>
              {b}
            </option>
          ))}
        </select>
      </label>
      {!preview && !error && <p role="status">Calcolo del risultato in corso…</p>}
      {preview && plan && (
        <>
          <dl>
            <dt>Da</dt>
            <dd>
              {point.name} · {point.hash.slice(0, 8)}
            </dd>
            <dt>In</dt>
            <dd>
              {target} · {plan.targetHash.slice(0, 8)} · {preview.own} commit esclusivi
            </dd>
            <dt>Cartella</dt>
            <dd>{plan.location}</dd>
          </dl>
          {plan.checkoutFrom && (
            <p className="caution">
              Confermando il merge passerai da {plan.checkoutFrom} a {target} in questa cartella.
            </p>
          )}
          {!!preview.behind && (
            <p className="caution">
              {target} è indietro di {preview.behind} commit rispetto a{' '}
              {preview.upstream?.replace(/^refs\/(heads|remotes)\//, '')}. Il merge usa la versione locale.
              Valuta prima un Pull.
            </p>
          )}
          <details open={preview.commits.length > 0 && preview.commits.length <= 4}>
            <summary>{preview.commits.length} commit in ingresso</summary>
            <div>
              {preview.commits.map(([sha, title]) => (
                <div key={sha}>
                  <code>{sha.slice(0, 8)}</code> {title}
                  {preview.equivalent?.includes(sha) && ' · Patch equivalente nella cronologia di ' + target}
                </div>
              ))}
            </div>
          </details>
          <details>
            <summary>{preview.files.length} file coinvolti</summary>
            <div>
              {preview.files.map((file) => (
                <div key={file}>{file}</div>
              ))}
            </div>
          </details>
          {!preview.commits.length ? (
            <p>La destinazione contiene già tutti i commit di origine.</p>
          ) : plan.conflict ? (
            <details open className="caution">
              <summary>Conflitti previsti ({preview.conflicts.length})</summary>
              <div>
                {preview.conflicts.map((file) => (
                  <div key={file}>{file}</div>
                ))}
              </div>
            </details>
          ) : (
            <p className="merge-ok">
              Nessun conflitto previsto ·{' '}
              {preview.fastForward ? 'Fast-forward possibile' : 'Storie divergenti'}
            </p>
          )}
          {!!preview.commits.length && !plan.conflict && !preview.files.length && (
            <p className="caution">
              Il merge non cambierebbe i file di {target}. Possibile squash o modifiche già presenti.
            </p>
          )}
          {preview.blocker && <p className="caution">Merge bloccato · {preview.blocker}</p>}
          {!compare && !!preview.commits.length && (
            <>
              <label>
                Strategia
                <select
                  value={strategy}
                  disabled={disabled}
                  onChange={(e) => {
                    setStrategy(e.target.value as MergeStrategy);
                    setAllow(false);
                  }}
                >
                  <option value="auto">
                    Automatica · {preview.fastForward ? 'fast-forward' : 'commit di merge'}
                  </option>
                  <option value="merge">Crea sempre un commit di merge</option>
                  <option value="squash" disabled={plan.conflict}>
                    Squash · un solo nuovo commit
                  </option>
                </select>
              </label>
              {plan.conflict && (
                <label className="tree-track">
                  <input
                    type="checkbox"
                    checked={allow}
                    disabled={disabled}
                    onChange={(e) => setAllow(e.target.checked)}
                  />
                  Avvia il merge anche con conflitti. Li risolverò manualmente.
                </label>
              )}
              <p>
                {strategy === 'squash' ? 'I commit originali resteranno separati nella cronologia. ' : ''}Il
                push rimane separato.
              </p>
            </>
          )}
        </>
      )}
      {problems}
      <footer>
        <button disabled={disabled} onClick={close}>
          Annulla
        </button>
        {(error || preview?.blocker) && (
          <button disabled={disabled} onClick={() => setRevision((n) => n + 1)}>
            Ricalcola
          </button>
        )}
        {preview &&
          plan &&
          !!preview.commits.length &&
          (compare ? (
            <button disabled={disabled} onClick={() => setCompare(false)}>
              Prepara merge…
            </button>
          ) : (
            <button
              className="primary-button"
              disabled={
                disabled ||
                !!preview.blocker ||
                !!error ||
                (plan.conflict && (!allow || strategy === 'squash'))
              }
              onClick={() =>
                run(async () => setOutcome(await window.repopeek.executeMerge(path, plan, strategy, allow)))
              }
            >
              {disabled ? 'Attendi…' : 'Conferma merge'}
            </button>
          ))}
      </footer>
    </div>
  );
}
