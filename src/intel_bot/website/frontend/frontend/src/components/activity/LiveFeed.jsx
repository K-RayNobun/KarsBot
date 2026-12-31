import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Activity, BellRing, Handshake, Settings2, Sunrise } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import { api, errorMessage } from '../../lib/api';
import { useApi, useRefreshListener } from '../../lib/hooks';
import { StatTiles } from '../StatTiles';
import { formatRelative, formatMoney } from '../../lib/format';
import { CarCard } from '../../components/CarCard';
import { EmptyState, ErrorState, Spinner } from '../../components/Feedback';
import Modal from '../../components/Modal';

const TABS = [['feed', 'hub.tab.feed'], ['morning', 'hub.tab.morning'], ['matches', 'hub.tab.matches']];

const ICONS = {
  NEW_AD: '🚗', NEW_DEMAND: '📝', AD_PUBLISHED: '📣', OPPORTUNITY_DETECTED: '💰', FLASH_DECLARED: '⚡',
  URGENT_DECLARED: '🚚', CAR_SOLD: '✅', PROPOSAL_SENT: '🤝', INTEREST_RECEIVED: '💬', INTEREST_ACCEPTED: '🤝',
  POST_CREATED: '📌', POST_CLOSED: '🗂', MEMBER_JOINED: '👤', WHATSAPP_LINKED: '🔗', ALERT_CREATED: '🔔',
  ALERT_TRIGGERED: '🔔', BROADCAST_QUEUED: '📤', BROADCAST_DELIVERED: '✉️', HUB_PROMOTED: '📣',
};

/** One line of the live feed. Everything shown comes from the server: date, name, model. */
function FeedItem({ item, fresh }) {
  const { t, i18n } = useTranslation();
  if (item.kind === 'AGGREGATE') {
    return (
      <li className={`kars-feed-item kars-feed-item--agg ${fresh ? 'kars-fresh' : ''}`}>
        <span className="kars-feed-icon" aria-hidden="true">{ICONS[item.type]}</span>
        <p>
          {item.type === 'NEW_DEMAND' ? t('hub.agg.demands', { count: item.count }) : t('hub.agg.ads', { count: item.count })}
          {item.sample && <span className="kars-muted"> — {item.sample}</span>}
          {item.names.length > 0 && <span className="kars-muted"> — {item.names.join(', ')}</span>}
        </p>
        <time className="kars-feed-time" dateTime={item.created_at}>{formatRelative(item.created_at)}</time>
      </li>
    );
  }
  const model = item.car_model || item.model;
  // The model is shown once, as the link to the fiche when the event carries a car.
  const car = model ? (item.car_id ? <Link to={`/car/${item.car_id}`} className="kars-feed-link">{model}</Link> : <span> {model}</span>) : (item.car_id ? <Link to={`/car/${item.car_id}`} className="kars-feed-link">{t('hub.see')}</Link> : null);
  const name = item.is_mine ? t('hub.you') : (item.actor_name || null);
  const price = item.car_price_text || item.price_text;
  return (
    <li className={`kars-feed-item ${fresh ? 'kars-fresh' : ''} ${item.is_mine ? 'kars-feed-item--mine' : ''}`}>
      <span className="kars-feed-icon" aria-hidden="true">{ICONS[item.type] || '•'}</span>
      <p>
        <span className={`kars-feed-type kars-feed-type--${item.type.toLowerCase()}`}>{t(`hub.event.${item.type}`)}</span>
        {name && <span className="kars-feed-name">{name}</span>}
        {car}
        {price && <span className="kars-muted"> — {price}</span>}
        {item.type === 'OPPORTUNITY_DETECTED' && item.delta_pct != null && <span className="kars-tag kars-tag--opportunity">{t('badge.OPPORTUNITY', { pct: Math.abs(item.delta_pct) })}</span>}
        {item.type === 'WHATSAPP_LINKED' && item.groups != null && <span className="kars-muted"> — {t('hub.groups_n', { count: item.groups })}</span>}
        {item.type === 'BROADCAST_DELIVERED' && <span className="kars-muted"> — {t('hub.delivered', { delivered: item.delivered, total: item.total })}</span>}
        {item.title && !model && <span className="kars-feed-model"> {item.title}</span>}
      </p>
      <time className="kars-feed-time" dateTime={item.created_at}>{formatRelative(item.created_at)}</time>
    </li>
  );
}

