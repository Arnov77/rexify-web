import { useState, type FormEvent } from 'react';
import { IconSave, IconSend, IconSparkles } from '../icons';
import Button from '../ui/Button';
import { useToast } from '../ui/Toast';
import { ApiError } from '../../lib/api';
import { updateConfig } from '../../lib/sessions';
import {
  AI_PRESET_CUSTOM,
  DEFENSE_PRESETS,
  PERSONA_PRESETS,
  TONE_PRESETS,
  matchPreset,
  type AiPresetOption,
} from '../../lib/aiPresets';
import type { AiSettings, BotConfig } from '../../lib/types';

interface AiSettingsEditorProps {
  sessionId: string;
  config: BotConfig;
  onChange: (config: BotConfig) => void;
}

interface SimMessage {
  role: 'user' | 'bot';
  text: string;
}

interface PresetCardGroupProps {
  id: string;
  label: string;
  value: string;
  rows: number;
  presets: AiPresetOption[];
  variant?: 'cards' | 'pills';
  onChange: (value: string) => void;
}

function PresetCardGroup({
  id,
  label,
  value,
  rows,
  presets,
  variant = 'cards',
  onChange,
}: PresetCardGroupProps) {
  const activePreset = matchPreset(value, presets);

  return (
    <div className="field">
      <div className="ai-field__head">
        <label className="field__label" htmlFor={id}>
          {label}
        </label>
        {activePreset === AI_PRESET_CUSTOM && (
          <span className="ai-custom-badge">Custom</span>
        )}
      </div>

      <div
        className={variant === 'pills' ? 'ai-preset-pills' : 'ai-preset-cards'}
        role="group"
        aria-label={`Preset ${label}`}
      >
        {presets.map((option) => {
          const isActive = activePreset === option.id;
          return (
            <button
              key={option.id}
              type="button"
              className={
                isActive
                  ? `ai-preset-btn ai-preset-btn--${variant} ai-preset-btn--active`
                  : `ai-preset-btn ai-preset-btn--${variant}`
              }
              aria-pressed={isActive}
              onClick={() => onChange(option.text)}
            >
              {option.label}
            </button>
          );
        })}
      </div>

      <textarea
        id={id}
        className="textarea"
        rows={rows}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    </div>
  );
}

function buildSimulatedReply(name: string, toneId: string, prompt: string): string {
  const botName = name.trim() || 'Rex';
  if (toneId === 'formal') {
    return `Terima kasih atas pertanyaan Anda mengenai "${prompt}". Saya ${botName} siap membantu menjelaskan secara terstruktur.`;
  }
  if (toneId === 'sarkas') {
    return `Oh wow, "${prompt}"? Brilian banget pertanyaannya. Untung ${botName} lagi baik hati buat jawab.`;
  }
  if (toneId === 'tsundere') {
    return `B-bukan berarti aku peduli ya, tapi soal "${prompt}" itu sebenernya gampang kok.`;
  }
  if (toneId === 'ramah') {
    return `Halo! Senang bisa bantu soal "${prompt}" 😊 Ada detail lain yang mau kamu ceritakan ke ${botName}?`;
  }
  return `Sip, noted bro! Soal "${prompt}", menurut ${botName} langsung sikat aja biar nggak kelamaan mikir.`;
}

