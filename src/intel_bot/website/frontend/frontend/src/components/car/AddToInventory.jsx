import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import { api } from '../../lib/api';
import { useApi, useAsync } from '../../lib/hooks';
import { SelectInput, TextInput } from '../FormFields';

/** Add a car to an existing inventory, or create one on the fly. */
export default function AddToInventory({ car, onChanged }) {
  const { t } = useTranslation();
  const [inventoryId, setInventoryId] = useState('');
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [addedTo, setAddedTo] = useState(null);
  const { data, loading, error, reload } = useApi(() => api.get('/inventories', { silent: true }).then((r) => r.data), []);
  const { run, pending } = useAsync();

  const list = Array.isArray(data) ? data : [];

  const add = async (invId) => {
    const { ok } = await run(() => api.post('/inventories/add', { inventory_id: invId, car_id: car.id }));
    if (ok) {
      setAddedTo(invId);
      toast.success(t('car.added_to_inventory'));
      onChanged?.();
    }
  };

  const create = async (e) => {
    e.preventDefault();
    const { ok, data: inv } = await run(() => api.post('/inventories', { name: name.trim() }));
    if (ok) {
      setName('');
      setCreating(false);
      await add(inv.id);
      reload();
    }
  };

  return (
    <div className="kars-inventory-add">
      {addedTo ? (
        <p className="kars-ok" role="status">{t('car.added_to_inventory')}</p>
      ) : (
        <>
          <div className="kars-row">
            <SelectInput label={t('car.inventory')} value={inventoryId} onChange={(e) => setInventoryId(e.target.value)} disabled={loading || creating}>
              <option value="">{loading ? t('common.loading') : t('car.inventory_pick')}</option>
              {list.map((inv) => <option key={inv.id} value={inv.id}>{inv.name} ({inv.items_count})</option>)}
            </SelectInput>
            <button type="button" className="lux-btn lux-btn--sm" onClick={() => add(inventoryId)} disabled={pending || !inventoryId || creating}>
              {t('car.add_to_inventory')}
            </button>
          </div>
          {error && <p className="kars-inline-error">{t('common.error_generic')}</p>}
          {!creating ? (
            <button type="button" className="kars-link-btn" onClick={() => setCreating(true)}>{t('car.new_inventory')}</button>
          ) : (
            <form className="kars-form kars-form--inline" onSubmit={create}>
              <TextInput label={t('inventory.name')} value={name} onChange={(e) => setName(e.target.value)} maxLength={80} required />
              <button type="submit" className="lux-btn lux-btn--sm" disabled={pending || name.trim().length < 2}>{t('common.create')}</button>
              <button type="button" className="lux-btn lux-btn--sm" onClick={() => setCreating(false)}>{t('common.cancel')}</button>
            </form>
          )}
        </>
      )}
    </div>
  );
}
