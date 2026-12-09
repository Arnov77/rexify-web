import { NavLink } from 'react-router-dom';
import Logo from '../Logo';
import {
  IconBilling,
  IconChevronLeft,
  IconChevronRight,
  IconDashboard,
  IconLogout,
  IconMoon,
  IconPlugins,
  IconShield,
  IconSun,
  IconUser,
} from '../icons';
import type { SessionTab } from '../../lib/types';
import { planBadge } from '../../lib/plan';
import ConfirmLogout from './ConfirmLogout';
import SupportLinks from './SupportLinks';
import type { Theme } from '../../lib/useTheme';

export interface ActiveSessionInfo {
  id: string;
  label: string | null;
  tab: SessionTab;
  onTabChange: (tab: SessionTab) => void;
}

interface SidebarProps {
  collapsed: boolean;
  theme: Theme;
  userEmail: string;
  plan: string;
  trialEndsAt: string | null;
  // Admin platform: tampilkan pintasan ke /admin. Server tetap memverifikasi akses.
  isAdmin?: boolean;
  activeSession?: ActiveSessionInfo;
  // List bot yang tampil di sidebar selama berada di Dashboard.
  sessions?: Array<{ id: string; label: string | null; status: string }>;
  onToggleCollapse: () => void;
  onToggleTheme: () => void;
  onLogout: () => void;
  // Dipakai untuk menutup drawer mobile setelah memilih menu.
  onNavigate?: () => void;
}

const SUBNAV_TABS: { key: SessionTab; label: string }[] = [
  { key: 'ai', label: 'AI' },
  { key: 'plugin', label: 'Command' },
  { key: 'tampilan', label: 'Tampilan' },
  { key: 'settings', label: 'Pengaturan' },
];

