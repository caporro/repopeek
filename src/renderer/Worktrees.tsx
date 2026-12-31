import { useEffect, useRef, useState } from 'react';
import type { Checkout, Management, PushPlan, Worktree } from '../shared/types';
import { WorktreePending } from './ProjectCounts';
import { BranchPanel } from './BranchPanel';
import { ignoredThrough, type Pending, type Summary } from '../shared/project-counts';
import { DeployPanel } from './DeployPanel';
import { Icon } from './ui';
import { IgnoredFiles, useRemovalReview } from './IgnoredFiles';
import { MergeForm } from './MergeForm';
import { OutgoingPanel } from './OutgoingPanel';
import './Worktrees.css';

export type Point = { hash: string; kind: 'remote' | 'branch' | 'tag' | 'commit'; name: string };
export type Popup =
  | { type: 'deploy'; name: string; line?: string }
  | { type: 'unmerged'; name: string }
  | { type: 'outgoing'; name: string }
  | { type: 'integrate'; point: Point; branches: string[]; compare: boolean }
  | { type: 'abort'; expected: string; head: string }
  | {
      type: 'menu';
      pin?: { active: boolean; toggle: () => void };
      branches: string[];
      point: Point;
      x: number;
      y: number;
    }
  | { type: 'checkout'; point: Point; worktree: boolean; mode: Mode }
  | { type: 'tree' | 'occupied' | 'remove'; tree: Worktree }
  | { type: 'prune'; trees: Worktree[] }
  | { type: 'push'; plan: PushPlan };
type Mode = 'detach' | 'new' | 'existing' | 'track';
const treeLabel = (tree: Worktree) =>
  tree.branch || (tree.head ? 'Detached · ' + tree.head.slice(0, 8) : 'Worktree');
const reference = (point: Point) =>
  point.kind === 'commit'
    ? undefined
    : { branch: 'refs/heads/', remote: 'refs/remotes/', tag: 'refs/tags/' }[point.kind] + point.name;
export const commitPoint = (hash: string): Point => ({ kind: 'commit', hash, name: hash.slice(0, 8) });

export function TreeList({
  pending,
  trees,
  current,
  disabled,
  onOpen,
  onManage,
}: {
  pending?: Record<string, Pending>;
  trees: Worktree[];
  current?: string;
  disabled: boolean;
  onOpen: (path: string) => void;
  onManage: (action: Popup) => void;
}) {
  const stale = trees.filter((t) => t.prunable !== null);
  return (
    <section className="tree-list" aria-label="Worktree" onClick={(e) => e.stopPropagation()}>
      {trees
        .filter((t) => t.prunable === null)
        .map((tree) => {
          return (
            <div key={tree.path} className={'tree-line' + (tree.path === current ? ' active' : '')}>
              <button
                className="tree-open"
                title={tree.path}
                disabled={disabled || !tree.available}
                aria-pressed={tree.path === current}
                onClick={() => onOpen(tree.path)}
              >
                <Icon name={tree.locked !== null ? 'lock' : tree.main ? 'local' : 'branch'} size={13} />
                <span>
                  <b>{treeLabel(tree)}</b>
                  <small>
                    {tree.main ? 'Principale' : tree.path.split('/').slice(-2).join('/')}
                    {!tree.available ? ' · non disponibile' : ''}
                  </small>
                </span>
                <WorktreePending pending={pending?.[tree.path]} />
              </button>
              <button
                className="icon-button"
                disabled={disabled}
                title="Gestisci worktree"
                aria-label={'Gestisci ' + treeLabel(tree)}
                onClick={() => onManage({ type: 'tree', tree })}
              >
                <Icon name="more" />
              </button>
            </div>
          );
        })}
      {stale.length > 0 && (
        <button
          disabled={disabled}
          className="tree-stale"
          onClick={() => onManage({ type: 'prune', trees: stale })}
        >
          {stale.length} {stale.length === 1 ? 'registrazione obsoleta' : 'registrazioni obsolete'} ·
          Verifica…
        </button>
      )}
    </section>
  );
}

