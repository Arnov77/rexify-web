import { useEffect, useState, type ComponentType, type MouseEvent, type ReactNode } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import {
  IconCpu,
  IconDownload,
  IconGear,
  IconHeart,
  IconLink,
  IconPersonPlus,
  IconRobot,
  type IconProps,
} from '../components/icons';
import { useAuth } from '../lib/auth';
import { supportChannels } from '../lib/support';
import { withViewTransition } from '../lib/viewTransition';
import Logo from '../components/Logo';
import '../styles/landing.css';

const STEPS = [
  {
    num: '01',
    title: 'Buat akun',
    text: 'Buat akun gratis. Cukup email dan password.',
  },
  {
    num: '02',
    title: 'Hubungkan WhatsApp',
    text: 'Pindai kode QR atau gunakan kode pairing untuk menghubungkan nomor WhatsApp.',
  },
  {
    num: '03',
    title: 'Bot aktif',
    text: 'Atur balasan otomatis, command, dan fitur lain dari dashboard.',
  },
];

interface Feature {
  icon: ComponentType<IconProps>;
  tone: string;
  title: string;
  text: string;
}

const FEATURES: Feature[] = [
  {
    icon: IconRobot,
    tone: 'primary',
    title: 'Balas Otomatis',
    text: 'Balas pesan otomatis sesuai kata kunci yang kamu tentukan.',
  },
  {
    icon: IconCpu,
    tone: 'info',
    title: 'Chat AI',
    text: 'Bot menjawab pertanyaan dengan AI kapan saja.',
  },
  {
    icon: IconDownload,
    tone: 'success',
    title: 'Unduh Media',
    text: 'Unduh video atau audio dari tautan yang didukung.',
  },
  {
    icon: IconLink,
    tone: 'danger',
    title: 'Blokir Tautan',
    text: 'Hapus tautan di grup secara otomatis agar chat tetap rapi.',
  },
  {
    icon: IconPersonPlus,
    tone: 'warning',
    title: 'Pesan Sambutan',
    text: 'Sambut anggota baru di grup dengan pesan otomatis.',
  },
  {
    icon: IconGear,
    tone: 'primary',
    title: 'Mudah Diatur',
    text: 'Atur semua fitur lewat dashboard, tanpa menyentuh kode.',
  },
];

interface Plan {
  name: string;
  price: string;
  period: string;
  features: string[];
  cta: string;
  popular?: boolean;
}

const PLANS: Plan[] = [
  {
    name: 'Trial',
    price: 'Gratis',
    period: '7 hari',
    features: ['1 bot', 'Fitur inti, game & RPG', 'Masa aktif 7 hari'],
    cta: 'Mulai gratis',
  },
  {
    name: 'Pro',
    price: 'Rp 3.000',
    period: '/30 hari',
    features: ['2 bot', '3 plugin AI custom (Beta)', 'Semua fitur, termasuk AI & sewa bot', 'Masa aktif 30 hari'],
    cta: 'Pilih Pro',
    popular: true,
  },
  {
    name: 'Enterprise',
    price: 'Rp 8.000',
    period: '/30 hari',
    features: ['5 bot', '15 plugin AI custom (Beta)', 'Semua fitur, termasuk AI & sewa bot', 'Masa aktif 30 hari'],
    cta: 'Pilih Enterprise',
  },
];

const FAQS = [
  {
    q: 'Rexify itu apa?',
    a: 'Tempat menjalankan bot WhatsApp tanpa menyentuh kode atau menyewa server sendiri. Kamu hubungkan nomor, lalu atur balasan otomatis, chat AI, unduh media, blokir tautan, dan pesan sambutan dari satu dashboard.',
  },
  {
    q: 'Apakah Rexify resmi dari WhatsApp?',
    a: 'Bukan. Rexify pihak ketiga dan tidak berafiliasi dengan WhatsApp maupun Meta. Nomor terhubung lewat sesi perangkat tertaut, sama seperti saat memakai WhatsApp Web.',
  },
  {
    q: 'Bagaimana cara menghubungkan bot?',
    a: 'Buat akun, buat bot di dashboard, lalu masukkan nomor WhatsApp. Tautkan lewat kode QR atau kode pairing dari menu Perangkat tertaut. Bot langsung aktif setelah terhubung.',
  },
  {
    q: 'Apakah data saya aman?',
    a: 'Kredensial sesi WhatsApp disimpan di server dan hanya dipakai untuk menjalankan bot milikmu. Kamu bisa menghentikan bot dan menghapus kredensial kapan saja dari dashboard. Untuk memutus perangkat sepenuhnya, gunakan menu Perangkat tertaut di WhatsApp.',
  },
  {
    q: 'Apakah nomor saya bisa diblokir WhatsApp?',
    a: 'Risiko itu ada pada semua bot WhatsApp tidak resmi, terutama kalau dipakai spam atau blast ke banyak nomor asing. Pakai sewajarnya, dan sebaiknya mulai dengan nomor cadangan.',
  },
  {
    q: 'Apakah bot aktif 24 jam?',
    a: 'Ya, selama layanan berjalan normal. Bot berjalan di server kami, jadi tetap aktif walau ponselmu mati atau kehabisan baterai, asalkan nomor masih tertaut.',
  },
  {
    q: 'Berapa bot yang bisa saya hubungkan?',
    a: 'Mengikuti paket yang kamu ambil: Trial 1 bot, Pro 2 bot, Enterprise 5 bot. Butuh slot tambahan? Upgrade kapan saja lewat dashboard tanpa mengulang pengaturan bot.',
  },
];

