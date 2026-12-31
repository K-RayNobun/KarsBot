import { Link } from 'react-router-dom';
import { Bell, Moon, Search, Sun } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { initials } from '../lib/format';

/**
 * The top bar of a phone (design review §3): compact, with the avatar, the
 * member's name and a status pill, then round action buttons: search,
 * notifications, theme. It only shows at 900 px and under (CSS).
 */
export default function TopBar({ user, unread, connected, light, onToggleTheme }) {
  const { t } = useTranslation();
  if (!user || user.isVisitor) return null;
  const name = String(user.full_name || user.displayName || '').trim().split(/\s+/)[0] || '—';
  return (
    <header className="kars-topbar" aria-label={t('nav.main')}>
      <Link to="/profil" className="kars-topbar-avatar" aria-label={t('nav.profile')} title={t('nav.profile')}>{initials(user.full_name)}</Link>
      <div className="kars-topbar-id">
        <span className="kars-topbar-hello">{t('top.hello', { name })}</span>
        <span className={`kars-topbar-pill ${connected === true ? 'ok' : connected === false ? 'ko' : ''}`}>
          {connected === true ? t('top.connected') : connected === false ? t('top.disconnected') : t('nav.activity')}
        </span>
      </div>
      <span className="kars-topbar-spacer" />
      <Link to="/?focus=search" className="kars-icon-btn" aria-label={t('top.search')} title={t('top.search')}><Search size={19} aria-hidden="true" /></Link>
      <Link to="/notifications" className="kars-icon-btn" aria-label={t('nav.notifications', { count: unread })} title={t('nav.notifications')}>
        <Bell size={19} aria-hidden="true" />
        {unread > 0 && <span className="kars-badge" aria-hidden="true">{unread > 99 ? '99+' : unread}</span>}
      </Link>
      <button type="button" className="kars-icon-btn" onClick={onToggleTheme} aria-label={light ? t('top.theme_dark') : t('top.theme_light')} title={light ? t('top.theme_dark') : t('top.theme_light')}>
        {light ? <Moon size={19} aria-hidden="true" /> : <Sun size={19} aria-hidden="true" />}
      </button>
    </header>
  );
}
