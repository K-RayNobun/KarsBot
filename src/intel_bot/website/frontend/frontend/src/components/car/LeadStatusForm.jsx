import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import { api } from '../../lib/api';
import { LEAD_STATUSES, leadStatusLabel } from '../../lib/format';
import { useAsync } from '../../lib/hooks';
import { SelectInput, TextArea } from '../FormFields';

/** Lead status (PATCH /ads/:id/status { status, notes }) — status saves on change, notes on demand. */
export default function LeadStatusForm({ car }) {
  const { t } = useTranslation();
  const [status, setStatus] = useState(car.lead_status || 'NEW');
  const [notes, setNotes] = useState(car.notes || '');
  const { run, pending } = useAsync();

  useEffect(() => {
    setStatus(car.lead_status || 'NEW');
    setNotes(car.notes || '');
  }, [car.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const save = async (nextStatus, nextNotes) => {
    const { ok } = await run(() => api.patch(`/ads/${car.id}/status`, { status: nextStatus, notes: nextNotes }));
    if (ok) toast.success(t('car.lead_saved'));
  };

  return (
    <form className="kars-form kars-form--inline" onSubmit={(e) => { e.preventDefault(); save(status, notes); }}>
      <SelectInput label={t('car.lead_status')} value={status} onChange={(e) => { setStatus(e.target.value); save(e.target.value, notes); }}>
        {LEAD_STATUSES.map((s) => <option key={s} value={s}>{leadStatusLabel(s)}</option>)}
      </SelectInput>
      <TextArea label={t('car.lead_notes')} value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} maxLength={1000} />
      <button type="submit" className="lux-btn lux-btn--sm" disabled={pending}>{t('common.save')}</button>
    </form>
  );
}
