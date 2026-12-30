import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, CheckCircle2, MapPin, MessageCircle, Send, Tag, Zap } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import { api, errorMessage, notifyRefresh } from '../lib/api';
import { useApi, useAsync } from '../lib/hooks';
import { useAuth } from '../lib/auth.jsx';
import { conditionLabel, formatDate, formatMoney, quoteDelta, waLink } from '../lib/format';
import { Badges } from '../components/CarCard';
import { EmptyState, Spinner } from '../components/Feedback';
import Modal from '../components/Modal';
import CarGallery from '../components/car/CarGallery';
import LeadStatusForm from '../components/car/LeadStatusForm';
import AddToInventory from '../components/car/AddToInventory';

function chips(car) {
  return String(car.characteristics || '').split(/\s*[|;,]\s*/).map((s) => s.trim()).filter(Boolean);
}

export default function CarDetail() {
  const { t } = useTranslation();
  const { id } = useParams();
  const { user } = useAuth();
  const [confirmSold, setConfirmSold] = useState(false);
  const [sale, setSale] = useState({ sale_price: '', margin: '' });
  const [soldResult, setSoldResult] = useState(null);
  const [flashOpen, setFlashOpen] = useState(false);
  const [urgentOpen, setUrgentOpen] = useState(false);
  const [flashForm, setFlashForm] = useState({ hours: 48, price: '' });
  const [urgentUntil, setUrgentUntil] = useState('');
  const { run, pending } = useAsync();
  const { data: car, loading, error, reload } = useApi(() => api.get(`/ads/${id}`, { silent: true }).then((r) => r.data), [id]);
  const subscription = useApi(() => api.get('/subscription', { silent: true }).then((r) => r.data), []);

  useEffect(() => { setConfirmSold(false); setSoldResult(null); setFlashOpen(false); setUrgentOpen(false); }, [id]);

  if (loading && !car) return <Spinner full />;
  if (error) {
    return (
      <div className="lux-container kars-page">
        <EmptyState
          title={t(error.response?.status === 404 ? 'car.not_found' : 'common.error_generic')}
          action={<Link to="/" className="lux-btn lux-btn-primary">{t('common.back_home')}</Link>}
        />
      </div>
    );
  }
  if (!car) return null;

  const isVisitor = Boolean(user?.isVisitor);
  const contact = car.contact_visible ? waLink(car.phone || car.sender_jid) : null;
  const fields = [
    [t('car.year'), car.year],
    [t('car.city'), car.city],
    [t('car.condition'), car.condition ? conditionLabel(car.condition) : null],
    [t('car.brand'), car.brand],
    [t('car.price'), car.price_text],
    [t('car.published'), formatDate(car.created_at)],
    [t('car.group'), car.group_name],
  ].filter(([, v]) => v);

  // Declared sale: the price and the margin are optional, the commission and
  // the trial bonus are computed by the platform and shown before closing.
  const rate = Number(subscription.data?.commission_rate ?? 0.15);
  const bonusPerSale = Number(subscription.data?.trial?.bonus_per_sale ?? 15);
  const marginNumber = parseInt(String(sale.margin || '').replace(/[^0-9]/g, ''), 10);

  const markSold = async () => {
    const { ok, data } = await run(() => api.post(`/ads/${car.id}/sold`, {
      sale_price: sale.sale_price || undefined,
      margin: sale.margin || undefined,
    }).then((r) => r.data));
    if (ok) {
      setSoldResult(data);
      toast.success(t('car.marked_sold'));
      setConfirmSold(false);
      reload();
      notifyRefresh('hub');
    }
  };

  const setFlash = async () => {
    const { ok } = await run(() => api.post(`/ads/${car.id}/flash`, { hours: flashForm.hours, price: flashForm.price || undefined }));
    if (ok) { toast.success(t('car.flash_set')); setFlashOpen(false); reload(); }
  };
  const clearFlash = async () => {
    const { ok } = await run(() => api.delete(`/ads/${car.id}/flash`));
    if (ok) { toast.success(t('car.flash_cleared')); reload(); }
  };
  const setUrgent = async () => {
    if (!urgentUntil) return;
    const { ok, error } = await run(() => api.post(`/ads/${car.id}/urgent`, { until: new Date(urgentUntil).toISOString() }));
    if (ok) { toast.success(t('car.urgent_set')); setUrgentOpen(false); reload(); } else toast.error(errorMessage(error));
  };
  const clearUrgent = async () => {
    const { ok } = await run(() => api.delete(`/ads/${car.id}/urgent`));
    if (ok) { toast.success(t('car.urgent_cleared')); reload(); }
  };

  const delta = quoteDelta(car);
  const ownListing = car.is_mine && car.is_direct && !car.is_sold;

  return (
    <div className="lux-container kars-page">
      <Link to="/" className="kars-back"><ArrowLeft size={16} aria-hidden="true" /> {t('registry.title')}</Link>

      <div className="kars-detail">
        <CarGallery car={car} />

        <section className="kars-detail-main" aria-labelledby="car-title">
          <Badges car={car} showMine />
          <h1 id="car-title" className="serif kars-title kars-title--page">{car.model || '—'}</h1>
          <p className="kars-price kars-price--big">{car.price_text || t('car.price_on_request')}</p>
          {car.city && <p className="kars-muted"><MapPin size={14} aria-hidden="true" /> {car.city}</p>}

          {car.quote?.median && (
            <div className={`kars-quote ${delta !== null && delta <= -8 ? 'kars-quote--under' : ''}`}>
              <span className="kars-quote-label">{t('car.quote')}</span>
              <span className="kars-quote-range">{formatMoney(car.quote.low)} – {formatMoney(car.quote.high)}</span>
              {delta !== null && (
                <span className="kars-quote-delta">
                  {delta < 0 ? t('car.quote_under', { pct: Math.abs(delta) }) : delta > 0 ? t('car.quote_over', { pct: delta }) : t('car.quote_at')}
                </span>
              )}
              <span className="kars-quote-sample">{t('car.quote_sample', { count: car.quote.sample })}</span>
            </div>
          )}
          {car.flash_until && !car.is_sold && (
            <p className="kars-muted"><Zap size={14} aria-hidden="true" /> {t('car.flash_until', { date: formatDate(car.flash_until) })}</p>
          )}
          {car.urgent_until && !car.is_sold && (
            <p className="kars-muted">{t('car.urgent_until', { date: formatDate(car.urgent_until) })}</p>
          )}

          <dl className="kars-fields">
            {fields.map(([k, v]) => (
              <div key={k} className="kars-field-row">
                <dt>{k}</dt>
                <dd>{v}</dd>
              </div>
            ))}
          </dl>

          {chips(car).length > 0 && (
            <div className="kars-chips" aria-label={t('car.characteristics')}>
              {chips(car).map((c) => <span key={c} className="kars-chip">{c}</span>)}
            </div>
          )}

          <div className="kars-row kars-actions">
            {contact ? (
              <a href={contact} className="lux-btn lux-btn-primary" target="_blank" rel="noopener noreferrer">
                <MessageCircle size={18} aria-hidden="true" /> {t('car.contact')}
              </a>
            ) : (
              <span className="kars-tag kars-tag--muted" title={t('car.via_platform_hint')}>{t('car.via_platform')}</span>
            )}
            {ownListing && (
              <>
                <Link to={`/publier?car=${car.id}`} className="lux-btn lux-btn-primary">
                  <Send size={18} aria-hidden="true" /> {t('car.publish')}
                </Link>
                <button type="button" className="lux-btn" onClick={() => setConfirmSold(true)}>
                  <CheckCircle2 size={18} aria-hidden="true" /> {t('car.mark_sold')}
                </button>
              </>
            )}
          </div>

          {ownListing && (
            <div className="kars-row kars-owner-actions">
              {car.flash_until
                ? <button type="button" className="lux-btn lux-btn--sm" onClick={clearFlash}>{t('car.flash_clear')}</button>
                : <button type="button" className="lux-btn lux-btn--sm" onClick={() => setFlashOpen(true)}><Zap size={16} aria-hidden="true" /> {t('car.flash_set')}</button>}
              {car.urgent_until
                ? <button type="button" className="lux-btn lux-btn--sm" onClick={clearUrgent}>{t('car.urgent_clear')}</button>
                : <button type="button" className="lux-btn lux-btn--sm" onClick={() => setUrgentOpen(true)}>{t('car.urgent_set')}</button>}
            </div>
          )}

          {!isVisitor && (
            <div className="kars-detail-section">
              <h2 className="chars-title"><Tag size={16} aria-hidden="true" /> {t('car.lead')}</h2>
              <LeadStatusForm car={car} />
              <AddToInventory car={car} />
            </div>
          )}

          {car.source_messages?.length > 0 && (
            <div className="kars-detail-section">
              <h2 className="chars-title">{t('car.source_messages')}</h2>
              <ul className="kars-messages">
                {car.source_messages.map((m, i) => (
                  <li key={m.id || i}>
                    <div className="kars-message-meta">
                      <strong>{m.push_name || m.sender || t('car.unknown_sender')}</strong>
                      <time dateTime={m.timestamp}>{formatDate(m.timestamp)}</time>
                    </div>
                    <p>{m.text || m.content || ''}</p>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
      </div>

      <Modal
        open={confirmSold}
        onClose={() => setConfirmSold(false)}
        title={t('car.mark_sold')}
        footer={(
          <>
            <button type="button" className="lux-btn" onClick={() => setConfirmSold(false)}>{t('common.cancel')}</button>
            <button type="button" className="lux-btn lux-btn-primary" onClick={markSold} disabled={pending}>{t('common.confirm')}</button>
          </>
        )}
      >
        <p>{t('car.mark_sold_confirm', { model: car.model })}</p>
        <div className="kars-form kars-form--two">
          <label className="kars-label" htmlFor="sold-price">{t('car.sale_price')}
            <input id="sold-price" className="kars-input" inputMode="numeric" value={sale.sale_price} onChange={(e) => setSale({ ...sale, sale_price: e.target.value })} placeholder="9 500 000" />
          </label>
          <label className="kars-label" htmlFor="sold-margin">{t('car.sale_margin')}
            <input id="sold-margin" className="kars-input" inputMode="numeric" value={sale.margin} onChange={(e) => setSale({ ...sale, margin: e.target.value })} placeholder="250 000" />
          </label>
        </div>
        <p className="kars-muted kars-hint">
          {t('car.sale_commission', { rate: Math.round(rate * 100), amount: Number.isFinite(marginNumber) ? formatMoney(Math.round(marginNumber * rate)) : '—' })}
          {' — '}
          {t('car.sale_bonus', { days: bonusPerSale })}
        </p>
      </Modal>

      <Modal
        open={Boolean(soldResult)}
        onClose={() => setSoldResult(null)}
        title={t('car.sold_title')}
        footer={<button type="button" className="lux-btn lux-btn-primary" data-autofocus onClick={() => setSoldResult(null)}>{t('common.understood')}</button>}
      >
        {soldResult && (
          <ul className="kars-result">
            <li>{t('car.sold_bonus', { days: soldResult.bonus_days, count: soldResult.bonus_days })}</li>
            <li>{t('car.sold_commission', { amount: soldResult.commission_amount ? formatMoney(soldResult.commission_amount) : t('car.sold_no_margin') })}</li>
            <li>{t('car.sold_public')}</li>
          </ul>
        )}
      </Modal>

      <Modal
        open={flashOpen}
        onClose={() => setFlashOpen(false)}
        title={t('car.flash_title')}
        footer={(
          <>
            <button type="button" className="lux-btn" onClick={() => setFlashOpen(false)}>{t('common.cancel')}</button>
            <button type="button" className="lux-btn lux-btn-primary" onClick={setFlash} disabled={pending}>{t('car.flash_confirm')}</button>
          </>
        )}
      >
        <p className="kars-muted">{t('car.flash_explain', { model: car.model })}</p>
        <div className="kars-form kars-form--two">
          <label className="kars-label" htmlFor="flash-hours">{t('car.flash_hours')}
            <select id="flash-hours" className="kars-input kars-select" value={flashForm.hours} onChange={(e) => setFlashForm({ ...flashForm, hours: Number(e.target.value) })}>
              {[24, 48, 72].map((h) => <option key={h} value={h}>{t('car.flash_hours_n', { count: h })}</option>)}
            </select>
          </label>
          <label className="kars-label" htmlFor="flash-price">{t('car.flash_price')}
            <input id="flash-price" className="kars-input" inputMode="numeric" value={flashForm.price} onChange={(e) => setFlashForm({ ...flashForm, price: e.target.value })} placeholder={car.price_text || ''} />
          </label>
        </div>
      </Modal>

      <Modal
        open={urgentOpen}
        onClose={() => setUrgentOpen(false)}
        title={t('car.urgent_title')}
        footer={(
          <>
            <button type="button" className="lux-btn" onClick={() => setUrgentOpen(false)}>{t('common.cancel')}</button>
            <button type="button" className="lux-btn lux-btn-primary" onClick={setUrgent} disabled={pending || !urgentUntil}>{t('common.confirm')}</button>
          </>
        )}
      >
        <p className="kars-muted">{t('car.urgent_explain', { model: car.model })}</p>
        <label className="kars-label" htmlFor="urgent-date">{t('car.urgent_date')}
          <input id="urgent-date" type="date" className="kars-input" value={urgentUntil} min={new Date().toISOString().slice(0, 10)} onChange={(e) => setUrgentUntil(e.target.value)} />
        </label>
      </Modal>
    </div>
  );
}
