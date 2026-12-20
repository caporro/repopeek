import { useState, useEffect } from 'react';
import { topicName, type IntegrationSummary, type Topic } from '../shared/unmerged';
import type { Summary } from '../shared/project-counts';
import type { GraphLookup } from '../shared/graph-view';
import type { MergePreview, Worktree } from '../shared/types';
import type { Point, Popup } from './Worktrees';
import { Icon } from './ui';

type Props = {
  project?: Summary | null;
  graph?: GraphLookup['byHash'];
  path: string;
  name: string;
  trees: Worktree[];
  disabled: boolean;
  setTargets: (targets: string[]) => void;
  showGraph: () => void;
  show: (action: Popup) => void;
  open: (path: string) => void;
  close: () => void;
};

function Destinations({
  data,
  save,
  cancel,
}: {
  data: IntegrationSummary;
  save: (value: string[]) => void;
  cancel: () => void;
}) {
  const [draft, setDraft] = useState(() => data.targets.filter((t) => data.available.includes(t)));
  return (
    <>
      <p>
        Seleziona le destinazioni locali. Contano anche i corrispondenti branch su origin. Un commit presente
        in almeno una è già integrato. La scelta vale per tutto il progetto.
      </p>
      <div className="outgoing-list topic-targets">
        {data.available.map((t) => (
          <label key={t} className="tree-track">
            <input
              type="checkbox"
              checked={draft.includes(t)}
              onChange={(event) =>
                setDraft(event.target.checked ? [...draft, t] : draft.filter((v) => v !== t))
              }
            />
            {t}
          </label>
        ))}
      </div>
      <footer>
        <button onClick={() => save([])}>Ripristina predefiniti</button>
        <button onClick={cancel}>Annulla</button>
        <button className="primary-button" disabled={!draft.length} onClick={() => save(draft)}>
          Salva
        </button>
      </footer>
    </>
  );
}

type Check = Pick<MergePreview, 'equivalent' | 'conflicts' | 'blocker' | 'behind'> & {
  unchanged: boolean;
  conflict: boolean;
};
function Forecast({ check, target }: { check?: Check | string; target: string }) {
  if (!target) return <p className="caution">Scegli una destinazione per simulare il merge.</p>;
  if (!check) return <p role="status">Simulazione verso {target}…</p>;
  if (typeof check === 'string') return <p className="caution">Simulazione non disponibile · {check}</p>;
  return (
    <>
      <p className={check.conflict ? 'caution' : 'merge-ok'} title={check.conflicts.join('\n')}>
        {target} ·{' '}
        {check.conflict
          ? 'Conflitti previsti (' + check.conflicts.length + ')'
          : check.unchanged
            ? 'Nessuna modifica netta · possibile squash o modifiche già presenti'
            : 'Nessun conflitto previsto'}
      </p>
      {check.equivalent === null && <p>Verifica delle patch non disponibile</p>}
      {!!check.behind && (
        <p className="caution">
          {target} è indietro di {check.behind} commit rispetto all’upstream.
        </p>
      )}
      {check.blocker && <p className="caution">Merge bloccato · {check.blocker}</p>}
    </>
  );
}