// Fade-in saat elemen masuk viewport. Inline style, bukan class: React menulis ulang
// className elemen ber-class dinamis (faq-item), jadi class 'is-visible' akan hilang.
function revealElement(node: HTMLElement): void {
  node.style.opacity = '1';
  node.style.transform = 'translateY(0)';
}

function useRevealOnScroll() {
  useEffect(() => {
    const nodes = Array.from(document.querySelectorAll<HTMLElement>('[data-reveal]'));

    if (typeof IntersectionObserver === 'undefined') {
      nodes.forEach(revealElement);
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            revealElement(entry.target as HTMLElement);
            observer.unobserve(entry.target);
          }
        });
      },
      { threshold: 0.15, rootMargin: '0px 0px -60px 0px' },
    );

    nodes.forEach((node) => observer.observe(node));
    return () => observer.disconnect();
  }, []);
}

interface TransitionLinkProps {
  to: string;
  className?: string;
  children: ReactNode;
}

// Link yang memicu animasi transisi halaman sebelum navigasi.
function TransitionLink({ to, className, children }: TransitionLinkProps) {
  const navigate = useNavigate();

  function handleClick(event: MouseEvent<HTMLAnchorElement>) {
    // Biarkan perilaku default untuk klik tengah / modifier (buka tab baru).
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    ) {
      return;
    }

    event.preventDefault();
    withViewTransition(() => navigate(to));
  }

  return (
    <Link to={to} className={className} onClick={handleClick}>
      {children}
    </Link>
  );
}

