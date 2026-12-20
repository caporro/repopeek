import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { CommitSummary, GraphCommitMeta, GraphIndex, RepositoryOverview } from '../shared/types';
import type { GraphLookup } from '../shared/graph-view';

const emptyIndex: GraphIndex = { commits: [], upstreams: {}, pushTargets: {} };
const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

export function useGraphIndex(status: RepositoryOverview, refreshedAt: string, allWorktrees: boolean) {
  const [index, setIndex] = useState(emptyIndex);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [revision, retry] = useState(0);
  const available = status.state !== 'unavailable';
  const path = status.repository.path;
  useEffect(() => {
    if (!available) {
      setIndex(emptyIndex);
      setLoading(false);
      return;
    }
    let valid = true;
    setLoading(true);
    setError('');
    window.repopeek
      .getGraphIndex(path, allWorktrees)
      .then((next) => {
        if (valid) setIndex(next);
      })
      .catch((error) => {
        if (!valid) return;
        setIndex(emptyIndex);
        setError(message(error));
      })
      .finally(() => {
        if (valid) setLoading(false);
      });
    return () => {
      valid = false;
    };
  }, [available, path, refreshedAt, revision, allWorktrees]);
  return { index, loading, error, reload: () => retry((value) => value + 1) };
}

// Keep the full graph searchable, but only ask Git for diffs near the viewport.
// Cache by object id. Always take mutable decorations from the current index.
export function useCommitDetails(
  path: string,
  seed: CommitSummary[],
  visible: GraphCommitMeta[],
  byHash: GraphLookup['byHash'],
  select: (item: CommitSummary) => void,
) {
  const cache = useRef(new Map<string, CommitSummary>());
  const pending = useRef(false);
  const [version, repaint] = useState(0);
  const [error, setError] = useState('');
  const [waiting, setWaiting] = useState<string>();
  const request = useRef(0);
  // A refresh may finish between a jump and the reply from Git. Keep the
  // user's selection if the commit still exists, using the latest decorations.
  const current = useRef(byHash);
  useLayoutEffect(() => {
    current.current = byHash;
    for (const commit of seed) cache.current.set(commit.hash, commit);
    setError('');
  }, [seed, byHash]);
  useLayoutEffect(() => {
    return () => {
      request.current++;
    };
  }, []);

  function remember(commits: CommitSummary[]) {
    for (const commit of commits) cache.current.set(commit.hash, commit);
    // Keep only a few screens of detailed file lists.
    while (cache.current.size > Math.max(160, visible.length * 2))
      cache.current.delete(cache.current.keys().next().value!);
  }
  useEffect(() => {
    if (pending.current || error) return;
    const missing = visible.filter((c) => !cache.current.has(c.hash)).slice(0, 40);
    if (!missing.length) return;
    const timer = setTimeout(async () => {
      pending.current = true;
      const snapshot = request.current;
      try {
        remember(
          await window.repopeek.graphCommitDetails(
            path,
            missing.map((c) => c.hash),
          ),
        );
      } catch (reason) {
        if (snapshot === request.current && current.current === byHash) setError(message(reason));
      } finally {
        pending.current = false;
        repaint((n) => n + 1);
      }
    }, 70);
    return () => clearTimeout(timer);
  }, [visible, version, error, path, byHash]);
  function cancel() {
    request.current++;
    setWaiting(undefined);
  }
  async function choose(commit: GraphCommitMeta) {
    const id = ++request.current;
    let details = cache.current.get(commit.hash);
    if (!details) {
      setWaiting(commit.hash);
      try {
        [details] = await window.repopeek.graphCommitDetails(path, [commit.hash]);
        if (id !== request.current) return;
        remember([details]);
      } catch (reason) {
        if (id === request.current) {
          setWaiting(undefined);
          if (current.current.has(commit.hash)) setError(message(reason));
        }
        return;
      }
    }
    setWaiting(undefined);
    const meta = current.current.get(commit.hash);
    if (meta) select({ ...details, ...meta });
  }
  return { cache: cache.current, choose, waiting, error, cancel };
}
