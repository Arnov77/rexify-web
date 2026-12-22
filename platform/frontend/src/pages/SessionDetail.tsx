import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from 'react';
import { Link, useParams } from 'react-router-dom';
import { IconArrowLeft, IconBot, IconClose, IconEditOutline, IconGauge, IconIdCard, IconKey, IconKeyRound, IconPalette, IconPlay, IconRotateCw, IconSave, IconShieldCheck, IconSliders, IconSparkles, IconStop, IconTerminalOutline, IconTrashOutline, IconUsers, IconZap } from '../components/icons';
import AppLayout from '../components/layout/AppLayout';
import AiSettingsEditor from '../components/session/AiSettingsEditor';
import CustomizationEditor from '../components/session/CustomizationEditor';
import CommandAudit from '../components/session/CommandAudit';
import CommandList from '../components/session/CommandList';
import QRModal from '../components/session/QRModal';
import StatusBadge from '../components/session/StatusBadge';
import Button from '../components/ui/Button';
import ConfirmDialog from '../components/ui/ConfirmDialog';
import Input from '../components/ui/Input';
import { useToast } from '../components/ui/Toast';
import { ApiError } from '../lib/api';
import { useAuth } from '../lib/auth';
import {
  applyCommandPreset,
  changePhone,
  connectSession,
  deleteCredentials,
  disconnectSession,
  getCommandCatalog,
  getConfigAudit,
  getConfig,
  getSession,
  refreshCommandCatalog,
  restartSession,
  updateConfig,
} from '../lib/sessions';
import type {
  BotConfig,
  CommandCatalog,
  CommandEntry,
  CommandPreset,
  ConfigAuditEntry,
  CustomSettings,
  PremiumPackage,
  Session,
  SessionTab,
  SewaPackage,
} from '../lib/types';
import '../styles/detail.css';

type SecretKey = 'token_rex' | 'token_jerexd' | 'git_token';

interface SecretFieldProps {
  label: string;
  value: string;
  visible: boolean;
  hint?: ReactNode;
  onChange: (value: string) => void;
  onToggle: () => void;
}

// Input password dengan tombol lihat/sembunyikan (Input biasa tidak punya slot tombol).
function SecretField({ label, value, visible, hint, onChange, onToggle }: SecretFieldProps) {
  const inputId = useId();

  return (
    <div className="field">
      <label className="field__label" htmlFor={inputId}>
        {label}
      </label>
      <div className="secret-input">
        <input
          id={inputId}
          className="input"
          type={visible ? 'text' : 'password'}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          autoComplete="off"
          spellCheck={false}
        />
        <button
          type="button"
          className="secret-input__toggle"
          onClick={onToggle}
          aria-label={visible ? `Sembunyikan ${label}` : `Tampilkan ${label}`}
        >
          {visible ? 'Sembunyikan' : 'Lihat'}
        </button>
      </div>
      {hint && <p className="field__hint">{hint}</p>}
    </div>
  );
}

interface PremiumPackagesEditorProps {
  packages: PremiumPackage[];
  onChange: (packages: PremiumPackage[]) => void;
}

