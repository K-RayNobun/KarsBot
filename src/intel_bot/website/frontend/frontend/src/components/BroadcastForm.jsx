import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import { api } from '../lib/api';
import { useAsync } from '../lib/hooks';
import { SelectInput, TextArea } from './FormFields';

/** Send a message to one of my selected WhatsApp groups (`POST /broadcast`, 202). */
export default function BroadcastForm({ groups, onSent }) {
  const { t } = useTranslation();
  const [form, setForm] = useState({ groupId: '', message: '' });
  const { run, pending } = useAsync();

  const submit = async (e) => {
    e.preventDefault();
    const { ok } = await run(() => api.post('/broadcast', { groupId: form.groupId, message: form.message }));
    if (ok) {
      toast.success(t('broadcast.sent'));
      setForm((f) => ({ ...f, message: '' }));
      onSent?.();
    }
  };

  if (!groups.length) {
    return <p className="kars-hint">{t('broadcast.no_group')}</p>;
  }

  return (
    <form className="kars-form" onSubmit={submit}>
      <SelectInput
        label={t('broadcast.group')}
        value={form.groupId}
        onChange={(e) => setForm({ ...form, groupId: e.target.value })}
        required
      >
        <option value="">{t('broadcast.pick_group')}</option>
        {groups.map((g) => (
          <option key={g.id} value={g.id}>{g.subject || g.id}</option>
        ))}
      </SelectInput>
      <TextArea
        label={t('broadcast.message')}
        value={form.message}
        onChange={(e) => setForm({ ...form, message: e.target.value })}
        maxLength={4000}
        rows={4}
        required
        hint={t('broadcast.hint')}
      />
      <button type="submit" className="lux-btn lux-btn-primary" disabled={pending || !form.groupId || form.message.trim().length < 2}>
        {pending ? t('common.sending') : t('broadcast.submit')}
      </button>
    </form>
  );
}
