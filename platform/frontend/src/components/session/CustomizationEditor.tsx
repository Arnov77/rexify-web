import { useState, type FormEvent } from 'react';
import { IconSave } from '../icons';
import Button from '../ui/Button';
import PlaceholderGuide, { type PlaceholderGroup } from './PlaceholderGuide';
import { useToast } from '../ui/Toast';
import { ApiError } from '../../lib/api';
import { updateConfig } from '../../lib/sessions';
import type {
  BotConfig,
  CommandCategory,
  Customization,
  GroupTexts,
  MenuTagStyle,
} from '../../lib/types';

interface CustomizationEditorProps {
  sessionId: string;
  config: BotConfig;
  categories: CommandCategory[];
  onChange: (config: BotConfig) => void;
}

const MAIN_TEXT_FIELDS: Array<{
  key: keyof GroupTexts;
  label: string;
  shortLabel: string;
  hint: string;
  tokens: string[];
  rows: number;
  fallback: string;
}> = [
  {
    key: 'welcome',
    label: 'Anggota baru masuk',
    shortLabel: 'Welcome',
    hint: 'Variabel: %user, %subject, %desc',
    tokens: ['%user', '%subject', '%desc'],
    rows: 5,
    fallback: 'Halo %user 👋 Selamat datang di *%subject*!\n\n%desc',
  },
  {
    key: 'bye',
    label: 'Anggota keluar',
    shortLabel: 'Leave',
    hint: 'Variabel: %user',
    tokens: ['%user'],
    rows: 3,
    fallback: 'Sampai jumpa %user 👋 Semoga sukses selalu.',
  },
  {
    key: 'promote',
    label: 'Dijadikan admin',
    shortLabel: 'Promote',
    hint: 'Variabel: %user',
    tokens: ['%user'],
    rows: 3,
    fallback: 'Selamat %user, kamu sekarang jadi *Admin*! 🎉',
  },
  {
    key: 'demote',
    label: 'Admin dicabut',
    shortLabel: 'Demote',
    hint: 'Variabel: %user',
    tokens: ['%user'],
    rows: 3,
    fallback: '%user telah diturunkan dari jabatan Admin.',
  },
];

const EXTRA_TEXT_FIELDS: Array<{ key: keyof GroupTexts; label: string; hint: string }> = [
  { key: 'desc', label: 'Deskripsi grup diubah', hint: 'Variabel: %desc' },
  { key: 'subject', label: 'Judul grup diubah', hint: 'Variabel: %subject' },
  { key: 'icon', label: 'Ikon grup diubah', hint: 'Tanpa variabel' },
  { key: 'revoke', label: 'Tautan grup direset', hint: 'Variabel: %revoke' },
  { key: 'announce_on', label: 'Hanya admin bisa mengirim pesan', hint: 'Tanpa variabel' },
  { key: 'announce_off', label: 'Semua peserta bisa mengirim pesan', hint: 'Tanpa variabel' },
  { key: 'restrict_on', label: 'Edit info: admin saja', hint: 'Tanpa variabel' },
  { key: 'restrict_off', label: 'Edit info: semua peserta', hint: 'Tanpa variabel' },
];

