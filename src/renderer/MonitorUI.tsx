import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { isFresh, type Snapshot } from '../shared/monitor';
import { Icon } from './ui';
import './Monitor.css';

export function instant(time: string | number | null) {
  if (time == null || !Number.isFinite(new Date(time).getTime())) return '—';
  return new Date(time).toLocaleString('it-IT', { dateStyle: 'short', timeStyle: 'medium' });
}
export function RemoteDialog({
  title,
  subtitle,
  children,
  onClose,
}: {
  title: string;
  subtitle: string;
  children: ReactNode;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog
      className="remote-dialog"
      ref={ref}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="remote-content">
        <header className="remote-heading">
          <h2>{title}</h2>
          <span>{subtitle}</span>
          <button className="icon-button" aria-label="Chiudi pannello" onClick={onClose}>
            ×
          </button>
        </header>
        {children}
      </div>
    </dialog>
  );
}

export function SampleTime({ snapshot, observed }: { snapshot: Snapshot<unknown>; observed?: string }) {
  const old = !isFresh(snapshot.received) || !!snapshot.error;
  return (
    <span className={'sample-time' + (old && snapshot.received ? ' old' : '')}>
      {snapshot.busy && <span className="spinner" />}
      {snapshot.received
        ? (old ? 'Ultima lettura · ' : 'Rilevato · ') + instant(observed ?? snapshot.received)
        : snapshot.busy
          ? 'Lettura in corso…'
          : 'Nessuna lettura'}
      {old && snapshot.received ? ' · da aggiornare' : ''}
    </span>
  );
}
export function Reload({ onClick, busy }: { onClick: () => void; busy?: boolean }) {
  return (
    <button className="monitor-button" onClick={onClick} disabled={busy}>
      <Icon name="refresh" size={14} />
      Aggiorna
    </button>
  );
}
