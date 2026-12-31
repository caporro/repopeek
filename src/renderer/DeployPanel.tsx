import { useState } from 'react';
import { ignoredThrough, restoreLine, type Summary } from '../shared/project-counts';
import type { GraphLookup } from '../shared/graph-view';

export function DeployPanel({
  project,
  graph,
  line,
  name,
  disabled,
  saveIgnored,
  close,
}: {
  project?: Summary | null;
  graph?: GraphLookup['byHash'];
  line?: string;
  name: string;
  disabled: boolean;
  saveIgnored: (hashes: string[]) => void;
  close: () => void;
}) {
  const [limit, setLimit] = useState(50);
  const commits = project ? [...project.deploy].filter(([, c]) => c.line === line) : [];
  const ignored = commits.filter(([, c]) => c.ignored).length;
  const base = project?.bases.find((b) => b.line === line);
  return (
    <>
      <h2 id="tree-title">Conteggio deploy · {name}</h2>
      {!commits.length ? (
        <p>
          {project === undefined
            ? 'Calcolo…'
            : project
              ? 'Nessun commit fuori versione su questa linea.'
              : 'Conteggi non disponibili.'}
        </p>
      ) : (
        <>
          <p>
            {base ? (base.prod ? 'Produzione · ' : 'Tag · ') + base.label : 'Altre linee'}
            {' · '}
            {commits.length - ignored} da valutare · {ignored} ignorati
          </p>
          <p>
            «Ignora fino a qui» esclude dal conteggio il commit scelto e i suoi antenati su questa linea. La
            scelta vale solo su questo Mac. Git, push e produzione restano invariati.
          </p>
          <div className="outgoing-list deploy-list">
            <ul>
              {commits.slice(0, limit).map(([hash, commit]) => (
                <li key={hash}>
                  <code title={hash}>{hash.slice(0, 8)}</code>
                  <span>{graph?.get(hash)?.subject ?? 'Titolo non disponibile'}</span>
                  {commit.ignored ? (
                    <small>Ignorato</small>
                  ) : (
                    <button disabled={disabled} onClick={() => saveIgnored(ignoredThrough(project!, hash))}>
                      Ignora fino a qui
                    </button>
                  )}
                </li>
              ))}
            </ul>
            {commits.length > limit && (
              <button onClick={() => setLimit(limit + 50)}>Mostra altri commit</button>
            )}
          </div>
        </>
      )}
      <footer>
        {project && ignored > 0 && (
          <button disabled={disabled} onClick={() => saveIgnored(restoreLine(project, line))}>
            Ripristina conteggio
          </button>
        )}
        <button onClick={close}>Chiudi</button>
      </footer>
    </>
  );
}
