import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, Ban, CheckCircle2, Eye, Flag, HandCoins, MapPin, Search, Send, Tag, Zap } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import { api, errorMessage, notifyRefresh } from '../lib/api';
import { useApi, useAsync } from '../lib/hooks';
import { useAuth } from '../lib/auth.jsx';
import { conditionLabel, formatDate, formatMoney, originLabel, quoteDelta } from '../lib/format';
import { Badges } from '../components/CarCard';
import { EmptyState, Spinner } from '../components/Feedback';
import Modal from '../components/Modal';
import { ExchangeSheet, ComparablesSheet, ReportSheet } from '../components/hub/Sheets';
import { useUndo } from '../components/Undo';
import CarGallery from '../components/car/CarGallery';
import LeadStatusForm from '../components/car/LeadStatusForm';
import AddToInventory from '../components/car/AddToInventory';

function chips(car) {
    return String(car.characteristics || '').split(/\s*[|;,]\s*/).map((s) => s.trim()).filter(Boolean);
}

/**
 * The page of a listing. The actions follow the brief: the WhatsApp answer
 * stays inside Kars (a queued reply), a sale is declared at once with an
 * undo, the cote opens the comparables, a listing is reported in one gesture.
 */
export default function CarDetail() {
  const { t } = useTranslation();
  const { id } = useParams();
  const { user } = useAuth();
  const { offer } = useUndo();
  const [confirmFlash, setConfirmFlash] = useState(false);
  const [urgentOpen, setUrgentOpen] = useState(false);
  const [flashForm, setFlashForm] = useState({ hours: 48, price: '' });
  const [urgentUntil, setUrgentUntil] = useState('');
  const [sheet, setSheet] = useState(null); // exchange | compare | report
  const [margin, setMargin] = useState('');
  const [marginOpen, setMarginOpen] = useState(false);
  const { run, pending } = useAsync();
  const { data: car, loading, error, reload } = useApi(() => api.get(`/ads/${id}`, { silent: true }).then((r) => r.data), [id]);

  useEffect(() => { setConfirmFlash(false); setUrgentOpen(false); setSheet(null); setMarginOpen(false); setMargin(''); }, [id]);

  if (loading && !car) return <Spinner full />;
  if (error) {
    return (
      <div className="lux-container kars-page">
        <EmptyState
          title={t(error.response?.status === 404 ? 'car.not_found' : 'common.error_generic')}
          action={<Link to="/hub" className="lux-btn lux-btn-primary">{t('common.back_home')}</Link>}
        />
      </div>
    );
  }
  if (!car) return null;

  const isVisitor = Boolean(user?.isVisitor);
  const fields = [
    [t('car.year'), car.year || '—'],
    [t('car.city'), car.city || '—'],
    [t('car.origin'), originLabel(car.origin)],
    [t('car.condition'), car.condition ? conditionLabel(car.condition) : null],
    [t('car.brand'), car.brand],
    [t('car.price'), car.price_text],
    [t('car.published'), formatDate(car.created_at)],
    [t('car.group'), car.group_name],
  ].filter(([, v]) => v);

  const markSold = async () => {
    // At once, no blocking dialog: the undo banner follows for 5 seconds (brief §2.4).
    const { ok, data, error: err } = await run(() => api.post(`/ads/${car.id}/sold`, {}).then((r) => r.data));
    if (!ok) { toast.error(errorMessage(err)); return; }
    toast.success(t('car.sold_done', { days: data.bonus_days || 0 }));
    reload();
    notifyRefresh('hub');
    offer(t('car.sold_undo'), async () => {
      const undone = await api.post(`/ads/${car.id}/unsold`, {}).then((r) => r.data).catch(() => null);
      if (undone) { toast.success(t('car.sold_undone')); reload(); notifyRefresh('hub'); }
    });
  };

  // The commission shows next to the sale (brief §9.3): 15 % of the declared margin, live while typing.
  const commissionPreview = Math.round((parseInt(String(margin).replace(/[^0-9]/g, ''), 10) || 0) * 0.15);
  const setFlash = async () => {
    const { ok } = await run(() => api.post(`/ads/${car.id}/flash`, { hours: flashForm.hours, price: flashForm.price || undefined }));
    if (ok) { toast.success(t('car.flash_set')); setConfirmFlash(false); reload(); }
  };
  const clearFlash = async () => {
    const { ok } = await run(() => api.delete(`/ads/${car.id}/flash`));
    if (ok) { toast.success(t('car.flash_cleared')); reload(); }
  };
  const setUrgent = async () => {
    if (!urgentUntil) return;
    const { ok, error: err } = await run(() => api.post(`/ads/${car.id}/urgent`, { until: new Date(urgentUntil).toISOString() }).then((r) => r.data));
    if (ok) { toast.success(t('car.urgent_set')); setUrgentOpen(false); reload(); } else toast.error(errorMessage(err));
  };
  const clearUrgent = async () => {
    const { ok } = await run(() => api.delete(`/ads/${car.id}/urgent`));
    if (ok) { toast.success(t('car.urgent_cleared')); reload(); }
  };
  const saveMargin = async (e) => {
    e.preventDefault();
    const value = margin.replace(/[^0-9]/g, '') ? margin : '';
    const { ok, data, error: err } = await run(() => api.put(`/ads/${car.id}/sale-margin`, { margin: value || '' }).then((r) => r.data));
    if (!ok) { toast.error(errorMessage(err)); return; }
    toast.success(data.commission_amount ? t('car.margin_saved', { commission: formatMoney(data.commission_amount) }) : t('car.margin_cleared'));
    setMarginOpen(false);
    reload();
  };

  const delta = quoteDelta(car);
  const ownListing = car.is_mine && car.is_direct;
  const canAnswer = !isVisitor && car.reply_to;

  return (
    <div className="lux-container kars-page">
      <Link to="/hub" className="kars-back"><ArrowLeft size={16} aria-hidden="true" /> {t('nav.hub')}</Link>

      <div className="kars-detail">
        <CarGallery car={car} />

        <section className="kars-detail-main" aria-labelledby="car-title">
          <Badges car={car} showMine />
          <h1 id="car-title" className="kars-title kars-title--page">{car.model || '—'}</h1>
          <p className="kars-price kars-price--big">{car.price_text || t('car.price_on_request')}</p>
          {car.city && <p className="kars-muted"><MapPin size={14} aria-hidden="true" /> {car.city}</p>}
          {car.hidden && <p className="kars-hint" role="status"><Ban size={14} aria-hidden="true" /> {t('car.hidden_notice')}</p>}
          {car.early_viewers > 0 && <p className="kars-hint" role="status"><Eye size={14} aria-hidden="true" /> {t('hub.already_seen')}</p>}

          {car.quote?.median && (
            <div className={`kars-quote ${delta !== null && delta <= -8 ? 'kars-quote--under' : ''}`}>
              <span className="kars-quote-label">{t('car.quote')}</span>
              <span className="kars-quote-range">{formatMoney(car.quote.low)} – {formatMoney(car.quote.high)}</span>
              {delta !== null && (
                <span className="kars-quote-delta">
                  {delta < 0 ? t('car.quote_under', { pct: Math.abs(delta) }) : delta > 0 ? t('car.quote_over', { pct: delta }) : t('car.quote_at')}
                </span>
              )}
              <span className="kars-quote-sample">{t('car.quote_sample', { count: car.quote.sample, origin: originLabel(car.origin) })}</span>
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
            {canAnswer && (
              <button type="button" className="lux-btn lux-btn-primary" onClick={() => setSheet('exchange')}>
                <Send size={18} aria-hidden="true" /> {t('reply.title')}
              </button>
            )}
            {!isVisitor && (
              <button type="button" className="lux-btn" onClick={() => setSheet('exchange')}>
                {t('comment.title')}
              </button>
            )}
            <button type="button" className="lux-btn" onClick={() => setSheet('compare')}>
              <Search size={18} aria-hidden="true" /> {t('hub.compare')}
            </button>
            {ownListing && (
              <>
                <Link to={`/publier?car=${car.id}`} className="lux-btn lux-btn-primary">
                  <Send size={18} aria-hidden="true" /> {t('car.publish')}
                </Link>
                {!car.is_sold && (
                  <button type="button" className="lux-btn" onClick={markSold} disabled={pending}>
                    <CheckCircle2 size={18} aria-hidden="true" /> {t('car.mark_sold')}
                  </button>
                )}
              </>
            )}
            {!isVisitor && !ownListing && (
              <button type="button" className="lux-btn" onClick={() => setSheet('report')}>
                <Flag size={18} aria-hidden="true" /> {t('hub.report')}
              </button>
            )}
          </div>

          {ownListing && (
            <div className="kars-row kars-owner-actions">
              {car.flash_until
                ? <button type="button" className="lux-btn lux-btn--sm" onClick={clearFlash}>{t('car.flash_clear')}</button>
                : <button type="button" className="lux-btn lux-btn--sm" onClick={() => setConfirmFlash(true)} disabled={car.is_sold}><Zap size={16} aria-hidden="true" /> {t('car.flash_set')}</button>}
              {car.urgent_until
                ? <button type="button" className="lux-btn lux-btn--sm" onClick={clearUrgent}>{t('car.urgent_clear')}</button>
                : <button type="button" className="lux-btn lux-btn--sm" onClick={() => setUrgentOpen(true)} disabled={car.is_sold}>{t('car.urgent_set')}</button>}
              {car.is_sold && (
                <button type="button" className="lux-btn lux-btn--sm" onClick={() => { setMargin(String(car.sale_margin || '')); setMarginOpen(true); }}>
                  <HandCoins size={16} aria-hidden="true" /> {t('car.margin_title')}
                </button>
              )}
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
        open={confirmFlash}
        onClose={() => setConfirmFlash(false)}
        title={t('car.flash_title')}
        footer={(
          <>
            <button type="button" className="lux-btn" onClick={() => setConfirmFlash(false)}>{t('common.cancel')}</button>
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
        sheet
      >
        <p className="kars-muted">{t('car.urgent_explain', { model: car.model })}</p>
        <label className="kars-label" htmlFor="urgent-date">{t('car.urgent_date')}
          <input id="urgent-date" type="date" className="kars-input" value={urgentUntil} min={new Date().toISOString().slice(0, 10)} onChange={(e) => setUrgentUntil(e.target.value)} />
        </label>
      </Modal>

      <Modal
        open={marginOpen}
        onClose={() => setMarginOpen(false)}
        title={t('car.margin_title')}
        footer={<button type="button" className="lux-btn lux-btn-primary" data-autofocus onClick={() => setMarginOpen(false)}>{t('common.close')}</button>}
        sheet
      >
        <form className="kars-form" onSubmit={saveMargin}>
          <label className="kars-label" htmlFor="sold-margin">{t('car.sale_margin')}
            <input id="sold-margin" className="kars-input" inputMode="numeric" value={margin} onChange={(e) => setMargin(e.target.value)} placeholder="250 000" />
          </label>
          <p className="kars-muted kars-hint">{t('car.margin_hint')}</p>
          {commissionPreview > 0 && <p className="kars-hint" role="status">{t('car.margin_commission_preview', { amount: formatMoney(commissionPreview) })}</p>}
          <button type="submit" className="lux-btn lux-btn-primary" disabled={pending}>{t('common.save')}</button>
        </form>
      </Modal>

      <ExchangeSheet card={{ ...car, id: car.id }} open={sheet === 'exchange'} onClose={() => setSheet(null)} onChanged={() => reload()} />
      <ComparablesSheet card={car} open={sheet === 'compare'} onClose={() => setSheet(null)} />
      <ReportSheet card={car} open={sheet === 'report'} onClose={() => { setSheet(null); reload(); }} />
    </div>
  );
}
