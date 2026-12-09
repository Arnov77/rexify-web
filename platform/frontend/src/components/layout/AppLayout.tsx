import { useEffect, useState, type ReactNode } from 'react';
import { useTheme } from '../../lib/useTheme';
import BottomNav from './BottomNav';
import Sidebar, { type ActiveSessionInfo } from './Sidebar';
import Topbar from './Topbar';
import '../../styles/layout.css';

interface AppLayoutProps {
  title: string;
  userEmail: string;
  plan: string;
  trialEndsAt: string | null;
  // Admin platform: Sidebar menampilkan pintasan ke /admin.
  isAdmin?: boolean;
  onLogout: () => void;
  activeSession?: ActiveSessionInfo;
  // List bot untuk sidebar (hanya dipakai di Dashboard).
  sessions?: Array<{ id: string; label: string | null; status: string }>;
  children: ReactNode;
}

// Satu state dipakai dua peran: collapse sidebar di desktop, buka/tutup drawer di mobile.
// Di mobile default collapsed (tersembunyi) supaya konten tidak tertutup overlay saat load.
function initialCollapsed(): boolean {
  if (typeof window === 'undefined') return false;
  return !window.matchMedia('(min-width: 768px)').matches;
}

export default function AppLayout({
  title,
  userEmail,
  plan,
  trialEndsAt,
  isAdmin,
  onLogout,
  activeSession,
  sessions,
  children,
}: AppLayoutProps) {
  const [collapsed, setCollapsed] = useState(initialCollapsed);
  const { theme, toggleTheme } = useTheme();

  const toggleSidebar = () => setCollapsed((value) => !value);

  // Drawer mobile: Escape nutup drawer (desktop collapsed default, jadi aman).
  useEffect(() => {
    if (collapsed) return;
    if (!window.matchMedia('(max-width: 767px)').matches) return;

    function handleKey(event: KeyboardEvent) {
      if (event.key === 'Escape') setCollapsed(true);
    }
    document.addEventListener('keydown', handleKey);
    return () => document.removeEventListener('keydown', handleKey);
  }, [collapsed]);

  // Di mobile sidebar berperan sebagai drawer: setiap navigasi menutupnya kembali.
  const closeOnMobile = () => {
    if (window.matchMedia('(max-width: 767px)').matches) setCollapsed(true);
  };

  return (
    <div className={collapsed ? 'app-shell app-shell--collapsed' : 'app-shell'}>
      {/* Skip link: keyboard user lompat langsung ke konten, gak usah lewati seluruh sidebar. */}
      <a href="#main-content" className="skip-link">
        Langsung ke konten
      </a>

      {!collapsed && (
        <button
          type="button"
          className="sidebar-backdrop"
          onClick={() => setCollapsed(true)}
          aria-label="Tutup menu navigasi"
        />
      )}

      <Sidebar
        collapsed={collapsed}
        theme={theme}
        userEmail={userEmail}
        plan={plan}
        trialEndsAt={trialEndsAt}
        isAdmin={isAdmin}
        activeSession={activeSession}
        sessions={sessions}
        onToggleCollapse={toggleSidebar}
        onToggleTheme={toggleTheme}
        onLogout={onLogout}
        onNavigate={closeOnMobile}
      />

      <div
        className="app-main"
        // Drawer mobile terbuka: konten belakang tak bisa difokus/dibaca screen reader.
        {...(!collapsed && typeof document !== 'undefined' && window.matchMedia('(max-width: 767px)').matches
          ? { inert: true }
          : {})}
      >
        <Topbar
          title={title}
          userEmail={userEmail}
          plan={plan}
          trialEndsAt={trialEndsAt}
          onMenuToggle={toggleSidebar}
        />
        <main className="content" id="main-content">{children}</main>
      </div>

      <BottomNav theme={theme} onToggleTheme={toggleTheme} onLogout={onLogout} />
    </div>
  );
}
