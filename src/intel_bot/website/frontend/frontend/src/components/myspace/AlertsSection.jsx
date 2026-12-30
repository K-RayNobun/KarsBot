import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Bell, BellOff, Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import { api, notifyRefresh } from '../../lib/api';
import { useApi, useAsync, useRefreshListener, useTiers } from '../../lib/hooks';
import { formatDate, formatMoney } from '../../lib/format';
import { EmptyState, Skeleton } from '../Feedback';
import { NumberInput, TextInput } from '../FormFields';
import ConfirmModal from '../ConfirmModal';

function WantedForm({ wanted, reload }) {
  const { t } = useTranslation();
  const { tier } = useTiers();
  const [form, setForm] = useState({ model: '', min_year: '', max_year: '', max_price: '' });
  const [toDelete, setToDelete] = useState(null);
  const { run, pending } = useAsync();

  const slots = wanted.length;
  const maxSlots = tier?.maxAlertSlots ?? null;
  const full = maxSlots !== null && slots >= maxSlots;

  const create = async (e) => {
    e.preventDefault();
    const body = {
      model: form.model.trim(),
      min_year: form.min_year || undefined,
      max_year: form.max_year || undefined,
      max_price: form.max_price || undefined,
    };
    const { ok } = await run(() => api.post('/wanted-cars', body));
    if (ok) {
      toast.success(t('alerts.wanted_created'));
      setForm({ model: '', min_year: '', max_year: '', max_price: '' });
      reload();
    }
  };

  const remove = async () => {
    const { ok } = await run(() => api.delete(`/wanted-cars/${toDelete.id}`));
    if (ok) {
      toast.success(t('alerts.wanted_deleted'));
      setToDelete(null);
      reload();
    }
  };

  return (
    <div className="kars-detail-section">
      <h3 className="kars-subtitle">
        {t('alerts.wanted_title')}
        {maxSlots !== null && <span className="kars-muted"> ({t('alerts.slots', { used: slots, max: maxSlots })})</span>}
      </h3>
      <ul className="kars-wanted-list">
        {wanted.map((w) => (
          <li key={w.id} className="kars-wanted-item">
            <span>
              <strong>{w.make || w.model}</strong>
              {w.min_year || w.max_year ? <span className="kars-muted"> · {w.min_year || ''}–{w.max_year || ''}</span> : null}
              {w.max_price ? <span className="kars-muted"> · ≤ {formatMoney(w.max_price)}</span> : null}
            </span>
            <button type="button" className="kars-icon-btn" onClick={() => setToDelete(w)} aria-label={t('alerts.delete_wanted', { model: w.model })}>
              <Trash2 size={18} aria-hidden="true" />
            </button>
          </li>
        ))}
      </ul>
      {full ? (
        <p className="kars-hint">{t('alerts.slots_full', { max: maxSlots, count: maxSlots })}</p>
      ) : (
        <form className="kars-form kars-form--inline" onSubmit={create}>
          <TextInput label={t('alerts.model')} value={form.model} onChange={(e) => setForm({ ...form, model: e.target.value })} placeholder="Toyota Rav4" required maxLength={120} />
          <NumberInput label={t('alerts.min_year')} value={form.min_year} onChange={(e) => setForm({ ...form, min_year: e.target.value })} min={1900} max={2100} />
          <NumberInput label={t('alerts.max_year')} value={form.max_year} onChange={(e) => setForm({ ...form, max_year: e.target.value })} min={1900} max={2100} />
          <NumberInput label={t('alerts.max_price')} value={form.max_price} onChange={(e) => setForm({ ...form, max_price: e.target.value })} min={0} />
          <button type="submit" className="lux-btn lux-btn--sm lux-btn-primary" disabled={pending || form.model.trim().length < 2}>{t('alerts.add')}</button>
        </form>
      )}
      <ConfirmModal
        open={Boolean(toDelete)}
        onClose={() => setToDelete(null)}
        onConfirm={remove}
        pending={pending}
        danger
        title={t('alerts.wanted_title')}
        message={t('alerts.delete_confirm', { model: toDelete?.model })}
        confirmLabel={t('common.delete')}
      />
    </div>
  );
}

/** Alerts + notifications + wanted cars (`GET /alerts`). */
export default function AlertsSection({ onUnread }) {
  const { t } = useTranslation();
  const { run, pending } = useAsync();
  const { data, loading, error, reload } = useApi(() => api.get('/alerts', { silent: true }).then((r) => r.data), []);

  useRefreshListener(['alerts', 'notifications'], reload);

  const alerts = data?.alerts || [];
  const notifications = data?.notifications || [];
  const wanted = data?.wanted || [];
  const unread = notifications.filter((n) => !n.read_at).length;

  const markRead = async () => {
    const { ok } = await run(() => api.post('/notifications/read'));
    if (ok) {
      toast.success(t('alerts.marked_read'));
      reload();
      notifyRefresh('notifications');
    }
  };

  return (
    <section className="lux-card kars-section" aria-labelledby="alerts-title">
      <div className="kars-row kars-row--between">
        <h2 id="alerts-title" className="chars-title"><Bell size={16} aria-hidden="true" /> {t('alerts.title')}</h2>
        {unread > 0 && (
          <button type="button" className="lux-btn lux-btn--sm" onClick={markRead} disabled={pending}>
            <BellOff size={16} aria-hidden="true" /> {t('alerts.mark_read', { count: unread })}
          </button>
        )}
      </div>

      {loading && Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="kars-skeleton--row" />)}
      {error && <p className="kars-inline-error">{error.message}</p>}

      {!loading && !error && (
        <>
          <div className="kars-detail-section">
            <h3 className="kars-subtitle">{t('alerts.recent')}</h3>
            {alerts.length === 0 && notifications.length === 0 ? (
              <EmptyState title={t('alerts.empty')} description={t('alerts.empty_hint')} />
            ) : (
              <ul className="kars-alert-list">
                {alerts.map((a) => (
                  <li key={`a-${a.id}`}>
                    <Link to={`/car/${a.car_id}`} className="kars-alert">
                      <span className={`kars-tag ${a.read_at ? 'kars-tag--muted' : 'kars-tag--new'}`}>{a.alert_type?.replace(/_/g, ' ')}</span>
                      <span className="kars-alert-msg">{a.message || `${a.model} ${a.price_text || ''} ${a.city || ''}`}</span>
                      <time dateTime={a.created_at} className="kars-muted">{formatDate(a.created_at)}</time>
                    </Link>
                  </li>
                ))}
                {notifications.map((n) => {
                  const to = n.post_id ? `/place/${n.post_id}` : n.car_id ? `/car/${n.car_id}` : null;
                  const body = (
                    <>
                      <span className={`kars-tag ${n.read_at ? 'kars-tag--muted' : 'kars-tag--new'}`}>{n.type?.replace(/_/g, ' ')}</span>
                      <span className="kars-alert-msg"><strong>{n.title}</strong>{n.body ? ` — ${n.body}` : ''}</span>
                      <time dateTime={n.created_at} className="kars-muted">{formatDate(n.created_at)}</time>
                    </>
                  );
                  return (
                    <li key={`n-${n.id}`}>
                      {to ? <Link to={to} className="kars-alert">{body}</Link> : <div className="kars-alert">{body}</div>}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
          <WantedForm wanted={wanted} reload={reload} />
        </>
      )}
    </section>
  );
}