interface Props {
  graph?: import('../shared/graph-view').GraphLookup['byHash'];
  project?: Summary | null;
  setTargets: (targets: string[]) => void;
  saveIgnored: (hashes: string[]) => void;
  showGraph: () => void;
  mutate: (action: () => Promise<unknown>, refreshOnError?: boolean) => Promise<boolean>;
  popup: Popup;
  root: string;
  path: string;
  trees: Worktree[];
  currentBranch: string;
  disabled: boolean;
  show: (popup?: Popup) => void;
  open: (path: string) => void;
  switchBranch: (name: string) => void;
  checkout: (request: Checkout) => void;
  manage: (request: Management) => void;
  push: (plan: PushPlan) => void;
  fail: (e: unknown) => void;
}
export function WorktreeActions(props: Props) {
  const { popup, show, disabled, open, manage, checkout, push, trees, path, fail } = props;
  const dialog = useRef<HTMLDialogElement>(null);
  const [changes, setChanges] = useState<number | null>();
  const tree = 'tree' in popup ? popup.tree : undefined;
  const removal = useRemovalReview(
    props.root,
    popup.type !== 'occupied' && tree?.available ? tree : undefined,
  );
  const reason = tree?.main
    ? 'Git conserva la cartella principale del repository.'
    : tree?.path === path
      ? 'Per rimuoverlo, passa prima a un altro worktree.'
      : tree?.locked != null
        ? 'Sblocca il worktree prima di rimuoverlo.'
        : !tree?.available
          ? 'Cartella non disponibile.'
          : removal.blocker;
  useEffect(() => {
    if (popup.type === 'menu') return;
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, [popup.type]);
  useEffect(() => {
    if (!tree?.available) return;
    let live = true;
    void window.repopeek
      .openWorktree(props.root, tree.path)
      .then((s) => {
        if (live) setChanges(s.state === 'unavailable' ? null : s.changedFiles);
      })
      .catch(() => {
        if (live) setChanges(null);
      });
    return () => {
      live = false;
    };
  }, [tree, props.root]);
  if (popup.type === 'menu') return <PointMenu {...props} popup={popup} />;
  const close = () => show();
  return (
    <dialog
      className={
        popup.type === 'unmerged' || popup.type === 'outgoing' || popup.type === 'deploy'
          ? 'tree-dialog outgoing-dialog'
          : 'tree-dialog'
      }
      ref={dialog}
      onCancel={(e) => {
        e.preventDefault();
        if (!disabled) close();
      }}
      aria-labelledby="tree-title"
    >
      {popup.type === 'deploy' && (
        <DeployPanel {...props} name={popup.name} line={popup.line} close={close} />
      )}
      {popup.type === 'unmerged' && <BranchPanel {...props} name={popup.name} close={close} />}
      {popup.type === 'outgoing' && <OutgoingPanel {...props} name={popup.name} close={close} />}
      {popup.type === 'integrate' && (
        <MergeForm {...props} popup={popup} sourceRef={reference(popup.point)} close={close} />
      )}
      {popup.type === 'abort' && (
        <>
          <h2 id="tree-title">Annullare il merge in {props.currentBranch}?</h2>
          <p>{path}</p>
          <p className="caution">
            Git proverà a ripristinare lo stato precedente al merge. Puoi perdere le risoluzioni dei conflitti
            e le modifiche successive.
          </p>
          <footer>
            <button disabled={disabled} onClick={close}>
              Mantieni merge
            </button>
            <button
              className="danger"
              disabled={disabled}
              onClick={() => {
                close();
                void props.mutate(() => window.repopeek.abortMerge(path, popup.expected, popup.head), true);
              }}
            >
              Annulla merge
            </button>
          </footer>
        </>
      )}
      {popup.type === 'checkout' && (
        <CheckoutForm {...{ popup, disabled, path, trees, close, checkout, fail }} />
      )}
      {popup.type === 'push' && (
        <>
          <h2 id="tree-title">Conferma push</h2>
          {popup.plan.source !== popup.plan.target && (
            <p className="caution">Il branch di destinazione ha un nome diverso.</p>
          )}
          <dl>
            <dt>Cartella</dt>
            <dd>{popup.plan.path}</dd>
            <dt>Da</dt>
            <dd>{popup.plan.source}</dd>
            <dt>A</dt>
            <dd>
              {popup.plan.remote}/{popup.plan.target}
            </dd>
            <dt>Commit</dt>
            <dd>{popup.plan.head.slice(0, 12)}</dd>
          </dl>
          <footer>
            <button onClick={close}>Annulla</button>
            <button className="primary-button" disabled={disabled} onClick={() => push(popup.plan)}>
              Conferma push
            </button>
          </footer>
        </>
      )}
      {popup.type === 'prune' && (
        <>
          <h2 id="tree-title">Pulisci registrazioni obsolete</h2>
          <p>
            Verifica che le cartelle non siano su volumi scollegati. Verranno eliminate solo queste
            registrazioni Git. I branch rimarranno disponibili.
          </p>
          <div className="tree-review">
            {popup.trees.map((t) => (
              <section key={t.path}>
                <b>{treeLabel(t)}</b>
                <p>{t.path}</p>
              </section>
            ))}
          </div>
          <footer>
            <button onClick={close}>Annulla</button>
            <button
              className="danger"
              disabled={disabled}
              onClick={() => manage({ kind: 'prune', trees: popup.trees })}
            >
              Pulisci ({popup.trees.length})
            </button>
          </footer>
        </>
      )}
      {tree && (
        <>
          <h2 id="tree-title">
            {popup.type === 'occupied'
              ? 'Branch già in uso in un worktree'
              : popup.type === 'remove'
                ? 'Rimuovi worktree?'
                : tree.main
                  ? 'Worktree principale'
                  : 'Gestisci worktree'}
          </h2>
          <dl>
            <dt>Branch</dt>
            <dd>{treeLabel(tree)}</dd>
            <dt>Cartella</dt>
            <dd>{tree.path}</dd>
            {tree.head && (
              <>
                <dt>Commit</dt>
                <dd>{tree.head.slice(0, 12)}</dd>
              </>
            )}
            {tree.available && changes === undefined && (
              <>
                <dt>Stato</dt>
                <dd>Verifica in corso…</dd>
              </>
            )}
            {changes === null && (
              <>
                <dt>Stato</dt>
                <dd>Non disponibile. Aggiorna e riprova.</dd>
              </>
            )}
            {changes != null && (
              <>
                <dt>Stato</dt>
                <dd>{changes ? changes + ' file modificati' : 'Nessuna modifica da committare'}</dd>
              </>
            )}
          </dl>
          {tree.locked !== null && <p className="caution">Bloccato {tree.locked}</p>}
          {tree.prunable !== null && (
            <p className="caution">
              Cartella mancante. Verifica le registrazioni obsolete nella barra laterale.
            </p>
          )}
          {popup.type !== 'occupied' && reason !== null && (
            <p className={tree.main ? '' : 'caution'}>
              {reason ?? 'Verifico se il worktree può essere rimosso…'}
            </p>
          )}
          {popup.type !== 'occupied' && (
            <IgnoredFiles removal={removal} confirming={popup.type === 'remove'} />
          )}
          {popup.type === 'tree' && (
            <div className="tree-tools">
              <button disabled={disabled || !tree.available} onClick={() => manage({ kind: 'finder', tree })}>
                Apri nel Finder
              </button>
              {!tree.main && (
                <button
                  disabled={disabled}
                  title="Il blocco protegge la cartella dalla rimozione e dalla pulizia automatica. Puoi continuare a lavorare sui file."
                  onClick={() => manage({ kind: tree.locked === null ? 'lock' : 'unlock', tree })}
                >
                  {tree.locked === null ? 'Blocca' : 'Sblocca'}
                </button>
              )}
              {!tree.main && (
                <button
                  className="danger"
                  title={reason ?? undefined}
                  disabled={disabled || reason !== null || changes !== 0}
                  onClick={() => show({ type: 'remove', tree })}
                >
                  Rimuovi…
                </button>
              )}
            </div>
          )}
          {popup.type === 'remove' && (
            <p className="caution">
              La cartella verrà eliminata dal disco
              {removal.review?.snapshot ? ', inclusi tutti i file ignorati' : ''}.{' '}
              {tree.branch && 'Il branch resterà disponibile.'}
            </p>
          )}
          <footer>
            <button onClick={close}>Annulla</button>
            {popup.type === 'occupied' && tree.head && (
              <button
                disabled={disabled}
                onClick={() =>
                  checkout({
                    hash: tree.head!,
                    reference: tree.branch ? 'refs/heads/' + tree.branch : undefined,
                    existing: false,
                    track: false,
                  })
                }
              >
                Checkout detached qui
              </button>
            )}
            {popup.type === 'remove' ? (
              <button
                className="danger"
                disabled={disabled || changes !== 0 || reason !== null || !removal.ready}
                onClick={() => manage({ kind: 'remove', tree, active: path, approval: removal.approval })}
              >
                Elimina cartella
              </button>
            ) : (
              tree.path !== path && (
                <button
                  className="primary-button"
                  disabled={disabled || !tree.available || tree.prunable !== null}
                  onClick={() => open(tree.path)}
                >
                  Apri worktree
                </button>
              )
            )}
          </footer>
        </>
      )}
    </dialog>
  );
}

function PointMenu({
  popup,
  project,
  saveIgnored,
  trees,
  show,
  currentBranch,
  switchBranch,
  fail,
  disabled,
}: Props & { popup: Extract<Popup, { type: 'menu' }> }) {
  const { point, x, y } = popup;
  const menu = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const node = menu.current!;
    node.focus();
    const close = () => show();
    window.addEventListener('resize', close);
    return () => window.removeEventListener('resize', close);
  }, []);
  const copy = (value: string) => {
    show();
    if (navigator.clipboard) void navigator.clipboard.writeText(value).catch(fail);
    else {
      const field = document.createElement('textarea');
      field.value = value;
      document.body.append(field);
      field.select();
      if (!document.execCommand('copy')) fail('Copia non disponibile.');
      field.remove();
    }
  };
  const local = point.kind === 'branch';
  const branches = popup.branches.filter((b) => !local || b !== point.name);
  const target = branches.includes(currentBranch) ? ' ' + currentBranch : '';
  const integrate = (compare: boolean) => show({ type: 'integrate', point, branches, compare });
  const occupied = local ? trees.find((t) => t.branch === point.name) : undefined;
  const start = (mode: Mode, worktree = false) => show({ type: 'checkout', point, worktree, mode });
  return (
    <div
      className="point-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) show();
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        show();
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') show();
      }}
    >
      <div
        ref={menu}
        className="point-menu"
        tabIndex={-1}
        role="group"
        aria-label="Azioni sul riferimento"
        style={{
          left: Math.max(6, Math.min(x, window.innerWidth - 275)),
          top: Math.max(6, Math.min(y, window.innerHeight - 410)),
        }}
      >
        <strong title={point.name}>
          {point.kind === 'commit' ? 'Commit ' : ''}
          {point.name}
        </strong>
        {popup.pin && (
          <button
            className="point-pin"
            onClick={() => {
              popup.pin?.toggle();
              show();
            }}
          >
            <Icon name="pin" size={14} />
            {popup.pin.active ? 'Sgancia' : 'Fissa a sinistra'}
          </button>
        )}
        <button disabled={disabled || !branches.length} onClick={() => integrate(false)}>
          Merge in{target}…
        </button>
        <button disabled={disabled || !branches.length} onClick={() => integrate(true)}>
          Confronta con{target}…
        </button>
        <hr />
        {local && point.name !== currentBranch && (
          <button disabled={disabled} onClick={() => switchBranch(point.name)}>
            {occupied ? 'Apri opzioni worktree…' : 'Passa al branch'}
          </button>
        )}
        <button disabled={disabled} onClick={() => start('detach')}>
          Checkout in Detached HEAD…
        </button>
        <button disabled={disabled} onClick={() => start('new')}>
          Crea branch locale da qui…
        </button>
        {point.kind === 'remote' && (
          <button disabled={disabled} onClick={() => start('track')}>
            Crea branch locale collegato…
          </button>
        )}
        <button disabled={disabled} onClick={() => start(local && !occupied ? 'existing' : 'new', true)}>
          Crea worktree da qui…
        </button>
        <hr />
        {point.kind !== 'commit' && (
          <button onClick={() => copy(point.name)}>
            Copia nome {point.kind === 'tag' ? 'tag' : 'branch'}
          </button>
        )}
        <button onClick={() => copy(point.hash)}>Copia hash commit</button>
        {project && project.deploy.get(point.hash)?.ignored === false && (
          <button disabled={disabled} onClick={() => saveIgnored(ignoredThrough(project, point.hash))}>
            Ignora fino a qui nel conteggio deploy
          </button>
        )}
      </div>
    </div>
  );
}

