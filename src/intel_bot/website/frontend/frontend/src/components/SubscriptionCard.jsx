import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { api } from '../lib/api';
import { useApi, useRefreshListener } from '../lib/hooks';
import { formatDate, tierLabel } from '../lib/format';

/**
 * The plan of a member (brief §9.3): a date, not a countdown; what he has,
 * never what a delay costs him. The commission is only shown next to a sale.
 */
export default function SubscriptionCard() {
  const { t } = useTranslation();
  const sub = useApi(() => api.get('/subscription', { silent: true }).then((r) => r.data), []);
  useRefreshListener(['hub', 'ads'], () => sub.reload());
  const s = sub.data;
  if (!s) return <div className="kars-skeleton kars-skeleton--row" aria-hidden="true" />;
  const trial = s.trial || {};
  return (
    <section className="lux-card kars-section kars-sub" aria-labelledby="sub-title">
      <h2 id="sub-title" className="chars-title">{t('sub.title')} <span className="kars-tag">{tierLabel(s.tier)}</span></h2>
      <dl className="kars-fields kars-fields--two">
        <div className="kars-field-row"><dt>{t('sub.period')}</dt><dd>{trial.paid ? t('sub.paid') : trial.trial_end ? t('sub.until', { date: formatDate(trial.trial_end, { dateStyle: 'long' }) }) : '—'}</dd></div>
        <div className="kars-field-row"><dt>{t('sub.sales')}</dt><dd>{s.sales_total}</dd></div>
        <div className="kars-field-row"><dt>{t('sub.hub_cars')}</dt><dd>{s.hub_cars ?? '∞'}</dd></div>
        <div className="kars-field-row"><dt>{t('sub.templates')}</dt><dd>{s.templates_allowed ?? 1}</dd></div>
      </dl>
      {!trial.active && <p className="kars-hint">{t('sub.after_trial', { cars: s.stock_limit_after_trial })}</p>}
      <div className="kars-row">
        <Link to="/sales" className="lux-btn lux-btn--sm">{t('sub.see_sales')}</Link>
        <Link to="/profil" className="lux-btn lux-btn--sm">{t('nav.profile')}</Link>
      </div>
    </section>
  );
}
