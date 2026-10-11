import { useEffect, useRef, useState } from 'react';
import type { RepositoryOverview, StashEntry } from '../shared/types';
import { Icon } from './ui';

export function StashDialog({
  status,
  refreshedAt,
  busy,
  error,
  onSave,
  onRestore,
  onClose,
}: {
  status: RepositoryOverview;
  refreshedAt: string;
  busy: boolean;
  error: string;
  onSave: (message: string, includeUntracked: boolean) => Promise<boolean>;
  onRestore: (hash: string) => Promise<boolean>;
  onClose: () => void;
}) {
  const [message, setMessage] = useState('');
  const [includeUntracked, setIncludeUntracked] = useState(true);
  const [stashes, setStashes] = useState<StashEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [listError, setListError] = useState('');
  const dialog = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let active = true;
    setLoading(true);
    setListError('');
    void window.repopeek
      .getStashes(status.repository.path)
      .then((entries) => {
        if (active) setStashes(entries);
      })
      .catch((error) => {
        if (active) setListError(String(error));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [status.repository.path, refreshedAt]);
  const canSave =
    status.state === 'dirty' &&
    (includeUntracked || status.changes.some((change) => change.kind !== 'untracked'));
  return (
    <div
      className="modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) onClose();
      }}
    >
      <div
        className="stash-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="stash-title"
        ref={dialog}
        onKeyDown={(event) => {
          if (event.key === 'Escape' && !busy) {
            event.stopPropagation();
            onClose();
          }
          if (event.key === 'Tab') {
            const controls = [
              ...(dialog.current?.querySelectorAll<HTMLElement>(
                'button:not(:disabled),input:not(:disabled)',
              ) ?? []),
            ];
            const first = controls[0],
              last = controls.at(-1);
            if (event.shiftKey && document.activeElement === first) {
              event.preventDefault();
              last?.focus();
            }
            if (!event.shiftKey && document.activeElement === last) {
              event.preventDefault();
              first?.focus();
            }
          }
        }}
      >
        <header>
          <h2 id="stash-title">
            <Icon name="stash" />
            Stash
          </h2>
          <button onClick={onClose} disabled={busy} aria-label="Chiudi stash">
            ×
          </button>
        </header>
        <p className="stash-repository">
          {status.repository.name || status.repository.path.split('/').pop()}
        </p>
        {(error || listError) && (
          <p className="stash-error" role="alert">
            {error || listError}
          </p>
        )}
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (busy || !canSave) return;
            void onSave(message, includeUntracked).then((success) => {
              if (success) onClose();
            });
          }}
        >
          <label htmlFor="stash-message">Salva le modifiche locali</label>
          <input
            id="stash-message"
            autoFocus
            maxLength={240}
            placeholder="Messaggio (facoltativo)"
            value={message}
            disabled={busy}
            onChange={(event) => setMessage(event.target.value)}
          />
          <label className="stash-checkbox">
            <input
              type="checkbox"
              checked={includeUntracked}
              disabled={busy}
              onChange={(event) => setIncludeUntracked(event.target.checked)}
            />
            Includi file non tracciati
          </label>
          <button className="primary-button" disabled={busy || !canSave}>
            Salva stash
          </button>
        </form>
        <section className="stash-saved" aria-label="Stash salvati">
          <h3>Stash salvati</h3>
          <p>Il ripristino recupera anche lo staging e conserva lo stash salvato.</p>
          {loading ? (
            <p role="status">Caricamento stash…</p>
          ) : !stashes.length && !listError ? (
            <p>Nessuno stash salvato.</p>
          ) : null}
          {stashes.map((stash) => (
            <div className="stash-entry" key={`${stash.reference}:${stash.hash}`}>
              <div>
                <span>{stash.reference}</span>
                <strong title={stash.subject}>{stash.subject}</strong>
              </div>
              <button
                disabled={busy || status.state !== 'clean'}
                title={
                  status.state === 'dirty'
                    ? 'Salva prima le modifiche locali'
                    : 'Ripristina working tree e staging'
                }
                aria-label={`Ripristina ${stash.reference}`}
                onClick={() => {
                  void onRestore(stash.hash).then((success) => {
                    if (success) onClose();
                  });
                }}
              >
                Ripristina
              </button>
            </div>
          ))}
        </section>
      </div>
    </div>
  );
}