function TopicCard({ group, props, data }: { group: Topic; props: Props; data: IntegrationSummary }) {
  const { path, graph, trees, show, open, disabled } = props;
  const [limit, setLimit] = useState(5);
  const [target, setTarget] = useState(group.target ?? '');
  const [check, setCheck] = useState<Check | string>();
  const reference = group.refs[0];
  const local = reference.startsWith('refs/heads/');
  const point: Point = { hash: group.hash, kind: local ? 'branch' : 'remote', name: topicName(group) };
  const tree = local ? trees.find((t) => t.branch === group.name) : undefined;
  const date = graph?.get(group.hash)?.authoredAt;
  const integrate = (compare: boolean) => show({ type: 'integrate', point, branches: [target], compare });
  const [node, setNode] = useState<HTMLElement | null>(null);
  useEffect(() => {
    if (!node || !target) return;
    let live = true;
    // Defer Git work for cards that are still far outside the viewport.
    const observer = new IntersectionObserver(
      (entries) => {
        if (!live || !entries.some((e) => e.isIntersecting)) return;
        observer.disconnect();
        void window.repopeek
          .previewMerge(path, { reference, hash: group.hash }, target)
          .then((p) => {
            if (live)
              setCheck({
                equivalent: p.equivalent,
                conflicts: p.conflicts,
                blocker: p.blocker,
                behind: p.behind,
                unchanged: p.files.length === 0,
                conflict: p.plan.conflict,
              });
          })
          .catch((e) => {
            if (live) setCheck(String(e));
          });
      },
      { root: node.parentElement, rootMargin: '120px' },
    );
    observer.observe(node);
    return () => {
      live = false;
      observer.disconnect();
    };
  }, [node, path, reference, group.hash, target]);
  return (
    <section ref={setNode} aria-label={point.name}>
      <h3>
        <Icon name="branch" size={14} />
        {point.name}
        <strong>{group.commits.length} commit</strong>
        {date && (
          <time dateTime={date} title={date}>
            {new Date(date).toLocaleDateString('it-IT')}
          </time>
        )}
      </h3>
      <p title={[...group.refs, tree?.path].filter(Boolean).join('\n')}>
        {!local
          ? 'Solo remoto'
          : group.published === 0
            ? 'Solo locale'
            : group.published === group.commits.length
              ? 'Pubblicato'
              : group.published + ' su ' + group.commits.length + ' pubblicati'}
        {' · '}
        {tree
          ? tree.path === path
            ? 'Worktree attivo'
            : tree.available && tree.prunable === null
              ? 'Worktree aperto'
              : 'Worktree non disponibile'
          : 'Senza worktree'}
      </p>
      {!!group.containedIn.length && (
        <p className="topic-covered">Già incluso in {group.containedIn.join(', ')}</p>
      )}
      <ul>
        {group.commits.slice(0, limit).map((hash) => (
          <li key={hash}>
            <code title={hash}>{hash.slice(0, 8)}</code>
            <span>{graph?.get(hash)?.subject ?? '…'}</span>
            {typeof check === 'object' && check.equivalent?.includes(hash) && (
              <small>Patch equivalente in {target}</small>
            )}
          </li>
        ))}
      </ul>
      {limit < group.commits.length && (
        <button onClick={() => setLimit(limit + 50)}>Altri commit ({group.commits.length - limit})</button>
      )}
      {data.targets.length > 1 && (
        <label>
          Simula verso
          <select
            value={target}
            onChange={(e) => {
              setCheck(undefined);
              setTarget(e.target.value);
            }}
          >
            <option value="">Scegli la destinazione</option>
            {data.targets.map((t) => (
              <option key={t}>{t}</option>
            ))}
          </select>
        </label>
      )}
      <Forecast check={check} target={target} />
      <div className="tree-tools">
        <button disabled={disabled || !target} onClick={() => integrate(true)}>
          Confronta
        </button>
        <button disabled={disabled || !target} onClick={() => integrate(false)}>
          Merge…
        </button>
        {tree && tree.path !== path && (
          <button
            disabled={disabled || !tree.available || tree.prunable !== null}
            onClick={() => open(tree.path)}
          >
            Apri worktree
          </button>
        )}
        {!tree && (
          <button
            disabled={disabled}
            onClick={() =>
              show({
                type: 'checkout',
                point,
                worktree: true,
                mode: local ? 'existing' : data.available.includes(group.name) ? 'new' : 'track',
              })
            }
          >
            Crea worktree…
          </button>
        )}
      </div>
    </section>
  );
}

export function BranchPanel(props: Props) {
  const { project, name, close, showGraph, setTargets } = props;
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState('');
  const data = project?.integration;
  function save(targets: string[]) {
    try {
      setTargets(targets);
      setEditing(false);
      setError('');
    } catch {
      setError('Impossibile salvare la scelta sul dispositivo.');
    }
  }
  return (
    <>
      <h2 id="tree-title">Branch da integrare · {name}</h2>
      {error && (
        <p role="alert" className="caution">
          {error}
        </p>
      )}
      {!data ? (
        <>
          <p>{project === null ? 'Conteggi non disponibili' : 'Lettura dei branch…'}</p>
          <footer>
            <button onClick={close}>Chiudi</button>
          </footer>
        </>
      ) : editing ? (
        <Destinations data={data} save={save} cancel={() => setEditing(false)} />
      ) : (
        <>
          <div className="topic-heading">
            <p>
              Destinazioni · <strong>{data.targets.join(', ') || 'Nessuna'}</strong>
            </p>
            <button disabled={!data.available.length} onClick={() => setEditing(true)}>
              Configura…
            </button>
          </div>
          {!!data.incoming.length && (
            <p className="caution">
              {data.incoming.join(', ')} · Alcuni commit sono già su origin e sono esclusi dal conteggio. Le
              anteprime usano le destinazioni locali. Verifica prima il Pull.
            </p>
          )}
          {!data.ready ? (
            <p className="caution">
              {data.available.length
                ? 'Scegli una destinazione locale disponibile.'
                : 'Nessun branch locale disponibile.'}
            </p>
          ) : !data.groups.length ? (
            <p>Tutti i branch sono integrati.</p>
          ) : (
            <>
              <p>
                <strong>
                  {data.groups.length} branch · {data.total} commit distinti
                </strong>{' '}
                · {data.independent === 1 ? '1 linea indipendente' : data.independent + ' linee indipendenti'}
              </p>
              <p>
                Il conteggio include le integrazioni locali e su origin. Patch equivalenti e possibili squash
                restano visibili per la verifica.
              </p>
              <div className="outgoing-list topic-list">
                {data.groups.map((group) => (
                  <TopicCard
                    key={JSON.stringify([group.refs[0], group.hash, data.targets])}
                    group={group}
                    props={props}
                    data={data}
                  />
                ))}
              </div>
            </>
          )}
          <footer>
            <p>Usa Fetch per aggiornare i riferimenti remoti.</p>
            {data.ready && !!data.groups.length && <button onClick={showGraph}>Mostra nel grafo</button>}
            <button className="primary-button" onClick={close}>
              Chiudi
            </button>
          </footer>
        </>
      )}
    </>
  );
}
