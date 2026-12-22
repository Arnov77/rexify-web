import { Link, Navigate, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '../lib/auth';
import Button from './ui/Button';
import LogoLoader from './ui/LogoLoader';
import '../styles/auth.css';

export default function ProtectedRoute() {
  const { user, loading, accessExpired, logout } = useAuth();
  const location = useLocation();

  if (loading) {
    return (
      <div className="route-loading">
        <LogoLoader size={64} />
      </div>
    );
  }

  if (accessExpired) {
    // Halaman billing tetap terbuka: user expired harus bisa memperpanjang sendiri.
    const onBilling = location.pathname.startsWith('/billing');
    if (onBilling) return <Outlet />;

    return (
      <div className="route-loading">
        <h1 className="auth-title">Masa aktif habis</h1>
        <p>Trial atau paket kamu sudah berakhir. Perpanjang lewat halaman paket.</p>
        <div style={{ display: 'flex', gap: 12, justifyContent: 'center' }}>
          <Link to="/billing" className="btn btn--primary btn--md">
            Perpanjang paket
          </Link>
          <Button variant="secondary" onClick={logout}>
            Keluar
          </Button>
        </div>
      </div>
    );
  }

  if (!user) {
    return <Navigate to="/" replace />;
  }

  // Akun baru wajib verifikasi OTP dulu sebelum masuk dashboard/session.
  if (user.email_verified === false) {
    return <Navigate to="/verify-email" replace />;
  }

  return <Outlet />;
}