export default function AiSettingsEditor({ sessionId, config, onChange }: AiSettingsEditorProps) {
  const { showToast } = useToast();
  const [draft, setDraft] = useState<AiSettings>(config.aiSettings);
  const [saving, setSaving] = useState(false);

  const [simInput, setSimInput] = useState('');
  const [simMessages, setSimMessages] = useState<SimMessage[]>([
    { role: 'user', text: 'woi, rekomendasiin makanan malem dong' },
    {
      role: 'bot',
      text: 'Gas, kalo malem paling enak nasi goreng atau bebek goreng sih. Lagi pengen pedes apa yang gurih nih?',
    },
  ]);

  function update<K extends keyof AiSettings>(key: K, value: AiSettings[K]) {
    setDraft((prev) => ({ ...prev, [key]: value }));
  }

  async function handleSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!draft.name.trim()) {
      showToast('Nama karakter wajib diisi.', 'error');
      return;
    }

    setSaving(true);
    try {
      const updated = await updateConfig(sessionId, { aiSettings: draft });
      onChange(updated);
      showToast('Pengaturan AI disimpan', 'success');
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : 'Gagal menyimpan pengaturan AI. Coba lagi.', 'error');
    } finally {
      setSaving(false);
    }
  }

  function handleSimulate() {
    const trimmed = simInput.trim();
    if (!trimmed) return;
    const toneId = matchPreset(draft.tone, TONE_PRESETS);
    setSimMessages((prev) => [
      ...prev,
      { role: 'user', text: trimmed },
      { role: 'bot', text: buildSimulatedReply(draft.name, toneId, trimmed) },
    ]);
    setSimInput('');
  }

  const hasOverride = draft.system_prompt.trim().length > 0;
  const activePersonaLabel =
    PERSONA_PRESETS.find((p) => p.id === matchPreset(draft.persona, PERSONA_PRESETS))?.label ??
    'Custom';
  const activeToneLabel =
    TONE_PRESETS.find((t) => t.id === matchPreset(draft.tone, TONE_PRESETS))?.label ?? 'Custom';

  return (
    <div className="ai-editor-layout">
      <form className="settings-form ai-editor-main" onSubmit={handleSave} noValidate>
        <p className="notice notice--info notice--with-icon">
          <span className="notice__icon" aria-hidden="true">
            ℹ
          </span>
          <span>Perubahan langsung dipakai bot tanpa restart.</span>
        </p>

        <fieldset className="settings-group">
          <legend className="settings-group__title">Karakter</legend>

          <div className="field">
            <label className="field__label" htmlFor="ai-name">
              Nama karakter
            </label>
            <input
              id="ai-name"
              className="input"
              type="text"
              maxLength={60}
              value={draft.name}
              placeholder="Contoh: Heru, Alex, Budi"
              onChange={(event) => update('name', event.target.value)}
            />
            <p className="field__hint">
              Variabel <span className="mono">{'{name}'}</span> di preset persona memakai nama ini.
            </p>
          </div>

          <PresetCardGroup
            id="ai-persona"
            label="Persona & peran"
            value={draft.persona}
            rows={3}
            presets={PERSONA_PRESETS}
            variant="cards"
            onChange={(value) => update('persona', value)}
          />

          <PresetCardGroup
            id="ai-tone"
            label="Nada & gaya bicara"
            value={draft.tone}
            rows={3}
            presets={TONE_PRESETS}
            variant="pills"
            onChange={(value) => update('tone', value)}
          />

          <PresetCardGroup
            id="ai-defense"
            label="Aturan proteksi identitas"
            value={draft.defense_rules}
            rows={3}
            presets={DEFENSE_PRESETS}
            variant="pills"
            onChange={(value) => update('defense_rules', value)}
          />
        </fieldset>

        <fieldset className="settings-group">
          <legend className="settings-group__title">Tambahan</legend>
          <div className="field">
            <label className="field__label" htmlFor="ai-custom-instructions">
              Instruksi tambahan
            </label>
            <textarea
              id="ai-custom-instructions"
              className="textarea"
              rows={3}
              value={draft.custom_instructions}
              placeholder="Contoh: Selalu akhiri kalimat dengan emoji kucing, atau jangan pernah membahas topik bola."
              onChange={(event) => update('custom_instructions', event.target.value)}
            />
            <p className="field__hint">Opsional.</p>
          </div>
        </fieldset>

        <details className="ai-advanced">
          <summary className="ai-advanced__summary">
            <span>Pengaturan lanjutan</span>
            <span className="caption">
              {hasOverride ? 'Prompt kustom aktif' : 'Pakai prompt kustom'}
            </span>
          </summary>
          <div className="field ai-advanced__body">
            <label className="field__label" htmlFor="ai-system-prompt">
              Prompt sistem
            </label>
            <textarea
              id="ai-system-prompt"
              className="textarea"
              rows={6}
              value={draft.system_prompt}
              placeholder="Kosongkan untuk memakai pengaturan di atas."
              onChange={(event) => update('system_prompt', event.target.value)}
            />
            <p className="field__hint">
              Kalau diisi, pengaturan di atas diabaikan dan prompt ini dipakai sepenuhnya.
            </p>
          </div>
        </details>

        <div className="settings-actions">
          <Button type="submit" className="btn--gradient" loading={saving}>
            <IconSave size={15} />
            Simpan pengaturan AI
          </Button>
        </div>
      </form>

      <aside className="ai-sim" aria-label="Simulasi gaya balasan AI">
        <header className="ai-sim__header">
          <span className="ai-sim__avatar" aria-hidden="true">
            <IconSparkles size={15} />
          </span>
          <div className="ai-sim__meta">
            <p className="ai-sim__title">Simulasi · {draft.name.trim() || 'Bot'}</p>
            <p className="ai-sim__subtitle">
              {activePersonaLabel} · {activeToneLabel}
            </p>
          </div>
        </header>

        <div className="ai-sim__messages">
          {simMessages.map((msg, index) => (
            <div
              key={index}
              className={
                msg.role === 'user'
                  ? 'ai-sim__row ai-sim__row--user'
                  : 'ai-sim__row ai-sim__row--bot'
              }
            >
              <span
                className={
                  msg.role === 'user'
                    ? 'ai-sim__bubble ai-sim__bubble--user'
                    : 'ai-sim__bubble ai-sim__bubble--bot'
                }
              >
                {msg.text}
              </span>
            </div>
          ))}
        </div>

        <div className="ai-sim__composer">
          <input
            type="text"
            className="input ai-sim__input"
            placeholder="Tes gaya balasan AI…"
            value={simInput}
            onChange={(event) => setSimInput(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                handleSimulate();
              }
            }}
          />
          <Button type="button" size="sm" onClick={handleSimulate}>
            <IconSend size={14} />
            Kirim
          </Button>
        </div>
        <p className="ai-sim__note">
          Pratinjau lokal untuk mengecek gaya bahasa; tidak memanggil kuota AI server.
        </p>
      </aside>
    </div>
  );
}
