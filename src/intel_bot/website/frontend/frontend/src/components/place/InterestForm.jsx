import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import { api, fetchMyCars, notifyRefresh } from '../../lib/api';
import { useApi, useAsync } from '../../lib/hooks';
import { SelectInput, TextArea } from '../FormFields';

/** Answer a post (`POST /platform/posts/:id/interest`): message ≥ 5 chars, optional own car on a DEMAND. */
export default function InterestForm({ post }) {
  const { t } = useTranslation();
  const [form, setForm] = useState({ message: '', car_id: '' });
  const { run, pending } = useAsync();
  const isDemand = post.type === 'DEMAND';
  const mine = useApi(isDemand ? fetchMyCars : async () => [], [isDemand]);

  const submit = async (e) => {
    e.preventDefault();
    const body = { message: form.message.trim(), car_id: form.car_id || undefined };
    const { ok } = await run(() => api.post(`/platform/posts/${post.id}/interest`, body));
    if (ok) {
      toast.success(t('place.interest_sent'));
      setForm({ message: '', car_id: '' });
      notifyRefresh('place');
    }
  };

  return (
    <form className="kars-form" onSubmit={submit} aria-labelledby="interest-title">
      <h2 id="interest-title" className="chars-title">{isDemand ? t('place.answer_demand') : t('place.ask_promotion')}</h2>
      {isDemand && (mine.data || []).length > 0 && (
        <SelectInput label={t('place.propose_car')} value={form.car_id} onChange={(e) => setForm({ ...form, car_id: e.target.value })}>
          <option value="">{t('place.no_car')}</option>
          {mine.data.map((c) => <option key={c.id} value={c.id}>{c.model} {c.year || ''} — {c.price_text}</option>)}
        </SelectInput>
      )}
      <TextArea
        label={t('place.message')}
        value={form.message}
        onChange={(e) => setForm({ ...form, message: e.target.value })}
        rows={4}
        maxLength={1000}
        required
        minLength={5}
        hint={t('place.message_hint')}
      />
      <button type="submit" className="lux-btn lux-btn-primary" disabled={pending || form.message.trim().length < 5}>
        {pending ? t('common.sending') : t('place.send_interest')}
      </button>
    </form>
  );
}
