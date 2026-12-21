import { Link } from 'react-router-dom';
import { IconPlay, IconRotateCw, IconSettings2, IconStop, IconTerminalOutline, IconTrashOutline } from '../icons';
import Button from '../ui/Button';
import StatusBadge from './StatusBadge';
import type { Session } from '../../lib/types';

interface SessionCardProps {
  session: Session;
  commandCount: number | null;
  busy: boolean;
  restarting?: boolean;
  logOpen?: boolean;
  onConnect: (session: Session) => void;
  onDisconnect: (session: Session) => void;
  onRestart: (session: Session) => void;
  onToggleLog: (session: Session) => void;
  onDelete: (session: Session) => void;
}

const dateFormat = new Intl.DateTimeFormat('id-ID', {
  day: '2-digit',
  month: 'short',
  year: 'numeric',
});

function initials(session: Session): string {
  const source = session.label ?? session.phone_number ?? session.phone_number_input ?? 'WA';
  const digits = source.replace(/\D/g, '');
  if (digits.length >= 2) return digits.slice(-2);
  return source.slice(0, 2).toUpperCase();
}

export default function SessionCard({
  session,
  commandCount,
  busy,
  restarting = false,
  logOpen = false,
  onConnect,
  onDisconnect,
  onRestart,
  onToggleLog,
  onDelete,
}: SessionCardProps) {
  const isRunning =
    session.status === 'active' ||
    session.status === 'connecting' ||
    session.status === 'qr_pending';

  return (
    <article className={isRunning ? 'card session-card session-card--active' : 'card session-card'}>
      <div className="session-card__top">
        <div className="session-card__identity">
          <span
            className={
              isRunning
                ? 'session-card__avatar session-card__avatar--active'
                : 'session-card__avatar'
            }
            aria-hidden="true"
          >
            {initials(session)}
          </span>
          <div className="session-card__meta">
            <Link className="session-card__name" to={`/sessions/${session.id}`}>
              {session.label ?? 'Bot tanpa nama'}
            </Link>
            <p className="session-card__phone mono">
              {session.phone_number ?? session.phone_number_input ?? 'Belum terhubung'}
            </p>
          </div>
        </div>
        <StatusBadge status={session.status} />
      </div>

      <div className="session-card__info caption">
        <span>Dibuat {dateFormat.format(new Date(session.created_at))}</span>
        <span aria-hidden="true">·</span>
        <span>
          {commandCount === null ? 'Command: —' : `${commandCount} command aktif`}
        </span>
      </div>

      <div className="session-card__actions">
        <div className="session-card__actions-group">
          {isRunning ? (
            <Button
              variant="secondary"
              size="sm"
              className="session-card__btn-stop"
              onClick={() => onDisconnect(session)}
              loading={busy}
            >
              <IconStop size={14} />
              Hentikan
            </Button>
          ) : (
            <Button size="sm" onClick={() => onConnect(session)} loading={busy}>
              <IconPlay size={14} />
              Jalankan
            </Button>
          )}

          {session.status === 'active' && (
            <Button
              variant="ghost"
              size="sm"
              className="session-card__btn-restart"
              loading={restarting}
              onClick={() => onRestart(session)}
              aria-label={`Mulai ulang bot ${session.label ?? session.id}`}
            >
              <IconRotateCw size={14} />
              <span className="session-card__restart-label">Mulai ulang</span>
            </Button>
          )}

          <Button
            variant="ghost"
            size="sm"
            className={logOpen ? 'session-card__btn-log session-card__btn-log--active' : 'session-card__btn-log'}
            onClick={() => onToggleLog(session)}
            aria-expanded={logOpen}
          >
            <IconTerminalOutline size={14} />
            Log
          </Button>

          <Link className="btn btn--ghost btn--sm session-card__btn-manage" to={`/sessions/${session.id}`}>
            <IconSettings2 size={14} />
            Kelola
          </Link>
        </div>

        <button
          type="button"
          className="session-card__delete"
          onClick={() => onDelete(session)}
          aria-label={`Hapus bot ${session.label ?? session.id}`}
        >
          <IconTrashOutline size={15} />
        </button>
      </div>
    </article>
  );
}