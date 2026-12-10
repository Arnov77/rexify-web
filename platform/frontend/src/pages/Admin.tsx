import { useCallback, useEffect, useState } from 'react';
import AppLayout from '../components/layout/AppLayout';
import Button from '../components/ui/Button';
import { useToast } from '../components/ui/Toast';
import { ApiError } from '../lib/api';
import { useAuth } from '../lib/auth';
import {
  changeUserPlan,
  getAdminUserBots,
  resetSessionCredentials,
  setUserActive,
  getAdminSummary,
  getAdminTransactions,
  getAdminUsers,
  syncPendingTransactions,
  syncTransaction,
  type AdminBot,
  type AdminSummary,
  type AdminTransaction,
  type AdminUser,
} from '../lib/admin';
import { formatRupiah, planLabel } from '../lib/billing';
import '../styles/dashboard.css';
import '../styles/detail.css';
import '../styles/admin.css';

// Dashboard admin platform: ringkasan, daftar user, dan transaksi.
// Tombol "Sinkron" memanggil Midtrans langsung untuk kasus webhook tidak sampai.

const dateFormat = new Intl.DateTimeFormat('id-ID', {
  day: '2-digit',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});

function formatDate(value: string | null): string {
  if (!value) return '-';
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? '-' : dateFormat.format(d);
}

const STATUS_LABEL: Record<string, string> = {
  pending: 'Menunggu',
  success: 'Lunas',
  failed: 'Gagal',
  cancelled: 'Dibatalkan',
  expired: 'Kedaluwarsa',
};

type Tab = 'transactions' | 'users';

