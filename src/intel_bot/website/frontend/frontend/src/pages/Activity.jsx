import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { BellRing, Handshake, History, Radio, Trash2, UserRound } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import { api, errorMessage, notifyRefresh } from '../lib/api';
import { useAuth } from '../lib/auth.jsx';
import { useApi, useAsync, useRefreshListener } from '../lib/hooks';
import { formatDate, formatMoney, leadStatusLabel } from '../lib/format';
import { EmptyState, ErrorState, Spinner } from '../components/Feedback';
import LiveFeed from '../components/activity/LiveFeed';
import { StatTiles } from '../components/StatTiles';

const TABS = [
  { key: 'follow', label: 'activity.tab.follow', icon: Handshake },
  { key: 'prospects', label: 'activity.tab.prospects', icon: UserRound },
  { key: 'broadcasts', label: 'activity.tab.broadcasts', icon: History },
  { key: 'feed', label: 'activity.tab.feed', icon: Radio },
];

/** Correspon­dances of my stock and my researches, with the alerts that fired (brief §4.1). */
function FollowTab() {
  const { t } = useTranslation();
  const matches = useApi(() => api.get('/hub/matches', { silent: true }).then((r) => r.data), []);
  const alerts = useApi(() => api.get('/notifications', { silent: true }).then((r) => (r.data?.alerts || [])), []);
  useRefreshListener(['hub', 'alerts'], () => { matches.reload(); alerts.reload(); });
  if (matches.error) return <ErrorState message={errorMessage(matches.error)} onRetry={matches.reload} />;
  if (matches.loading && !matches.data) return <Spinner full />;
  const list = matches.data?.matches || [];
  const fired = alerts.data || [];
  return (
    <div className="kars-stack-page">
      <StatTiles
        items={[
          { key: 'matches', value: matches.data?.count, label: t('activity.matches'), tone: 'accent' },
          { key: 'alerts', value: fired.length, label: t('activity.alerts'), tone: 'info' },
        ]}
      />
      <section aria-labelledby="act-matches">
        <h2 id="act-matches" className="chars-title"><Handshake size={16} aria-hidden="true" /> {t('hub.matches_title', { count: matches.data?.count || 0 })}</h2>
        {list.length === 0 && <p className="kars-muted">{t('hub.matches_empty')}</p>}
        <ul className="kars-list">
          {list.map((m, i) => (
            <li key={`${m.kind}-${m.car.id}-${i}`} className="kars-item">
              <div>
                <span className="kars-item-tag kars-tag">{t(m.kind === 'DEMAND_FOR_MY_STOCK' ? 'hub.match.demand' : 'hub.match.wanted')}</span>
                {m.shared_lead && <span className="kars-item-tag kars-tag kars-tag--recherche">{t('hub.shared_lead')}</span>}
                <strong>{m.car.model} {m.car.year || ''}</strong>
                <p>{m.kind === 'DEMAND_FOR_MY_STOCK'
                  ? t('hub.match.for_demand', { model: m.demand.model, price: m.demand.price_text })
                  : t('hub.match.for_wanted', { model: m.wanted.model })} — {m.car.price_text}</p>
              </div>
              <Link to={m.car.is_mine || m.car.sender_jid === 'MANUAL_ENTRY' ? `/publier?car=${m.car.id}` : `/car/${m.car.id}`} className="lux-btn lux-btn--sm">
                <BellRing size={14} aria-hidden="true" /> {t('hub.match.answer')}
              </Link>
            </li>
          ))}
        </ul>
      </section>
      <section aria-labelledby="act-alerts">
        <h2 id="act-alerts" className="chars-title"><BellRing size={16} aria-hidden="true" /> {t('activity.alerts_fired', { count: fired.length })}</h2>
        {alerts.loading && !alerts.data && <Spinner />}
        {alerts.data && fired.length === 0 && <p className="kars-muted">{t('activity.no_alerts')}</p>}
        <ul className="kars-list">
          {fired.map((a) => (
            <li key={a.id} className="kars-item">
              <div>
                <strong>{a.model} {a.year || ''}</strong>
                <p>{a.message}</p>
                <time dateTime={a.created_at}>{formatDate(a.created_at)}</time>
              </div>
              {a.car_id && <Link to={`/car/${a.car_id}`} className="lux-btn lux-btn--sm">{t('common.view')}</Link>}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

/** The listings I follow as leads (interested, contacted). */
function ProspectsTab() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const leads = useApi(() => api.get('/prospects', { silent: true }).then((r) => r.data), []);
  useRefreshListener(['ads'], leads.reload);
  const { run } = useAsync();
  if (user?.isVisitor) return <EmptyState icon={<UserRound size={32} />} title={t('activity.prospects')} description={t('myspace.visitor_banner')} />;
  if (leads.error) return <ErrorState message={errorMessage(leads.error)} onRetry={leads.reload} />;
  if (leads.loading && !leads.data) return <Spinner full />;
  const items = leads.data?.items || [];
  const move = async (id, status) => {
    const { ok, error } = await run(() => api.patch(`/ads/${id}/status`, { status }).then((r) => r.data));
    if (!ok) toast.error(errorMessage(error)); else leads.reload();
  };
  return (
    <div className="kars-stack-page">
      <h2 className="chars-title"><UserRound size={16} aria-hidden="true" /> {t('activity.prospects', { count: items.length })}</h2>
      {items.length === 0 && <EmptyState icon={<UserRound size={32} />} title={t('activity.no_prospects')} description={t('activity.no_prospects_hint')} action={<Link to="/hub" className="lux-btn lux-btn-primary">{t('nav.hub')}</Link>} />}
      <ul className="kars-list">
        {items.map((c) => (
          <li key={c.id} className="kars-item">
            <div>
              <span className="kars-item-tag kars-tag">{leadStatusLabel(c.status)}</span>
              <strong>{c.model} {c.year || ''}</strong>
              <p>{c.city || '—'} · {c.price_text || '—'}{c.notes ? ` · ${c.notes}` : ''}</p>
            </div>
            <div className="kars-row">
              <Link to={`/car/${c.id}`} className="lux-btn lux-btn--sm">{t('common.view')}</Link>
              {c.status === 'INTERESTED' && <button type="button" className="lux-btn lux-btn--sm" onClick={() => move(c.id, 'CONTACTED')}>{leadStatusLabel('CONTACTED')}</button>}
              {c.status === 'CONTACTED' && <button type="button" className="lux-btn lux-btn--sm" onClick={() => move(c.id, 'INTERESTED')}>{leadStatusLabel('INTERESTED')}</button>}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** History of my diffusions. The paced queue is invisible (brief §9.2): only what left, failed, or was scheduled by me. */
function BroadcastsTab() {
  const { t } = useTranslation();
  const rows = useApi(() => api.get('/outbound', { silent: true }).then((r) => r.data), []);
  useRefreshListener(['hub'], rows.reload);
  const { run, pending } = useAsync();
  if (rows.error) return <ErrorState message={errorMessage(rows.error)} onRetry={rows.reload} />;
  if (rows.loading && !rows.data) return <Spinner full />;
  const list = rows.data || [];
  const cancel = async (id) => {
    const { ok, error } = await run(() => api.delete(`/outbound/${id}`).then((r) => r.data));
    if (ok) { toast.success(t('publish.cancelled')); rows.reload(); } else toast.error(errorMessage(error));
  };
  const STATUS = { sent: 'publish.status.sent', failed: 'publish.status.failed', pending: 'publish.status.scheduled', cancelled: 'publish.status.cancelled' };
  return (
    <div className="kars-stack-page">
      <h2 className="chars-title"><History size={16} aria-hidden="true" /> {t('activity.broadcasts', { count: list.length })}</h2>
      {list.length === 0 && <p className="kars-muted">{t('activity.no_broadcasts')}</p>}
      <ul className="kars-list">
        {list.map((r) => (
          <li key={r.id} className="kars-item">
            <div>
              <span className="kars-item-tag kars-tag">{t(STATUS[r.status] || r.status)}</span>
              <strong>{r.jid.includes('@g.us') ? t('publish.to_group') : t('publish.to_contact')}</strong>
              <p>{r.excerpt}…</p>
              <time dateTime={r.created_at}>{formatDate(r.created_at)}</time>
            </div>
            {r.status === 'pending' && <button type="button" className="lux-btn lux-btn--sm" disabled={pending} onClick={() => cancel(r.id)}><Trash2 size={14} aria-hidden="true" /> {t('common.cancel')}</button>}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Activité (brief §4.1): correspondances, alerts, prospects, shared leads, diffusion history, then the live feed. */
export default function Activity() {
  const { t } = useTranslation();
  const [tab, setTab] = useState('follow');
  const view = TABS.some((x) => x.key === tab) ? tab : 'follow';
  useEffect(() => { notifyRefresh('notifications'); }, []);
  return (
    <div className="lux-container kars-page">
      <header className="kars-page-head">
        <div>
          <h1 className="kars-title kars-title--page">{t('nav.activity')}</h1>
          <p className="kars-muted">{t('activity.subtitle')}</p>
        </div>
      </header>
      <div className="kars-tabs kars-activity-tabs" role="tablist" aria-label={t('activity.tabs')}>
        {TABS.map((x) => (
          <button key={x.key} type="button" role="tab" aria-selected={view === x.key} className={`kars-tab ${view === x.key ? 'active' : ''}`} onClick={() => setTab(x.key)}>
            <x.icon size={15} aria-hidden="true" /> {t(x.label)}
          </button>
        ))}
      </div>
      {view === 'follow' && <FollowTab />}
      {view === 'prospects' && <ProspectsTab />}
      {view === 'broadcasts' && <BroadcastsTab />}
      {view === 'feed' && <LiveFeed />}
    </div>
  );
}
