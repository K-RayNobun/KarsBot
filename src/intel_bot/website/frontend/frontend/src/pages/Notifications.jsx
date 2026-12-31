import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Bell, LifeBuoy, Radar } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { api, errorMessage, notifyRefresh } from '../lib/api';
import { useApi, useAsync, useRefreshListener } from '../lib/hooks';
import { formatDate, initials } from '../lib/format';
import { EmptyState, ErrorState, Spinner } from '../components/Feedback';

const TABS = [
  { key: 'notifications', label: 'notif.tab.notifications', icon: Bell },
  { key: 'alerts', label: 'notif.tab.alerts', icon: Radar },
  { key: 'support', label: 'notif.tab.support', icon: LifeBuoy },
];

/** Where a notification leads: a listing, a platform post, else nowhere. */
function targetOf(n) {
  if (n.post_id) return `/place/${n.post_id}`;
  if (n.car_id) return `/car/${n.car_id}`;
  return null;
}

/** Notifications (brief §4.1): realtime alerts, received comments, the trial reminder, support status. */
export default function Notifications() {
  const { t } = useTranslation();
  const [tab, setTab] = useState('notifications');
  const view = TABS.some((x) => x.key === tab) ? tab : 'notifications';
  const list = useApi(() => api.get('/notifications', { silent: true }).then((r) => r.data), []);
  const { run } = useAsync();

  // Everything shown is read; the badge of the tab bar follows. Only when something is unread.
  const markedRef = useRef('');
  useEffect(() => {
    const unread = [...(list.data?.notifications || []), ...(list.data?.alerts || [])].filter((n) => !n.read_at);
    if (!unread.length) return;
    // Marked once per set of unread items: a server that would not flip read_at cannot start a loop.
    const signature = unread.map((n) => n.id).sort().join(',');
    if (markedRef.current === signature) return;
    markedRef.current = signature;
    run(() => api.post('/notifications/read', {}, { silent: true })).then(() => notifyRefresh('notifications'));
  }, [list.data]); // eslint-disable-line react-hooks/exhaustive-deps
  useRefreshListener(['notifications', 'alerts'], list.reload);

  const count = (key) => (list.data?.[key] || []).length;
  const Label = TABS.find((x) => x.key === view).icon;
  const title = (key) => ({ notifications: 'notif.notifications', alerts: 'notif.alerts', support: 'notif.support' })[key];

  return (
    <div className="lux-container kars-page">
      <h1 className="kars-title kars-title--page">{t('nav.notifications_tab')}</h1>
      <p className="kars-muted">{t('notif.subtitle')}</p>
      <div className="kars-tabs kars-activity-tabs" role="tablist" aria-label={t('notif.tabs')}>
        {TABS.map((x) => (
          <button key={x.key} type="button" role="tab" aria-selected={view === x.key} className={`kars-tab ${view === x.key ? 'active' : ''}`} onClick={() => setTab(x.key)}>
            <x.icon size={15} aria-hidden="true" /> {t(x.label)}{list.data ? ` (${count(x.key)})` : ''}
          </button>
        ))}
      </div>
      {list.error && <ErrorState message={errorMessage(list.error)} onRetry={list.reload} />}
      {list.loading && !list.data && <Spinner full />}
      {list.data && view === 'notifications' && (
        <section aria-label={t(title(view))}>
          <h2 className="chars-title"><Label size={16} aria-hidden="true" /> {t('notif.notifications', { count: count('notifications') })}</h2>
          {list.data.notifications.length === 0 && <EmptyState icon={<Bell size={32} />} title={t('notif.empty_title')} description={t('notif.empty')} action={<Link to="/hub" className="lux-btn lux-btn-primary">{t('nav.hub')}</Link>} />}
          <ul className="kars-list">
            {list.data.notifications.map((n) => (
              <li key={n.id} className={`kars-item ${n.read_at ? '' : 'kars-item--unread'}`}>
                <div>
                  <strong>{n.title}</strong>
                  <p>{n.body}</p>
                </div>
                {targetOf(n)
                  ? <Link to={targetOf(n)} className="lux-btn lux-btn--sm">{t('common.view')}</Link>
                  : <time dateTime={n.created_at}>{formatDate(n.created_at)}</time>}
              </li>
            ))}
          </ul>
        </section>
      )}
      {list.data && view === 'alerts' && (
        <section aria-label={t(title(view))}>
          <h2 className="chars-title"><Label size={16} aria-hidden="true" /> {t('notif.alerts', { count: count('alerts') })}</h2>
          {list.data.alerts.length === 0 && <EmptyState icon={<Radar size={32} />} title={t('notif.no_alerts_title')} description={t('notif.no_alerts')} />}
          <ul className="kars-list">
            {list.data.alerts.map((a) => (
              <li key={a.id} className={`kars-item ${a.read_at ? '' : 'kars-item--unread'}`}>
                <div>
                  <strong>{a.model} {a.year || ''}</strong>
                  <p>{a.message}</p>
                </div>
                {a.car_id && <Link to={`/car/${a.car_id}`} className="lux-btn lux-btn--sm">{t('common.view')}</Link>}
              </li>
            ))}
          </ul>
        </section>
      )}
      {list.data && view === 'support' && (
        <section aria-label={t(title(view))}>
          <h2 className="chars-title"><Label size={16} aria-hidden="true" /> {t('notif.support', { count: count('support') })}</h2>
          {list.data.support.length === 0 && <EmptyState icon={<LifeBuoy size={32} />} title={t('notif.no_support_title')} description={t('notif.no_support')} action={<Link to="/contact" className="lux-btn lux-btn-primary">{t('nav.contact')}</Link>} />}
          <ul className="kars-list">
            {list.data.support.map((r) => (
              <li key={r.id} className="kars-item">
                <div>
                  <span className="kars-item-tag kars-tag">{t(`support.kind.${r.kind}`)}</span>
                  <span className={`kars-item-tag kars-status kars-status--${r.status}`}>{t(`support.status.${r.status}`)}</span>
                  <p>{r.answer || t('support.pending_answer')}</p>
                </div>
                <time dateTime={r.created_at}>{formatDate(r.created_at, { dateStyle: 'medium' })}</time>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
