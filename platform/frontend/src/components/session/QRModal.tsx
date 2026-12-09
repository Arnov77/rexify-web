import { useEffect, useRef, useState } from 'react';
import Button from '../ui/Button';
import { IconClose } from '../icons';
import { getToken } from '../../lib/api';
import { overlayClose, useDialogTrap } from '../../lib/useDialogTrap';
import '../../styles/dialog.css';
import '../../styles/modal-qr.css';

type QRStatus = 'waiting' | 'qr' | 'connected' | 'error';

type ConnectMode = 'qr' | 'pairing';

const QR_STEPS = [
  'Buka WhatsApp di ponselmu',
  'Ketuk ⋮ (tiga titik) → Perangkat tertaut',
  'Ketuk “Tautkan perangkat”',
  'Arahkan kamera ke kode QR di bawah',
];

const PAIRING_STEPS = [
  'Buka WhatsApp di ponselmu',
  'Ketuk ⋮ (tiga titik) → Perangkat tertaut',
  'Ketuk “Tautkan dengan nomor telepon”',
  'Masukkan 8 digit kode di bawah',
];

// Bot butuh waktu untuk spawn + menulis qr.txt, jadi error socket di awal ditahan dulu.
const GRACE_MS = 8_000;
// Kalau sampai 60 detik tidak ada QR, hentikan penantian dengan pesan jelas.
const WAIT_TIMEOUT_MS = 60_000;

interface QRModalProps {
  sessionId: string;
  sessionLabel: string;
  connectMode: ConnectMode;
  onClose: () => void;
  onConnected: () => void;
}

interface IncomingMessage {
  type: 'qr' | 'pairing' | 'pairing_stale' | 'connected' | 'error';
  data?: string;
  message?: string;
}

