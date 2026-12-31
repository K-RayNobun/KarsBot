import { useCallback, useEffect, useRef, useState } from 'react';
import { loadConfig } from '../lib/config';
import TopBar from './TopBar';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import { Activity, Bell, Languages, LayoutGrid, LogOut, Plus, User } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth.jsx';
import { useRefreshListener } from '../lib/hooks';
import { statusLabel } from '../lib/format';
import { calibrationIcon, useCalibration } from '../lib/calibration';
import Modal from './Modal';

/**
 * Five destinations (brief §4.1): Hub · Activité · + Publier (centre) ·
 * Notifications · Profil. On a phone they sit in the bottom bar, under the
 * thumb; on a wide screen the same five are the top tabs. One set of routes.
 */
export const TABS = [
  { to: '/hub', label: 'nav.hub', cal: 'hub', icon: LayoutGrid, areas: [/^\/(hub)?$/, /^\/car\//, /^\/membre\//] },
  { to: '/activite', label: 'nav.activity', cal: 'activity', icon: Activity, areas: [/^\/(activite|sales|place)/] },
  { to: '/publier', label: 'nav.publish', cal: 'publish', icon: Plus, center: true, areas: [/^\/publier/] },
  { to: '/notifications', label: 'nav.notifications_tab', cal: 'notifications', icon: Bell, areas: [/^\/notifications/] },
  { to: '/profil', label: 'nav.profile', cal: 'profile', icon: User, areas: [/^\/(profil|myspace|inventory|faq|contact)/] },
];

function activeTab(pathname) {
  return TABS.find((tab) => tab.areas.some((re) => re.test(pathname))) || TABS[0];
}

const DISMISS_KEY = 'kars:disconnectDismissed';
const RECONNECT_GRACE_MS = 60 * 1000;

function pillClass(status) {
  if (status === 'CONNECTED') return 'kars-pill--ok';
  if (status === 'WAITING_FOR_SCAN' || status === 'RECONNECTING') return 'kars-pill--warn';
  return 'kars-pill--ko';
}

/** WhatsApp lost: RECONNECTING for > 1 min, or NOT_LINKED after a successful link. */
function DisconnectModal({ live, user }) {
  const { t } = useTranslation();
  const { pathname, search } = useLocation();
  // Already on the pairing screen, or on the support message that follows a failed pairing: nothing to ask.
  const active = !pathname.startsWith('/onboarding/') && !new URLSearchParams(search || '').has('support');
  const navigate = useNavigate();
  const [show, setShow] = useState(false);
  const reconnectingSince = useRef(null);

  useEffect(() => {
    const evaluate = () => {
      if (!live || !active) { setShow(false); return; }
      let visible = false;
      if (live.status === 'RECONNECTING') {
        reconnectingSince.current = reconnectingSince.current || Date.now();
        visible = Date.now() - reconnectingSince.current > RECONNECT_GRACE_MS;
      } else {
        reconnectingSince.current = null;
      }
      if (live.status === 'NOT_LINKED' && user?.wa_linked) visible = true;
      if (live.status === 'CONNECTED') sessionStorage.removeItem(DISMISS_KEY);
      setShow(visible && !sessionStorage.getItem(DISMISS_KEY));
    };
    evaluate();
    const id = setInterval(evaluate, 5000);
    return () => clearInterval(id);
  }, [live, user, active]);

  const dismiss = () => {
    sessionStorage.setItem(DISMISS_KEY, 'true');
    setShow(false);
  };

  return (
    <Modal
      open={show}
      onClose={dismiss}
      title={t('disconnect.title')}
      footer={(
        <>
          <button type="button" className="lux-btn" onClick={dismiss}>{t('common.understood')}</button>
          <button type="button" className="lux-btn lux-btn-primary" onClick={() => { dismiss(); navigate('/onboarding/sync'); }}>
            {t('disconnect.reconnect')}
          </button>
        </>
      )}
    >
      <p>{t('disconnect.body')}</p>
    </Modal>
  );
}

export function useUnreadCount() {
  const [unread, setUnread] = useState(0);
  const load = useCallback(() => {
    api.get('/notifications/unread-count', { silent: true }).then((r) => setUnread(r.data?.count || 0)).catch(() => {});
  }, []);
  useEffect(() => {
    load();
    const id = setInterval(load, 20000);
    return () => clearInterval(id);
  }, [load]);
  useRefreshListener(['notifications'], load);
  return [unread, load];
}

function TabLinks({ unread, onNavigate }) {
  const { t } = useTranslation();
  useCalibration(); // the calibration widget swaps the icon family live
  return (
    <>
      {TABS.map((tab) => {
        const Icon = tab.icon;
        const CalIcon = tab.center ? null : calibrationIcon(tab.cal);
        const badge = tab.to === '/notifications' ? unread : 0;
        return (
          <NavLink
            key={tab.to}
            to={tab.to}
            end
            onClick={onNavigate}
            className={({ isActive }) => `kars-tabbar-link ${tab.center ? 'kars-tabbar-link--center' : ''} ${isActive ? 'active' : ''}`}
            aria-label={badge ? t('nav.notifications', { count: badge }) : t(tab.label)}
            title={t(tab.label)}
          >
            <span className={`kars-tabbar-icon ${tab.center ? 'kars-tabbar-plus' : ''}`}>
              {CalIcon ? <CalIcon aria-hidden="true" /> : <Icon size={tab.center ? 26 : 23} strokeWidth={2.5} aria-hidden="true" />}
              {badge > 0 && <span className="kars-badge" aria-hidden="true">{badge > 99 ? '99+' : badge}</span>}
            </span>
          </NavLink>
        );
      })}
    </>
  );
}

export default function Navbar({ onLogout, colorMode, setColorMode }) {
  const { t, i18n } = useTranslation();
  const { user } = useAuth();
  const location = useLocation();
  const [bot, setBot] = useState({ status: 'NOT_LINKED', unprocessedCount: 0 });
  const [live, setLive] = useState(null);
  const [unread, reloadUnread] = useUnreadCount();
  const [demo, setDemo] = useState(false);
  const current = activeTab(location.pathname);
  useEffect(() => { loadConfig().then((c) => setDemo(Boolean(c.demo))); }, []);

  const poll = useCallback(async () => {
    const results = await Promise.allSettled([
      api.get('/status', { silent: true }),
      api.get('/whatsapp/status', { silent: true }),
    ]);
    if (results[0].status === 'fulfilled') setBot(results[0].value.data || {});
    if (results[1].status === 'fulfilled') setLive(results[1].value.data || null);
  }, []);

  useEffect(() => {
    poll();
    const id = setInterval(poll, 20000);
    return () => clearInterval(id);
  }, [poll]);

  const changeLanguage = (lng) => {
    i18n.changeLanguage(lng);
    localStorage.setItem('language', lng);
    // Keep the cached account in step, otherwise its stale value would win on reload.
    try {
      const cached = JSON.parse(localStorage.getItem('user') || 'null');
      if (cached) { cached.language = lng; localStorage.setItem('user', JSON.stringify(cached)); }
    } catch { /* ignore malformed cache */ }
    if (user && !user.isVisitor) api.patch('/me', { language: lng }, { silent: true }).catch(() => {});
  };

  const status = bot.status;
  return (
    <>
      {/* Wide screens: the five destinations as top tabs. */}
      <nav className="lux-nav kars-nav-desktop" aria-label={t('nav.main')}>
        <Link to="/hub" className="lux-logo" aria-label={t('welcome.title')}>
          <img src="/brand/kars-logo.png" alt={t('welcome.title')} width="54" height="46" className="kars-logo-img" decoding="async" />
        </Link>
        <ul className="kars-nav-links">
          {TABS.map((tab) => {
            const active = tab === current;
            const badge = tab.to === '/notifications' ? unread : 0;
            return (
              <li key={tab.to}>
                <Link to={tab.to} className={`kars-nav-link ${active ? 'active' : ''}`} aria-current={active ? 'page' : undefined}>
                  {t(tab.label)}
                  {badge > 0 && <span className="kars-badge" aria-hidden="true">{badge > 99 ? '99+' : badge}</span>}
                </Link>
              </li>
            );
          })}
        </ul>
        <div className="kars-nav-actions">
          {demo && <span className="kars-tag kars-tag--ok kars-demo-pill" title={t('demo.hint')}>{t('demo.badge')}</span>}
          <span className={`kars-pill ${pillClass(status)}`} role="status" aria-live="polite">
            <span className="kars-dot" aria-hidden="true" />
            {statusLabel(status)}
            {status === 'CONNECTED' && bot.unprocessedCount > 0 && (
              <span className="kars-pill-extra"> • {t('nav.pending_messages', { count: bot.unprocessedCount })}</span>
            )}
          </span>
          <div className="toggle-pill kars-lang" role="group" aria-label={t('nav.language')}>
            <Languages size={14} aria-hidden="true" />
            <button type="button" className={`toggle-item ${i18n.language.startsWith('fr') ? 'active' : ''}`} aria-pressed={i18n.language.startsWith('fr')} onClick={() => changeLanguage('fr')}>FR</button>
            <button type="button" className={`toggle-item ${i18n.language.startsWith('en') ? 'active' : ''}`} aria-pressed={i18n.language.startsWith('en')} onClick={() => changeLanguage('en')}>EN</button>
          </div>
          <button type="button" className="kars-icon-btn kars-logout" onClick={onLogout} aria-label={t('nav.logout')} title={t('nav.logout')}>
            <LogOut size={20} aria-hidden="true" />
          </button>
        </div>
      </nav>

      {/* Phones: the compact top bar and the floating dock. */}
      <nav className="kars-tabbar" aria-label={t('nav.main')}>
        <TabLinks unread={unread} onNavigate={reloadUnread} />
      </nav>
      <TopBar
        user={user}
        unread={unread}
        connected={live ? live.status === 'CONNECTED' || live.connected : bot.status === 'CONNECTED' ? true : (bot.status === 'NOT_LINKED' ? false : null)}
        light={colorMode === 'light'}
        onToggleTheme={() => setColorMode(colorMode === 'light' ? 'dark' : 'light')}
      />
      {user && <DisconnectModal live={live} user={user} />}
    </>
  );
}