// Editor inline daftar paket premium: tiap baris bisa diubah langsung, tanpa tombol simpan sendiri.
function PremiumPackagesEditor({ packages, onChange }: PremiumPackagesEditorProps) {
  function patch(index: number, changes: Partial<PremiumPackage>) {
    onChange(packages.map((pkg, i) => (i === index ? { ...pkg, ...changes } : pkg)));
  }

  function remove(index: number) {
    onChange(packages.filter((_, i) => i !== index));
  }

  function add() {
    onChange([...packages, { id: '', label: '', days: 0, price: 0 }]);
  }

  return (
    <div>
      <div className="pkg-table-wrapper">
        <table className="pkg-table">
          <thead>
            <tr>
              <th>ID</th>
              <th>Label</th>
              <th>Hari</th>
              <th>Harga</th>
              <th>Permanen?</th>
              <th>Aksi</th>
            </tr>
          </thead>
          <tbody>
            {packages.length === 0 && (
              <tr>
                <td className="caption" colSpan={6}>
                  Belum ada paket.
                </td>
              </tr>
            )}
            {packages.map((pkg, index) => (
              <tr key={index}>
                <td data-label="ID">
                  <input
                    className="input pkg-input"
                    value={pkg.id}
                    placeholder="1hari"
                    aria-label={`ID paket ${index + 1}`}
                    onChange={(event) => patch(index, { id: event.target.value })}
                  />
                </td>
                <td data-label="Label">
                  <input
                    className="input pkg-input"
                    value={pkg.label}
                    placeholder="1 Hari"
                    aria-label={`Label paket ${index + 1}`}
                    onChange={(event) => patch(index, { label: event.target.value })}
                  />
                </td>
                <td data-label="Hari">
                  <input
                    className="input pkg-input pkg-input--sm"
                    type="number"
                    min={0}
                    value={pkg.days}
                    aria-label={`Hari paket ${index + 1}`}
                    disabled={pkg.permanent === true}
                    onChange={(event) => patch(index, { days: Number(event.target.value) || 0 })}
                  />
                </td>
                <td data-label="Harga">
                  <input
                    className="input pkg-input pkg-input--sm"
                    type="number"
                    min={0}
                    value={pkg.price}
                    aria-label={`Harga paket ${index + 1}`}
                    onChange={(event) => patch(index, { price: Number(event.target.value) || 0 })}
                  />
                </td>
                <td data-label="Permanen?">
                  <label className="pkg-toggle">
                    <input
                      type="checkbox"
                      checked={pkg.permanent === true}
                      onChange={(event) => patch(index, { permanent: event.target.checked })}
                    />{' '}
                    Permanen
                  </label>
                </td>
                <td data-label="Aksi">
                  <button
                    type="button"
                    className="icon-btn icon-btn--danger"
                    aria-label={`Hapus paket ${pkg.label || pkg.id || index + 1}`}
                    onClick={() => remove(index)}
                  >
                    <IconTrashOutline size={15} />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Button variant="secondary" size="sm" className="pkg-add" onClick={add}>
        + Tambah paket
      </Button>
    </div>
  );
}

interface SewaPackagesEditorProps {
  packages: SewaPackage[];
  onChange: (packages: SewaPackage[]) => void;
  disabled?: boolean;
}

// Editor paket sewa: sama seperti paket premium, tanpa opsi permanen.
function SewaPackagesEditor({ packages, onChange, disabled = false }: SewaPackagesEditorProps) {
  function patch(index: number, changes: Partial<SewaPackage>) {
    onChange(packages.map((pkg, i) => (i === index ? { ...pkg, ...changes } : pkg)));
  }

  function remove(index: number) {
    onChange(packages.filter((_, i) => i !== index));
  }

  function add() {
    onChange([...packages, { id: '', label: '', days: 1, price: 0 }]);
  }

  return (
    <div>
      <div className="pkg-table-wrapper">
        <table className="pkg-table">
          <thead>
            <tr>
              <th>ID</th>
              <th>Label</th>
              <th>Hari</th>
              <th>Harga</th>
              <th>Aksi</th>
            </tr>
          </thead>
          <tbody>
            {packages.length === 0 && (
              <tr>
                <td className="caption" colSpan={5}>
                  Belum ada paket sewa.
                </td>
              </tr>
            )}
            {packages.map((pkg, index) => (
              <tr key={index}>
                <td data-label="ID">
                  <input
                    className="input pkg-input"
                    value={pkg.id}
                    placeholder="7hari"
                    aria-label={`ID paket sewa ${index + 1}`}
                    disabled={disabled}
                    onChange={(event) => patch(index, { id: event.target.value })}
                  />
                </td>
                <td data-label="Label">
                  <input
                    className="input pkg-input"
                    value={pkg.label}
                    placeholder="7 Hari"
                    aria-label={`Label paket sewa ${index + 1}`}
                    disabled={disabled}
                    onChange={(event) => patch(index, { label: event.target.value })}
                  />
                </td>
                <td data-label="Hari">
                  <input
                    className="input pkg-input pkg-input--sm"
                    type="number"
                    min={1}
                    max={3650}
                    value={pkg.days}
                    aria-label={`Hari paket sewa ${index + 1}`}
                    disabled={disabled}
                    onChange={(event) => patch(index, { days: Number(event.target.value) || 0 })}
                  />
                </td>
                <td data-label="Harga">
                  <input
                    className="input pkg-input pkg-input--sm"
                    type="number"
                    min={0}
                    value={pkg.price}
                    aria-label={`Harga paket sewa ${index + 1}`}
                    disabled={disabled}
                    onChange={(event) => patch(index, { price: Number(event.target.value) || 0 })}
                  />
                </td>
                <td data-label="Aksi">
                  <button
                    type="button"
                    className="icon-btn icon-btn--danger"
                    aria-label={`Hapus paket sewa ${pkg.label || pkg.id || index + 1}`}
                    disabled={disabled}
                    onClick={() => remove(index)}
                  >
                    <IconTrashOutline size={15} />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Button variant="secondary" size="sm" className="pkg-add" onClick={add} disabled={disabled}>
        + Tambah paket
      </Button>
    </div>
  );
}

interface WhitelistChipEditorProps {
  values: string[];
  placeholder: string;
  sanitize: (raw: string) => string;
  onChange: (values: string[]) => void;
}

// Chip editor antilink: tambah lewat input kecil inline, konfirmasi dengan Enter atau blur.
function WhitelistChipEditor({
  values,
  placeholder,
  sanitize,
  onChange,
}: WhitelistChipEditorProps) {
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (adding) inputRef.current?.focus();
  }, [adding]);

  function commit() {
    const value = sanitize(draft);
    if (value && !values.includes(value)) {
      onChange([...values, value]);
    }
    setDraft('');
    setAdding(false);
  }

  function cancel() {
    setDraft('');
    setAdding(false);
  }

  return (
    <div className="chip-group">
      {values.map((value, index) => (
        <span className="chip" key={`${value}-${index}`}>
          {value}
          <button
            type="button"
            className="chip__remove"
            aria-label={`Hapus ${value}`}
            onClick={() => onChange(values.filter((item) => item !== value))}
          >
            ✕
          </button>
        </span>
      ))}
      {adding ? (
        <input
          ref={inputRef}
          className="chip-add-input"
          value={draft}
          placeholder={placeholder}
          aria-label={`Tambah ${placeholder}`}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={commit}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              commit();
            } else if (event.key === 'Escape') {
              event.preventDefault();
              cancel();
            }
          }}
        />
      ) : (
        <Button variant="ghost" size="sm" onClick={() => setAdding(true)}>
          + Tambah
        </Button>
      )}
    </div>
  );
}

const TABS: { key: SessionTab; label: string; icon: ReactNode }[] = [
  { key: 'ai', label: 'AI', icon: <IconSparkles size={14} /> },
  { key: 'plugin', label: 'Command', icon: <IconTerminalOutline size={14} /> },
  { key: 'tampilan', label: 'Tampilan', icon: <IconPalette size={14} /> },
  { key: 'settings', label: 'Pengaturan', icon: <IconSliders size={14} /> },
];

const dateFormat = new Intl.DateTimeFormat('id-ID', {
  day: '2-digit',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});

export default function SessionDetail() {
  const { user, logout } = useAuth();
  const sewaLocked = user?.plan === 'free';
  const { showToast } = useToast();
  const { sessionId = '' } = useParams<{ sessionId: string }>();

  const [session, setSession] = useState<Session | null>(null);
  const [pm2, setPm2] = useState<string | null>(null);
  const [config, setConfig] = useState<BotConfig | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [qrOpen, setQrOpen] = useState(false);
  const [commandCatalog, setCommandCatalog] = useState<CommandCatalog | null>(null);
  const [catalogLoading, setCatalogLoading] = useState(true);
  const [refreshingCatalog, setRefreshingCatalog] = useState(false);
  const [savingCommand, setSavingCommand] = useState<string | null>(null);
  const [applyingPreset, setApplyingPreset] = useState<string | null>(null);
  const [auditLogs, setAuditLogs] = useState<ConfigAuditEntry[]>([]);
  const [tab, setTab] = useState<SessionTab>('ai');
  const [settings, setSettings] = useState<CustomSettings | null>(null);
  const [savingSettings, setSavingSettings] = useState(false);
  const [restarting, setRestarting] = useState(false);
  const [deletingCreds, setDeletingCreds] = useState(false);
  const [confirmDeleteCreds, setConfirmDeleteCreds] = useState(false);
  const [changePhoneOpen, setChangePhoneOpen] = useState(false);
  const [newPhone, setNewPhone] = useState('');
  const [changingPhone, setChangingPhone] = useState(false);
  const [showSecret, setShowSecret] = useState<Record<SecretKey, boolean>>({
    token_rex: false,
    token_jerexd: false,
    git_token: false,
  });

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      const [detail, botConfig, catalog, audit] = await Promise.all([
        getSession(sessionId),
        getConfig(sessionId),
        // Katalog gagal dimuat tidak boleh memblokir tab lain: tangkap sendiri.
        getCommandCatalog().catch(() => null),
        // Riwayat perubahan juga opsional; tab Command tetap jalan tanpa itu.
        getConfigAudit(sessionId).catch(() => []),
      ]);
      setSession(detail.session);
      setPm2(detail.pm2);
      setConfig(botConfig);
      setSettings(botConfig.customSettings);
      setCommandCatalog(catalog);
      setAuditLogs(audit);
    } catch (err) {
      setLoadError(err instanceof ApiError ? err.message : 'Gagal memuat bot. Coba lagi.');
    } finally {
      setLoading(false);
      setCatalogLoading(false);
    }
  }, [sessionId]);

  useEffect(() => {
    void load();
  }, [load]);

  // Riwayat perubahan disegarkan setelah aksi yang mengubah command/limit.
  const refreshAudit = useCallback(async () => {
    try {
      setAuditLogs(await getConfigAudit(sessionId));
    } catch {
      // Diamkan: riwayat bukan data kritis, percobaan berikutnya menyusul.
    }
  }, [sessionId]);

  // Status bot bisa berubah tanpa aksi user (reconnect otomatis, proses mati), jadi status
  // disegarkan berkala tanpa mengambil ulang config.
  // Saat modal QR/pairing terbuka, interval dipersingkat: kode pairing baru muncul di
  // file setelah handshake WhatsApp selesai, dan polling 15 detik membuat user menunggu
  // sampai ~15 detik ekstra setelah kode sebenarnya sudah siap.
  useEffect(() => {
    const interval = qrOpen ? 2_000 : 15_000;
    let timer = 0;
    let stopped = false;

    // setTimeout rekursif, bukan setInterval: request bisa lebih lama dari interval
    // (interval 2 detik saat pairing), dan setInterval akan menumpuk request paralel.
    const tick = async () => {
      try {
        const detail = await getSession(sessionId);
        setSession(detail.session);
        setPm2(detail.pm2);
      } catch {
        // Diamkan: percobaan berikutnya menyusul.
      }

      if (!stopped) timer = window.setTimeout(tick, interval);
    };

    timer = window.setTimeout(tick, interval);

    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [sessionId, qrOpen]);

  async function handleConnect() {
    setBusy(true);
    try {
      const detail = await connectSession(sessionId);
      setSession(detail.session);
      setPm2(detail.pm2);
      // Credentials Baileys sudah ada → bot reconnect sendiri tanpa QR/pairing.
      if (detail.session?.has_credentials) {
        showToast('Bot sedang menghubungkan…', 'success');
      } else {
        setQrOpen(true);
      }
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : 'Gagal menjalankan bot. Coba lagi.', 'error');
    } finally {
      setBusy(false);
    }
  }

  const handleConnected = useCallback(async () => {
    setQrOpen(false);
    await load();
    showToast('WhatsApp terhubung', 'success');
  }, [load, showToast]);

  async function handleDisconnect() {
    setBusy(true);
    try {
      const detail = await disconnectSession(sessionId);
      setSession(detail.session);
      setPm2(detail.pm2);
      showToast('Bot dihentikan', 'success');
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : 'Gagal menghentikan bot. Coba lagi.', 'error');
    } finally {
      setBusy(false);
    }
  }

  // Hapus credentials: bot harus pairing/QR lagi, nomor input tidak berubah.
  async function handleDeleteCredentials() {
    setDeletingCreds(true);
    try {
      await deleteCredentials(sessionId);
      await load();
      showToast('Kredensial WhatsApp dihapus. Jalankan bot lagi untuk menghubungkan ulang.', 'success');
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : 'Gagal menghapus kredensial WhatsApp. Coba lagi.', 'error');
    } finally {
      setDeletingCreds(false);
      setConfirmDeleteCreds(false);
    }
  }

  // Ganti nomor: credentials lama ikut dihapus server, config.json ditulis ulang.
  async function handleChangePhone() {
    setChangingPhone(true);
    try {
      await changePhone(sessionId, newPhone);
      await load();
      setChangePhoneOpen(false);
      setNewPhone('');
      showToast('Nomor berhasil diubah. Jalankan bot lagi untuk menghubungkan ulang.', 'success');
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : 'Gagal mengubah nomor. Coba lagi.', 'error');
    } finally {
      setChangingPhone(false);
    }
  }

  async function handleRestart() {
    setRestarting(true);
    try {
      await restartSession(sessionId);
      await load();
      showToast('Bot berhasil dimulai ulang', 'success');
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : 'Gagal memulai ulang bot. Coba lagi.', 'error');
    } finally {
      setRestarting(false);
    }
  }

  // Toggle command = daftar path plugin yang dimatikan. Server langsung mendorong config.json
  // baru ke bot (watcher core), jadi tidak perlu restart.
  async function saveCommandsDisabled(next: string[], savingKey: string | null) {
    if (!config) return;

    const previous = config;
    setConfig({ ...config, commandsDisabled: next });
    setSavingCommand(savingKey);

    try {
      const updated = await updateConfig(sessionId, { commandsDisabled: next });
      setConfig(updated);
      showToast('Command disimpan dan langsung berlaku.', 'success');
      void refreshAudit();
    } catch (err) {
      setConfig(previous);
      showToast(err instanceof ApiError ? err.message : 'Gagal menyimpan command. Coba lagi.', 'error');
    } finally {
      setSavingCommand(null);
    }
  }

  function handleCommandToggle(entry: CommandEntry, enabled: boolean) {
    if (!config || entry.locked) return;

    const next = enabled
      ? config.commandsDisabled.filter((file) => file !== entry.file)
      : [...new Set([...config.commandsDisabled, entry.file])];
    void saveCommandsDisabled(next, entry.file);
  }

  function handleCommandBulk(entries: CommandEntry[], enabled: boolean) {
    if (!config) return;

    const targets = new Set(entries.filter((entry) => !entry.locked).map((entry) => entry.file));
    const next = enabled
      ? config.commandsDisabled.filter((file) => !targets.has(file))
      : [...new Set([...config.commandsDisabled, ...targets])];
    void saveCommandsDisabled(next, null);
  }

  // Preset = setelan massal per kategori. Server yang menghitung daftar file plugin,
  // lalu config baru langsung didorong ke bot (hot reload).
  async function handleApplyPreset(preset: CommandPreset) {
    if (!config || applyingPreset !== null) return;

    setApplyingPreset(preset.id);
    try {
      const result = await applyCommandPreset(sessionId, preset.id);
      setConfig(result.config);
      void refreshAudit();
      showToast(
        `Preset "${result.preset.label}" diterapkan. ${result.disabledTotal} command dinonaktifkan.`,
        'success',
      );
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : 'Gagal menerapkan preset. Coba lagi.', 'error');
    } finally {
      setApplyingPreset(null);
    }
  }

  // Generate ulang katalog setelah plugin core berubah; tidak menyentuh config bot.
  async function handleRefreshCatalog() {
    setRefreshingCatalog(true);
    try {
      const catalog = await refreshCommandCatalog();
      setCommandCatalog(catalog);
      showToast(`Katalog diperbarui: ${catalog.total} plugin`, 'success');
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : 'Gagal membuat ulang katalog. Coba lagi.', 'error');
    } finally {
      setRefreshingCatalog(false);
    }
  }

  function updateSetting<K extends keyof CustomSettings>(key: K, value: CustomSettings[K]) {
    setSettings((prev) => (prev ? { ...prev, [key]: value } : prev));
  }

  function toggleSecret(key: SecretKey) {
    setShowSecret((prev) => ({ ...prev, [key]: !prev[key] }));
  }

  async function handleSaveSettings(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!settings) return;

    setSavingSettings(true);
    try {
      const updated = await updateConfig(sessionId, { customSettings: settings });
      setConfig(updated);
      setSettings(updated.customSettings);
      showToast('Pengaturan disimpan', 'success');
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : 'Gagal menyimpan pengaturan. Coba lagi.', 'error');
    } finally {
      setSavingSettings(false);
    }
  }

  const isRunning =
    session?.status === 'active' ||
    session?.status === 'connecting' ||
    session?.status === 'qr_pending';

  return (
    <AppLayout
      title={session?.label ?? (loading ? '' : 'Bot tanpa nama')}
      userEmail={user?.email ?? ''}
      plan={user?.plan ?? 'free'}
      trialEndsAt={user?.trial_ends_at ?? null}
      isAdmin={user?.is_admin === true}
      activeSession={{
        id: sessionId,
        label: session?.label ?? null,
        tab,
        onTabChange: setTab,
      }}
      sessions={[]}
      onLogout={logout}
    >
      <p className="detail-back">
        <Link className="btn btn--ghost btn--sm" to="/">
          <IconArrowLeft size={14} />
          Kembali ke dashboard
        </Link>
      </p>

      {loadError && (
        <div className="notice notice--error" role="alert">
          <span>{loadError}</span>
          <Button variant="ghost" size="sm" onClick={() => void load()}>
            Coba lagi
          </Button>
        </div>
      )}

      {loading ? (
        <div className="detail-skeleton" role="status" aria-label="Memuat bot">
          <div className="detail-skeleton__header">
            <span className="skel skel--avatar" aria-hidden="true" />
            <div className="detail-skeleton__identity">
              <span className="skel skel--lg" aria-hidden="true" />
              <span className="skel skel--sm" aria-hidden="true" />
            </div>
            <span className="skel skel--badge" aria-hidden="true" />
          </div>
          <div className="detail-skeleton__tabs">
            {[0, 1, 2, 3].map((i) => (
              <span className="skel skel--tab" key={i} aria-hidden="true" />
            ))}
          </div>
          <div className="detail-skeleton__card">
            <span className="skel skel--md" aria-hidden="true" />
            <span className="skel skel--sm" aria-hidden="true" />
            <span className="skel skel--md" aria-hidden="true" />
            <span className="skel skel--sm" aria-hidden="true" />
          </div>
        </div>
      ) : session && config ? (
        <>
          <section className="card detail-header">
            <div className="detail-header__main">
              <div className="detail-header__identity">
                <span
                  className={
                    isRunning
                      ? 'detail-header__avatar detail-header__avatar--active'
                      : 'detail-header__avatar'
                  }
                  aria-hidden="true"
                >
                  {(session.label ?? session.phone_number ?? 'WA').slice(0, 2).toUpperCase()}
                </span>
                <div className="detail-header__info">
                  <div className="detail-header__title-row">
                    <h2 className="detail-header__name">{session.label ?? 'Bot tanpa nama'}</h2>
                    <StatusBadge status={session.status} />
                  </div>
                  <p className="detail-header__phone mono">
                    {session.phone_number ?? session.phone_number_input ?? 'Belum terhubung'}
                  </p>
                </div>
              </div>

              <div className="detail-actions">
                {isRunning ? (
                  <Button
                    variant="secondary"
                    size="sm"
                    className="session-card__btn-stop"
                    onClick={() => void handleDisconnect()}
                    loading={busy}
                  >
                    <IconStop size={14} />
                    Hentikan
                  </Button>
                ) : (
                  <Button
                    size="sm"
                    className="btn--gradient"
                    onClick={() => void handleConnect()}
                    loading={busy}
                  >
                    <IconPlay size={14} />
                    Jalankan
                  </Button>
                )}
                {session.status === 'active' && (
                  <Button
                    variant="secondary"
                    size="sm"
                    loading={restarting}
                    onClick={() => void handleRestart()}
                  >
                    <IconRotateCw size={14} />
                    Mulai ulang
                  </Button>
                )}
                <Button variant="secondary" size="sm" onClick={() => setChangePhoneOpen(true)}>
                  <IconEditOutline size={14} />
                  Ganti nomor
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  className="btn--danger-ghost"
                  loading={deletingCreds}
                  onClick={() => setConfirmDeleteCreds(true)}
                >
                  <IconKey size={14} />
                  Hapus kredensial
                </Button>
              </div>
            </div>

            <dl className="detail-meta">
              <div>
                <dt>Proses server</dt>
                <dd className="mono">{pm2 ?? 'Tidak berjalan'}</dd>
              </div>
              <div>
                <dt>Terhubung sejak</dt>
                <dd>
                  {session.connected_at
                    ? dateFormat.format(new Date(session.connected_at))
                    : '—'}
                </dd>
              </div>
              <div>
                <dt>Dibuat</dt>
                <dd>{dateFormat.format(new Date(session.created_at))}</dd>
              </div>
            </dl>
          </section>

          <div className="tabs" role="tablist" aria-label="Bagian bot">
            {TABS.map((item) => (
              <button
                key={item.key}
                type="button"
                role="tab"
                id={`tab-${item.key}`}
                aria-selected={tab === item.key}
                aria-controls={`panel-${item.key}`}
                className={tab === item.key ? 'tab tab--active' : 'tab'}
                onClick={() => setTab(item.key)}
              >
                {item.icon}
                <span>{item.label}</span>
              </button>
            ))}
          </div>

          {tab === 'ai' && (
            <div className="tab-panel">
              <section
                className="section"
                role="tabpanel"
                id="panel-ai"
                aria-labelledby="tab-ai"
              >
                <div className="section__head">
                  <h2 className="section__title">Pengaturan AI</h2>
                  <p className="caption">Karakter bot saat membalas chat pribadi dan grup.</p>
                </div>
                <div className="card">
                  {user?.plan === 'free' ? (
                    <div className="ai-locked">
                      <p className="caption">
                        Fitur AI hanya tersedia di paket Pro dan Enterprise. Bot Trial tetap bisa
                        memakai command lain.
                      </p>
                      <Link className="btn btn--secondary btn--sm" to="/billing">
                        <span>Lihat paket</span>
                      </Link>
                    </div>
                  ) : (
                    <AiSettingsEditor sessionId={sessionId} config={config} onChange={setConfig} />
                  )}
                </div>
              </section>
            </div>
          )}

          {tab === 'plugin' && (
            <div className="tab-panel">
              <section
                className="section"
                role="tabpanel"
                id="panel-plugin"
                aria-labelledby="tab-plugin"
              >
                <div className="section__head">
                  <h2 className="section__title">Command</h2>
                  <p className="caption">
                    Matikan command yang tidak dipakai. Perubahan langsung dipakai bot tanpa
                    restart.
                  </p>
                </div>
                <CommandList
                  catalog={commandCatalog}
                  loading={catalogLoading}
                  disabled={config.commandsDisabled}
                  plan={user?.plan ?? null}
                  savingFile={savingCommand}
                  presetBusy={applyingPreset}
                  refreshing={refreshingCatalog}
                  onToggle={handleCommandToggle}
                  onBulkToggle={handleCommandBulk}
                  onApplyPreset={handleApplyPreset}
                  onRefresh={() => void handleRefreshCatalog()}
                />
                <CommandAudit logs={auditLogs} />
              </section>
            </div>
          )}

          {tab === 'tampilan' && (
            <div className="tab-panel">
              <section
                className="section"
                role="tabpanel"
                id="panel-tampilan"
                aria-labelledby="tab-tampilan"
              >
                <div className="section__head">
                  <h2 className="section__title">Tampilan & template</h2>
                  <p className="caption">
                    Teks notifikasi grup dan tampilan menu. Perubahan langsung dipakai bot tanpa
                    restart.
                  </p>
                </div>
                <div className="card">
                  <CustomizationEditor
                    sessionId={sessionId}
                    config={config}
                    categories={commandCatalog?.categories ?? []}
                    onChange={setConfig}
                  />
                </div>
              </section>
            </div>
          )}

          {tab === 'settings' && settings && (
            <div className="tab-panel">
              <section
                className="section"
                role="tabpanel"
                id="panel-settings"
                aria-labelledby="tab-settings"
              >
                <div className="section__head">
                  <h2 className="section__title">Pengaturan bot</h2>
                  <p className="caption">Perubahan berlaku setelah bot dimulai ulang.</p>
                </div>

                <form className="settings-form" onSubmit={handleSaveSettings} noValidate>
                  <fieldset className="settings-group">
                    <legend className="settings-group__title"><span className="settings-icon settings-icon--indigo" aria-hidden="true"><IconIdCard size={15} /></span>Identitas bot</legend>
                    {user?.plan === 'free' && (
                      <p className="notice notice--warning notice--with-icon">
                        <span className="notice__icon" aria-hidden="true">
                          🔒
                        </span>
                        <span>Identitas bot hanya bisa diubah di paket Pro dan Enterprise.</span>
                      </p>
                    )}
                    <div className="settings-grid">
                      <Input
                        label="Nama bot"
                        placeholder="Rexify Bot"
                        value={settings.botname}
                        onChange={(event) => updateSetting('botname', event.target.value)}
                        maxLength={60}
                        disabled={user?.plan === 'free'}
                      />
                      <Input
                        label="Nama pemilik"
                        placeholder="Nama kamu"
                        value={settings.ownername}
                        onChange={(event) => updateSetting('ownername', event.target.value)}
                        maxLength={60}
                      />
                      <Input
                        label="Nomor pemilik"
                        placeholder="6281234567890"
                        value={settings.owner_number}
                        onChange={(event) => updateSetting('owner_number', event.target.value)}
                        inputMode="numeric"
                        maxLength={20}
                        hint="Kosongkan untuk memakai nomor bot. Diisi kalau bot dikontrol dari nomor lain."
                      />
                      <Input
                        label="URL thumbnail"
                        placeholder="https://…/thumbnail.jpg"
                        value={settings.thumbnailUrl}
                        onChange={(event) => updateSetting('thumbnailUrl', event.target.value)}
                        inputMode="url"
                        disabled={user?.plan === 'free'}
                      />
                      <Input
                        label="URL audio"
                        placeholder="https://…/audio.mp3"
                        value={settings.audioUrl}
                        onChange={(event) => updateSetting('audioUrl', event.target.value)}
                        inputMode="url"
                        disabled={user?.plan === 'free'}
                      />
                      <Input
                        label="URL situs web"
                        placeholder="https://rexapi.my.id/"
                        value={settings.web}
                        onChange={(event) => updateSetting('web', event.target.value)}
                        inputMode="url"
                        disabled={user?.plan === 'free'}
                      />
                    </div>
                  </fieldset>

                  <fieldset className="settings-group">
                    <legend className="settings-group__title"><span className="settings-icon settings-icon--sky" aria-hidden="true"><IconUsers size={15} /></span>Grup &amp; saluran</legend>
                    <div className="settings-grid">
                      <Input
                        label="Link grup"
                        placeholder="https://chat.whatsapp.com/…"
                        value={settings.link_group}
                        onChange={(event) => updateSetting('link_group', event.target.value)}
                      />
                      <Input
                        label="Link saluran"
                        placeholder="https://whatsapp.com/channel/…"
                        value={settings.link_saluran}
                        onChange={(event) => updateSetting('link_saluran', event.target.value)}
                      />
                      <Input
                        label="ID saluran"
                        hint="format: 123456@newsletter"
                        placeholder="120363xxxx@newsletter"
                        value={settings.id_saluran}
                        onChange={(event) => updateSetting('id_saluran', event.target.value)}
                      />
                      <Input
                        label="ID grup pemilik"
                        placeholder="120363xxxx@g.us"
                        value={settings.id_ownerGroup}
                        onChange={(event) => updateSetting('id_ownerGroup', event.target.value)}
                      />
                    </div>
                  </fieldset>

                  <fieldset className="settings-group">
                    <legend className="settings-group__title"><span className="settings-icon settings-icon--amber" aria-hidden="true"><IconZap size={15} /></span>Auto</legend>

                    <div className="auto-switch-row">
                      <div className="auto-switch-row__text">
                        <span className="auto-switch-row__label">Auto read</span>
                        <span className="auto-switch-row__hint">Baca chat masuk</span>
                      </div>
                      <label className="auto-switch">
                        <input
                          type="checkbox"
                          role="switch"
                          checked={settings.autoread === true}
                          onChange={(event) => updateSetting('autoread', event.target.checked)}
                        />
                        <span className="auto-switch__track" aria-hidden="true" />
                      </label>
                    </div>

                    <div className="auto-switch-row">
                      <div className="auto-switch-row__text">
                        <span className="auto-switch-row__label">Auto lihat status</span>
                        <span className="auto-switch-row__hint">Lihat status WA yang masuk</span>
                      </div>
                      <label className="auto-switch">
                        <input
                          type="checkbox"
                          role="switch"
                          checked={settings.autostatus_view === true}
                          onChange={(event) => updateSetting('autostatus_view', event.target.checked)}
                        />
                        <span className="auto-switch__track" aria-hidden="true" />
                      </label>
                    </div>

                    <div className="auto-switch-row">
                      <div className="auto-switch-row__text">
                        <span className="auto-switch-row__label">Auto like status</span>
                        <span className="auto-switch-row__hint">React 💚 ke setiap status</span>
                      </div>
                      <label className="auto-switch">
                        <input
                          type="checkbox"
                          role="switch"
                          checked={settings.autostatus_like === true}
                          onChange={(event) => updateSetting('autostatus_like', event.target.checked)}
                        />
                        <span className="auto-switch__track" aria-hidden="true" />
                      </label>
                    </div>
                  </fieldset>

                  <fieldset className="settings-group">
                    <legend className="settings-group__title"><span className="settings-icon settings-icon--violet" aria-hidden="true"><IconSliders size={15} /></span>Batasan</legend>

                    <div className="auto-switch-row">
                      <div className="auto-switch-row__text">
                        <span className="auto-switch-row__label">Hanya grup</span>
                        <span className="auto-switch-row__hint">Abaikan semua private chat / DM</span>
                      </div>
                      <label className="auto-switch">
                        <input
                          type="checkbox"
                          role="switch"
                          checked={settings.onlygrup === true}
                          onChange={(event) => updateSetting('onlygrup', event.target.checked)}
                        />
                        <span className="auto-switch__track" aria-hidden="true" />
                      </label>
                    </div>

                    <div className="auto-switch-row">
                      <div className="auto-switch-row__text">
                        <span className="auto-switch-row__label">Mode self</span>
                        <span className="auto-switch-row__hint">Hanya owner yang bisa pakai bot</span>
                      </div>
                      <label className="auto-switch">
                        <input
                          type="checkbox"
                          role="switch"
                          checked={settings.self === true}
                          onChange={(event) => updateSetting('self', event.target.checked)}
                        />
                        <span className="auto-switch__track" aria-hidden="true" />
                      </label>
                    </div>
                  </fieldset>

                  <fieldset className="settings-group">
                    <legend className="settings-group__title"><span className="settings-icon settings-icon--emerald" aria-hidden="true"><IconGauge size={15} /></span>Batas harian</legend>
                    <div className="settings-grid">
                      <Input
                        label="Batas harian Free"
                        type="number"
                        min={1}
                        max={100000}
                        value={settings.limit_free}
                        onChange={(event) => updateSetting('limit_free', Number(event.target.value) || 0)}
                      />
                      <Input
                        label="Batas harian Premium"
                        type="number"
                        min={1}
                        max={100000}
                        value={settings.limit_premium}
                        onChange={(event) =>
                          updateSetting('limit_premium', Number(event.target.value) || 0)
                        }
                      />
                    </div>
                  </fieldset>

                  <fieldset className="settings-group">
                    <legend className="settings-group__title"><span className="settings-icon settings-icon--violet" aria-hidden="true"><IconSparkles size={15} /></span>Paket premium pengguna bot</legend>
                    <p className="settings-group__hint">
                      Dijual oleh bot kamu ke penggunanya, bukan paket Rexify.
                    </p>
                    <PremiumPackagesEditor
                      packages={settings.premium_packages ?? []}
                      onChange={(next) => updateSetting('premium_packages', next)}
                    />
                  </fieldset>

                  <fieldset className="settings-group">
                    <legend className="settings-group__title"><span className="settings-icon settings-icon--indigo" aria-hidden="true"><IconBot size={15} /></span>Sewa bot ke pengguna</legend>
                    {sewaLocked && (
                      <p className="notice notice--warning notice--with-icon">
                        <span className="notice__icon" aria-hidden="true">
                          🔒
                        </span>
                        <span>Fitur sewa bot hanya tersedia di paket Pro dan Enterprise.</span>
                      </p>
                    )}
                    <div className="sewa-toggle-row">
                      <div>
                        <span className="field__label">Aktifkan fitur sewa</span>
                        <p className="field__hint">
                          Nonaktif secara bawaan. Saat aktif, bot otomatis keluar dari grup yang tidak
                          ada di daftar sewa dalam 5 menit, dan keluar saat masa sewa habis.
                        </p>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={settings.sewa_enabled ?? false}
                        aria-label={`Fitur sewa ${settings.sewa_enabled ? 'aktif' : 'mati'}`}
                        className={settings.sewa_enabled ? 'toggle toggle--on' : 'toggle'}
                        disabled={sewaLocked}
                        onClick={() => updateSetting('sewa_enabled', !(settings.sewa_enabled ?? false))}
                      >
                        <span className="sr-only">Aktifkan fitur sewa</span>
                      </button>
                    </div>

                    <div className="field">
                      <label className="field__label" htmlFor="sewa-info">
                        Info pembelian
                      </label>
                      <textarea
                        id="sewa-info"
                        className="textarea"
                        rows={3}
                        value={settings.sewa_info ?? ''}
                        placeholder="Contoh: Bayar via QRIS, lalu kirim bukti ke pemilik. Bot aktif maksimal 1x24 jam setelah pembayaran."
                        maxLength={2000}
                        disabled={sewaLocked}
                        onChange={(event) => updateSetting('sewa_info', event.target.value)}
                      />
                      <p className="field__hint">
                        Ditampilkan di command .sewa. Kosongkan kalau tidak perlu info tambahan.
                      </p>
                    </div>

                    <p className="settings-group__hint">
                      Paket sewa (harga &amp; durasi). Kosong = command .sewa menampilkan “belum ada
                      paket sewa”.
                    </p>
                    <SewaPackagesEditor
                      packages={settings.sewa_packages ?? []}
                      onChange={(next) => updateSetting('sewa_packages', next)}
                      disabled={sewaLocked}
                    />
                  </fieldset>

                  <fieldset className="settings-group">
                    <legend className="settings-group__title"><span className="settings-icon settings-icon--emerald" aria-hidden="true"><IconShieldCheck size={15} /></span>Pengecualian blokir tautan</legend>
                    <div className="whitelist-section">
                      <span className="whitelist-label">Domain</span>
                      <WhitelistChipEditor
                        values={settings.antilink_whitelist_domain ?? []}
                        placeholder="tokopedia.com"
                        sanitize={(raw) => raw.trim().toLowerCase()}
                        onChange={(next) => updateSetting('antilink_whitelist_domain', next)}
                      />
                    </div>
                    <div className="whitelist-section">
                      <span className="whitelist-label">Nomor</span>
                      <WhitelistChipEditor
                        values={settings.antilink_whitelist_number ?? []}
                        placeholder="6281234"
                        sanitize={(raw) => raw.replace(/\D/g, '')}
                        onChange={(next) => updateSetting('antilink_whitelist_number', next)}
                      />
                    </div>
                  </fieldset>

                  <fieldset className="settings-group">
                    <legend className="settings-group__title"><span className="settings-icon settings-icon--amber" aria-hidden="true"><IconKeyRound size={15} /></span>API keys</legend>
                    <p className="settings-group__hint">Kosongkan untuk pakai key default platform.</p>
                    <div className="settings-grid">
                      <SecretField
                        label="Rex API Key"
                        value={settings.token_rex}
                        visible={showSecret.token_rex}
                        hint={
                          <>
                            Dapatkan key di{' '}
                            <a href="https://rexapi.my.id" target="_blank" rel="noopener">
                              rexapi.my.id
                            </a>
                          </>
                        }
                        onChange={(value) => updateSetting('token_rex', value)}
                        onToggle={() => toggleSecret('token_rex')}
                      />
                      <SecretField
                        label="Jerexd API Key"
                        value={settings.token_jerexd}
                        visible={showSecret.token_jerexd}
                        hint="Key dari api.jerexd.my.id. Kosongkan untuk pakai key default platform."
                        onChange={(value) => updateSetting('token_jerexd', value)}
                        onToggle={() => toggleSecret('token_jerexd')}
                      />
                      <Input
                        label="GitHub username"
                        placeholder="username"
                        value={settings.git_name}
                        onChange={(event) => updateSetting('git_name', event.target.value)}
                        maxLength={60}
                      />
                      <SecretField
                        label="GitHub token"
                        value={settings.git_token}
                        visible={showSecret.git_token}
                        onChange={(value) => updateSetting('git_token', value)}
                        onToggle={() => toggleSecret('git_token')}
                      />
                    </div>
                  </fieldset>

                  <div className="settings-actions">
                    <Button type="submit" className="btn--gradient" loading={savingSettings}>
                      <IconSave size={15} />
                      Simpan pengaturan
                    </Button>
                  </div>
                </form>
              </section>
            </div>
          )}
        </>
      ) : null}

      <ConfirmDialog
        open={confirmDeleteCreds}
        title="Hapus kredensial WhatsApp?"
        description="Bot akan dihentikan dan perlu dihubungkan ulang saat dijalankan lagi. Nomor WhatsApp tidak berubah."
        confirmLabel="Hapus"
        busy={deletingCreds}
        onConfirm={() => void handleDeleteCredentials()}
        onCancel={() => setConfirmDeleteCreds(false)}
      />

      {changePhoneOpen && (
        <div className="dialog-overlay" role="presentation">
          <div className="dialog" role="dialog" aria-modal="true" aria-labelledby="phone-dialog-title" style={{ maxWidth: 400 }}>
            <div className="dialog__header">
              <h2 className="dialog__title" id="phone-dialog-title">
                Ganti nomor
              </h2>
              <button
                type="button"
                className="dialog__close"
                onClick={() => setChangePhoneOpen(false)}
                aria-label="Tutup"
              >
                <IconClose size={16} />
              </button>
            </div>
            <p className="caption">
              Kredensial lama akan dihapus. Bot perlu dihubungkan ulang dengan nomor baru.
            </p>
            <Input
              label="Nomor WhatsApp baru"
              placeholder="628123456789"
              hint="Format internasional tanpa +"
              inputMode="numeric"
              value={newPhone}
              onChange={(event) => setNewPhone(event.target.value.replace(/\D/g, ''))}
              maxLength={15}
            />
            <div className="dialog__actions">
              <Button variant="ghost" onClick={() => setChangePhoneOpen(false)}>
                Batal
              </Button>
              <Button
                loading={changingPhone}
                disabled={newPhone.length < 10}
                onClick={() => void handleChangePhone()}
              >
                Simpan
              </Button>
            </div>
          </div>
        </div>
      )}

      {qrOpen && session && (
        <QRModal
          sessionId={sessionId}
          sessionLabel={session.label ?? 'session ini'}
          connectMode={session.connect_mode}
          onClose={() => setQrOpen(false)}
          onConnected={() => void handleConnected()}
        />
      )}
    </AppLayout>
  );
}
