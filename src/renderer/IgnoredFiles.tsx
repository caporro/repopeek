import { useEffect, useMemo, useState } from 'react';
import type { RemovalApproval, RemovalReview, Worktree } from '../shared/types';

export function useRemovalReview(root: string, tree?: Worktree) {
  const [result, setResult] = useState<{ tree: Worktree; review?: RemovalReview; error?: string }>();
  const [confirmed, setConfirmed] = useState(false);
  useEffect(() => {
    setConfirmed(false);
    setResult(undefined);
    if (!tree) return;
    let live = true;
    window.repopeek
      .worktreeRemovalReview(root, tree)
      .then((review) => {
        if (live) setResult({ tree, review });
      })
      .catch((e) => {
        if (live) setResult({ tree, error: String(e) });
      });
    return () => {
      live = false;
    };
  }, [root, tree]);
  const current = result?.tree === tree ? result : undefined;
  const review = current?.review;
  const approval: RemovalApproval | undefined = review?.snapshot
    ? { snapshot: review.snapshot, important: confirmed }
    : undefined;
  return {
    review,
    confirmed,
    setConfirmed,
    approval,
    blocker: current?.error ?? review?.blocker,
    ready: !!review && !review.blocker && (!review.attention.length || confirmed),
  };
}

export function IgnoredFiles({
  removal,
  confirming,
}: {
  removal: ReturnType<typeof useRemovalReview>;
  confirming: boolean;
}) {
  const { review, confirmed, setConfirmed } = removal;
  const [expanded, setExpanded] = useState(false);
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(60);
  const { paths, priority } = useMemo(() => {
    if (!expanded || !review) return { paths: [], priority: 0 };
    const key = query.trim().toLowerCase();
    const matches = (p: string) => p.toLowerCase().includes(key);
    const first = review.attention.filter(matches);
    return { paths: first.concat(review.generated.filter(matches)), priority: first.length };
  }, [expanded, query, review]);
  if (!review?.snapshot) return null;
  const attention = review.attention.length;
  const count = attention + review.generated.length;
  return (
    <section className="ignored-files" aria-label="File ignorati da Git">
      <strong>
        {count === 1 ? '1 percorso ignorato' : count.toLocaleString('it-IT') + ' percorsi ignorati'}
      </strong>
      {!!review.generated.length && (
        <p>
          {review.generated.length.toLocaleString('it-IT')} in cartelle di dipendenze, build o cache. Di norma
          puoi rigenerarli.
        </p>
      )}
      {!!attention && (
        <>
          <p className="caution">
            {attention === 1 ? '1 percorso da verificare' : attention + ' percorsi da verificare'}. Git non
            può ripristinare eventuali dati locali.
          </p>
          {!expanded && (
            <ul>
              {review.attention.slice(0, 3).map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          )}
        </>
      )}
      <button type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
        {expanded ? 'Nascondi file ignorati' : 'Mostra file ignorati'}
      </button>
      {expanded && (
        <div className="ignored-browser">
          <input
            type="search"
            aria-label="Cerca nei file ignorati"
            placeholder="Filtra per nome o percorso"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setLimit(60);
            }}
          />
          <div key={query} className="ignored-scroll" tabIndex={0}>
            {paths.length ? (
              <ul>
                {paths.slice(0, limit).map((p, i) => (
                  <li key={p}>
                    {i < priority && <b>Da verificare</b>}
                    {p}
                  </li>
                ))}
              </ul>
            ) : (
              <p>Nessun percorso corrispondente.</p>
            )}
            {limit < paths.length && (
              <button type="button" onClick={() => setLimit(limit + 100)}>
                Mostra altri ({paths.length - limit})
              </button>
            )}
          </div>
        </div>
      )}
      {confirming && !!attention && (
        <label className="tree-track">
          <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
          Confermo di voler eliminare anche{' '}
          {attention === 1 ? 'il percorso da verificare' : 'i ' + attention + ' percorsi da verificare'}.
        </label>
      )}
    </section>
  );
}