/** The dated, real activity of the platform: counters, feed, morning view, matches, promotions. */
export default function LiveFeed() {
  const { t } = useTranslation();
  const [tab, setTab] = useState('feed');
  const [scope, setScope] = useState('collective');
  const [items, setItems] = useState([]);
  const [freshIds, setFreshIds] = useState([]);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [visible, setVisible] = useState(true);

  const stats = useApi(() => api.get('/hub/stats', { silent: true }).then((r) => r.data), []);
  const night = useApi(() => api.get('/hub/night', { silent: true }).then((r) => r.data), [tab]);
  const matches = useApi(() => api.get('/hub/matches', { silent: true }).then((r) => r.data), [tab]);
  const promo = useApi(() => api.get('/hub/promotions', { silent: true }).then((r) => r.data), []);

  const keyOf = (i) => i.id || `agg-${i.created_at}`;
  const load = useMemo(() => async (before = null) => {
    const res = await api.get('/hub/feed', { params: { scope, limit: 30, before }, silent: true });
    const incoming = res.data.items || [];
    if (before) {
      setItems((prev) => { const known = new Set(prev.map(keyOf)); return [...prev, ...incoming.filter((i) => !known.has(keyOf(i)))]; });
    } else {
      setItems(incoming);
      setFreshIds(incoming.slice(0, 3).map(keyOf));
      setTimeout(() => setFreshIds([]), 2400);
    }
    return incoming;
  }, [scope]);

  useEffect(() => { load().catch(() => setItems([])); }, [load]);
  useRefreshListener(['hub'], () => { if (tab === 'feed') load().catch(() => {}); });

  // Live: an event pushed by the socket lands at the top, flagged as fresh.
  useEffect(() => {
    const handler = (e) => {
      const ev = e.detail;
      if (!ev || tab !== 'feed') return;
      if (scope === 'personal' && ev.scope !== 'personal') return;
      if (scope === 'collective' && ev.scope !== 'collective') return;
      setItems((prev) => [ev, ...prev.filter((i) => i.id !== ev.id)]);
      setFreshIds([ev.id]);
      stats.reload();
      setTimeout(() => setFreshIds([]), 2400);
    };
    window.addEventListener('kars:activity', handler);
    return () => window.removeEventListener('kars:activity', handler);
  }, [scope, tab, stats]);

  useEffect(() => {
    api.get('/hub/settings', { silent: true }).then((r) => setVisible(Boolean(r.data?.activity_visible))).catch(() => {});
    const id = setInterval(() => { stats.reload(); if (tab === 'feed') load().catch(() => {}); }, 45000);
    return () => clearInterval(id);
  }, [load, tab]);

  const toggleVisibility = async () => {
    const next = !visible;
    setVisible(next);
    try { await api.put('/hub/settings', { activity_visible: next }); toast.success(next ? t('hub.visible_on') : t('hub.visible_off')); } catch (err) { toast.error(errorMessage(err)); }
  };

  const live = (stats.data?.recent || 0) > 0;

  return (
    <div className="kars-livefeed">
      <header className="kars-page-head">
        <div>
          <h2 className="chars-title"><Activity size={18} aria-hidden="true" /> {t('hub.title')}</h2>
          <p className="kars-muted">{t('hub.subtitle')}</p>
        </div>
        <div className="kars-row">
          <span className={`kars-pill ${live ? 'kars-pill--ok' : 'kars-pill--muted'}`} role="status">
            <span className="kars-dot" aria-hidden="true" /> {live ? t('hub.live', { count: stats.data.recent }) : t('hub.quiet')}
          </span>
          <button type="button" className="lux-btn lux-btn--sm" onClick={() => setSettingsOpen(true)}><Settings2 size={16} aria-hidden="true" /> {t('hub.settings')}</button>
        </div>
      </header>

      <div aria-live="polite">
        <StatTiles
          wideFirst
          items={[
            { key: 'ads', value: stats.data?.adsToday, label: t('hub.stat.ads'), tone: 'accent' },
            { key: 'demands', value: stats.data?.demandsToday, label: t('hub.stat.demands'), tone: 'demand' },
            { key: 'sales', value: stats.data?.salesWeek, label: t('hub.stat.sales'), tone: 'ok' },
            { key: 'members', value: stats.data?.activeMembers, label: t('hub.stat.members'), tone: 'info' },
          ]}
        />
      </div>

      <div className="kars-tabs" role="tablist">
        {TABS.map(([key, label]) => (
          <button key={key} type="button" role="tab" aria-selected={tab === key} className={`kars-tab ${tab === key ? 'active' : ''}`} onClick={() => setTab(key)}>{t(label)}</button>
        ))}
      </div>

      {tab === 'feed' && (
        <section aria-labelledby="hub-feed-title">
          <div className="kars-row kars-row--between">
            <h2 id="hub-feed-title" className="chars-title">{t('hub.feed_title')}</h2>
            <div className="kars-chips kars-chips--filters" role="group" aria-label={t('hub.scope_label')}>
              <button type="button" className={`kars-chip-btn ${scope === 'collective' ? 'active' : ''}`} aria-pressed={scope === 'collective'} onClick={() => setScope('collective')}>{t('hub.scope.all')}</button>
              <button type="button" className={`kars-chip-btn ${scope === 'personal' ? 'active' : ''}`} aria-pressed={scope === 'personal'} onClick={() => setScope('personal')}>{t('hub.scope.mine')}</button>
            </div>
          </div>
          <ul className="kars-feed" aria-live="polite">
            {items.map((item) => <FeedItem key={keyOf(item)} item={item} fresh={freshIds.includes(keyOf(item))} />)}
          </ul>
          {items.length === 0 && <EmptyState icon={<Activity size={32} />} title={t('hub.empty_title')} description={t('hub.empty')} />}
          {items.length >= 30 && (
            <button type="button" className="lux-btn lux-btn--sm" onClick={() => load(items[items.length - 1].before_id || items[items.length - 1].id).catch(() => {})}>
              {t('hub.more')}
            </button>
          )}
        </section>
      )}

      {tab === 'morning' && (night.error ? <ErrorState message={night.error.message} onRetry={night.reload} /> : night.loading && !night.data ? <Spinner full /> : (
        <section aria-label={t('hub.tab.morning')}>
          <p className="kars-muted"><Sunrise size={16} aria-hidden="true" /> {t('hub.night_intro', { hours: night.data.hours, sales: night.data.counts.sales, demands: night.data.counts.demands })}</p>
          {[['opportunities', '💰', 'hub.night.opportunities'], ['flash', '⚡', 'hub.night.flash'], ['urgent', '🚚', 'hub.night.urgent'], ['demands', '📝', 'hub.night.demands']].map(([key, icon, label]) => (
            night.data[key].length > 0 && (
              <div key={key} className="kars-detail-section">
                <h2 className="chars-title"><span aria-hidden="true">{icon}</span> {t(label)} <span className="kars-muted">({night.data[key].length})</span></h2>
                <div className="lux-grid lux-grid--compact">{night.data[key].map((c) => <CarCard key={c.id} car={c} />)}</div>
              </div>
            )
          ))}
          {!['opportunities', 'flash', 'urgent', 'demands'].some((k) => night.data[k].length) && (
            <EmptyState icon={<Sunrise size={32} />} title={t('hub.night_empty')} description={t('hub.night_empty_hint')} action={<Link to="/" className="lux-btn lux-btn-primary">{t('registry.title')}</Link>} />
          )}
        </section>
      ))}

      {tab === 'matches' && (matches.error ? <ErrorState message={matches.error.message} onRetry={matches.reload} /> : matches.loading && !matches.data ? <Spinner full /> : (
        <section aria-label={t('hub.tab.matches')}>
          <p className="kars-muted"><Handshake size={16} aria-hidden="true" /> {t('hub.matches_intro', { count: matches.data.count })}</p>
          <ul className="kars-matches">
            {matches.data.matches.map((m, i) => (
              <li key={`${m.kind}-${m.car.id}-${i}`} className="kars-match">
                <div>
                  <span className="kars-tag">{t(m.kind === 'DEMAND_FOR_MY_STOCK' ? 'hub.match.demand' : 'hub.match.wanted')}</span>
                  <Link to={`/car/${m.car.id}`} className="kars-match-model">{m.car.model} {m.car.year || ''}</Link>
                  <span className="kars-muted"> — {m.car.price_text}</span>
                </div>
                <div className="kars-match-other">
                  {m.kind === 'DEMAND_FOR_MY_STOCK'
                    ? <span>{t('hub.match.for_demand', { model: m.demand.model, price: m.demand.price_text })}</span>
                    : <span>{t('hub.match.for_wanted', { model: m.wanted.model })}</span>}
                  <Link to={m.car.is_mine || m.car.sender_jid === 'MANUAL_ENTRY' ? `/publier?car=${m.car.id}` : `/car/${m.car.id}`} className="lux-btn lux-btn--sm">
                    <BellRing size={14} aria-hidden="true" /> {t('hub.match.answer')}
                  </Link>
                </div>
              </li>
            ))}
          </ul>
          {matches.data.matches.length === 0 && <EmptyState icon={<Handshake size={32} />} title={t('hub.matches_empty')} description={t('hub.matches_empty_hint')} action={<Link to="/myspace" className="lux-btn lux-btn-primary">{t('nav.myspace')}</Link>} />}
        </section>
      ))}

      {promo.data && promo.data.cars.length > 0 && (
        <section className="kars-promo" aria-label={t('hub.promo_title')}>
          <h2 className="chars-title">{t('hub.promo_title')}</h2>
          <p>{t('hub.promo_intro', { count: promo.data.total, quota: promo.data.quota == null ? '∞' : promo.data.quota })}</p>
          <ul className="kars-promo-list">
            {promo.data.cars.map((c) => (
              <li key={c.id}><Link to={`/car/${c.id}`}>{c.model}</Link> — {t('hub.promo_shown', { count: c.shown })}</li>
            ))}
          </ul>
        </section>
      )}

      <Modal open={settingsOpen} onClose={() => setSettingsOpen(false)} title={t('hub.settings')} footer={<button type="button" className="lux-btn lux-btn-primary" data-autofocus onClick={() => setSettingsOpen(false)}>{t('common.close')}</button>}>
        <p>{t('hub.settings_intro')}</p>
        <label className="kars-switch">
          <input type="checkbox" checked={visible} onChange={toggleVisibility} />
          <span>{t('hub.visible_label')}</span>
        </label>
        <p className="kars-muted kars-hint">{t('hub.settings_hint')}</p>
      </Modal>
    </div>
  );
}
