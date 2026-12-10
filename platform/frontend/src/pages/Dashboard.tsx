import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import AppLayout from '../components/layout/AppLayout';
import NoBotUpsell from '../components/dashboard/NoBotUpsell';
import AddSessionModal from '../components/session/AddSessionModal';
import ConsolePanel from '../components/session/ConsolePanel';
import QRModal from '../components/session/QRModal';
import SessionCard from '../components/session/SessionCard';
import Button from '../components/ui/Button';
import ConfirmDialog from '../components/ui/ConfirmDialog';
import { useToast } from '../components/ui/Toast';
import { IconPlus } from '../components/icons';
import { ApiError } from '../lib/api';
import { useAuth } from '../lib/auth';
import {
  connectSession,
  countEnabledCommands,
  deleteSession,
  disconnectSession,
  getCommandCatalog,
  getConfig,
  fetchDashboardStats,
  fetchGlobalStats,
  listSessions,
  restartSession,
} from '../lib/sessions';
import type { DashboardStats, GlobalStats } from '../lib/sessions';

import type { Session } from '../lib/types';
import '../styles/dashboard.css';

const RUNNING_STATUSES = new Set(['active', 'connecting', 'qr_pending']);
// Status bot bisa berubah tanpa aksi user (reconnect otomatis), jadi disegarkan berkala.
const STATUS_POLL_MS = 15_000;
// Panel console yang terbuka disimpan supaya tetap terbuka setelah halaman di-refresh.
const CONSOLE_STORAGE_KEY = 'rexify.console.session';

function readStoredConsole(): string | null {
  try {
    return window.localStorage.getItem(CONSOLE_STORAGE_KEY);
  } catch {
    return null;
  }
}

function writeStoredConsole(sessionId: string | null): void {
  try {
    if (sessionId) window.localStorage.setItem(CONSOLE_STORAGE_KEY, sessionId);
    else window.localStorage.removeItem(CONSOLE_STORAGE_KEY);
  } catch {
    // localStorage bisa diblokir (mode privat); panel tetap jalan tanpa persistensi.
  }
}

