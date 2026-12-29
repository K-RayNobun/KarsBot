import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, CheckCircle2, MapPin, MessageCircle, Tag } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import { api } from '../lib/api';
import { useApi, useAsync } from '../lib/hooks';
import { useAuth } from '../lib/auth.jsx';
import { conditionLabel, formatDate, isNew, waLink } from '../lib/format';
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
  const { run, pending } = useAsync();
  const { data: car, loading, error, reload } = useApi(() => api.get(`/ads/${id}`, { silent: true }).then((r) => r.data), [id]);

  useEffect(() => { setConfirmSold(false); }, [id]);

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

  const markSold = async () => {
    const { ok } = await run(() => api.post(`/ads/${car.id}/sold`));
    if (ok) {
      toast.success(t('car.marked_sold'));
      setConfirmSold(false);
      reload();
    }
  };

  return (
    <div className="lux-container kars-page">
      <Link to="/" className="kars-back"><ArrowLeft size={16} aria-hidden="true" /> {t('registry.title')}</Link>

      <div className="kars-detail">
        <CarGallery car={car} />

        <section className="kars-detail-main" aria-labelledby="car-title">
          <div className="kars-badges">
            {car.type === 'ACHAT' && <span className="kars-tag kars-tag--demand">{t('registry.type.ACHAT')}</span>}
            {car.is_sold && <span className="kars-tag kars-tag--sold">{t('car.sold')}</span>}
            {!car.is_sold && isNew(car.created_at) && <span className="kars-tag kars-tag--new">{t('car.new')}</span>}
            {car.is_mine && <span className="kars-tag kars-tag--mine">{t('car.mine')}</span>}
          </div>
          <h1 id="car-title" className="serif kars-title kars-title--page">{car.model || '—'}</h1>
          <p className="kars-price kars-price--big">{car.price_text || t('car.price_on_request')}</p>
          {car.city && <p className="kars-muted"><MapPin size={14} aria-hidden="true" /> {car.city}</p>}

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
            {car.is_mine && car.is_direct && !car.is_sold && (
              <button type="button" className="lux-btn" onClick={() => setConfirmSold(true)}>
                <CheckCircle2 size={18} aria-hidden="true" /> {t('car.mark_sold')}
              </button>
            )}
          </div>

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
      </Modal>
    </div>
  );
}