const VARIABLE_GUIDE: PlaceholderGroup[] = [
  {
    title: 'Menu',
    note: 'Dipakai di kolom "Bagian atas menu" dan "Bagian bawah menu".',
    options: [
      { token: '%user', label: 'Nama pengirim', description: 'Push name orang yang mengetik command' },
      { token: '%bot', label: 'Nama bot', description: 'Nama bot dari dashboard' },
      { token: '%owner', label: 'Nama owner', description: 'Nama pemilik bot' },
      { token: '%prefix', label: 'Prefix command', description: 'Simbol perintah, misal titik (.) — hanya di bagian atas' },
    ],
  },
  {
    title: 'Anggota grup',
    note: 'Dipakai di template sambutan, perpisahan, promote, dan demote.',
    options: [
      { token: '%user', label: 'Anggota terkait', description: 'Mention otomatis anggota itu (@nomor)' },
      { token: '%subject', label: 'Nama grup', description: 'Judul grup saat ini' },
      { token: '%desc', label: 'Deskripsi grup', description: 'Deskripsi grup, "unknown" kalau kosong' },
    ],
  },
  {
    title: 'Perubahan info grup',
    note: 'Dipakai di notifikasi deskripsi, judul, dan tautan grup.',
    options: [
      { token: '%desc', label: 'Deskripsi baru', description: 'Deskripsi grup setelah diubah' },
      { token: '%subject', label: 'Nama grup baru', description: 'Judul grup setelah diubah' },
      { token: '%revoke', label: 'Tautan baru', description: 'Link undangan grup yang baru dibuat' },
    ],
  },
];

function emptyCustomization(): Customization {
  return {
    group_texts: {
      welcome: '',
      bye: '',
      promote: '',
      demote: '',
      desc: '',
      subject: '',
      icon: '',
      revoke: '',
      announce_on: '',
      announce_off: '',
      restrict_on: '',
      restrict_off: '',
    },
    menu: { header: '', footer: '', tags: {} },
  };
}

function renderPreviewText(raw: string): string {
  return raw
    .replaceAll('%user', '@Arnov')
    .replaceAll('%subject', 'Komunitas Rexify ID')
    .replaceAll('%desc', 'Dilarang spam tautan & jaga etika.')
    .replaceAll('%revoke', 'https://chat.whatsapp.com/ContohBaru');
}

