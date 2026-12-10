import { useEffect, useRef, useState, type FormEvent } from 'react';
import Button from '../ui/Button';
import Input from '../ui/Input';
import { IconClose } from '../icons';
import { ApiError } from '../../lib/api';
import { overlayClose, useDialogTrap } from '../../lib/useDialogTrap';
import { createSession } from '../../lib/sessions';
import type { ConnectMode } from '../../lib/types';
import '../../styles/dialog.css';
import '../../styles/dashboard.css';

interface AddSessionModalProps {
  onClose: () => void;
  onCreated: () => void | Promise<void>;
}

const MODES: { value: ConnectMode; label: string; hint: string }[] = [
  { value: 'qr', label: 'Kode QR', hint: 'Pindai dengan kamera WhatsApp' },
  { value: 'pairing', label: 'Kode pairing', hint: 'Masukkan 8 digit kode dari WhatsApp' },
];

export default function AddSessionModal({ onClose, onCreated }: AddSessionModalProps) {
  const [label, setLabel] = useState('');
  const [phone, setPhone] = useState('');
  const [mode, setMode] = useState<ConnectMode>('qr');
  const [phoneError, setPhoneError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const phoneRef = useRef<HTMLInputElement>(null);
  const dialogRef = useDialogTrap<HTMLFormElement>(onClose);

  useEffect(() => {
    function handleKey(event: KeyboardEvent) {
      if (event.key === 'Escape') onClose();
    }

    document.addEventListener('keydown', handleKey);
    return () => document.removeEventListener('keydown', handleKey);
  }, [onClose]);

  function handlePhoneChange(value: string) {
    // Terima format apa pun (+62-812-3456-7890, spasi, tanda hubung) tapi
    // simpan hanya digitnya; angka 0 depan otomatis jadi 62 di backend.
    setPhone(value.replace(/\D/g, ''));
    if (phoneError) setPhoneError(null);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError(null);

    const digits = phone.replace(/\D/g, '');
    if (digits.length < 10) {
      setPhoneError('Nomor minimal 10 digit angka');
      // Fokus ke field bermasalah supaya user langsung tahu mana yang harus dibetulkan.
      phoneRef.current?.focus();
      return;
    }

    setSubmitting(true);
    try {
      const trimmed = label.trim();
      await createSession({
        label: trimmed.length > 0 ? trimmed : null,
        phoneNumber: digits,
        connectMode: mode,
      });
      await onCreated();
      onClose();
    } catch (err) {
      setFormError(err instanceof ApiError ? err.message : 'Gagal membuat bot. Coba lagi.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      className="dialog-overlay"
      role="presentation"
      onClick={(event) => overlayClose(event, onClose)}
    >
      <form
        ref={dialogRef}
        tabIndex={-1}
        className="dialog add-session"
        role="dialog"
        aria-modal="true"
        aria-labelledby="add-session-title"
        onSubmit={handleSubmit}
        noValidate
      >
        <div className="dialog__header">
          <h2 className="dialog__title" id="add-session-title">
            Tambah bot
          </h2>
          <button
            type="button"
            className="dialog__close"
            onClick={onClose}
            aria-label="Tutup"
          >
            <IconClose size={16} />
          </button>
        </div>

        <Input
          label="Nama bot (opsional)"
          placeholder="Contoh: Bot Utama"
          value={label}
          onChange={(event) => setLabel(event.target.value)}
          autoComplete="off"
          maxLength={60}
        />

        <Input
          ref={phoneRef}
          label="Nomor WhatsApp"
          placeholder="+62 812-3456-7890"
          hint="Bebas format: +62, 0, atau 8 di depan — otomatis dirapikan"
          error={phoneError ?? undefined}
          value={phone}
          onChange={(event) => handlePhoneChange(event.target.value)}
          inputMode="tel"
          autoComplete="tel"
          spellCheck={false}
          maxLength={24}
          required
        />

        <fieldset className="radio-group">
          <legend className="radio-group__legend">Cara menghubungkan</legend>
          {MODES.map((item) => (
            <label className="radio" key={item.value}>
              <input
                type="radio"
                name="connect_mode"
                className="radio__input"
                value={item.value}
                checked={mode === item.value}
                onChange={() => setMode(item.value)}
              />
              <span className="radio__text">
                <span className="radio__label">{item.label}</span>
                <span className="radio__hint">{item.hint}</span>
              </span>
            </label>
          ))}
        </fieldset>

        {formError && (
          <p className="notice notice--error" role="alert">
            {formError}
          </p>
        )}

        <div className="dialog__actions">
          <Button type="button" variant="ghost" onClick={onClose}>
            Batal
          </Button>
          <Button type="submit" loading={submitting}>
            Buat bot
          </Button>
        </div>
      </form>
    </div>
  );
}
