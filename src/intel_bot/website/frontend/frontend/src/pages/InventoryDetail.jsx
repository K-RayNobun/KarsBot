import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import { api, notifyRefresh } from '../lib/api';
import { useApi, useAsync } from '../lib/hooks';
import { EmptyState, Spinner } from '../components/Feedback';
import { CarCard } from '../components/CarCard';
import ConfirmModal from '../components/ConfirmModal';

export default function InventoryDetail() {
  const { t } = useTranslation();
  const { id } = useParams();
  const [toRemove, setToRemove] = useState(null);
  const { data, loading, error, reload } = useApi(() => api.get(`/inventories/${id}/items`, { silent: true }).then((r) => r.data), [id]);
  const { run, pending } = useAsync();

  const remove = async () => {
    const { ok } = await run(() => api.delete(`/inventories/${id}/items`, { data: { car_id: toRemove } }));
    if (ok) {
      toast.success(t('inventory.removed'));
      setToRemove(null);
      reload();
      notifyRefresh('inventories');
    }
  };

  if (loading && !data) return <Spinner full />;
  if (error) {
    return (
      <div className="lux-container kars-page">
        <EmptyState
          title={t(error.response?.status === 404 ? 'inventory.not_found' : 'common.error_generic')}
          action={<Link to="/myspace" className="lux-btn lux-btn-primary">{t('nav.myspace')}</Link>}
        />
      </div>
    );
  }
  if (!data) return null;

  const items = data.items || [];

  return (
    <div className="lux-container kars-page">
      <Link to="/myspace" className="kars-back"><ArrowLeft size={16} aria-hidden="true" /> {t('nav.myspace')}</Link>
      <header className="detail-header">
        <h1 className="serif kars-title kars-title--page">{data.inventory?.name || t('inventory.title')}</h1>
        <p className="kars-muted">
          {data.inventory?.description ? `${data.inventory.description} — ` : ''}
          {t('inventory.items', { count: items.length })}
        </p>
      </header>

      {items.length === 0 ? (
        <EmptyState title={t('inventory.empty_items')} description={t('inventory.empty_hint')} action={<Link to="/" className="lux-btn lux-btn-primary">{t('nav.home')}</Link>} />
      ) : (
        <ul className="lux-grid kars-inventory-grid">
          {items.map((car) => (
            <li key={car.id} className="kars-inventory-item">
              <CarCard car={car} />
              <button type="button" className="lux-btn lux-btn--sm lux-btn--danger" onClick={() => setToRemove(car.id)} aria-label={t('inventory.remove', { model: car.model })}>
                <Trash2 size={16} aria-hidden="true" /> {t('inventory.remove_btn')}
              </button>
            </li>
          ))}
        </ul>
      )}

      <ConfirmModal
        open={Boolean(toRemove)}
        onClose={() => setToRemove(null)}
        onConfirm={remove}
        pending={pending}
        danger
        title={t('inventory.remove_btn')}
        message={t('inventory.remove_confirm')}
        confirmLabel={t('common.delete')}
      />
    </div>
  );
}
