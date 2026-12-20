import { useEffect, useState, useSyncExternalStore } from 'react';
import { HostMonitor } from '../shared/host-monitor';
import {
  isFresh,
  liveInterval,
  runSource,
  snapshotLifetime,
  type Host,
  type RemoteSource,
} from '../shared/monitor';

export const monitor = new HostMonitor({
  configuredHosts: () => window.repopeek.configuredHosts(),
  hostStatus: (host) => window.repopeek.hostStatus(host),
});
export const machines = monitor.machines;
export function useHostAccess() {
  return useSyncExternalStore(monitor.subscribe, monitor.getAccess);
}
const workflows = new Map<string, ReturnType<typeof runSource>>();
export function releaseSource(slug: string) {
  if (!workflows.has(slug)) workflows.set(slug, runSource(slug));
  return workflows.get(slug)!;
}
export function readHost(host: Host, force = false) {
  return monitor.read(host, force);
}
export function useSnapshot<T>(source: RemoteSource<T>) {
  const snapshot = useSyncExternalStore(source.subscribe, source.get);
  const [, paint] = useState(0);
  // Expiry only repaints. Refocus and explicit refreshes decide when to read.
  useEffect(() => {
    const at = snapshot.received;
    if (at === undefined || !isFresh(at)) return;
    const timer = setTimeout(() => paint((v) => v + 1), Math.max(1, at + snapshotLifetime - Date.now() + 1));
    return () => clearTimeout(timer);
  }, [snapshot.received]);
  return snapshot;
}
export function foreground() {
  return !document.hidden && document.hasFocus();
}

// Opt-in polling ends on blur, visibility change, unmount or the first failed read.
export function useLive() {
  const [live, setLive] = useState(false);
  useEffect(() => {
    if (!live) return;
    const stop = () => setLive(false);
    const visibility = () => {
      if (document.hidden) stop();
    };
    const unsubscribe = window.repopeek.onStopLive(stop);
    window.addEventListener('blur', stop);
    document.addEventListener('visibilitychange', visibility);
    return () => {
      unsubscribe();
      window.removeEventListener('blur', stop);
      document.removeEventListener('visibilitychange', visibility);
    };
  }, [live]);
  return { live, setLive };
}
export function usePoll(live: boolean, read: () => void) {
  useEffect(() => {
    if (!live) return;
    const timer = setInterval(() => {
      if (foreground()) read();
    }, liveInterval);
    return () => clearInterval(timer);
  }, [live, read]);
}