export default function Sidebar({
  collapsed,
  theme,
  userEmail,
  plan,
  trialEndsAt,
  isAdmin,
  activeSession,
  sessions,
  onToggleCollapse,
  onToggleTheme,
  onLogout,
  onNavigate,
}: SidebarProps) {
  const badge = planBadge(plan, trialEndsAt);

  return (
    <aside className={collapsed ? 'sidebar sidebar--collapsed' : 'sidebar'}>
      <div className="sidebar__brand">
        <Logo className="sidebar__logo" />
        {!collapsed && <span className="sidebar__brand-name">Rexify</span>}
        <button
          type="button"
          className="sidebar__collapse"
          onClick={onToggleCollapse}
          aria-label={collapsed ? 'Lebarkan sidebar' : 'Sempitkan sidebar'}
          aria-expanded={!collapsed}
        >
          {collapsed ? <IconChevronRight size={16} /> : <IconChevronLeft size={16} />}
        </button>
      </div>

      {/* Fitur bot (auto reply, plugin, pengaturan) ada di detail session, bukan nav global. */}
      <nav className="sidebar__nav" aria-label="Navigasi utama">
        {!collapsed && <p className="sidebar__section">Menu utama</p>}
        <NavLink
          to="/dashboard"
          className={({ isActive }) => (isActive ? 'nav-item nav-item--active' : 'nav-item')}
          title={collapsed ? 'Dashboard' : undefined}
          onClick={onNavigate}
        >
          <IconDashboard />
          {!collapsed && <span className="nav-item__label">Dashboard</span>}
        </NavLink>

        <NavLink
          to="/billing"
          className={({ isActive }) => (isActive ? 'nav-item nav-item--active' : 'nav-item')}
          title={collapsed ? 'Langganan' : undefined}
          onClick={onNavigate}
        >
          <IconBilling />
          {!collapsed && <span className="nav-item__label">Langganan</span>}
        </NavLink>

        {/* Plugin AI: halaman sendiri menangani lock free plan + flag server. */}
        <NavLink
          to="/plugins"
          className={({ isActive }) => (isActive ? 'nav-item nav-item--active' : 'nav-item')}
          title={collapsed ? 'Plugin AI (Beta)' : undefined}
          onClick={onNavigate}
        >
          <IconPlugins />
          {!collapsed && <span className="nav-item__label">Plugin AI</span>}
          {!collapsed && <span className="nav-item__badge">Beta</span>}
          {!collapsed && plan === 'free' && (
            <span className="nav-item__lock" aria-label="Khusus paket Pro">
              🔒
            </span>
          )}
        </NavLink>

        <NavLink
          to="/account"
          className={({ isActive }) => (isActive ? 'nav-item nav-item--active' : 'nav-item')}
          title={collapsed ? 'Akun' : undefined}
          onClick={onNavigate}
        >
          <IconUser />
          {!collapsed && <span className="nav-item__label">Akun</span>}
        </NavLink>

        {/* Pintasan admin: hanya dirender untuk akun dengan users.is_admin.
            Endpoint /api/admin/* tetap memverifikasi akses di server. */}
        {isAdmin && (
          <NavLink
            to="/admin"
            className={({ isActive }) => (isActive ? 'nav-item nav-item--active' : 'nav-item')}
            title={collapsed ? 'Admin' : undefined}
            onClick={onNavigate}
          >
            <IconShield />
            {!collapsed && <span className="nav-item__label">Admin</span>}
          </NavLink>
        )}

        {!collapsed && sessions && sessions.length > 0 && (
          <div className="session-subnav">
            <p className="session-subnav__title">Bot kamu</p>

            {sessions.map((session) => (
              <NavLink
                key={session.id}
                to={`/sessions/${session.id}`}
                className={({ isActive }) =>
                  isActive ? 'session-subnav__item session-subnav__item--active' : 'session-subnav__item'
                }
                onClick={onNavigate}
              >
                <span
                  className={`subnav-dot subnav-dot--${session.status === 'active' ? 'active' : 'off'}`}
                />
                {session.label ?? 'Bot tanpa nama'}
              </NavLink>
            ))}
          </div>
        )}
      </nav>

      {!collapsed && activeSession && (
        <div className="session-subnav">
          <p
            className="session-subnav__title"
            title={activeSession.label ?? activeSession.id}
          >
            {activeSession.label ?? 'Bot'}
          </p>
          {SUBNAV_TABS.map((item) => (
            <button
              key={item.key}
              type="button"
              className={
                activeSession.tab === item.key
                  ? 'session-subnav__item session-subnav__item--active'
                  : 'session-subnav__item'
              }
              aria-current={activeSession.tab === item.key ? 'page' : undefined}
              onClick={() => {
                activeSession.onTabChange(item.key);
                onNavigate?.();
              }}
            >
              {item.label}
            </button>
          ))}
        </div>
      )}

      <div className="sidebar__footer">
        {!collapsed && (
          <span className={badge.className}>{badge.label}</span>
        )}

        <SupportLinks collapsed={collapsed} onNavigate={onNavigate} />

        <button
          type="button"
          className="nav-item"
          onClick={onToggleTheme}
          aria-label={theme === 'dark' ? 'Ganti ke mode terang' : 'Ganti ke mode gelap'}
          title={collapsed ? 'Ganti tema' : undefined}
        >
          {theme === 'dark' ? <IconSun /> : <IconMoon />}
          {!collapsed && (
            <span className="nav-item__label">{theme === 'dark' ? 'Mode terang' : 'Mode gelap'}</span>
          )}
        </button>

        <ConfirmLogout
          className="nav-item"
          onLogout={onLogout}
          title={collapsed ? 'Keluar' : undefined}
        >
          <IconLogout />
          {!collapsed && <span className="nav-item__label">Keluar</span>}
        </ConfirmLogout>

        {!collapsed && (
          <p className="sidebar__account mono" title={userEmail}>
            {userEmail}
          </p>
        )}
      </div>
    </aside>
  );
}
