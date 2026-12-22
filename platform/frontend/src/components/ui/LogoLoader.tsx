import loaderWebm from '../../assets/loader-rexify.webm';
import '../../styles/loader.css';

interface LogoLoaderProps {
  /** Ukuran sisi animasi dalam px. */
  size?: number;
  /** true = mengisi seluruh area induk dan memusatkan logo. */
  full?: boolean;
}

// Loader animasi logo Rexify: kilau menyapu huruf R.
// WebM VP9 dengan alpha (ALPHA_MODE=1) — sengaja TANPA fallback MP4 karena
// H.264 tidak mendukung alpha; kalau MP4 dipakai, latarnya jadi kotak hitam
// dan merusak mode terang. Browser tanpa VP9-alpha menampilkan label teks
// lewat .logo-loader::after (lihat loader.css).
export default function LogoLoader({ size = 96, full = false }: LogoLoaderProps) {
  return (
    <div className={`logo-loader${full ? ' logo-loader--full' : ''}`} role="status" aria-label="Memuat">
      <video
        className="logo-loader__video"
        style={{ width: size, height: size }}
        autoPlay
        loop
        muted
        playsInline
        preload="auto"
        aria-hidden="true"
      >
        <source src={loaderWebm} type="video/webm; codecs=vp9" />
      </video>
    </div>
  );
}
