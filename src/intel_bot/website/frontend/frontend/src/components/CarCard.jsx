import { Link } from 'react-router-dom';
import { Car, ChevronDown, ChevronRight, MapPin } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { mediaUrl } from '../lib/api';
import { badgeClass, badgeLabel, carBadges, conditionLabel, formatMoney, originLabel, quoteDelta } from '../lib/format';
import { Skeleton } from './Feedback';

export function Badges({ car, showMine = false }) {
  const { t } = useTranslation();
  const badges = carBadges(car).filter((b) => showMine || b !== 'MINE');
  return (
    <div className="kars-badges">
      {badges.map((b) => (
        <span key={b} className={badgeClass(b)}>
          {b === 'OPPORTUNITY' && car.price && car.quote?.median
            ? t('badge.OPPORTUNITY', { pct: Math.abs(quoteDelta(car)) })
            : badgeLabel(b)}
        </span>
      ))}
    </div>
  );
}

function Price({ car }) {
  const { t } = useTranslation();
  const price = formatMoney(car.price);
  if (!price) return <span className="kars-price kars-price--na">{t('car.price_on_request')}</span>;
  if (car.type === 'ACHAT') return <span className="kars-price">{t('car.budget')}: {price}</span>;
  return <span className="kars-price">{price}</span>;
}

export function CarImage({ car, size = 'card', eager }) {
  const { t } = useTranslation();
  const src = mediaUrl(car.media_urls?.[0]);
  const alt = `${car.model || ''} ${car.year || ''}`.trim();
  return (
    <div className={`kars-card-media kars-card-media--${size}`}>
      {src ? (
        <img src={src} alt={alt} loading={eager ? 'eager' : 'lazy'} decoding="async" />
      ) : (
        <div className="kars-card-placeholder" role="img" aria-label={t('car.no_photo')}>
          <Car size={size === 'card' ? 40 : 100} strokeWidth={0.6} aria-hidden="true" />
        </div>
      )}
    </div>
  );
}

/** Card as a single link: the whole block is the accessible name. */
export function CarCard({ car }) {
  return (
    <Link to={`/car/${car.id}`} className="lux-card kars-card" aria-label={`${car.model || ''} ${car.year || ''} ${car.city || ''}`.trim()}>
      <div className="kars-card-media-wrap">
        <CarImage car={car} />
        <Badges car={car} />
      </div>
      <div className="kars-card-body">
        <h3 className="kars-card-title">{car.model || '—'}</h3>
        <div className="kars-card-meta">
          <span className="kars-card-year">{car.year || t('car.year_unknown')}</span>
          <span className="kars-card-city"><MapPin size={12} aria-hidden="true" /> {car.city || '—'}</span>
        </div>
        <div className="kars-card-foot">
          <Price car={car} />
          {car.condition && <span className="kars-cond">{conditionLabel(car.condition)}</span>}
        </div>
      </div>
    </Link>
  );
}

/** Row for the list / table view. The link sits in the model cell (no clickable <tr>). */
export function CarRow({ car }) {
  const { t } = useTranslation();
  return (
    <tr>
      <td>
        <div className="kars-row-model">
          <CarImage car={car} size="thumb" />
          <div>
            <Link to={`/car/${car.id}`} className="kars-row-link">{car.model || '—'}</Link>
            <Badges car={car} />
          </div>
        </div>
      </td>
      <td>{car.year || '—'}</td>
      <td>{car.city || '—'}</td>
      <td>{car.condition ? conditionLabel(car.condition) : '—'}</td>
      <td className="kars-row-price"><Price car={car} /></td>
      <td><Link to={`/car/${car.id}`} className="lux-btn lux-btn--sm">{t('common.view')}</Link></td>
    </tr>
  );
}

