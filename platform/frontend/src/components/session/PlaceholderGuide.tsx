// Panduan variabel: satu tombol di atas editor Tampilan, membuka modal berisi
// daftar lengkap placeholder (token, arti, contoh, tempat dipakai) + tombol salin.
import { useEffect, useRef, useState } from 'react';

export interface PlaceholderOption {
  token: string;
  label: string;
  description: string;
}

export interface PlaceholderGroup {
  title: string;
  note?: string;
  options: PlaceholderOption[];
}

interface PlaceholderGuideProps {
  groups: PlaceholderGroup[];
  // Kalau diisi, tiap token bisa disalin lewat tombol (clipboard).
  onCopy?: (token: string) => void;
}

// Modal panduan: buka lewat satu tombol, tutup dengan Escape/klik backdrop.
export default function PlaceholderGuide({ groups, onCopy }: PlaceholderGuideProps) {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);
  const closeRef = useRef<HTMLButtonElement | null>(null);
  const dialogRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') setOpen(false);
    }
    document.addEventListener('keydown', onKeyDown);
    // Simpan posisi scroll halaman supaya tidak melompat saat modal dibuka.
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    requestAnimationFrame(() => closeRef.current?.focus());
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = prevOverflow;
    };
  }, [open]);

  async function copy(token: string) {
    try {
      await navigator.clipboard.writeText(token);
      setCopied(token);
      window.setTimeout(() => setCopied((v) => (v === token ? null : v)), 1500);
      onCopy?.(token);
    } catch {
      // clipboard diblokir browser: biarkan user memilih teks manual
    }
  }

  return (
    <>
      <button type="button" className="var-guide__trigger" onClick={() => setOpen(true)}>
        <span aria-hidden="true">📖</span> Panduan variabel
      </button>

      {open && (
        <div
          className="var-guide__overlay"
          role="presentation"
          onClick={(event) => {
            if (event.target === event.currentTarget) setOpen(false);
          }}
        >
          <div
            className="var-guide__modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="var-guide-title"
            ref={dialogRef}
          >
            <header className="var-guide__head">
              <h2 id="var-guide-title" className="var-guide__title">
                Panduan variabel
              </h2>
              <button
                type="button"
                className="var-guide__close"
                onClick={() => setOpen(false)}
                ref={closeRef}
                aria-label="Tutup panduan"
              >
                ✕
              </button>
            </header>

            <p className="var-guide__intro">
              Tulis variabel ini di teks di bawah. Bot menggantinya otomatis saat mengirim pesan.
              Klik token untuk menyalin.
            </p>

            <div className="var-guide__body">
              {groups.map((group) => (
                <section key={group.title} className="var-guide__group">
                  <h3 className="var-guide__group-title">{group.title}</h3>
                  {group.note && <p className="var-guide__note">{group.note}</p>}
                  <ul className="var-guide__list">
                    {group.options.map((option) => (
                      <li key={`${group.title}-${option.token}`} className="var-guide__row">
                        <button
                          type="button"
                          className="var-guide__token"
                          onClick={() => void copy(option.token)}
                          title="Salin variabel"
                        >
                          {option.token}
                          {copied === option.token && <span className="var-guide__copied">✓</span>}
                        </button>
                        <div className="var-guide__text">
                          <span className="var-guide__label">{option.label}</span>
                          <span className="var-guide__desc">{option.description}</span>
                        </div>
                      </li>
                    ))}
                  </ul>
                </section>
              ))}
            </div>

            <footer className="var-guide__foot">
              <span className="var-guide__hint">
                Variabel yang tidak dikenal akan tampil apa adanya — periksa kembali sebelum simpan.
              </span>
              <button type="button" className="btn btn--primary" onClick={() => setOpen(false)}>
                Mengerti
              </button>
            </footer>
          </div>
        </div>
      )}
    </>
  );
}
