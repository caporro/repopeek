import type { RepositoryOverview } from '../shared/types';
import { Icon } from './ui';

export type GitOperation = 'push' | 'pull' | 'stash' | 'restore' | 'switch';
const labels: Record<GitOperation, string> = {
  push: 'Push in corso…',
  pull: 'Pull in corso…',
  stash: 'Salvataggio stash…',
  restore: 'Ripristino stash…',
  switch: 'Cambio branch…',
};
export function GitToolbar({
  status,
  busy,
  operation,
  message,
  onPush,
  onPull,
  onStash,
}: {
  status: RepositoryOverview;
  busy: boolean;
  operation?: GitOperation;
  message?: string;
  onPush: () => void;
  onPull: () => void;
  onStash: () => void;
}) {
  const unavailable = status.state === 'unavailable' || !status.head;
  const detached = status.branch.startsWith('Detached ·');
  const conflicts = status.changes.some((change) => change.kind === 'conflict');
  return (
    <div className="git-toolbar" role="toolbar" aria-label="Operazioni Git">
      <button
        onClick={onPush}
        disabled={busy || unavailable || detached || conflicts}
        title="Invia il branch corrente al remoto"
      >
        <Icon name="push" />
        Push
      </button>
      <button
        onClick={onPull}
        disabled={busy || unavailable || detached || status.state === 'dirty'}
        title={
          status.state === 'dirty'
            ? 'Salva prima le modifiche con un commit o uno stash'
            : 'Aggiorna il branch dal suo upstream (fast-forward)'
        }
      >
        <Icon name="pull" />
        Pull
      </button>
      <button
        onClick={onStash}
        disabled={busy || unavailable || conflicts}
        aria-haspopup="dialog"
        title="Salva o ripristina le modifiche locali"
      >
        <Icon name="stash" />
        Stash
      </button>
      <span className="git-operation-status" role="status" title={message}>
        {operation && <span className="spinner" />}
        {operation ? labels[operation] : message}
      </span>
    </div>
  );
}