export default function Dashboard() {
  const { user, limits, logout } = useAuth();
  const { showToast } = useToast();

  const [sessions, setSessions] = useState<Session[]>([]);
  const [commandCounts, setCommandCounts] = useState<Record<string, number | null>>({});
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [qrSession, setQrSession] = useState<Session | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Session | null>(null);
  const [deleting, setDeleting] = useState(false);
  // Bot yang panel log-nya terbuka (satu panel sekaligus, menempel di kartunya).
  const [logSessionId, setLogSessionId] = useState<string | null>(() => readStoredConsole());
  const [restartingId, setRestartingId] = useState<string | null>(null);
  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [globalStats, setGlobalStats] = useState<GlobalStats | null>(null);

  function formatExpiry(iso: string | null | undefined): string {
    if (!iso) return '—'
    const d = new Date(iso)
    if (Number.isNaN(d.getTime())) return '—'
    return d.toLocaleString('id-ID', {
      day: 'numeric', month: 'short', year: 'numeric',
      hour: '2-digit', minute: '2-digit',
    }).replace(' WIB', '')
  }

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      const list = await listSessions();
      setSessions(list);

      // Katalog sama untuk semua bot; kalau gagal dimuat, jumlah command tampil "—".
      const catalog = await getCommandCatalog().catch(() => null);
      const counts = await Promise.all(
        list.map(async (session) => {
          try {
            const config = await getConfig(session.id);
            return [session.id, catalog ? countEnabledCommands(catalog, config) : null] as const;
          } catch {
            return [session.id, null] as const;
          }
        }),
      );
      setCommandCounts(Object.fromEntries(counts));

      const [dashStats, gStats] = await Promise.all([
        fetchDashboardStats().catch(() => null),
        fetchGlobalStats().catch(() => null),
      ]);
      if (dashStats) setStats(dashStats);
      if (gStats) setGlobalStats(gStats);
    } catch (err) {
      setLoadError(err instanceof ApiError ? err.message : 'Gagal memuat bot');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // Segarkan hanya kolom status: daftar bot + jumlah plugin tidak perlu di-fetch ulang,
  // dan hasil reconcile dari server (mis. 'connecting' → 'active') langsung terpakai.
  // Poll gagal beruntun → tandai status usang, jangan biarkan kartu terbaca fresh.
  const [statusStale, setStatusStale] = useState(false);
  const pollFailures = useRef(0);

  useEffect(() => {
    const timer = window.setInterval(() => {
      void (async () => {
        try {
          const fresh = await listSessions();
          pollFailures.current = 0;
          setStatusStale(false);
          setSessions((current) =>
            current.map((session) => {
              const updated = fresh.find((item) => item.id === session.id);
              return updated ? { ...session, status: updated.status } : session;
            }),
          );
        } catch {
          pollFailures.current += 1;
          if (pollFailures.current >= 2) setStatusStale(true);
          // Diamkan: percobaan berikutnya menyusul 15 detik lagi.
        }
      })();
    }, STATUS_POLL_MS);

    return () => window.clearInterval(timer);
  }, []);

  const handleCreated = useCallback(async () => {
    await load();
    showToast('Bot dibuat', 'success');
  }, [load, showToast]);

  async function handleConnect(session: Session) {
    setBusyId(session.id);
    try {
      const result = await connectSession(session.id);
      await load();
      // Credentials Baileys sudah ada → bot reconnect sendiri tanpa QR/pairing.
      if (result.session?.has_credentials) {
        showToast('Bot sedang menghubungkan…', 'success');
      } else {
        setQrSession(result.session ?? session);
      }
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : 'Gagal menjalankan bot. Coba lagi.', 'error');
    } finally {
      setBusyId(null);
    }
  }

  async function handleDisconnect(session: Session) {
    setBusyId(session.id);
    try {
      await disconnectSession(session.id);
      await load();
      showToast('Bot dihentikan', 'success');
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : 'Gagal menghentikan bot. Coba lagi.', 'error');
    } finally {
      setBusyId(null);
    }
  }

  async function handleDelete() {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await deleteSession(deleteTarget.id);
      setDeleteTarget(null);
      await load();
      showToast('Bot dihapus', 'success');
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : 'Gagal menghapus bot. Coba lagi.', 'error');
    } finally {
      setDeleting(false);
    }
  }

  async function handleRestart(session: Session) {
    setRestartingId(session.id);
    try {
      await restartSession(session.id);
      await load();
      showToast('Bot berhasil dimulai ulang', 'success');
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : 'Gagal memulai ulang bot. Coba lagi.', 'error');
    } finally {
      setRestartingId(null);
    }
  }

  // Satu panel console sekaligus; klik Log pada bot yang sama menutup panelnya.
  function handleToggleLog(session: Session): void {
    setLogSessionId((current) => {
      const next = current === session.id ? null : session.id;
      writeStoredConsole(next);
      return next;
    });
  }

  function closeLog(): void {
    setLogSessionId(null);
    writeStoredConsole(null);
  }

  // Session bisa hilang (dihapus / beda akun) setelah refresh: jangan biarkan panel yatim.
  useEffect(() => {
    if (!logSessionId || sessions.length === 0) return;
    if (sessions.some((session) => session.id === logSessionId)) return;

    setLogSessionId(null);
    writeStoredConsole(null);
  }, [sessions, logSessionId]);

  const runningCount = sessions.filter((session) => RUNNING_STATUSES.has(session.status)).length;
  const quota = limits?.sessions ?? 0;

  // Array baru tiap render bikin Sidebar ikut render ulang tanpa perubahan data.
  const sidebarSessions = useMemo(
    () => sessions.map((session) => ({ id: session.id, label: session.label, status: session.status })),
    [sessions],
  );

  const handleConnected = useCallback(async () => {
    setQrSession(null);
    await load();
    showToast('WhatsApp terhubung', 'success');
  }, [load, showToast]);

  return (
    <AppLayout
      title="Dashboard"
      userEmail={user?.email ?? ''}
      plan={user?.plan ?? 'free'}
      trialEndsAt={user?.trial_ends_at ?? null}
      isAdmin={user?.is_admin === true}
      sessions={sidebarSessions}
      onLogout={logout}
    >
      {/* Ringkasan atas: server online, statistik user/grup, paket & masa aktif.
          Saat loading, tampilkan skeleton dengan bentuk kartu yang sama. */}
      {loading ? (
        <div className="stat-cards" role="status" aria-label="Memuat ringkasan">
          {[0, 1, 2, 3].map((i) => (
            <div className="stat-card" key={i} aria-hidden="true">
              <span className="skel skel--sm" />
              <span className="skel skel--lg" />
              <span className="skel skel--badge" />
            </div>
          ))}
        </div>
      ) : (
      <div className="stat-cards">
        <div className="stat-card">
          <span className="stat-card__label">Bot Online</span>
          <span className="stat-card__value">
            {globalStats ? `${globalStats.botsActive}/${globalStats.botsTotal}` : '—'} Online
          </span>
          <span className="stat-card__badge">bot aktif platform</span>
        </div>
        <div className="stat-card">
          <span className="stat-card__label">Statistik</span>
          <span className="stat-card__value">{globalStats ? globalStats.userGroups.toLocaleString('id-ID') : '—'}</span>
          <span className="stat-card__badge">User/Grup (global)</span>
        </div>
        <div className="stat-card">
          <span className="stat-card__label">Bot kamu</span>
          <span className="stat-card__value">
            {stats ? `${stats.botsActive}/${stats.quota}` : '—'} aktif
          </span>
          <Link to="/billing" className="stat-card__link">Lihat paket &amp; harga</Link>
        </div>
        <div className="stat-card">
          <span className="stat-card__label">Masa aktif</span>
          <span className="stat-card__value stat-card__value--sm">
            {formatExpiry(user?.plan_expires_at ?? user?.trial_ends_at)}
          </span>
          <span className="stat-card__badge">{user?.plan === 'free' ? 'Trial Member' : 'Pro'}</span>
        </div>
      </div>
      )}

      {sessions.length > 0 && (
        <div className="dashboard-toolbar">
          <p className="caption">
            {statusStale && (
              <span className="caption status-stale" role="status">
                Status tidak diperbarui — koneksi dashboard bermasalah.{' '}
              </span>
            )}
            {runningCount} dari {quota} bot berjalan
          </p>

          <Button onClick={() => setAddOpen(true)}>
            <IconPlus size={16} />
            Buat bot
          </Button>
        </div>
      )}

      {loadError && (
        <div className="notice notice--error" role="alert">
          <span>{loadError}</span>
          <Button variant="ghost" size="sm" onClick={() => void load()}>
            Coba lagi
          </Button>
        </div>
      )}

      {loading ? (
        <div className="dash-skeleton" role="status" aria-label="Memuat bot">
          <div className="session-grid">
            {[0, 1].map((i) => (
              <div className="session-card" key={i} aria-hidden="true">
                <span className="skel skel--avatar" />
                <div className="session-card__meta">
                  <span className="skel skel--md" />
                  <span className="skel skel--sm" />
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : sessions.length === 0 ? (
        <NoBotUpsell
          plan={user?.plan ?? 'free'}
          quota={quota}
          onCreate={() => setAddOpen(true)}
        />
      ) : (
        <div className="session-grid">
          {sessions.map((session) => (
            <div className="session-grid__item" key={session.id}>
              <SessionCard
                session={session}
                commandCount={commandCounts[session.id] ?? null}
                busy={busyId === session.id}
                restarting={restartingId === session.id}
                logOpen={logSessionId === session.id}
                onConnect={handleConnect}
                onDisconnect={handleDisconnect}
                onRestart={handleRestart}
                onToggleLog={handleToggleLog}
                onDelete={setDeleteTarget}
              />

              {logSessionId === session.id && (
                <ConsolePanel sessionId={session.id} onClose={closeLog} />
              )}
            </div>
          ))}
        </div>
      )}

      <ConfirmDialog
        open={deleteTarget !== null}
        title="Hapus bot?"
        description={
          <>
            Bot <strong>{deleteTarget?.label ?? deleteTarget?.id}</strong> akan dihentikan dan
            dihapus, termasuk setelan, log, dan kredensial WhatsApp. Nomor itu perlu ditautkan
            ulang lewat kode QR atau kode pairing kalau kamu membuat bot baru.
          </>
        }
        confirmLabel="Hapus"
        busy={deleting}
        onConfirm={() => void handleDelete()}
        onCancel={() => setDeleteTarget(null)}
      />

      {addOpen && (
        <AddSessionModal onClose={() => setAddOpen(false)} onCreated={handleCreated} />
      )}

      {qrSession && (
        <QRModal
          sessionId={qrSession.id}
          sessionLabel={qrSession.label ?? 'bot ini'}
          connectMode={qrSession.connect_mode}
          onClose={() => setQrSession(null)}
          onConnected={() => void handleConnected()}
        />
      )}
    </AppLayout>
  );
}