import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { api } from '../lib/api';
import { useApi } from '../lib/hooks';
import { formatMoney, formatDate } from '../lib/format';
import { EmptyState, ErrorState, Spinner } from '../components/Feedback';

/** The member's declared sales and what they earned (commission) and brought (trial bonus). */
export default function Sales() {
  const { t } = useTranslation();
  const sales = useApi(() => api.get('/sales', { silent: true }).then((r) => r.data), []);
  if (sales.error) return <ErrorState message={sales.error.message} onRetry={sales.reload} />;
  if (sales.loading && !sales.data) return <Spinner full />;
  const items = sales.data?.items || [];
  return (
    <div className="lux-container kars-page">
      <Link to="/myspace" className="kars-back"><ArrowLeft size={16} aria-hidden="true" /> {t('nav.myspace')}</Link>
      <h1 className="serif kars-title kars-title--page">{t('sales.title')}</h1>
      <p className="kars-muted">{t('sales.intro')}</p>
      {items.length === 0 && <EmptyState icon={<span aria-hidden="true">🤝</span>} title={t('sales.empty')} description={t('sales.empty_hint')} action={<Link to="/" className="lux-btn lux-btn-primary">{t('registry.title')}</Link>} />}
      {items.length > 0 && (
        <div className="kars-table-scroll">
          <table className="lux-table kars-table">
            <thead><tr><th scope="col">{t('sales.col.car')}</th><th scope="col">{t('sales.col.date')}</th><th scope="col">{t('sales.col.price')}</th><th scope="col">{t('sales.col.margin')}</th><th scope="col">{t('sales.col.commission')}</th><th scope="col">{t('sales.col.bonus')}</th></tr></thead>
            <tbody>
              {items.map((s) => (
                <tr key={s.id}>
                  <td>{s.model} {s.year || ''}</td>
                  <td>{formatDate(s.created_at)}</td>
                  <td>{s.sale_price ? formatMoney(s.sale_price) : '—'}</td>
                  <td>{s.margin_amount ? formatMoney(s.margin_amount) : '—'}</td>
                  <td>{s.commission_amount ? formatMoney(s.commission_amount) : '—'}</td>
                  <td>+{s.bonus_days} j</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