export default function QRModal({
  sessionId,
  sessionLabel,
  connectMode,
  onClose,
  onConnected,
}: QRModalProps) {
  const [status, setStatus] = useState<QRStatus>('waiting');
  const [qr, setQr] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Tampilan awal mengikuti mode yang dipilih user saat membuat session; tombol di bawah
  // modal bisa menukarnya tanpa reconnect WebSocket.
  const [mode, setMode] = useState<ConnectMode>(connectMode);
  const [pairingCode, setPairingCode] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Handler socket membaca status terkini lewat ref, bukan state yang ter-capture saat mount.
  const statusRef = useRef<QRStatus>('waiting');
  const openedAt = useRef(Date.now());
  // Fokus awal ke judul dialog (bukan tombol Batal), supaya urutan baca screen reader
  // mulai dari instruksi. Judul diberi tabIndex={-1} agar bisa menerima fokus.
  const titleRef = useRef<HTMLHeadingElement>(null);
  const dialogRef = useDialogTrap<HTMLDivElement>(onClose, { initialFocus: titleRef });

  useEffect(() => {
    statusRef.current = status;
  }, [status]);

  useEffect(() => {
    return () => {
      if (copyTimer.current) clearTimeout(copyTimer.current);
    };
  }, []);

  async function handleCopy() {
    if (!pairingCode) return;
    try {
      await navigator.clipboard.writeText(pairingCode);
      setCopied(true);
      if (copyTimer.current) clearTimeout(copyTimer.current);
      copyTimer.current = setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  }

  useEffect(() => {
    const token = getToken();
    if (!token) {
      setStatus('error');
      setError('Sesi login tidak ditemukan. Masuk ulang untuk melanjutkan.');
      return;
    }

    let closedByUs = false;

    const protocol = window.location.protocol === 'https:' ? 'wss' : 'ws';
    // Token dikirim sebagai subprotocol header upgrade (bearer.<jwt>), bukan query
    // string, supaya tidak nyangkut di log proxy/server.
    const socket = new WebSocket(
      `${protocol}://${window.location.host}/api/ws/qr/${sessionId}`,
      [`bearer.${token}`],
    );

    function fail(message: string) {
      setStatus('error');
      setError(message);
    }

    // Bot butuh beberapa detik untuk spawn dan menulis qr.txt, jadi error di awal ditahan
    // sampai grace lewat selama status masih waiting.
    function failUnlessWaitingYoung(message: string) {
      // Socket memang ditutup server setelah pairing sukses; itu bukan error.
      if (statusRef.current === 'connected') return;
      if (statusRef.current !== 'waiting') {
        fail(message);
        return;
      }
      if (Date.now() - openedAt.current >= GRACE_MS) fail(message);
    }

    socket.onmessage = (event) => {
      let payload: IncomingMessage;
      try {
        payload = JSON.parse(String(event.data)) as IncomingMessage;
      } catch {
        setStatus('error');
        setError('Kode QR tidak terbaca');
        return;
      }

      if (payload.type === 'qr' && payload.data) {
        setQr(payload.data);
        setStatus('qr');
        return;
      }

      if (payload.type === 'pairing' && payload.data) {
        setPairingCode(payload.data);
        setMode('pairing');
        return;
      }

      // Kode lama sudah tidak berlaku (socket pembuatnya putus). Jangan biarkan user
      // memasukkan kode mati — kosongkan dan tunggu kode baru dari server.
      if (payload.type === 'pairing_stale') {
        setPairingCode(null);
        setStatus('waiting');
        return;
      }

      if (payload.type === 'connected') {
        setStatus('connected');
        onConnected();
        return;
      }

      if (payload.type === 'error') {
        setStatus('error');
        setError(payload.message ?? 'Gagal menyiapkan QR');
      }
    };

    socket.onerror = () => {
      if (closedByUs) return;
      failUnlessWaitingYoung('Koneksi ke server terputus. Tutup jendela ini lalu klik Jalankan lagi.');
    };

    socket.onclose = () => {
      if (closedByUs) return;
      failUnlessWaitingYoung('Koneksi ke server terputus. Tutup jendela ini lalu klik Jalankan lagi.');
    };

    // Batas atas: kalau sampai 60 detik bot tidak pernah mengirim QR, jangan biarkan user menunggu.
    const waitTimeout = setTimeout(() => {
      if (statusRef.current === 'waiting') {
        fail('Bot membutuhkan waktu terlalu lama. Tutup jendela ini lalu klik Jalankan lagi.');
      }
    }, WAIT_TIMEOUT_MS);

    return () => {
      closedByUs = true;
      clearTimeout(waitTimeout);
      socket.close();
    };
  }, [sessionId, onConnected]);

  useEffect(() => {
    function handleKey(event: KeyboardEvent) {
      if (event.key === 'Escape') onClose();
    }

    document.addEventListener('keydown', handleKey);
    return () => document.removeEventListener('keydown', handleKey);
  }, [onClose]);

  return (
    <div
      className="dialog-overlay"
      role="presentation"
      onClick={(event) => overlayClose(event, onClose)}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="dialog qr-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="qr-modal-title"
      >
        <button
          type="button"
          className="qr-modal__cancel"
          onClick={onClose}
          aria-label="Batalkan"
        >
          Batal
        </button>

        <h2 ref={titleRef} tabIndex={-1} className="qr-modal__title" id="qr-modal-title">
          Hubungkan WhatsApp
        </h2>
        <p className="qr-modal__hint">Ikuti langkah berikut untuk menghubungkan WhatsApp ke {sessionLabel}.</p>

        <ol className="qr-steps">
          {(mode === 'pairing' ? PAIRING_STEPS : QR_STEPS).map((step) => (
            <li className="qr-steps__item" key={step}>
              {step}
            </li>
          ))}
        </ol>

        {mode === 'pairing' ? (
          <div className="pairing-code">
            <p className="pairing-code__value mono">{pairingCode ?? '········'}</p>
            {/* Feedback salin dibacakan screen reader, bukan perubahan tombol diam-diam. */}
            <span className="sr-only" role="status" aria-live="polite">
              {copied ? 'Kode tersalin' : ''}
            </span>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void handleCopy()}
              disabled={!pairingCode}
            >
              {copied ? 'Tersalin' : 'Salin kode'}
            </Button>
          </div>
        ) : (
          <div className="qr-box">
            {status === 'qr' && qr ? (
              <img src={qr} alt={`Kode QR WhatsApp untuk ${sessionLabel}`} width={176} height={176} />
            ) : status === 'connected' ? (
              <p className="qr-box__state">Terhubung</p>
            ) : status === 'error' ? (
              <p className="qr-box__state qr-box__state--error">
                <IconClose size={28} />
              </p>
            ) : (
              <span className="qr-skeleton" aria-hidden="true" />
            )}
          </div>
        )}

        {status === 'connected' ? (
          <p className="qr-modal__status" role="status">
            WhatsApp terhubung
          </p>
        ) : status === 'error' ? (
          <p className="qr-modal__error" role="alert">
            {error}
          </p>
        ) : mode === 'pairing' ? (
          // Pairing memakai kode, bukan QR: jangan bilang "menunggu scan".
          <p className="qr-modal__status" role="status">
            {pairingCode ? (
              <>
                <span className="qr-modal__pulse" aria-hidden="true" />
                Masukkan kode di atas di WhatsApp
              </>
            ) : (
              'Menyiapkan kode pairing…'
            )}
          </p>
        ) : status === 'qr' ? (
          <p className="qr-modal__status" role="status">
            <span className="qr-modal__pulse" aria-hidden="true" />
            Menunggu kode QR dipindai…
          </p>
        ) : (
          <p className="qr-modal__status" role="status">
            Menyiapkan bot…
          </p>
        )}

        <div className="qr-modal__actions">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setMode(mode === 'pairing' ? 'qr' : 'pairing')}
          >
            {mode === 'pairing' ? 'Gunakan kode QR' : 'Gunakan kode pairing'}
          </Button>
        </div>
      </div>
    </div>
  );
}