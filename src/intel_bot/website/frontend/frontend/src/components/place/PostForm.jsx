import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import { api, fetchMyCars, notifyRefresh } from '../../lib/api';
import { useApi, useAsync } from '../../lib/hooks';
import { NumberInput, SelectInput, TextArea, TextInput } from '../FormFields';

/** Publish a recherche (DEMAND) or promote a vehicle (PROMOTION) — `POST /platform/posts`. */
export default function PostForm({ type, onCreated }) {
  const { t } = useTranslation();
  const [form, setForm] = useState({ title: '', description: '', make: '', model: '', min_year: '', max_year: '', budget_min: '', budget_max: '', city: '', car_id: '', contact_pref: 'IN_APP' });
  const { run, pending } = useAsync();
  const mine = useApi(fetchMyCars, [type]);

  const isPromotion = type === 'PROMOTION';
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const pickCar = (e) => {
    const car = (mine.data || []).find((c) => String(c.id) === e.target.value);
    setForm((f) => ({
      ...f,
      car_id: e.target.value,
      title: f.title || (car ? `${car.model} ${car.year || ''}`.trim() : f.title),
      city: f.city || car?.city || '',
      budget_min: f.budget_min || car?.price || '',
      budget_max: f.budget_max || car?.price || '',
    }));
  };

  const submit = async (e) => {
    e.preventDefault();
    const body = {
      type,
      title: form.title.trim(),
      description: form.description.trim() || undefined,
      make: form.make.trim() || undefined,
      model: form.model.trim() || undefined,
      min_year: form.min_year || undefined,
      max_year: form.max_year || undefined,
      budget_min: form.budget_min || undefined,
      budget_max: form.budget_max || undefined,
      city: form.city.trim() || undefined,
      contact_pref: form.contact_pref,
    };
    if (isPromotion && form.car_id) body.car_id = form.car_id;
    const { ok, data } = await run(() => api.post('/platform/posts', body));
    if (ok) {
      toast.success(t('place.published'));
      notifyRefresh('place');
      onCreated?.(data);
    }
  };

  return (
    <form className="kars-form" onSubmit={submit}>
      <p className="kars-muted">{isPromotion ? t('place.promo_help') : t('place.demand_help')}</p>
      <div className="kars-form-grid">
        {isPromotion && (
          <SelectInput label={t('place.pick_car')} value={form.car_id} onChange={pickCar} className="kars-span-2">
            <option value="">{t('place.no_car')}</option>
            {(mine.data || []).map((c) => <option key={c.id} value={c.id}>{c.model} {c.year || ''} — {c.price_text}</option>)}
          </SelectInput>
        )}
        <TextInput label={t('place.title')} value={form.title} onChange={set('title')} required minLength={2} maxLength={120} className="kars-span-2" />
        <TextArea label={t('place.description')} value={form.description} onChange={set('description')} rows={3} maxLength={2000} className="kars-span-2" />
        <TextInput label={t('place.make')} value={form.make} onChange={set('make')} maxLength={60} />
        <TextInput label={t('place.model')} value={form.model} onChange={set('model')} maxLength={60} />
        <NumberInput label={t('alerts.min_year')} value={form.min_year} onChange={set('min_year')} min={1900} max={2100} />
        <NumberInput label={t('alerts.max_year')} value={form.max_year} onChange={set('max_year')} min={1900} max={2100} />
        <NumberInput label={t('place.budget_min')} value={form.budget_min} onChange={set('budget_min')} min={0} />
        <NumberInput label={t('place.budget_max')} value={form.budget_max} onChange={set('budget_max')} min={0} />
        <TextInput label={t('car.city')} value={form.city} onChange={set('city')} maxLength={80} />
        <SelectInput label={t('place.contact_pref')} value={form.contact_pref} onChange={set('contact_pref')}>
          <option value="IN_APP">{t('place.contact_in_app')}</option>
          <option value="WHATSAPP">{t('place.contact_whatsapp')}</option>
        </SelectInput>
      </div>
      <button type="submit" className="lux-btn lux-btn-primary" disabled={pending || form.title.trim().length < 2}>
        {pending ? t('common.saving') : t('place.publish_btn')}
      </button>
    </form>
  );
}
