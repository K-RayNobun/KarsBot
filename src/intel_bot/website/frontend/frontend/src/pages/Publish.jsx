import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowLeft, CalendarClock, ChevronDown, Plus, Send } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import { api, errorMessage, notifyRefresh } from '../lib/api';
import { useApi, useAsync } from '../lib/hooks';
import { CarImage } from '../components/CarCard';
import { EmptyState, ErrorState, Spinner } from '../components/Feedback';
import Modal from '../components/Modal';
import ManualListingForm from '../components/myspace/ManualListingForm';
import { useUndo } from '../components/Undo';

const MIN_DATE = () => new Date(Date.now() + 5 * 60000 - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16);

/**
 * Publier in three gestures (brief §4.1): the fiche (an existing one, or a new
 * one), the recipients, the send. The platform composes an original message;
 * price, commission and a scheduled time are options, out of the way. The
 * paced queue is invisible: a confirmation, an undo of 5 s, nothing else.
 */
export default function Publish() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { offer } = useUndo();
  const [sp] = useSearchParams();
  const requested = Number(sp.get('car')) || null;
  const direct = sp.get('direct') === '1'; // share a fiche as-is
  const [carId, setCarId] = useState(requested);
  const [contact, setContact] = useState('');
  const [groups, setGroups] = useState(new Set());
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [priceToggle, setPriceToggle] = useState(false);
  const [price, setPrice] = useState('');
  const [commissionToggle, setCommissionToggle] = useState(false);
  const [commission, setCommission] = useState('');
  const [templateId, setTemplateId] = useState(null);
  const [later, setLater] = useState(false);
  const [when, setWhen] = useState('');
  const [result, setResult] = useState(null);
  const [newOpen, setNewOpen] = useState(false);
  const { run, pending } = useAsync();

  const mine = useApi(() => api.get('/my/cars', { silent: true }).then((r) => r.data), []);
  const templates = useApi(() => api.get('/message-templates', { silent: true }).then((r) => r.data), []);

  const cars = (mine.data?.cars || []).filter((c) => !c.is_sold);
  const car = cars.find((c) => c.id === carId) || null;
  const groupList = mine.data?.groups || [];
  // First visit: the requested fiche, else the first saved one; the member's
  // publication groups are pre-selected. Nothing is sent by a page reload.
  useEffect(() => {
    if (!mine.data) return;
    if (!carId && cars.length) setCarId(cars[0].id);
    setGroups((prev) => (prev.size ? prev : new Set(groupList.filter((g) => g.selected).map((g) => g.id))));
  }, [mine.data]); // eslint-disable-line react-hooks/exhaustive-deps

  const preview = useApi(
    () => (carId
      ? api.get('/broadcast/preview', { params: { car_id: carId, price: priceToggle && price ? price : undefined, commission: commissionToggle && commission ? commission : undefined, template_id: templateId || undefined }, silent: true }).then((r) => r.data)
      : Promise.resolve(null)),
    [carId, priceToggle, price, commissionToggle, commission, templateId]
  );
  const groupsSelected = groups.size > 0 || contact.replace(/[^0-9]/g, '').length >= 5;

  if (mine.error) return <ErrorState message={mine.error.message} onRetry={mine.reload} />;
  if (mine.loading && !mine.data) return <Spinner full />;
  if (!mine.data.cars.length && !mine.loading) {
    return (
      <div className="lux-container kars-page">
        <Link to="/profil" className="kars-back"><ArrowLeft size={16} aria-hidden="true" /> {t('nav.profile')}</Link>
        <EmptyState icon={<Send size={32} />} title={t('publish.no_cars')} description={t('publish.no_cars_hint')} action={<button type="button" className="lux-btn lux-btn-primary" onClick={() => setNewOpen(true)}><Plus size={18} aria-hidden="true" /> {t('publish.new_fiche')}</button>} />
        <Modal open={newOpen} onClose={() => setNewOpen(false)} title={t('publish.new_fiche')} footer={<button type="button" className="lux-btn lux-btn-primary" data-autofocus onClick={() => setNewOpen(false)}>{t('common.close')}</button>}>
          <ManualListingForm onCreated={(id) => { setNewOpen(false); setCarId(id); mine.reload(); notifyRefresh('ads'); }} />
        </Modal>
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
      template_id: templateId || undefined,
      not_before: later && when ? new Date(when).toISOString() : undefined,
    }).then((r) => r.data));
    if (!ok) {
      if (error.response?.status === 409 && /WhatsApp/.test(error.response?.data?.error || '')) navigate('/onboarding/sync');
      else toast.error(errorMessage(error));
      return;
    }
    setResult(data);
    // Invisible pacing (brief §9.2): the message is taken care of, it will be on WhatsApp.
    toast.success(later ? t('publish.scheduled_one', { count: data.targets }) : t('publish.taken_care'));
    if (!later) {
      offer(t('publish.undo_offer', { count: data.targets }), async () => {
        await api.post('/broadcast/undo', { ids: data.outbound_ids || [] }).catch(() => {});
        toast.success(t('publish.undone'));
        notifyRefresh('hub');
      });
    }
    notifyRefresh('hub');
  };

  const reset = () => { setResult(null); setGroups(new Set()); setContact(''); };

  return (
    <div className="lux-container kars-page">
      <Link to={car ? `/car/${car.id}` : '/hub'} className="kars-back"><ArrowLeft size={16} aria-hidden="true" /> {car ? car.model : t('nav.hub')}</Link>
      <h1 className="kars-title kars-title--page">{t(direct ? 'publish.title_direct' : 'publish.title')}</h1>
      <p className="kars-muted">{t(direct ? 'publish.subtitle_direct' : 'publish.subtitle')}</p>

      <div className="kars-publish">
        {/* 1 — the fiche */}
        <section className="lux-card kars-step" aria-labelledby="pub-step-1">
          <h2 id="pub-step-1" className="chars-title"><span className="kars-step-n">1</span> {t('publish.step.car')}</h2>
          <div className="kars-fiches" role="radiogroup" aria-label={t('publish.step.car')}>
            {cars.map((c) => (
              <button key={c.id} type="button" role="radio" aria-checked={c.id === carId} className={`kars-fiche ${c.id === carId ? 'active' : ''}`} onClick={() => setCarId(c.id)}>
                <CarImage car={c} size="thumb" />
                <span className="kars-fiche-model">{c.model} {c.year || ''}</span>
                <span className="kars-muted">{c.price_text}{c.city ? ` · ${c.city}` : ''}</span>
              </button>
            ))}
            <button type="button" className="kars-fiche kars-fiche--new" onClick={() => setNewOpen(true)}>
              <Plus size={22} aria-hidden="true" />
              <span className="kars-fiche-model">{t('publish.new_fiche')}</span>
            </button>
          </div>
          {car && <Link to={`/car/${car.id}`} className="kars-muted">{t('publish.see_fiche')}</Link>}
        </section>

        {/* 2 — the recipients */}
        <section className="lux-card kars-step" aria-labelledby="pub-step-3">
          <h2 id="pub-step-3" className="chars-title"><span className="kars-step-n">2</span> {t('publish.step.targets')}</h2>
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
          {!direct && (
            <>
              <button type="button" className="kars-link-btn" aria-expanded={optionsOpen} onClick={() => setOptionsOpen((v) => !v)}>
                <ChevronDown size={16} aria-hidden="true" /> {t('publish.options')}
              </button>
              {optionsOpen && (
                <div className="kars-publish-options">
                  {templates.data?.items?.length > 0 && (
                    <label className="kars-label kars-step-field" htmlFor="pub-template">{t('publish.template_label')}
                      <select id="pub-template" className="kars-input kars-select" value={templateId || ''} onChange={(e) => setTemplateId(e.target.value ? Number(e.target.value) : null)}>
                        <option value="">{t('publish.template_standard')}</option>
                        {templates.data.items.map((tp) => <option key={tp.id} value={tp.id}>{tp.name}</option>)}
                      </select>
                    </label>
                  )}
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
                  <label className="kars-switch">
                    <input type="checkbox" checked={later} onChange={(e) => setLater(e.target.checked)} />
                    <span><CalendarClock size={14} aria-hidden="true" /> {t('publish.later_toggle')}</span>
                  </label>
                  {later && (
                    <label className="kars-label kars-step-field" htmlFor="pub-when">{t('publish.when_label')}
                      <input id="pub-when" className="kars-input" type="datetime-local" value={when} min={MIN_DATE()} onChange={(e) => setWhen(e.target.value)} />
                    </label>
                  )}
                </div>
              )}
            </>
          )}
        </section>

        {/* 3 — preview and send */}
        <section className="lux-card kars-step" aria-labelledby="pub-step-4">
          <h2 id="pub-step-4" className="chars-title"><span className="kars-step-n">3</span> {t('publish.step.preview')}</h2>
          {preview.data && <pre className="kars-preview" aria-label={t('publish.step.preview')}>{preview.data.text}</pre>}
          {!groupsSelected && <p className="kars-hint">{t('publish.no_target')}</p>}
          {result && (
            <p className="kars-publish-result" role="status"><Send size={18} aria-hidden="true" /> {t(later ? 'publish.result_scheduled' : 'publish.result_taken')}</p>
          )}
          <div className="kars-row kars-actions">
            <button type="button" className="lux-btn lux-btn-primary" onClick={send} disabled={pending || !carId || !groupsSelected || (later && !when) || Boolean(result)}>
              <Send size={18} aria-hidden="true" /> {pending ? t('common.sending') : later ? t('publish.schedule') : t('publish.send')}
            </button>
            {result && <button type="button" className="lux-btn" onClick={reset}>{t('publish.again')}</button>}
          </div>
        </section>
      </div>

      <Modal open={newOpen} onClose={() => setNewOpen(false)} title={t('publish.new_fiche')} footer={<button type="button" className="lux-btn lux-btn-primary" data-autofocus onClick={() => setNewOpen(false)}>{t('common.close')}</button>}>
        <ManualListingForm onCreated={(id) => { setNewOpen(false); setCarId(id); mine.reload(); notifyRefresh('ads'); }} />
      </Modal>
    </div>
  );
}