export default function CustomizationEditor({
  sessionId,
  config,
  categories,
  onChange,
}: CustomizationEditorProps) {
  const { showToast } = useToast();
  const [draft, setDraft] = useState<Customization>(
    config.customSettings.customization ?? emptyCustomization(),
  );
  const [activeKey, setActiveKey] = useState<keyof GroupTexts>('welcome');
  const [saving, setSaving] = useState(false);

  const activeField =
    MAIN_TEXT_FIELDS.find((f) => f.key === activeKey) ?? MAIN_TEXT_FIELDS[0];

  function updateText(key: keyof GroupTexts, value: string) {
    setDraft((prev) => ({ ...prev, group_texts: { ...prev.group_texts, [key]: value } }));
  }

  function insertToken(key: keyof GroupTexts, token: string) {
    setDraft((prev) => {
      const current = prev.group_texts[key] ?? '';
      const sep = current.length > 0 && !current.endsWith(' ') && !current.endsWith('\n') ? ' ' : '';
      return {
        ...prev,
        group_texts: { ...prev.group_texts, [key]: `${current}${sep}${token}` },
      };
    });
  }

  function updateMenu(key: 'header' | 'footer', value: string) {
    setDraft((prev) => ({ ...prev, menu: { ...prev.menu, [key]: value } }));
  }

  function updateTag(id: string, patch: Partial<MenuTagStyle>) {
    setDraft((prev) => ({
      ...prev,
      menu: {
        ...prev.menu,
        tags: { ...prev.menu.tags, [id]: { ...prev.menu.tags[id], ...patch } },
      },
    }));
  }

  function setTagOrder(id: string, raw: string) {
    setDraft((prev) => {
      const style: MenuTagStyle = { ...prev.menu.tags[id] };
      if (raw === '') delete style.order;
      else style.order = Number(raw);

      return {
        ...prev,
        menu: { ...prev.menu, tags: { ...prev.menu.tags, [id]: style } },
      };
    });
  }

  async function handleSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    try {
      const updated = await updateConfig(sessionId, {
        customSettings: { ...config.customSettings, customization: draft },
      });
      onChange(updated);
      showToast('Tampilan disimpan', 'success');
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : 'Gagal menyimpan tampilan. Coba lagi.', 'error');
    } finally {
      setSaving(false);
    }
  }

  const previewSource = draft.group_texts[activeField.key].trim() || activeField.fallback;

  return (
    <form className="settings-form" onSubmit={handleSave} noValidate>
      <p className="notice notice--info notice--with-icon">
        <span className="notice__icon" aria-hidden="true">
          ℹ
        </span>
        <span>
          Perubahan langsung dipakai bot tanpa restart. Teks sambutan baru terkirim kalau grupnya
          sudah diaktifkan dengan <span className="mono">.onwlc</span>.
        </span>
      </p>

      <div className="var-guide__bar">
        <PlaceholderGuide groups={VARIABLE_GUIDE} />
        <span className="var-guide__bar-hint">
          Klik chip variabel untuk menyisipkan langsung ke template aktif.
        </span>
      </div>

      <fieldset className="settings-group">
        <legend className="settings-group__title">Template grup</legend>

        <div className="tpl-editor-layout">
          <div className="tpl-editor-main">
            <div className="tpl-pills" role="group" aria-label="Pilih template grup">
              {MAIN_TEXT_FIELDS.map((field) => (
                <button
                  key={field.key}
                  type="button"
                  className={
                    activeField.key === field.key
                      ? 'ai-preset-btn ai-preset-btn--pills ai-preset-btn--active'
                      : 'ai-preset-btn ai-preset-btn--pills'
                  }
                  aria-pressed={activeField.key === field.key}
                  onClick={() => setActiveKey(field.key)}
                >
                  {field.shortLabel}
                </button>
              ))}
            </div>

            <div className="field">
              <div className="ai-field__head">
                <label className="field__label" htmlFor={`ct-${activeField.key}`}>
                  {activeField.label}
                </label>
                <div className="tpl-token-chips">
                  {activeField.tokens.map((token) => (
                    <button
                      key={token}
                      type="button"
                      className="tpl-token-chip mono"
                      onClick={() => insertToken(activeField.key, token)}
                    >
                      {token}
                    </button>
                  ))}
                </div>
              </div>
              <textarea
                id={`ct-${activeField.key}`}
                className="textarea"
                rows={activeField.rows}
                maxLength={1500}
                value={draft.group_texts[activeField.key]}
                placeholder="Kosongkan untuk memakai teks bawaan."
                onChange={(event) => updateText(activeField.key, event.target.value)}
              />
              <p className="field__hint">{activeField.hint}</p>
            </div>
          </div>

          <div className="wa-preview" aria-label="Pratinjau pesan WhatsApp">
            <div className="wa-preview__header">
              <span className="wa-preview__avatar" aria-hidden="true">
                KG
              </span>
              <div>
                <p className="wa-preview__name">Komunitas Rexify ID</p>
                <p className="wa-preview__sub">Pratinjau {activeField.shortLabel}</p>
              </div>
            </div>
            <div className="wa-preview__body">
              <div className="wa-preview__bubble">{renderPreviewText(previewSource)}</div>
              <span className="wa-preview__time">19.35</span>
            </div>
          </div>
        </div>

        <details className="ai-advanced">
          <summary className="ai-advanced__summary">
            <span>Notifikasi grup lainnya</span>
            <span className="caption">{EXTRA_TEXT_FIELDS.length} template</span>
          </summary>
          <div className="ai-advanced__body">
            {EXTRA_TEXT_FIELDS.map((field) => (
              <div className="field" key={field.key}>
                <label className="field__label" htmlFor={`ct-${field.key}`}>
                  {field.label}
                </label>
                <input
                  id={`ct-${field.key}`}
                  className="input"
                  type="text"
                  maxLength={1500}
                  value={draft.group_texts[field.key]}
                  placeholder="Kosongkan untuk memakai teks bawaan."
                  onChange={(event) => updateText(field.key, event.target.value)}
                />
                <p className="field__hint">{field.hint}</p>
              </div>
            ))}
          </div>
        </details>
      </fieldset>

      <fieldset className="settings-group">
        <legend className="settings-group__title">Menu</legend>

        <div className="settings-grid">
          <div className="field">
            <label className="field__label" htmlFor="ct-menu-header">
              Bagian atas menu
            </label>
            <textarea
              id="ct-menu-header"
              className="textarea"
              rows={4}
              maxLength={1200}
              value={draft.menu.header}
              placeholder="Kosongkan untuk memakai bagian atas bawaan."
              onChange={(event) => updateMenu('header', event.target.value)}
            />
            <p className="field__hint">Dipakai di paling atas menu. Kosong = header bawaan.</p>
          </div>

          <div className="field">
            <label className="field__label" htmlFor="ct-menu-footer">
              Bagian bawah menu
            </label>
            <textarea
              id="ct-menu-footer"
              className="textarea"
              rows={4}
              maxLength={1200}
              value={draft.menu.footer}
              placeholder="Kosongkan untuk memakai bagian bawah bawaan."
              onChange={(event) => updateMenu('footer', event.target.value)}
            />
            <p className="field__hint">Dipakai di paling bawah menu. Kosong = footer bawaan.</p>
          </div>
        </div>

        <p className="field__hint">
          Kosongkan ikon, label, atau urutan untuk memakai bawaan kategori. Mengubah baris di bawah
          hanya mengubah tampilan menu, bukan mengaktifkan atau mematikan command.
        </p>

        <div className="pkg-table-wrapper">
          <table className="pkg-table">
            <thead>
              <tr>
                <th>Kategori</th>
                <th>Ikon</th>
                <th>Label</th>
                <th>Urutan</th>
                <th>Sembunyikan</th>
              </tr>
            </thead>
            <tbody>
              {categories.length === 0 && (
                <tr>
                  <td className="caption" colSpan={5}>
                    Katalog command belum termuat.
                  </td>
                </tr>
              )}
              {categories.map((category) => {
                const style = draft.menu.tags[category.id] ?? {};
                return (
                  <tr key={category.id}>
                    <td data-label="Kategori">
                      <span className="mono">{category.id}</span>
                    </td>
                    <td data-label="Ikon">
                      <input
                        className="input pkg-input"
                        type="text"
                        maxLength={8}
                        aria-label={`Ikon kategori ${category.id}`}
                        value={style.icon ?? ''}
                        placeholder="🎮"
                        onChange={(event) => updateTag(category.id, { icon: event.target.value })}
                      />
                    </td>
                    <td data-label="Label">
                      <input
                        className="input pkg-input"
                        type="text"
                        maxLength={32}
                        aria-label={`Label kategori ${category.id}`}
                        value={style.label ?? ''}
                        placeholder={category.label}
                        onChange={(event) => updateTag(category.id, { label: event.target.value })}
                      />
                    </td>
                    <td data-label="Urutan">
                      <input
                        className="input pkg-input"
                        type="number"
                        min={0}
                        max={999}
                        aria-label={`Urutan kategori ${category.id}`}
                        value={style.order ?? ''}
                        onChange={(event) => setTagOrder(category.id, event.target.value)}
                      />
                    </td>
                    <td data-label="Sembunyikan">
                      <label className="pkg-toggle">
                        <input
                          type="checkbox"
                          checked={style.hidden === true}
                          onChange={(event) =>
                            updateTag(category.id, { hidden: event.target.checked })
                          }
                        />{' '}
                        Sembunyikan
                      </label>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </fieldset>

      <div className="settings-actions">
        <Button type="button" variant="ghost" onClick={() => setDraft(emptyCustomization())}>
          Kembalikan ke bawaan
        </Button>
        <Button type="submit" className="btn--gradient" loading={saving}>
          <IconSave size={15} />
          Simpan tampilan
        </Button>
      </div>
    </form>
  );
}