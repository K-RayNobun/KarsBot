import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ArrowLeft, CalendarClock, CheckCircle2, Send, Trash2, Users } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import { api, errorMessage, notifyRefresh } from '../lib/api';
import { useApi, useAsync } from '../lib/hooks';
import { CarImage } from '../components/CarCard';
import { EmptyState, ErrorState, Spinner } from '../components/Feedback';

const MIN_DATE = () => new Date(Date.now() + 5 * 60000 - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16);

/**
 * Publish a saved fiche in a few gestures: fiche -> price / commission toggles
 * -> groups and contacts -> now or later -> preview -> send. The message is
 * composed by the platform and sent as an original message, never a forward.
 */
export default function Publish() {
  const { t } = useTranslation();
  const [sp] = useSearchParams();
  const [carId, setCarId] = useState(Number(sp.get('car')) || null);
  const [contact, setContact] = useState(sp.get('to') === '1' ? '' : '');
  const [groups, setGroups] = useState(() => new Set());
  const [priceToggle, setPriceToggle] = useState(false);
  const [price, setPrice] = useState('');
  const [commissionToggle, setCommissionToggle] = useState(false);
  const [commission, setCommission] = useState('');
  const [note, setNote] = useState('');
  const [later, setLater] = useState(false);
  const [when, setWhen] = useState('');
  const [result, setResult] = useState(null);
  const { run, pending } = useAsync();

  const mine = useApi(() => api.get('/my/cars', { silent: true }).then((r) => r.data), []);
  const outbound = useApi(() => api.get('/outbound', { silent: true }).then((r) => r.data), []);

  // The selected groups default to the member's publication selection.
  const cars = mine.data?.cars || [];
  const car = cars.find((c) => c.id === carId) || null;
  const groupList = mine.data?.groups || [];
  // First visit: the first saved fiche and the member's publication groups are pre-selected.
  useEffect(() => {
    if (!mine.data) return;
    if (!carId && cars.length) setCarId(cars[0].id);
    setGroups((prev) => (prev.size ? prev : new Set(groupList.filter((g) => g.selected).map((g) => g.id))));
  }, [mine.data]); // eslint-disable-line react-hooks/exhaustive-deps

  const previewParams = {
    car_id: carId, price: priceToggle && price ? price : undefined, commission: commissionToggle && commission ? commission : undefined,
  };
  const preview = useApi(
    () => (carId ? api.get('/broadcast/preview', { params: previewParams, silent: true }).then((r) => r.data) : Promise.resolve(null)),
    [carId, priceToggle, price, commissionToggle, commission]
  );
  // Nothing is sent by a page reload: groups must be ticked explicitly.
  const groupsSelected = groups.size > 0 || Boolean(contact.replace(/[^0-9]/g, ''));

  if (mine.error) return <ErrorState message={mine.error.message} onRetry={mine.reload} />;
  if (mine.loading && !mine.data) return <Spinner full />;
  if (!cars.length && !mine.loading) {
    return (
      <div className="lux-container kars-page">
        <Link to="/myspace" className="kars-back"><ArrowLeft size={16} aria-hidden="true" /> {t('nav.myspace')}</Link>
        <EmptyState icon={<Send size={32} />} title={t('publish.no_cars')} description={t('publish.no_cars_hint')} action={<Link to="/myspace" className="lux-btn lux-btn-primary">{t('nav.myspace')}</Link>} />
      </div>
    );
  }

  const toggleGroup = (id) => setGroups((prev) => { const n = new Set(prev); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  const send = async () => {
    const { ok, data, error } = await run(() => api.post('/broadcast/compose', {
      car_id: carId,
      group_ids: [...groups],
      contacts: contact.replace(/[^0-9]/g, '').length >= 5 ? [contact] : [],
      price: priceToggle && price ? price : undefined,
      commission: commissionToggle && commission ? commission : undefined,
      note: note || undefined,
      not_before: later && when ? new Date(when).toISOString() : undefined,
    }).then((r) => r.data));
    if (ok) {
      setResult(data);
      toast.success(later ? t('publish.scheduled', { count: data.targets }) : t('publish.sent', { count: data.targets }));
      outbound.reload();
      notifyRefresh('hub');
    } else toast.error(errorMessage(error));
  };

  const cancel = async (id) => {
    const { ok, error } = await run(() => api.delete(`/outbound/${id}`));
    if (ok) { toast.success(t('publish.cancelled')); outbound.reload(); } else toast.error(errorMessage(error));
  };

  const queued = (outbound.data || []).filter((r) => r.status === 'pending');
  return (
    <div className="lux-container kars-page">
      <Link to={car ? `/car/${car.id}` : '/myspace'} className="kars-back"><ArrowLeft size={16} aria-hidden="true" /> {car ? car.model : t('nav.myspace')}</Link>
      <h1 className="serif kars-title kars-title--page">{t('publish.title')}</h1>
      <p className="kars-muted">{t('publish.subtitle')}</p>

      <div className="kars-publish">
        {/* 1 — the fiche */}
        <section className="lux-card kars-step" aria-labelledby="pub-step-1">
          <h2 id="pub-step-1" className="chars-title"><span className="kars-step-n">1</span> {t('publish.step.car')}</h2>
          <div className="kars-fiches" role="radiogroup" aria-label={t('publish.step.car')}>
            {cars.filter((c) => !c.is_sold).map((c) => (
              <button key={c.id} type="button" role="radio" aria-checked={c.id === carId} className={`kars-fiche ${c.id === carId ? 'active' : ''}`} onClick={() => setCarId(c.id)}>
                <CarImage car={c} size="thumb" />
                <span className="kars-fiche-model">{c.model} {c.year || ''}</span>
                <span className="kars-muted">{c.price_text}{c.city ? ` · ${c.city}` : ''}</span>
              </button>
            ))}
          </div>
          {car && <Link to={`/car/${car.id}`} className="kars-muted">{t('publish.see_fiche')}</Link>}
        </section>

        {/* 2 — price / commission toggles */}
        <section className="lux-card kars-step" aria-labelledby="pub-step-2">
          <h2 id="pub-step-2" className="chars-title"><span className="kars-step-n">2</span> {t('publish.step.price')}</h2>
          <label className="kars-switch">
            <input type="checkbox" checked={priceToggle} onChange={(e) => { setPriceToggle(e.target.checked); if (!e.target.checked) setPrice(''); }} />
            <span>{t('publish.price_toggle')}</span>
          </label>
          {priceToggle && (
            <label className="kars-label kars-step-field" htmlFor="pub-price">{t('publish.price_label')}
              <input id="pub-price" className="kars-input" inputMode="numeric" value={price} onChange={(e) => setPrice(e.target.value)} placeholder={car?.price_text || ''} />
            </label>
          )}
          <label className="kars-switch">
            <input type="checkbox" checked={commissionToggle} onChange={(e) => { setCommissionToggle(e.target.checked); if (!e.target.checked) setCommission(''); }} />
            <span>{t('publish.commission_toggle')}</span>
          </label>
          {commissionToggle && (
            <label className="kars-label kars-step-field" htmlFor="pub-commission">{t('publish.commission_label')}
              <input id="pub-commission" className="kars-input" value={commission} onChange={(e) => setCommission(e.target.value)} maxLength={40} placeholder="100 000" />
            </label>
          )}
          <label className="kars-label kars-step-field" htmlFor="pub-note">{t('publish.note_label')}
            <input id="pub-note" className="kars-input" value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} />
          </label>
        </section>

        {/* 3 — targets */}
        <section className="lux-card kars-step" aria-labelledby="pub-step-3">
          <h2 id="pub-step-3" className="chars-title"><span className="kars-step-n">3</span> {t('publish.step.targets')}</h2>
          <p className="kars-muted"><Users size={14} aria-hidden="true" /> {t('publish.groups_hint')}</p>
          {groupList.length === 0 && <p className="kars-muted">{t('publish.no_groups')}</p>}
          <div className="kars-group-grid">
            {groupList.map((g) => (
              <label key={g.id} className={`kars-group ${groups.has(g.id) ? 'checked' : ''}`}>
                <input type="checkbox" checked={groups.has(g.id)} onChange={() => toggleGroup(g.id)} />
                <span className="kars-group-name">{g.subject}</span>
                <span className="kars-muted">{t('participants_n', { count: g.participants_count })}</span>
              </label>
            ))}
          </div>
          <label className="kars-label kars-step-field" htmlFor="pub-contact">{t('publish.contact_label')}
            <input id="pub-contact" className="kars-input" type="tel" value={contact} onChange={(e) => setContact(e.target.value)} placeholder="2376XXXXXXXX" />
          </label>
          <p className="kars-muted kars-hint">{t('publish.contact_hint')}</p>
          <label className="kars-switch">
            <input type="checkbox" checked={later} onChange={(e) => setLater(e.target.checked)} />
            <span><CalendarClock size={14} aria-hidden="true" /> {t('publish.later_toggle')}</span>
          </label>
          {later && (
            <label className="kars-label kars-step-field" htmlFor="pub-when">{t('publish.when_label')}
              <input id="pub-when" className="kars-input" type="datetime-local" value={when} min={MIN_DATE()} onChange={(e) => setWhen(e.target.value)} />
            </label>
          )}
        </section>

        {/* 4 — preview and send */}
        <section className="lux-card kars-step" aria-labelledby="pub-step-4">
          <h2 id="pub-step-4" className="chars-title"><span className="kars-step-n">4</span> {t('publish.step.preview')}</h2>
          {preview.data && <pre className="kars-preview" aria-label={t('publish.step.preview')}>{preview.data.text}</pre>}
          {!groupsSelected && <p className="kars-hint">{t('publish.no_target')}</p>}
          {result && (
            <p className="kars-publish-result" role="status"><CheckCircle2 size={18} aria-hidden="true" /> {t('publish.result', { count: result.targets, date: result.first_send_at ? new Date(result.first_send_at).toLocaleString() : '' })}</p>
          )}
          <div className="kars-row kars-actions">
            <button type="button" className="lux-btn lux-btn-primary" onClick={send} disabled={pending || !carId || !groupsSelected || (later && !when) || Boolean(result)}>
              <Send size={18} aria-hidden="true" /> {pending ? t('common.sending') : later ? t('publish.schedule') : t('publish.send')}
            </button>
            {result && <button type="button" className="lux-btn" onClick={() => { setResult(null); setGroups(new Set()); setContact(''); }}>{t('publish.again')}</button>}
          </div>
        </section>
      </div>

      <section className="kars-detail-section" aria-labelledby="pub-scheduled">
        <h2 id="pub-scheduled" className="chars-title">{t('publish.scheduled_title', { count: queued.length })}</h2>
        {queued.length === 0 && <p className="kars-muted">{t('publish.no_scheduled')}</p>}
        <ul className="kars-outbound">
          {queued.map((r) => (
            <li key={r.id}>
              <span className="kars-outbound-to">{r.jid.includes('@g.us') ? t('publish.to_group') : t('publish.to_contact')}</span>
              <span className="kars-muted">{r.excerpt}…</span>
              <time className="kars-muted" dateTime={r.not_before}>{new Date(r.not_before).toLocaleString()}</time>
              <button type="button" className="lux-btn lux-btn--sm" onClick={() => cancel(r.id)} aria-label={t('publish.cancel')}><Trash2 size={14} aria-hidden="true" /> {t('common.cancel')}</button>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
