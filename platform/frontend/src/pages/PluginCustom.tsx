// Halaman Plugin AI — wizard 3 langkah: Form → Kode & scan → Tes & aktifkan.
// Gaya wizard mengikuti mockup (rexify-lab/mockup/plugin-wizard.html): panel ganti per step.
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import AppLayout from '../components/layout/AppLayout';
import ConfirmDialog from '../components/ui/ConfirmDialog';
import { useToast } from '../components/ui/Toast';
import { useAuth } from '../lib/auth';
import { ApiError } from '../lib/api';
import {
  activatePlugin,
  deletePlugin,
  getGenerateJob,
  isFeatureUnavailable,
  startGenerate,
  listPlugins,
  savePlugin,
  scanPlugin,
  testPlugin,
  type PluginForm,
  type PluginListResponse,
  type PluginSummary,
} from '../lib/plugins';
import '../styles/plugins.css';

interface WizardForm extends PluginForm {
  needsHttp: boolean;
}

const EMPTY_FORM: WizardForm = {
  command: '',
  description: '',
  fallback_text: '',
  allow_domains: [],
  needsHttp: false,
};

type Step = 'form' | 'code' | 'test';

export default function PluginCustom() {
  const { user, logout } = useAuth();
  const { showToast } = useToast();

  const [available, setAvailable] = useState<boolean | null>(null);
  const [list, setList] = useState<PluginListResponse | null>(null);
  const [loadingList, setLoadingList] = useState(true);

  const [step, setStep] = useState<Step>('form');
  const [form, setForm] = useState<WizardForm>(EMPTY_FORM);
  const [code, setCode] = useState('');
  const [savedId, setSavedId] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  const [generating, setGenerating] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ replies: string[]; error: string | null } | null>(null);
  const [rescanOk, setRescanOk] = useState<boolean | null>(null);
  const [scanErrors, setScanErrors] = useState<string[]>([]);
  const [deleting, setDeleting] = useState<PluginSummary | null>(null);

  const listRef = useRef(list);
  listRef.current = list;

  const refresh = useCallback(async () => {
    setLoadingList(true);
    try {
      const data = await listPlugins();
      setList(data);
      setAvailable(true);
    } catch (err) {
      if (isFeatureUnavailable(err)) setAvailable(false);
      if (!(err as ApiError).code?.startsWith('PLUGIN')) {
        // 403 fitur terkunci untuk free: biarkan halaman menampilkan upsell.
      }
      setList(null);
    } finally {
      setLoadingList(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  function update<K extends keyof WizardForm>(key: K, value: WizardForm[K]) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  // Polling job: model AI bisa butuh 1-3 menit, jadi UI tidak menahan satu request HTTP.
  const [elapsed, setElapsed] = useState(0);

  async function handleGenerate() {
    setFormError(null);
    setGenerating(true);
    setElapsed(0);
    const ticker = window.setInterval(() => setElapsed((value) => value + 1), 1000);
    try {
      const { job_id: jobId } = await startGenerate({
        command: form.command,
        description: form.description,
        fallback_text: form.fallback_text,
        allow_domains: form.needsHttp ? form.allow_domains : [],
      });

      // Batas atas 8 menit: dua percobaan AI (masing-masing <=90s) + antrean.
      const deadline = Date.now() + 8 * 60_000;
      for (;;) {
        await new Promise((resolve) => window.setTimeout(resolve, 2500));
        if (Date.now() > deadline) throw new ApiError(504, 'TIMEOUT', 'Generate terlalu lama. Coba lagi.');

        const job = await getGenerateJob(jobId);
        if (job.status === 'running') continue;

        if (job.status === 'failed') {
          setFormError(job.message ?? 'AI sedang tidak tersedia. Coba lagi.');
          return;
        }

        if (job.ok) {
          setCode(job.code ?? '');
          setScanErrors([]);
          setRescanOk(true);
          setStep('code');
        } else {
          // Scanner menolak tapi kode tetap ada: buka step kode supaya user bisa perbaiki.
          setCode(job.code ?? '');
          setScanErrors(job.errors ?? []);
          setRescanOk(false);
          setStep('code');
          showToast('Kode hasil AI ditolak scanner — perbaiki manual atau generate ulang', 'error');
        }
        return;
      }
    } catch (err) {
      const e = err as ApiError;
      if (e.status === 403) {
        setFormError(e.message);
      } else {
        // Jangan sembunyikan penyebab: sertakan status/nama error supaya bisa dilaporkan.
        const detail = e.message || String(err);
        setFormError(`Gagal generate plugin. ${detail}`.trim());
      }
    } finally {
      window.clearInterval(ticker);
      setGenerating(false);
    }
  }

  async function handleRescan() {
    setRescanOk(null);
    try {
      const result = await scanPlugin(code);
      setRescanOk(result.ok);
      setScanErrors(result.errors);
      if (!result.ok) showToast(result.errors[0], 'error');
    } catch {
      setRescanOk(false);
    }
  }

  async function handleTest() {
    setTesting(true);
    setTestResult(null);
    try {
      const result = await testPlugin(savedId, {
        code,
        text: `.${form.command}`,
        domains: form.needsHttp ? form.allow_domains : [],
      });
      setTestResult({ replies: result.replies, error: result.error });
    } catch (err) {
      const e = err as ApiError;
      setTestResult({ replies: [], error: e.message });
    } finally {
      setTesting(false);
    }
  }

  async function handleSaveAndFinish() {
    try {
      const scan = await scanPlugin(code);
      if (!scan.ok) {
        showToast('Kode masih mengandung bagian yang ditolak scanner', 'error');
        return;
      }

      let id = savedId;
      if (!id) {
        const saved = await savePlugin(
          {
            command: form.command,
            description: form.description,
            fallback_text: form.fallback_text,
            allow_domains: form.needsHttp ? form.allow_domains : [],
          },
          code,
        );
        id = saved.id;
        setSavedId(id);
      }
      await activatePlugin(id);
      showToast('Plugin aktif', 'success');
      await refresh();
      // Reset wizard.
      setStep('form');
      setForm(EMPTY_FORM);
      setCode('');
      setSavedId(null);
      setTestResult(null);
      setRescanOk(null);
    } catch (err) {
      const e = err as ApiError;
      showToast(e.message || 'Gagal menyimpan plugin', 'error');
    }
  }

  const isPro = user?.plan === 'pro' || user?.plan === 'enterprise';

  return (
    <AppLayout
      title="Plugin AI"
      userEmail={user?.email ?? ''}
      plan={user?.plan ?? 'free'}
      trialEndsAt={user?.trial_ends_at ?? null}
      isAdmin={user?.is_admin === true}
      onLogout={logout}
    >
      <div className="plugins-page">
      {available === null && loadingList && <p className="plugins-loading">Memuat…</p>}

      {available === false && (
        <section className="panel-plain">
          <h2 className="plugins-title">Fitur belum aktif</h2>
          <p className="plugins-desc">
            AI Plugin Builder sedang dimatikan di server. Tanya admin untuk menyalakannya
            (variabel <code>PLUGIN_BUILDER</code>).
          </p>
        </section>
      )}

      {available === true && !isPro && (
        <section className="panel-plain">
          <div className="plugins-meta">
            <span className="plugins-beta-badge">Beta</span>
          </div>
          <h2 className="plugins-title">Plugin AI</h2>
          <p className="plugins-desc">
            Bikin command sendiri cuma dengan menjelaskan perilakunya. Paket{' '}
            <strong>Pro</strong> sampai 3 plugin custom, <strong>Enterprise</strong> sampai 15.
          </p>
          <div className="actions">
            <Link to="/billing" className="btn btn--primary btn--md">
              Lihat paket langganan
            </Link>
          </div>
        </section>
      )}

      {available === true && isPro && (
        <>
          <div className="plugins-meta">
            <span className="plugins-beta-badge">Beta</span>
            <span className="plugins-meta__hint">
              Fitur baru — kode hasil AI selalu lewat scanner, tapi tetap cek sebelum dipakai.
            </span>
          </div>
          <div className="steps" aria-hidden="true">
            <div className={`step${step === 'form' ? ' step--active' : ''}`}>
              <span className="step__num">{step === 'form' ? '1' : '✓'}</span>
              <span>1. Isi form</span>
            </div>
            <div className={`step${step === 'code' ? ' step--active' : ''}`}>
              <span className="step__num">{step === 'code' ? '2' : step !== 'form' ? '✓' : '2'}</span>
              <span>2. Kode &amp; scan</span>
            </div>
            <div className={`step${step === 'test' ? ' step--active' : ''}`}>
              <span className="step__num">3</span>
              <span>3. Tes &amp; aktifkan</span>
            </div>
          </div>

          {list && (
            <div className="plugins-meta">
              <span className="plugins-beta-badge">Beta</span>
              <span className="caption">
                Plugin custom {list.used}/{list.quota} terpakai
              </span>
              {user?.plan === 'pro' && list.used >= list.quota && (
                <Link to="/billing" className="plugins-upgrade-link">
                  Upgrade ke Enterprise (15 plugin) →
                </Link>
              )}
            </div>
          )}

          {step === 'form' && (
            <div className="panel-plain">
              <div className="field">
                <label htmlFor="pl-command">Command</label>
                <input
                  id="pl-command"
                  type="text"
                  value={form.command}
                  onChange={(e) => update('command', e.target.value.toLowerCase().replace(/[^a-z0-9_-]/g, ''))}
                  placeholder="mis. cuaca"
                  maxLength={20}
                  spellCheck={false}
                  autoComplete="off"
                />
                <p className="hint">Kata perintah setelah titik: .{form.command || 'nama'}</p>
              </div>

              <div className="field">
                <label htmlFor="pl-desc">Jelaskan perilakunya</label>
                <textarea
                  id="pl-desc"
                  value={form.description}
                  onChange={(e) => update('description', e.target.value)}
                  placeholder="mis. kalau user kirim .cuaca, tampilkan cuaca Jakarta hari ini: suhu, kondisi, kelembapan, format rapih"
                  maxLength={2000}
                />
                <p className="hint">AI menulis kode dari penjelasan ini — makin spesifik, makin akurat.</p>
              </div>

              <div className="field">
                <label htmlFor="pl-fallback">Jawaban kalau data tidak ada (opsional)</label>
                <input
                  id="pl-fallback"
                  type="text"
                  value={form.fallback_text}
                  onChange={(e) => update('fallback_text', e.target.value)}
                  placeholder="mis. Data lagi gak tersedia, coba lagi nanti"
                  maxLength={200}
                />
              </div>

              <div className="field">
                <label className="check">
                  <input
                    type="checkbox"
                    checked={form.needsHttp}
                    onChange={(e) => update('needsHttp', e.target.checked)}
                  />
                  <span>
                    <b>Butuh data dari internet</b>
                    <small>Hanya domain yang kamu daftarkan di bawah yang bisa diakses.</small>
                  </span>
                </label>
              </div>

              {form.needsHttp && (
                <div className="field">
                  <label htmlFor="pl-domains">Domain yang boleh diakses</label>
                  <input
                    id="pl-domains"
                    type="text"
                    value={form.allow_domains.join(', ')}
                    onChange={(e) =>
                      update(
                        'allow_domains',
                        e.target.value.split(',').map((d) => d.trim()).filter(Boolean),
                      )
                    }
                    onBlur={() =>
                      update(
                        'allow_domains',
                        form.allow_domains
                          .map((raw) => {
                            const s = raw.trim().toLowerCase().replace(/^\*\./, '');
                            if (!s) return '';
                            try {
                              return new URL(s.includes('://') ? s : `https://${s}`).hostname.replace(/\.$/, '');
                            } catch {
                              return s.split('/')[0].split(':')[0];
                            }
                          })
                          .filter(Boolean),
                      )
                    }
                    placeholder="api.open-meteo.com, data.bmkg.go.id"
                    spellCheck={false}
                    autoComplete="off"
                  />
                  <p className="hint">Pisahkan dengan koma, maks 5 domain (URL penuh otomatis diambil domainnya).</p>
                </div>
              )}

              {formError && (
                <p className="notice notice--error" role="alert">
                  {formError}
                </p>
              )}

              <div className="actions">
                <span />
                <button
                  className="btn btn--primary btn--md"
                  disabled={generating || !form.command || form.description.length < 10}
                  onClick={() => void handleGenerate()}
                >
                  {generating ? `Menulis kode… ${elapsed}s` : 'Generate kode'}
                </button>
              </div>
            </div>
          )}

          {step === 'code' && (
            <div className="panel-plain">
              <div className="code-head">
                <small>plugins/custom/{form.command || 'plugin'}.js</small>
                {rescanOk === true && <span className="scan-ok">✓ Scan lolos</span>}
                {rescanOk === false && <span className="scan-err">✗ Scan menolak kode</span>}
              </div>

              <textarea
                className="code-edit mono"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                onBlur={() => code !== '' && void handleRescan()}
                spellCheck={false}
                aria-label="Kode plugin (bisa diedit)"
              />
              {scanErrors.length > 0 && (
                <ul className="scan-errors" role="alert">
                  {scanErrors.map((message, i) => (
                    <li key={i}>{message}</li>
                  ))}
                </ul>
              )}
              <p className="hint">
                Bisa diedit langsung — scan ulang jalan otomatis saat pindah fokus.
              </p>

              <div className="actions">
                <button className="btn btn--secondary btn--md" onClick={() => setStep('form')}>
                  ← Kembali ke form
                </button>
                <div className="actions-right">
                  <button
                    className="btn btn--secondary btn--md"
                    onClick={() => void handleGenerate()}
                    disabled={generating}
                  >
                    ↻ Generate ulang
                  </button>
                  <button
                    className="btn btn--primary btn--md"
                    disabled={rescanOk === false}
                    onClick={() => {
                      setStep('test');
                      void handleTest();
                    }}
                  >
                    Tes di sandbox →
                  </button>
                </div>
              </div>
            </div>
          )}

          {step === 'test' && (
            <div className="panel-plain">
              <div className="code-head">
                <small>Hasil tes otomatis di sandbox</small>
                {testing ? (
                  <span className="scan-ok">Menjalankan…</span>
                ) : testResult?.replies.length ? (
                  <span className="scan-ok">✓ Plugin membalas</span>
                ) : testResult?.error ? (
                  <span className="scan-err">✗ {testResult.error}</span>
                ) : (
                  <span className="scan-err">✗ Tidak ada balasan</span>
                )}
              </div>

              {testing ? (
                <p className="plugins-loading">Menjalankan plugin di sandbox…</p>
              ) : (
                <dl className="test-result">
                  <div className="test-result__row">
                    <dt>input</dt>
                    <dd>
                      <code>.{form.command}</code>
                    </dd>
                  </div>
                  <div className="test-result__row">
                    <dt>balasan bot</dt>
                    <dd>
                      {testResult?.replies.map((reply, i) => (
                        <span className="chat-bubble" key={i}>
                          {reply}
                        </span>
                      ))}
                      {!testResult?.replies.length && (
                        <span className="text-muted">Tidak ada balasan dari plugin</span>
                      )}
                    </dd>
                  </div>
                </dl>
              )}

              <div className="banner banner--ok">
                <span>✓</span>
                <span>
                  Plugin siap dipakai. Aktifkan untuk memasangnya — bisa dimatikan kapan saja
                  dari daftar di bawah.
                </span>
              </div>

              <div className="actions">
                <button className="btn btn--secondary btn--md" onClick={() => setStep('code')}>
                  ← Edit kode lagi
                </button>
                <button
                  className="btn btn--primary btn--md"
                  disabled={testing || !testResult}
                  onClick={() => void handleSaveAndFinish()}
                >
                  Aktifkan plugin
                </button>
              </div>
            </div>
          )}

          {list && list.plugins.length > 0 && (
            <div className="plugin-list">
              <h2 className="plugins-title">Plugin kamu</h2>
              {list.plugins.map((plugin) => (
                <div className="plugin-row" key={plugin.id}>
                  <div>
                    <p className="plugin-row__name mono">.{plugin.command}</p>
                    <p className="plugin-row__desc">
                      {plugin.status === 'active' ? 'Aktif' : 'Nonaktif'}
                      {plugin.last_test_ok === true ? ' · tes ✓' : plugin.last_test_ok === false ? ' · tes ✗' : ''}
                    </p>
                  </div>
                  <div className="plugin-row__actions">
                    <button
                      className="btn btn--secondary btn--sm"
                      onClick={async () => {
                        try {
                          await activatePlugin(plugin.id);
                          await refresh();
                        } catch {
                          showToast('Gagal mengubah status', 'error');
                        }
                      }}
                    >
                      {plugin.status === 'active' ? 'Matikan' : 'Aktifkan'}
                    </button>
                    <button
                      className="btn btn--secondary btn--sm plugin-row__delete"
                      aria-label={`Hapus plugin .${plugin.command}`}
                      onClick={() => setDeleting(plugin)}
                    >
                      Hapus
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          <ConfirmDialog
            open={deleting !== null}
            title={`Hapus plugin .${deleting?.command ?? ''}?`}
            description="Plugin dihapus permanen dari daftar. Bot yang sedang memakainya berhenti memakai plugin ini."
            confirmLabel="Hapus"
            busy={false}
            onConfirm={async () => {
              if (!deleting) return;
              try {
                await deletePlugin(deleting.id);
                await refresh();
              } catch {
                showToast('Gagal menghapus', 'error');
              }
              setDeleting(null);
            }}
            onCancel={() => setDeleting(null)}
          />
        </>
      )}
      </div>
    </AppLayout>
  );
}