export default function Landing() {
  const { user, loading } = useAuth();
  const [openFaq, setOpenFaq] = useState<number | null>(0);

  useRevealOnScroll();

  // Sudah login: jangan tampilkan landing, langsung ke dashboard.
  if (!loading && user) {
    return <Navigate to="/dashboard" replace />;
  }

  return (
    <div className="landing">
      <header className="landing-nav">
        <div className="landing-container landing-nav__inner">
          <Link className="landing-brand" to="/">
            <Logo className="landing-brand__logo" />
            Rexify
          </Link>

          <div className="landing-nav__actions">
            <TransitionLink className="landing-btn landing-btn--ghost" to="/login">
              Masuk
            </TransitionLink>
            <TransitionLink className="landing-btn landing-btn--primary" to="/register">
              Mulai gratis
            </TransitionLink>
          </div>
        </div>
      </header>

      <main>
        <section className="hero">
          <div className="landing-container hero__inner">
            <div className="hero__copy">
              <h1 className="hero__title">
                Buat bot WhatsApp sendiri. Tanpa coding, tanpa instalasi.
              </h1>
              <p className="hero__sub">
                Hubungkan nomor WhatsApp, atur fitur yang kamu butuhkan, dan bot langsung berjalan.
              </p>

              <div className="hero__cta">
                <TransitionLink className="landing-btn landing-btn--primary landing-btn--lg" to="/register">
                  Mulai gratis
                </TransitionLink>
              </div>
            </div>
          </div>
        </section>
        <section className="landing-section" id="cara-kerja">
          <div className="landing-container">
            <div className="landing-section__head" data-reveal>
              <span className="landing-eyebrow">Cara kerja</span>
              <h2 className="landing-section__title">Tiga langkah, bot langsung berjalan</h2>
              <p className="landing-section__sub">
                Tidak perlu memasang aplikasi. Semua dijalankan dari browser.
              </p>
            </div>

            <div className="steps">
              {STEPS.map((step) => (
                <div className="step" key={step.num} data-reveal>
                  <span className="step__num">{step.num}</span>
                  <h3 className="step__title">{step.title}</h3>
                  <p className="step__text">{step.text}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section className="landing-section" id="fitur">
          <div className="landing-container">
            <div className="landing-section__head" data-reveal>
              <span className="landing-eyebrow">Fitur</span>
              <h2 className="landing-section__title">Semua yang bot kamu butuhkan</h2>
              <p className="landing-section__sub">
                Aktifkan fitur yang kamu butuhkan langsung dari dashboard.
              </p>
            </div>

            <div className="features">
              {FEATURES.map(({ icon: Icon, tone, title, text }) => (
                <div className="feature" key={title} data-reveal>
                  <span className={`feature__icon feature__icon--${tone}`} aria-hidden="true">
                    <Icon size={22} />
                  </span>
                  <h3 className="feature__title">{title}</h3>
                  <p className="feature__text">{text}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section className="landing-section" id="harga">
          <div className="landing-container">
            <div className="landing-section__head" data-reveal>
              <span className="landing-eyebrow">Harga</span>
              <h2 className="landing-section__title">Mulai gratis, upgrade kalau butuh</h2>
              <p className="landing-section__sub">
                Trial membuka fitur inti, game, dan RPG selama 7 hari. AI dan fitur premium tersedia di paket Pro.
              </p>
            </div>

            <div className="pricing">
              {PLANS.map((plan) => (
                <div
                  key={plan.name}
                  className={plan.popular ? 'price-card price-card--popular' : 'price-card'}
                  data-reveal
                >
                  {plan.popular && <span className="price-card__badge">Paling populer</span>}
                  <h3 className="price-card__name">{plan.name}</h3>
                  <p className="price-card__price">
                    {plan.price} <span>{plan.period}</span>
                  </p>
                  <ul className="price-card__list">
                    {plan.features.map((feature) => (
                      <li key={feature}>{feature}</li>
                    ))}
                  </ul>
                  <div className="price-card__cta">
                    <TransitionLink
                      className="landing-btn landing-btn--primary landing-btn--block"
                      to="/register"
                    >
                      {plan.cta}
                    </TransitionLink>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section className="landing-section" id="faq">
          <div className="landing-container">
            <div className="landing-section__head" data-reveal>
              <span className="landing-eyebrow">FAQ</span>
              <h2 className="landing-section__title">Pertanyaan yang sering diajukan</h2>
              <p className="landing-section__sub">
                Belum menemukan jawabannya? Hubungi kami lewat dashboard setelah mendaftar.
              </p>
            </div>

            <div className="faq">
              {FAQS.map((item, index) => {
                const open = openFaq === index;
                return (
                  <div
                    className={open ? 'faq-item faq-item--open' : 'faq-item'}
                    key={item.q}
                    data-reveal
                  >
                    <button
                      type="button"
                      className="faq-item__question"
                      aria-expanded={open}
                      aria-controls={`faq-answer-${index}`}
                      onClick={() => setOpenFaq(open ? null : index)}
                    >
                      {item.q}
                      <span className="faq-item__icon" aria-hidden="true">
                        <svg
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth={2}
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        >
                          <path d="m6 9 6 6 6-6" />
                        </svg>
                      </span>
                    </button>
                    <div
                      className="faq-item__answer"
                      id={`faq-answer-${index}`}
                      aria-hidden={!open}
                    >
                      <div className="faq-item__answer-inner">
                        <p>{item.a}</p>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </section>
      </main>

      <section className="cta-band">
        <div className="landing-container cta-band__inner" data-reveal>
          <div>
            <h2 className="cta-band__title">Siap punya bot WhatsApp sendiri?</h2>
            <p className="cta-band__sub">Coba gratis 7 hari</p>
          </div>
          <TransitionLink className="landing-btn landing-btn--primary landing-btn--lg" to="/register">
            Mulai gratis
          </TransitionLink>
        </div>
      </section>

      <footer className="landing-footer">
        <div className="landing-container landing-footer__inner">
          <div className="landing-footer__left">
            <Logo size={24} className="landing-footer__logo" />
            <span>© 2026 Rexify</span>
          </div>
          <nav className="landing-footer__links" aria-label="Tautan layanan dan bantuan">
            <Link to="/terms">Syarat dan Ketentuan</Link>
            <Link to="/privacy">Kebijakan Privasi</Link>
            {supportChannels().map((channel) => {
              const external = channel.href.startsWith('http');
              return (
                <a
                  key={channel.id}
                  href={channel.href}
                  title={channel.hint}
                  aria-label={channel.hint}
                  target={external ? '_blank' : undefined}
                  rel={external ? 'noreferrer noopener' : undefined}
                >
                  {channel.label}
                </a>
              );
            })}
          </nav>
          <span>
            Dibuat dengan <IconHeart size={14} className="landing-footer__heart" /> oleh Tim Rexify
          </span>
        </div>
      </footer>
    </div>
  );
}