function CheckoutForm({
  popup,
  disabled,
  path,
  trees,
  close,
  checkout,
  fail,
}: Pick<Props, 'disabled' | 'path' | 'trees' | 'checkout' | 'fail'> & {
  popup: Extract<Popup, { type: 'checkout' }>;
  close: () => void;
}) {
  const { point, worktree } = popup;
  const [mode, setMode] = useState(popup.mode);
  const [branch, setBranch] = useState(
    popup.mode === 'track' ? point.name.slice(point.name.indexOf('/') + 1) : '',
  );
  const [parent, setParent] = useState(path.slice(0, path.lastIndexOf('/')) || '/');
  const [folder, setFolder] = useState<string>();
  const name = branch.trim();
  const newBranch = mode === 'track' || mode === 'new';
  const leaf =
    folder ??
    path.split('/').pop() +
      '-' +
      (newBranch && name ? name : mode === 'existing' ? point.name : point.hash.slice(0, 8)).replaceAll(
        '/',
        '-',
      );
  const directory = (parent === '/' ? '' : parent) + '/' + leaf;
  const invalid = worktree && (!leaf.trim() || leaf.includes('/') || leaf === '.' || leaf === '..');
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (!disabled && !invalid && (!newBranch || name))
          checkout({
            hash: point.hash,
            reference: reference(point),
            newBranch: newBranch ? name : undefined,
            track: mode === 'track',
            directory: worktree ? directory : undefined,
            existing: mode === 'existing',
          });
      }}
    >
      <h2 id="tree-title">
        {worktree ? 'Crea worktree' : newBranch ? 'Crea e apri branch locale' : 'Checkout in Detached HEAD'}
      </h2>
      <dl>
        <dt>Da</dt>
        <dd>
          {point.name} {point.kind !== 'commit' && '· ' + point.hash.slice(0, 8)}
        </dd>
      </dl>
      {worktree && (
        <label>
          Modalità
          <select value={mode === 'track' ? 'new' : mode} onChange={(e) => setMode(e.target.value as Mode)}>
            {point.kind === 'branch' && !trees.some((t) => t.branch === point.name) && (
              <option value="existing">Usa il branch locale selezionato</option>
            )}
            <option value="new">Nuovo branch locale</option>
            <option value="detach">Detached HEAD</option>
          </select>
        </label>
      )}
      {newBranch && (
        <label>
          Nuovo branch
          <input
            autoFocus
            required
            value={branch}
            placeholder="es. fix/newsletter"
            onChange={(e) => setBranch(e.target.value)}
          />
        </label>
      )}
      {newBranch && point.kind === 'remote' && (
        <label className="tree-track">
          <input
            type="checkbox"
            checked={mode === 'track'}
            onChange={(e) => setMode(e.target.checked ? 'track' : 'new')}
          />
          Collega a {point.name} come upstream
        </label>
      )}
      {mode === 'track' && name && name !== point.name.slice(point.name.indexOf('/') + 1) && (
        <p className="caution">
          Con questo upstream, il Push di {name} in RepoPeek richiederà conferma per aggiornare {point.name}.
        </p>
      )}
      {mode === 'detach' && (
        <p>
          Apri il commit senza un branch locale. Un fetch non sposterà HEAD. Crea un branch per conservare
          nuovi commit prima di cambiare posizione.
        </p>
      )}
      {worktree ? (
        <>
          <label>
            Nome della nuova cartella
            <input value={leaf} required onChange={(e) => setFolder(e.target.value)} />
          </label>
          <div className="tree-directory">
            <span>{directory}</span>
            <button
              type="button"
              onClick={() =>
                void window.repopeek
                  .chooseParent()
                  .then((p) => {
                    if (p) setParent(p);
                  })
                  .catch(fail)
              }
            >
              Scegli posizione…
            </button>
          </div>
        </>
      ) : (
        <p>Cartella corrente · {path}</p>
      )}
      <footer>
        <button type="button" onClick={close}>
          Annulla
        </button>
        <button className="primary-button" disabled={disabled || invalid || (newBranch && !name)}>
          {worktree ? 'Crea e apri worktree' : newBranch ? 'Crea e apri' : 'Checkout detached'}
        </button>
      </footer>
    </form>
  );
}
