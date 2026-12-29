import { useState } from 'react';
import { Link } from 'react-router-dom';
import { FolderOpen, Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import { api, notifyRefresh } from '../../lib/api';
import { useApi, useAsync } from '../../lib/hooks';
import { EmptyState, Skeleton } from '../Feedback';
import { TextInput } from '../FormFields';
import ConfirmModal from '../ConfirmModal';

/** Custom inventories: create, open, delete. */
export default function InventoriesSection() {
  const { t } = useTranslation();
  const [form, setForm] = useState({ name: '', description: '' });
  const [toDelete, setToDelete] = useState(null);
  const { data, loading, error, reload } = useApi(() => api.get('/inventories', { silent: true }).then((r) => r.data), []);
  const { run, pending } = useAsync();

  const list = Array.isArray(data) ? data : [];

  const create = async (e) => {
    e.preventDefault();
    const { ok } = await run(() => api.post('/inventories', { name: form.name.trim(), description: form.description.trim() || undefined }));
    if (ok) {
      toast.success(t('inventory.created'));
      setForm({ name: '', description: '' });
      reload();
      notifyRefresh('inventories');
    }
  };

  const remove = async () => {
    const { ok } = await run(() => api.delete(`/inventories/${toDelete.id}`));
    if (ok) {
      toast.success(t('inventory.deleted'));
      setToDelete(null);
      reload();
      notifyRefresh('inventories');
    }
  };

  return (
    <section className="lux-card kars-section" aria-labelledby="inv-title">
      <h2 id="inv-title" className="chars-title">{t('inventory.title')}</h2>

      <form className="kars-form kars-form--inline" onSubmit={create}>
        <TextInput label={t('inventory.name')} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} maxLength={80} required />
        <TextInput label={t('inventory.description')} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} maxLength={300} />
        <button type="submit" className="lux-btn lux-btn--sm lux-btn-primary" disabled={pending || form.name.trim().length < 2}>{t('common.create')}</button>
      </form>

      {loading && Array.from({ length: 3 }, (_, i) => <Skeleton key={i} className="kars-skeleton--row" />)}
      {error && <p className="kars-inline-error">{error.message}</p>}
      {!loading && !error && list.length === 0 && <EmptyState icon={<FolderOpen size={28} />} title={t('inventory.empty')} description={t('inventory.empty_hint')} />}
      <ul className="kars-inv-list">
        {list.map((inv) => (
          <li key={inv.id} className="kars-inv-item">
            <Link to={`/inventory/${inv.id}`} className="kars-inv-link">
              <FolderOpen size={18} aria-hidden="true" />
              <span>
                <strong>{inv.name}</strong>
                {inv.description && <span className="kars-muted"> — {inv.description}</span>}
              </span>
              <span className="kars-tag">{t('inventory.items', { count: inv.items_count ?? 0 })}</span>
            </Link>
            <button type="button" className="kars-icon-btn" onClick={() => setToDelete(inv)} aria-label={t('inventory.delete', { name: inv.name })}>
              <Trash2 size={18} aria-hidden="true" />
            </button>
          </li>
        ))}
      </ul>

      <ConfirmModal
        open={Boolean(toDelete)}
        onClose={() => setToDelete(null)}
        onConfirm={remove}
        pending={pending}
        danger
        title={t('inventory.delete_title')}
        message={t('inventory.delete_confirm', { name: toDelete?.name })}
        confirmLabel={t('common.delete')}
      />
    </section>
  );
}
