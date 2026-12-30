import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, NavLink, useNavigate } from 'react-router-dom';
import { Bell, Languages, LogOut } from 'lucide-react';
import SubscriptionCard from './SubscriptionCard';
import { useTranslation } from 'react-i18next';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth.jsx';
import { useRefreshListener } from '../lib/hooks';
import { statusLabel } from '../lib/format';
import Modal from './Modal';

const NAV_ITEMS = [
  { to: '/', key: 'nav.home', end: true },
  { to: '/hub', key: 'nav.hub' },
  { to: '/place', key: 'nav.place' },
  { to: '/myspace', key: 'nav.myspace' },
  { to: '/faq', key: 'nav.faq' },
  { to: '/contact', key: 'nav.contact' },
];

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
  const navigate = useNavigate();
  const [show, setShow] = useState(false);
  const reconnectingSince = useRef(null);

  useEffect(() => {
    const evaluate = () => {
      if (!live) return;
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
  }, [live, user]);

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

export default function Navbar({ onLogout }) {
  const { t, i18n } = useTranslation();
  const { user } = useAuth();
  const [bot, setBot] = useState({ status: 'NOT_LINKED', unprocessedCount: 0 });
  const [live, setLive] = useState(null);
  const [unread, setUnread] = useState(0);

  const poll = useCallback(async () => {
    const results = await Promise.allSettled([
      api.get('/status', { silent: true }),
      api.get('/notifications/unread-count', { silent: true }),
      api.get('/whatsapp/status', { silent: true }),
    ]);
    if (results[0].status === 'fulfilled') setBot(results[0].value.data || {});
    if (results[1].status === 'fulfilled') setUnread(results[1].value.data?.count || 0);
    if (results[2].status === 'fulfilled') setLive(results[2].value.data || null);
  }, []);

  useEffect(() => {
    poll();
    const id = setInterval(poll, 20000);
    return () => clearInterval(id);
  }, [poll]);

  const refreshUnread = useCallback(() => {
    api.get('/notifications/unread-count', { silent: true }).then((r) => setUnread(r.data?.count || 0)).catch(() => {});
  }, []);
  useRefreshListener(['notifications'], refreshUnread);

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

  const bellLabel = t('nav.notifications', { count: unread });

  return (
    <>
      <nav className="lux-nav" aria-label={t('nav.main')}>
        <Link to="/" className="lux-logo" aria-label={t('welcome.title')}>
          <svg className="lux-logo-mark" viewBox="0 0 40 40" aria-hidden="true" focusable="false">
            <rect width="40" height="40" rx="10" fill="var(--lux-accent)" />
            <path d="M12 28V12h3v7l7-7h4l-7 8 7 8h-4l-7-7v7z" fill="var(--lux-bg)" />
          </svg>
          <span className="lux-logo-text serif">{t('welcome.title')}</span>
        </Link>

        <div className="kars-nav-pill">
          <span className={`kars-pill ${pillClass(bot.status)}`} role="status" aria-live="polite">
            <span className="kars-dot" aria-hidden="true" />
            {statusLabel(bot.status)}
            {bot.status === 'CONNECTED' && bot.unprocessedCount > 0 && (
              <span className="kars-pill-extra"> • {t('nav.pending_messages', { count: bot.unprocessedCount })}</span>
            )}
          </span>
        </div>

        <ul className="kars-nav-links">
          {NAV_ITEMS.map((item) => (
            <li key={item.to}>
              <NavLink to={item.to} end={item.end} className={({ isActive }) => `kars-nav-link ${isActive ? 'active' : ''}`}>
                {t(item.key)}
              </NavLink>
            </li>
          ))}
        </ul>

        <div className="kars-nav-actions">
          {user && !user.isVisitor && <SubscriptionCard compact />}
          <Link to="/myspace" className="kars-icon-btn kars-bell" aria-label={bellLabel} title={bellLabel}>
            <Bell size={20} aria-hidden="true" />
            {unread > 0 && <span className="kars-badge" aria-hidden="true">{unread > 99 ? '99+' : unread}</span>}
          </Link>

          <div className="toggle-pill kars-lang" role="group" aria-label={t('nav.language')}>
            <Languages size={14} aria-hidden="true" />
            <button
              type="button"
              className={`toggle-item ${i18n.language.startsWith('fr') ? 'active' : ''}`}
              aria-pressed={i18n.language.startsWith('fr')}
              onClick={() => changeLanguage('fr')}
            >
              FR
            </button>
            <button
              type="button"
              className={`toggle-item ${i18n.language.startsWith('en') ? 'active' : ''}`}
              aria-pressed={i18n.language.startsWith('en')}
              onClick={() => changeLanguage('en')}
            >
              EN
            </button>
          </div>

          <button type="button" className="kars-icon-btn kars-logout" onClick={onLogout} aria-label={t('nav.logout')} title={t('nav.logout')}>
            <LogOut size={20} aria-hidden="true" />
          </button>
        </div>
      </nav>

      {user && <DisconnectModal live={live} user={user} />}
    </>
  );
}
