import { Link } from 'react-router-dom';
import { IconPlus, IconSessions } from '../icons';

interface NoBotUpsellProps {
  plan: string;
  quota: number;
  onCreate: () => void;
}

// Referensi pola Zireku: saat user belum punya bot, tampilkan halaman yang
// menjual nilai paket (bukan sekadar "belum ada bot") + CTA buat/upgrade.
const BENEFITS = [
  {
    title: 'Respon instan',
    text: 'Auto-reply dan command dijalankan langsung, tanpa antrean.',
  },
  {
    title: 'Dashboard + live log',
    text: 'Pantau konsol tiap bot, atur plugin, AI, dan tampilan dari browser.',
  },
  {
    title: 'Sesi aman & auto-reconnect',
    text: 'Kredensial terenkripsi; bot menyambung ulang sendiri kalau koneksi putus.',
  },
  {
    title: 'Pairing tanpa ribet',
    text: 'Tautkan nomor lewat QR atau kode pairing 8 digit dalam hitungan detik.',
  },
];

export default function NoBotUpsell({ plan, quota, onCreate }: NoBotUpsellProps) {
  const isPaid = plan === 'pro' || plan === 'enterprise';

  return (
    <section className="no-bot-upsell" aria-labelledby="no-bot-upsell-title">
      <div className="no-bot-upsell__hero">
        <span className="no-bot-upsell__icon" aria-hidden="true">
          <IconSessions size={40} />
        </span>
        <h2 id="no-bot-upsell-title" className="no-bot-upsell__title">
          Aktifkan bot WhatsApp pertamamu
        </h2>
        <p className="no-bot-upsell__text">
          Semua bot berjalan di server Rexify dengan dashboard penuh — kamu tinggal menautkan
          nomor WhatsApp.
        </p>
        <div className="no-bot-upsell__actions">
          <button type="button" className="btn btn--primary" onClick={onCreate}>
            <IconPlus size={16} />
            Buat bot
          </button>
          {!isPaid && (
            <Link to="/billing" className="btn btn--secondary">
              Lihat paket &amp; harga
            </Link>
          )}
        </div>
        {!isPaid && quota <= 1 && (
          <p className="no-bot-upsell__quota">
            Paketmu mencakup {quota} bot aktif.{' '}
            <Link to="/billing">Upgrade</Link> untuk menjalankan lebih banyak.
          </p>
        )}
        {isPaid && <p className="no-bot-upsell__quota">Paketmu mencakup {quota} bot aktif.</p>}
      </div>

      <div className="no-bot-upsell__grid">
        {BENEFITS.map((item) => (
          <div className="no-bot-upsell__item" key={item.title}>
            <p className="no-bot-upsell__item-title">{item.title}</p>
            <p className="no-bot-upsell__item-text">{item.text}</p>
          </div>
        ))}
      </div>
    </section>
  );
}
