import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import { api, notifyRefresh } from '../../lib/api';
import { useApi, useAsync, useTiers } from '../../lib/hooks';
import { NumberInput, SelectInput, TextArea, TextInput } from '../FormFields';

/** Manual listing (`POST /ads/manual`), limited by the tier stock quota. */
export default function ManualListingForm({ onCreated = null }) {
  const { t } = useTranslation();
  const { tier } = useTiers();
  const { run, pending } = useAsync();
  const [form, setForm] = useState(emptyForm);
  const inventories = useApi(() => api.get('/inventories', { silent: true }).then((r) => r.data), []);

  const maxStock = tier?.maxStock ?? null;
  const noStock = maxStock === 0;

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const submit = async (e) => {
    e.preventDefault();
    const body = {
      model: form.model.trim(),
      year: form.year || undefined,
      price: form.price || undefined,
      city: form.city.trim() || undefined,
      fuel: form.fuel || undefined,
      transmission: form.transmission || undefined,
      condition: form.condition || undefined,
      characteristics: form.characteristics.trim() || undefined,
      phone: form.phone || undefined,
      inventoryId: form.inventoryId || undefined,
    };
    const { ok, data } = await run(() => api.post('/ads/manual', body).then((r) => r.data));
    if (ok) {
      toast.success(t('manual.created'));
      onCreated?.(data.id);
      setForm(emptyForm());
      notifyRefresh('ads');
      inventories.reload();
    }
  };

  return (
    <section className="lux-card kars-section" aria-labelledby="manual-title">
      <h2 id="manual-title" className="chars-title">{t('manual.title')}</h2>
      <p className="kars-muted">
        {maxStock === null ? t('manual.unlimited') : t('manual.limit', { max: maxStock })}
      </p>
      {noStock && <p className="kars-inline-error">{t('manual.no_stock')}</p>}
      <form className="kars-form" onSubmit={submit}>
        <div className="kars-form-grid">
          <TextInput label={t('manual.model')} value={form.model} onChange={set('model')} required minLength={2} maxLength={200} />
          <NumberInput label={t('car.year')} value={form.year} onChange={set('year')} min={1900} max={2100} />
          <NumberInput label={t('car.price')} value={form.price} onChange={set('price')} min={0} placeholder="5000000" />
          <TextInput label={t('car.city')} value={form.city} onChange={set('city')} maxLength={80} />
          <SelectInput label={t('manual.fuel')} value={form.fuel} onChange={set('fuel')}>
            <option value="">—</option>
            {['Essence', 'Diesel', 'Hybride', 'Électrique'].map((v) => <option key={v} value={v}>{t(`fuel.${v}`)}</option>)}
          </SelectInput>
          <SelectInput label={t('manual.transmission')} value={form.transmission} onChange={set('transmission')}>
            <option value="">—</option>
            {['Manuelle', 'Automatique'].map((v) => <option key={v} value={v}>{t(`transmission.${v}`)}</option>)}
          </SelectInput>
          <SelectInput label={t('car.condition')} value={form.condition} onChange={set('condition')}>
            <option value="">—</option>
            {['O.E', 'P.C', 'O.C'].map((v) => <option key={v} value={v}>{t(`condition.${v === 'O.E' ? 'oe' : v === 'P.C' ? 'pc' : 'oc'}`)}</option>)}
          </SelectInput>
          <TextInput label={t('manual.phone')} value={form.phone} onChange={set('phone')} inputMode="tel" placeholder="2376XXXXXXXX" />
          <TextArea label={t('car.characteristics')} value={form.characteristics} onChange={set('characteristics')} rows={2} maxLength={1000} className="kars-span-2" />
          <SelectInput label={t('car.inventory')} value={form.inventoryId} onChange={set('inventoryId')} className="kars-span-2">
            <option value="">{t('common.none')}</option>
            {(Array.isArray(inventories.data) ? inventories.data : []).map((inv) => <option key={inv.id} value={inv.id}>{inv.name}</option>)}
          </SelectInput>
        </div>
        <button type="submit" className="lux-btn lux-btn-primary" disabled={pending || noStock || form.model.trim().length < 2}>
          {pending ? t('common.saving') : t('manual.submit')}
        </button>
      </form>
    </section>
  );
}

function emptyForm() {
  return { model: '', year: '', price: '', city: '', fuel: '', transmission: '', condition: '', characteristics: '', phone: '', inventoryId: '' };
}
