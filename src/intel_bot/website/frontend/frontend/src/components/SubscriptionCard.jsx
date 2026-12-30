import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useApi, useRefreshListener } from '../lib/hooks';
import { api } from '../lib/api';
import { tierLabel } from '../lib/format';

/**
 * The living trial counter: days left out of what was granted, the next
 * bonus, the declared sales and the commission total. Shown in the personal
 * space and summarised as a pill in the navbar.
 */
export default function SubscriptionCard({ compact = false }) {
  const { t } = useTranslation();
  const sub = useApi(() => api.get('/subscription', { silent: true }).then((r) => r.data), []);
  useRefreshListener(['hub', 'ads'], () => sub.reload());
  const s = sub.data;
  if (!s) return <div className="kars-skeleton kars-skeleton--row" aria-hidden="true" />;

  const trial = s.trial || {};
  const pct = trial.daysLeft == null ? 100 : Math.round((trial.daysLeft / trial.granted) * 100);
  const pill = (
    <span className={`kars-pill ${trial.active ? 'kars-pill--ok' : 'kars-pill--warn'}`} role="status" title={t('sub.trial_label')}>
      <span className="kars-dot" aria-hidden="true" />
      {trial.active ? t('sub.days_left', { days: trial.daysLeft }) : t('sub.trial_over')}
    </span>
  );
  if (compact) return <Link to="/myspace" className="kars-sub-pill">{pill}</Link>;

  return (
    <section className="lux-card kars-section kars-sub" aria-labelledby="sub-title">
      <h2 id="sub-title" className="chars-title">{t('sub.title')} <span className="kars-tag">{tierLabel(s.tier)}</span></h2>
      {pill}
      <div className="kars-progress" role="progressbar" aria-valuemin={0} aria-valuemax={trial.granted} aria-valuenow={Math.min(trial.granted, trial.granted - trial.daysLeft)} aria-label={t('sub.trial_label')}>
        <span style={{ width: `${pct}%` }} />
      </div>
      <p className="kars-muted">{t('sub.trial_explain', { base: trial.base_days, granted: trial.granted, max: trial.max_days })}</p>
      {trial.active && trial.sales_left_for_bonus > 0 && <p className="kars-hint">{t('sub.bonus_next', { days: trial.bonus_per_sale, sales: trial.sales_left_for_bonus, count: trial.sales_left_for_bonus })}</p>}
      {!trial.active && <p className="kars-hint">{t('sub.after_trial', { cars: s.stock_limit_after_trial })}</p>}
      <dl className="kars-fields kars-fields--two">
        <div className="kars-field-row"><dt>{t('sub.sales')}</dt><dd>{s.sales_total}</dd></div>
        <div className="kars-field-row"><dt>{t('sub.commission')}</dt><dd>{s.commission_total ? `${s.commission_total.toLocaleString('fr-FR')} FCFA` : '—'} ({Math.round(s.commission_rate * 100)} %)</dd></div>
        <div className="kars-field-row"><dt>{t('sub.delay')}</dt><dd>{s.demand_delay_minutes ? t('sub.delay_n', { hours: s.demand_delay_minutes / 60 }) : t('sub.delay_live')}</dd></div>
        <div className="kars-field-row"><dt>{t('sub.hub_cars')}</dt><dd>{s.hub_cars ?? '∞'}</dd></div>
      </dl>
      <Link to="/sales" className="lux-btn lux-btn--sm">{t('sub.see_sales')}</Link>
    </section>
  );
}