export function CarTable({ cars, emptyLabel }) {
  const { t } = useTranslation();
  return (
    <div className="kars-table-scroll">
      <table className="lux-table kars-table">
        <thead>
          <tr>
            <th scope="col">{t('registry.col.model')}</th>
            <th scope="col">{t('registry.col.year')}</th>
            <th scope="col">{t('registry.col.city')}</th>
            <th scope="col">{t('registry.col.condition')}</th>
            <th scope="col">{t('registry.col.price')}</th>
            <th scope="col"><span className="kars-sr">{t('common.actions')}</span></th>
          </tr>
        </thead>
        <tbody>
          {cars.map((car) => <CarRow key={car.id} car={car} />)}
          {cars.length === 0 && (
            <tr><td colSpan={6} className="kars-table-empty">{emptyLabel}</td></tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

/**
 * The compact row of the List mode (UI audit §5): every line fits the width of
 * the phone — no horizontal scroll, no wide badges. A tap expands the row in
 * place into its card, with a small "Voir les infos" text link.
 */
export function CarAccordionRow({ car, open, onToggle }) {
  const { t } = useTranslation();
  const badges = carBadges(car).filter((b) => b !== 'MINE');
  const src = mediaUrl(car.media_urls?.[0]);
  return (
    <div className={`kars-acc ${open ? 'kars-acc--open' : ''}`}>
      <button type="button" className="kars-acc-head" onClick={onToggle} aria-expanded={open} aria-controls={`acc-${car.id}`}>
        {src
          ? <img className="kars-acc-thumb" src={src} alt="" loading="lazy" decoding="async" />
          : <span className="kars-acc-thumb kars-acc-thumb--empty" aria-hidden="true"><Car size={20} strokeWidth={1.4} /></span>}
        <span className="kars-acc-id">
          <strong className="kars-acc-model">{car.model || '—'}</strong>
          <span className="kars-acc-sub">
            {car.year || '—'} · {car.city || '—'} · {originLabel(car.origin)}
          </span>
        </span>
        <span className="kars-acc-side">
          <span className="kars-acc-price"><Price car={car} /></span>
          <ChevronDown size={18} className={`kars-acc-chevron ${open ? 'kars-acc-chevron--up' : ''}`} aria-hidden="true" />
        </span>
      </button>
      {open && (
        <div className="kars-acc-body" id={`acc-${car.id}`}>
          {src && <img className="kars-acc-img" src={src} alt="" loading="lazy" decoding="async" />}
          <div className="kars-acc-facts">
            <p>
              <span className="kars-acc-fact-label">{t('car.year')}:</span> {car.year || '—'}
              {' · '}<span className="kars-acc-fact-label">{t('car.city')}:</span> {car.city || '—'}
            </p>
            <p>
              <span className="kars-acc-fact-label">{t('car.origin')}:</span> {originLabel(car.origin)}
              {car.condition ? <> · <span className="kars-acc-fact-label">{t('car.condition')}:</span> {conditionLabel(car.condition)}</> : null}
            </p>
            {badges.length > 0 && (
              <p className="kars-acc-marks">
                {badges.map((b) => (
                  <span key={b} className={`kars-mark kars-mark--${b.toLowerCase()}`}>
                    {b === 'OPPORTUNITY' && car.price && car.quote?.median
                      ? t('badge.OPPORTUNITY', { pct: Math.abs(quoteDelta(car)) })
                      : badgeLabel(b)}
                  </span>
                ))}
              </p>
            )}
          </div>
          <Link to={`/car/${car.id}`} className="kars-acc-link">
            {t('registry.see_info')} <ChevronRight size={14} aria-hidden="true" />
          </Link>
        </div>
      )}
    </div>
  );
}

export function CarAccordionList({ cars, openId, onToggle }) {
  return (
    <div className="kars-acc-list">
      {cars.map((car, i) => (
        <CarAccordionRow key={car.id} car={car} open={openId === car.id} onToggle={() => onToggle(car.id, i)} />
      ))}
    </div>
  );
}

export function CarCardSkeleton() {  return (
    <div className="lux-card kars-card kars-card--skeleton" aria-hidden="true">
      <Skeleton className="kars-card-media" />
      <div className="kars-card-body">
        <Skeleton className="kars-skeleton--title" />
        <Skeleton className="kars-skeleton--line" />
        <Skeleton className="kars-skeleton--short" />
      </div>
    </div>
  );
}

export function CardGridSkeleton({ count = 8 }) {
  return (
    <div className="lux-grid" aria-hidden="true">
      {Array.from({ length: count }, (_, i) => <CarCardSkeleton key={i} />)}
    </div>
  );
}