export default function Admin() {
  const { user, logout } = useAuth();
  const { showToast } = useToast();

  const [tab, setTab] = useState<Tab>('transactions');
  const [summary, setSummary] = useState<AdminSummary | null>(null);
  const [transactions, setTransactions] = useState<AdminTransaction[]>([]);
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [syncing, setSyncing] = useState<string | null>(null);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [planTarget, setPlanTarget] = useState<AdminUser | null>(null);
  const [planChoice, setPlanChoice] = useState('pro');
  const [planDays, setPlanDays] = useState(30);
  const [planBusy, setPlanBusy] = useState(false);
  const [statusBusy, setStatusBusy] = useState<string | null>(null);
  const [confirmTarget, setConfirmTarget] = useState<AdminUser | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);
  const [resetTarget, setResetTarget] = useState<{ id: string; email: string } | null>(null);
  const [resetBusy, setResetBusy] = useState(false);
  const [resetBots, setResetBots] = useState<AdminBot[]>([]);
  const [resetLoading, setResetLoading] = useState(false);
  const [forbidden, setForbidden] = useState(false);
  const [loading, setLoading] = useState(true);

  // Ringkasan tidak bergantung pada filter, jadi dimuat sekali saja.
  const loadSummary = useCallback(async () => {
    try {
      setSummary(await getAdminSummary());
      setForbidden(false);
    } catch (err) {
      if (err instanceof ApiError && err.status === 403) setForbidden(true);
    }
  }, []);

  // Tabel mengikuti filter. Filter teks di-debounce supaya tiap ketikan tidak
  // memicu request baru (sebelumnya satu huruf = 3 request + tabel berkedip).
  const loadTables = useCallback(async (q: string, status: string) => {
    setLoading(true);
    try {
      const [trx, usr] = await Promise.all([
        getAdminTransactions({ status, q }),
        getAdminUsers(q),
      ]);
      setTransactions(trx);
      setUsers(usr);
      setForbidden(false);
    } catch (err) {
      if (err instanceof ApiError && err.status === 403) {
        setForbidden(true);
      } else {
        showToast(err instanceof ApiError ? err.message : 'Gagal memuat data admin', 'error');
      }
    } finally {
      setLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    void loadSummary();
  }, [loadSummary]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadTables(search, statusFilter);
    }, search ? 300 : 0);

    return () => window.clearTimeout(timer);
  }, [search, statusFilter, loadTables]);

  // Dipakai setelah aksi yang mengubah data (sinkron, ubah plan).
  const load = useCallback(async () => {
    await Promise.all([loadSummary(), loadTables(search, statusFilter)]);
  }, [loadSummary, loadTables, search, statusFilter]);

  async function handleSync(orderId: string) {
    setSyncing(orderId);
    try {
      const res = await syncTransaction(orderId);
      if (res.applied) {
        showToast('Pembayaran diterapkan, plan user aktif', 'success');
      } else {
        showToast(`Status Midtrans: ${res.midtrans_status} — tidak ada perubahan`, 'success');
      }
      await load();
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : 'Gagal sinkron dari Midtrans', 'error');
    } finally {
      setSyncing(null);
    }
  }

  async function handleBulkSync() {
    setBulkBusy(true);
    try {
      const res = await syncPendingTransactions();
      if (res.checked === 0) {
        showToast('Tidak ada transaksi pending', 'success');
      } else if (res.applied > 0) {
        showToast(`${res.applied} pembayaran diterapkan dari ${res.checked} pending`, 'success');
      } else {
        showToast(`${res.checked} pending diperiksa, tidak ada yang perlu diterapkan`, 'success');
      }
      if (res.failed > 0) {
        showToast(`${res.failed} transaksi gagal diperiksa`, 'error');
      }
      await load();
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : 'Gagal sinkron massal', 'error');
    } finally {
      setBulkBusy(false);
    }
  }

  async function handleChangePlan() {
    if (!planTarget) return;
    setPlanBusy(true);
    try {
      const res = await changeUserPlan(planTarget.id, planChoice, planChoice === 'free' ? undefined : planDays);
      showToast(
        `${res.email} → ${planLabel(res.plan)}${res.plan_expires_at ? ` s/d ${formatDate(res.plan_expires_at)}` : ''}`,
        'success',
      );
      setPlanTarget(null);
      await load();
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : 'Gagal mengubah plan', 'error');
    } finally {
      setPlanBusy(false);
    }
  }

  async function applyActive(u: AdminUser, next: boolean) {
    setStatusBusy(u.id);
    try {
      const res = await setUserActive(u.id, next);
      showToast(
        next
          ? `${res.email} diaktifkan kembali`
          : `${res.email} dinonaktifkan · ${res.bots_stopped} bot dihentikan`,
        'success',
      );
      await load();
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : 'Gagal mengubah status akun', 'error');
    } finally {
      setStatusBusy(null);
      setConfirmTarget(null);
      setConfirmBusy(false);
    }
  }

  // Nonaktifkan = aksi berdampak besar (bot mati, token dicabut), jadi lewat modal
  // konfirmasi. Aktifkan kembali cukup satu klik karena tidak memutus apa pun.
  function handleToggleActive(u: AdminUser) {
    if (u.is_active) {
      setConfirmTarget(u);
      return;
    }
    void applyActive(u, true);
  }

  async function openResetDialog(u: AdminUser) {
    setResetTarget({ id: u.id, email: u.email });
    setResetBots([]);
    setResetLoading(true);
    try {
      setResetBots(await getAdminUserBots(u.id));
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : 'Gagal memuat daftar bot', 'error');
    } finally {
      setResetLoading(false);
    }
  }

  async function handleResetCredentials() {
    if (!resetTarget) return;
    setResetBusy(true);
    try {
      const res = await resetSessionCredentials(resetTarget.id);
      showToast(`Credential ${res.email} direset — bot perlu pairing ulang`, 'success');
      setResetTarget(null);
      await load();
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : 'Gagal reset credential', 'error');
    } finally {
      setResetBusy(false);
    }
  }

  if (forbidden) {
    return (
      <AppLayout
        title="Dashboard Admin"
        userEmail={user?.email ?? ''}
        plan={user?.plan ?? 'free'}
        trialEndsAt={user?.trial_ends_at ?? null}
        isAdmin={user?.is_admin === true}
        onLogout={logout}
      >
        <div className="card" style={{ padding: 24 }}>
          <h2 style={{ marginTop: 0 }}>Akses ditolak</h2>
          <p style={{ color: 'var(--color-text-muted)' }}>
            Halaman ini hanya untuk admin platform.
          </p>
        </div>
  
    </AppLayout>
    );
  }

  return (
    <AppLayout
      title="Dashboard Admin"
      userEmail={user?.email ?? ''}
      plan={user?.plan ?? 'free'}
      trialEndsAt={user?.trial_ends_at ?? null}
      onLogout={logout}
    >
      <section className="card" style={{ padding: 20, marginBottom: 16 }}>
        <h1 style={{ margin: '0 0 4px', fontSize: '1.35rem' }}>Dashboard Admin</h1>
        <p style={{ margin: 0, color: 'var(--color-text-muted)', fontSize: '.9rem' }}>
          Masuk sebagai {user?.email}
        </p>
      </section>

      {/* Skeleton stat cards selama summary dimuat — bentuk sama dengan kartu asli
          supaya layout tidak loncat saat data datang. */}
      {!summary && (
        <div
          className="dash-skeleton"
          role="status"
          aria-label="Memuat ringkasan"
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))',
            gap: 12,
            marginBottom: 16,
          }}
        >
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="card" style={{ padding: 16 }} aria-hidden="true">
              <span className="skel skel--sm" />
              <span className="skel skel--lg" style={{ marginBlock: 6 }} />
              <span className="skel skel--sm" />
            </div>
          ))}
        </div>
      )}

      {summary && (
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))',
            gap: 12,
            marginBottom: 16,
          }}
        >
          {[
            { label: 'Total user', value: summary.users.total, sub: `+${summary.users.baru_7h} minggu ini` },
            { label: 'Bot aktif', value: summary.sessions.aktif, sub: `dari ${summary.sessions.total} sesi` },
            { label: 'Pendapatan', value: formatRupiah(summary.revenue.total), sub: `${formatRupiah(summary.revenue.bulan_ini)} bulan ini` },
            { label: 'Transaksi lunas', value: String(summary.revenue.jumlah), sub: summary.plans.map((p) => `${p.plan}: ${p.n}`).join(' · ') },
          ].map((s) => (
            <div key={s.label} className="card" style={{ padding: 16 }}>
              <div style={{ fontSize: '.78rem', color: 'var(--color-text-muted)', marginBottom: 6 }}>
                {s.label}
              </div>
              <div style={{ fontSize: '1.35rem', fontWeight: 600 }}>{s.value}</div>
              <div style={{ fontSize: '.75rem', color: 'var(--color-text-muted)', marginTop: 4 }}>
                {s.sub}
              </div>
            </div>
          ))}
        </div>
      )}

      <section className="card" style={{ padding: 18 }}>
        <div style={{ display: 'flex', gap: 8, marginBottom: 14, flexWrap: 'wrap' }}>
          <Button
            variant={tab === 'transactions' ? 'primary' : 'ghost'}
            onClick={() => setTab('transactions')}
          >
            Transaksi
          </Button>
          <Button variant={tab === 'users' ? 'primary' : 'ghost'} onClick={() => setTab('users')}>
            User
          </Button>
          <input
            type="search"
            placeholder="Cari email / order id"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            style={{
              marginLeft: 'auto',
              padding: '8px 12px',
              borderRadius: 8,
              border: '1px solid var(--color-border)',
              background: 'var(--color-surface)',
              color: 'var(--color-text-primary)',
              minWidth: 200,
            }}
          />
          {tab === 'transactions' && (
            <Button variant="soft" loading={bulkBusy} onClick={() => void handleBulkSync()}>
              Sinkron pending
            </Button>
          )}
          {tab === 'transactions' && (
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              style={{
                padding: '8px 12px',
                borderRadius: 8,
                border: '1px solid var(--color-border)',
                background: 'var(--color-surface)',
                color: 'var(--color-text-primary)',
              }}
            >
              <option value="">Semua status</option>
              {Object.entries(STATUS_LABEL).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          )}
        </div>

        {loading && (
          <div role="status" aria-label="Memuat data">
            {[0, 1, 2, 3, 4].map((i) => (
              <div key={i} style={{ display: 'flex', gap: 12, padding: '10px 0' }} aria-hidden="true">
                <span className="skel skel--md" style={{ flex: 2 }} />
                <span className="skel skel--sm" style={{ flex: 1 }} />
                <span className="skel skel--sm" style={{ flex: 1 }} />
              </div>
            ))}
          </div>
        )}

        {!loading && tab === 'transactions' && (
          <div className="admin-table-wrap">
            <table className="admin-table">
              <thead>
                <tr>
                  <th>Email</th>
                  <th>Plan</th>
                  <th>Nominal</th>
                  <th>Status</th>
                  <th>Dibuat</th>
                  <th className="admin-col--right">Aksi</th>
                </tr>
              </thead>
              <tbody>
                {transactions.map((t) => (
                  <tr key={t.order_id}>
                    <td className="admin-cell--title" data-label="Email">{t.email}</td>
                    <td data-label="Plan">{planLabel(t.plan)}</td>
                    <td data-label="Nominal">{formatRupiah(t.amount)}</td>
                    <td data-label="Status">
                      <span className={`admin-pill admin-pill--${t.status}`}>
                        {STATUS_LABEL[t.status] ?? t.status}
                      </span>
                    </td>
                    <td data-label="Dibuat" style={{ color: 'var(--color-text-muted)' }}>
                      {formatDate(t.created_at)}
                    </td>
                    <td className="admin-cell--actions admin-col--right">
                      <div className="admin-actions">
                        {t.status !== 'success' ? (
                          <Button
                            variant="soft"
                            loading={syncing === t.order_id}
                            onClick={() => void handleSync(t.order_id)}
                          >
                            Sinkron
                          </Button>
                        ) : (
                          <span style={{ fontSize: '.75rem', color: 'var(--color-text-muted)' }}>—</span>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
                {!transactions.length && (
                  <tr>
                    <td colSpan={6} className="admin-cell--empty admin-empty">
                      Tidak ada transaksi.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}

        {!loading && tab === 'users' && (
          <div className="admin-table-wrap">
            <table className="admin-table">
              <thead>
                <tr>
                  <th>Email</th>
                  <th>Plan</th>
                  <th>Berakhir</th>
                  <th>Bot</th>
                  <th>Daftar</th>
                  <th>Status</th>
                  <th className="admin-col--right">Aksi</th>
                </tr>
              </thead>
              <tbody>
                {users.map((u) => (
                  <tr key={u.id}>
                    <td className="admin-cell--title" data-label="Email">
                      {u.email}
                      {u.is_admin && (
                        <span className="admin-pill admin-pill--admin">admin</span>
                      )}
                    </td>
                    <td data-label="Plan">{planLabel(u.plan)}</td>
                    <td data-label="Berakhir" style={{ color: 'var(--color-text-muted)' }}>
                      {formatDate(u.plan_expires_at)}
                    </td>
                    <td data-label="Bot">
                      {u.sessions_running ?? 0}/{u.sessions} jalan
                    </td>
                    <td data-label="Daftar" style={{ color: 'var(--color-text-muted)' }}>
                      {formatDate(u.created_at)}
                    </td>
                    <td data-label="Status">
                      <span className={`admin-pill ${u.is_active ? 'admin-pill--success' : 'admin-pill--failed'}`}>
                        {u.is_active ? 'aktif' : 'nonaktif'}
                      </span>
                    </td>
                    <td className="admin-cell--actions admin-col--right">
                      <div className="admin-actions">
                        <Button
                          variant="soft"
                          onClick={() => {
                            setPlanTarget(u);
                            setPlanChoice(u.plan === 'free' ? 'pro' : u.plan);
                            setPlanDays(30);
                          }}
                        >
                          Ubah plan
                        </Button>
                        <Button
                          variant="soft"
                          disabled={u.sessions === 0}
                          onClick={() => void openResetDialog(u)}
                        >
                          Reset kredensial
                        </Button>
                        <Button
                          variant={u.is_active ? 'soft' : 'primary'}
                          loading={statusBusy === u.id}
                          onClick={() => void handleToggleActive(u)}
                        >
                          {u.is_active ? 'Nonaktifkan' : 'Aktifkan'}
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
                {!users.length && (
                  <tr>
                    <td colSpan={7} className="admin-cell--empty admin-empty">
                      Tidak ada user.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </section>
      {confirmTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="confirm-disable-title"
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(0,0,0,.55)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 16,
            zIndex: 60,
          }}
          onClick={() => !confirmBusy && setConfirmTarget(null)}
        >
          <div
            className="card"
            style={{ padding: 22, width: '100%', maxWidth: 400 }}
            onClick={(e) => e.stopPropagation()}
          >
            <h2 id="confirm-disable-title" style={{ margin: '0 0 8px', fontSize: '1.1rem' }}>
              Nonaktifkan akun?
            </h2>
            <p style={{ margin: '0 0 10px', fontSize: '.88rem' }}>
              <strong>{confirmTarget.email}</strong>
            </p>
            <ul
              style={{
                margin: '0 0 16px',
                paddingLeft: 18,
                fontSize: '.82rem',
                color: 'var(--color-text-muted)',
                lineHeight: 1.7,
              }}
            >
              <li>Semua bot miliknya ({confirmTarget.sessions}) akan dihentikan</li>
              <li>Dia langsung keluar dari semua perangkat</li>
              <li>Tidak bisa login sampai diaktifkan kembali</li>
              <li>Data dan riwayat tetap tersimpan</li>
            </ul>

            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
              <Button variant="ghost" onClick={() => setConfirmTarget(null)} disabled={confirmBusy}>
                Batal
              </Button>
              <Button
                variant="danger"
                loading={confirmBusy}
                onClick={() => {
                  setConfirmBusy(true);
                  void applyActive(confirmTarget, false);
                }}
              >
                Nonaktifkan
              </Button>
            </div>
          </div>
        </div>
      )}

      {resetTarget && (
        <div
          role="dialog"
          aria-modal="true"
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(0,0,0,.55)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 16,
            zIndex: 60,
          }}
          onClick={() => !resetBusy && setResetTarget(null)}
        >
          <div
            className="card"
            style={{ padding: 22, width: '100%', maxWidth: 420 }}
            onClick={(e) => e.stopPropagation()}
          >
            <h2 style={{ margin: '0 0 4px', fontSize: '1.1rem' }}>Reset kredensial</h2>
            <p style={{ margin: '0 0 16px', fontSize: '.85rem', color: 'var(--color-text-muted)' }}>
              {resetTarget.email}
            </p>

            <p style={{ margin: '0 0 12px', fontSize: '.8rem', color: 'var(--color-text-muted)' }}>
              Bot yang direset harus pairing ulang lewat kode QR atau kode pairing.
              Gunakan kalau sesi WhatsApp rusak atau perangkat tertaut dicabut.
            </p>

            {resetLoading && <p style={{ color: 'var(--color-text-muted)', fontSize: '.85rem' }}>Memuat bot…</p>}

            {!resetLoading && resetBots.length === 0 && (
              <p style={{ color: 'var(--color-text-muted)', fontSize: '.85rem' }}>
                User ini belum punya bot.
              </p>
            )}

            {!resetLoading && resetBots.length > 0 && (
              <div style={{ display: 'grid', gap: 8, marginBottom: 16 }}>
                {resetBots.map((b) => (
                  <button
                    key={b.id}
                    type="button"
                    onClick={() => setResetTarget({ id: b.id, email: resetTarget.email })}
                    style={{
                      textAlign: 'left',
                      padding: '10px 12px',
                      borderRadius: 8,
                      border: `1px solid ${resetTarget.id === b.id ? 'var(--color-primary)' : 'var(--color-border)'}`,
                      background: resetTarget.id === b.id ? 'var(--color-primary-muted)' : 'var(--color-surface)',
                      color: 'var(--color-text-primary)',
                      cursor: 'pointer',
                    }}
                  >
                    <div style={{ fontSize: '.85rem', fontWeight: 500 }}>{b.label ?? 'Bot tanpa nama'}</div>
                    <div style={{ fontSize: '.72rem', color: 'var(--color-text-muted)', marginTop: 2 }}>
                      {b.phone_number ?? 'belum terhubung'} · {b.status}
                    </div>
                  </button>
                ))}
              </div>
            )}

            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
              <Button variant="ghost" onClick={() => setResetTarget(null)} disabled={resetBusy}>
                Batal
              </Button>
              <Button
                loading={resetBusy}
                disabled={resetLoading || !resetBots.some((b) => b.id === resetTarget.id)}
                onClick={() => void handleResetCredentials()}
              >
                Reset
              </Button>
            </div>
          </div>
        </div>
      )}

      {planTarget && (
        <div
          role="dialog"
          aria-modal="true"
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(0,0,0,.55)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 16,
            zIndex: 60,
          }}
          onClick={() => !planBusy && setPlanTarget(null)}
        >
          <div
            className="card"
            style={{ padding: 22, width: '100%', maxWidth: 380 }}
            onClick={(e) => e.stopPropagation()}
          >
            <h2 style={{ margin: '0 0 4px', fontSize: '1.1rem' }}>Ubah plan</h2>
            <p style={{ margin: '0 0 16px', fontSize: '.85rem', color: 'var(--color-text-muted)' }}>
              {planTarget.email}
            </p>

            <label style={{ display: 'block', fontSize: '.8rem', marginBottom: 6 }}>Plan</label>
            <select
              value={planChoice}
              onChange={(e) => setPlanChoice(e.target.value)}
              style={{
                width: '100%',
                padding: '9px 12px',
                borderRadius: 8,
                border: '1px solid var(--color-border)',
                background: 'var(--color-surface)',
                color: 'var(--color-text-primary)',
                marginBottom: 14,
              }}
            >
              <option value="free">Free</option>
              <option value="pro">Pro</option>
              <option value="enterprise">Enterprise</option>
            </select>

            {planChoice !== 'free' && (
              <>
                <label style={{ display: 'block', fontSize: '.8rem', marginBottom: 6 }}>
                  Tambah masa aktif (hari)
                </label>
                <input
                  type="number"
                  min={1}
                  max={3650}
                  value={planDays}
                  onChange={(e) => setPlanDays(Number(e.target.value))}
                  style={{
                    width: '100%',
                    padding: '9px 12px',
                    borderRadius: 8,
                    border: '1px solid var(--color-border)',
                    background: 'var(--color-surface)',
                    color: 'var(--color-text-primary)',
                    marginBottom: 6,
                  }}
                />
                <p style={{ margin: '0 0 14px', fontSize: '.75rem', color: 'var(--color-text-muted)' }}>
                  Dihitung dari masa aktif yang masih berjalan, bukan dari sekarang.
                </p>
              </>
            )}

            {planChoice === 'free' && (
              <p style={{ margin: '0 0 14px', fontSize: '.75rem', color: 'var(--color-text-muted)' }}>
                Plan free menghapus masa aktif user.
              </p>
            )}

            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
              <Button variant="ghost" onClick={() => setPlanTarget(null)} disabled={planBusy}>
                Batal
              </Button>
              <Button loading={planBusy} onClick={() => void handleChangePlan()}>
                Simpan
              </Button>
            </div>
          </div>
        </div>
      )}
    </AppLayout>
  );
}