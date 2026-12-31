import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Bookmark, ChevronRight, Flag, MessageCircle, ShieldCheck, Sparkles } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import { mediaUrl } from '../../lib/api';
import { compactMoney, conditionLabel, originLabel } from '../../lib/format';
import { useAuth } from '../../lib/auth.jsx';
import { calibrationIcon, useCalibration } from '../../lib/calibration';
import Modal from '../Modal';

const FRESH_DEMAND_MS = 2 * 3600000;

/** Who publishes: an account's name when it is public, else "Compte Kars", else the bare number. */
function authorIdentity(author, t) {
  if (!author) return { label: '—', link: null, verified: false, member: false };
  const verified = Boolean(author.wa_verified);
  if (author.member && (author.public || author.mine)) {
    return { label: author.mine ? t('hub.you') : author.name, link: author.mine ? '/profil' : `/membre/${author.id}`, verified, member: true };
  }
  if (author.member) return { label: t('hub.kars_account'), link: null, verified, member: true };
  return { label: author.number || '—', number: author.number, link: null, verified: false, member: false };
}

/** The label of a badge; the opportunity carries its percentage under the median. */
export function badgeLabel(badge, card, t) {
  if (badge === 'OPPORTUNITY') {
    const pct = card?.quote?.median && card?.price ? Math.round((1 - card.price / card.quote.median) * 100) : null;
    return Number.isFinite(pct) && pct > 0 ? t('badge.OPPORTUNITY', { pct }) : t('badge.UNDER');
  }
  return t(`badge.${badge}`);
}

/** The 3 leading digits that identify a line (690, 699…): what a bare number shows in its circle. */
export function numberPrefix(number) {
  const d = String(number || '').replace(/[^0-9]/g, '');
  const m = d.match(/6\d{2}/);
  return m ? m[0] : d.slice(0, 3) || '—';
}

/* ---- private aliases of contacts without a Kars account (UI audit §3.1) ---- */
const aliasKey = (user) => `kars:contact-aliases:${user?.id || user?.identifier || 'me'}`;
export function readAlias(user, number) {
  if (!number) return '';
  try { return JSON.parse(localStorage.getItem(aliasKey(user)) || '{}')[number] || ''; } catch { return ''; }
}
export function writeAlias(user, number, alias) {
  if (!number) return;
  let all = {};
  try { all = JSON.parse(localStorage.getItem(aliasKey(user)) || '{}'); } catch { /* malformed cache */ }
  if (alias && alias.trim()) all[number] = alias.trim(); else delete all[number];
  try { localStorage.setItem(aliasKey(user), JSON.stringify(all)); } catch { /* private mode */ }
}

/** An icon of the rail: outlined, bold stroke, dark red contour (audit §3.1); the
 *  calibration widget can swap the whole family to react-icons live. */
function RailIcon({ name, LucideIcon, size = 26 }) {
  useCalibration(); // subscribe: the widget's live switch re-renders the rail
  const CalIcon = calibrationIcon(name);
  if (CalIcon) return <CalIcon aria-hidden="true" />;
  return <LucideIcon size={size} strokeWidth={2.75} aria-hidden="true" />;
}

/** Fiche contact (audit §3.1): the full number and the WhatsApp pseudo of the sender.
 *  A private alias can be set on a contact without an account; a verified Kars
 *  account's pseudo is never editable. */
function ContactSheet({ author, user, open, onClose }) {
  const { t } = useTranslation();
  const [alias, setAlias] = useState(() => readAlias(user, author?.number));
  useEffect(() => { setAlias(readAlias(user, author?.number)); }, [author?.number, user]);

  const save = (e) => {
    e.preventDefault();
    writeAlias(user, author.number, alias);
    toast.success(t('hub.alias_saved'));
    onClose();
  };

  return (
    <Modal open={open} onClose={onClose} sheet title={t('hub.contact_title')}>
      <dl className="kars-fields kars-fields--contact">
        <div className="kars-field-row"><dt>{t('hub.contact_number')}</dt><dd>{author.number || '—'}</dd></div>
        <div className="kars-field-row"><dt>{t('hub.contact_pseudo')}</dt><dd>{alias || t('hub.contact_no_pseudo')}</dd></div>
      </dl>
      <form className="kars-form" onSubmit={save}>
        <label className="kars-label" htmlFor={`alias-${(author.number || '').replace(/[^0-9]/g, '')}`}>
          {t('hub.alias_label')}
          <input
            id={`alias-${(author.number || '').replace(/[^0-9]/g, '')}`}
            className="kars-input"
            value={alias}
            onChange={(e) => setAlias(e.target.value)}
            placeholder={t('hub.alias_placeholder')}
            maxLength={40}
          />
        </label>
        <p className="kars-muted kars-hint">{t('hub.alias_hint')}</p>
        <button type="submit" className="lux-btn lux-btn-primary" data-autofocus>{t('common.save')}</button>
      </form>
    </Modal>
  );
}

/** One full-screen card of the Hub (UI audit §3): the photo owns the top of the
 *  screen — nothing over it but the NEW mark, the author's circle and the icon
 *  rail; the key facts sit in a slim panel below; the last horizontal slide is
 *  the full spec sheet. */
export default function SwipeCard({ card, index, active, canWrite, onAction, onToggleChrome }) {
  const { t } = useTranslation();
  const { user } = useAuth();
  const [contactOpen, setContactOpen] = useState(false);
  const [slide, setSlide] = useState(0);
  const trackRef = useRef(null);
  const fresh = card.type === 'ACHAT' && new Date(card.created_at).getTime() > Date.now() - FRESH_DEMAND_MS;
  const tone = card.meta?.is_flash ? 'kars-card--flash' : fresh ? 'kars-card--fresh-demand' : '';
  const badges = (card.badges || []).slice(0, 2);
  const quote = card.quote;
  const demand = card.type === 'ACHAT';
  const mine = card.is_direct && card.author?.mine;

  const photos = (card.media_urls && card.media_urls.length ? card.media_urls : card.image ? [card.image] : []).slice(0, 8);
  const specs = [
    [t('car.year'), card.year || null],
    [t('car.brand'), card.brand || null],
    [t('car.city'), card.city || null],
    [t('car.origin'), originLabel(card.origin)],
    [t('car.condition'), card.condition ? conditionLabel(card.condition) : null],
    [t('car.price'), card.price_text || null],
  ].filter(([, v]) => v);
  const chips = String(card.characteristics || '').split(/\s*[|;,]\s*/).map((s) => s.trim()).filter(Boolean);
  const hasSpecsSlide = specs.length > 1 || chips.length > 0; // the fiche technique is always worth a last swipe (audit §4)
  const slideCount = photos.length + (hasSpecsSlide ? 1 : 0);
  const onSpecs = hasSpecsSlide && slide === slideCount - 1; // the fiche technique replaces the overlay

  // Which photo the eye is on: the carousel follows, the dots follow with it.
  useEffect(() => {
    const el = trackRef.current;
    if (!el || !slideCount) return undefined;
    const onScroll = () => setSlide(Math.round(el.scrollLeft / Math.max(1, el.clientWidth)));
    onScroll();
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => el.removeEventListener('scroll', onScroll);
  }, [slideCount, card.id]);

  useEffect(() => { setSlide(0); if (trackRef.current) trackRef.current.scrollLeft = 0; }, [card.id]);

  // A tap on the media toggles the chrome (nav bar, toggles) — never a control.
  const onMediaTap = (e) => {
    if (e.target.closest('button, a, input, textarea, select')) return;
    onToggleChrome?.();
  };

  const id = authorIdentity(card.author, t);

  return (
    <section className={`kars-card ${tone} ${onSpecs ? 'kars-card--specs' : ''}`} aria-label={`${card.model} ${card.price_text || ''}`} data-card-id={card.id}>
      {/* Media zone (audit §3.1): 65 %+ of the screen, browsed photo by photo,
          the spec sheet as the last slide (audit §4). */}
      <div className="kars-media" onClick={onMediaTap}>
        <div className="kars-media-track" ref={trackRef} role="group" aria-label={t('hub.gallery')}>
          {photos.length
            ? photos.map((src, i) => (
              <div key={`${card.id}-${i}`} className="kars-media-slide">
                <img src={mediaUrl(src)} alt="" loading={active && i === 0 ? 'eager' : 'lazy'} decoding="async" />
              </div>
            ))
            : !hasSpecsSlide && <div className="kars-media-slide kars-card-placeholder" aria-hidden="true"><Sparkles size={48} /></div>}
          {hasSpecsSlide && (
            <div className="kars-media-slide kars-specs" aria-label={t('hub.specs_title')}>
              <h3 className="kars-specs-title">{t('hub.specs_title')}</h3>
              <dl className="kars-specs-list">
                {specs.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
              </dl>
              {chips.length > 0 && (
                <p className="kars-specs-chips">{chips.map((c) => <span key={c} className="kars-specs-chip">{c}</span>)}</p>
              )}
            </div>
          )}
        </div>

        {/* Badges: plain typography, no pill (audit §3.1). */}
        {badges.length > 0 && (
          <div className="kars-media-badges">
            {badges.map((b) => (
              b === 'NEW'
                ? <span key={b} className="kars-mark kars-mark--new">NEW</span>
                : <span key={b} className={`kars-mark kars-mark--${b.toLowerCase()}`}>{badgeLabel(b, card, t)}</span>
            ))}
          </div>
        )}
      </div>

      {/* The veil: one gradient, clear in the middle, strong where the text sits. */}
      <div className="kars-card-veil" aria-hidden="true" />

      {/* Right rail (design pass 2): white icons on a soft scrim, legible on any
          photo; the brand red marks the active state only. */}
      <div className="kars-rail" role="toolbar" aria-label={t('hub.actions')}>
        {id.member ? (
          id.link ? (
            <Link to={id.link} className="kars-rail-author" aria-label={t('hub.see_author', { name: id.label })}>
              <span className="kars-card-avatar" aria-hidden="true">{String(id.label || '?').slice(0, 1).toUpperCase()}</span>
              {id.verified && <ShieldCheck size={12} className="kars-rail-verified" aria-label={t('profile.wa_verified')} />}
            </Link>
          ) : (
            <span className="kars-rail-author" title={t('hub.personal_account')}>
              <span className="kars-card-avatar" aria-hidden="true">K</span>
            </span>
          )
        ) : (
          <button type="button" className="kars-rail-author" onClick={() => setContactOpen(true)} aria-label={t('hub.contact_aria', { prefix: numberPrefix(card.author?.number) })}>
            <span className="kars-card-avatar kars-card-avatar--num" aria-hidden="true">{numberPrefix(card.author?.number)}</span>
          </button>
        )}
        {canWrite && (
          <button type="button" aria-pressed={card.favorited} onClick={() => onAction('save', card)} title={t('hub.save')} aria-label={t('hub.save')}>
            <span className="kars-icon-svg"><RailIcon name="save" LucideIcon={Bookmark} /></span>
          </button>
        )}
        {canWrite && (
          <button type="button" onClick={() => onAction('exchange', card)} title={t('hub.comment')} aria-label={t('hub.comment')}>
            <span className="kars-icon-svg"><RailIcon name="comment" LucideIcon={MessageCircle} /></span>
          </button>
        )}
        {canWrite && !mine && (
          <button type="button" onClick={() => onAction('report', card)} title={t('hub.report')} aria-label={t('hub.report')}>
            <span className="kars-icon-svg"><RailIcon name="report" LucideIcon={Flag} /></span>
          </button>
        )}
      </div>

      {/* Key facts (design pass 2): overlaid on the bottom gradient, the price
          as the strong figure, the gallery dots just above the model. */}
      <div className="kars-card-info">
        {slideCount > 1 && (
          <div className="kars-media-dots" aria-hidden="true">
            {Array.from({ length: slideCount }, (_, i) => <span key={i} className={i === slide ? 'kars-media-dot kars-media-dot--on' : 'kars-media-dot'} />)}
          </div>
        )}
        <h2 className="kars-card-model">{card.model || '—'}</h2>
        <p className="kars-card-meta">
          <strong>{card.year || '—'}</strong>
          {' · '}{card.city || '—'}
          {' · '}{originLabel(card.origin)}
        </p>
        <p className="kars-card-price">
          {card.price_text && card.price_text !== '—' && <strong>{card.price_text}</strong>}
          {quote && (
            <button type="button" className="kars-card-quote" onClick={() => onAction('compare', card)}>
              {t('hub.quote', { low: compactMoney(quote.low), high: compactMoney(quote.high) })} <ChevronRight size={13} aria-hidden="true" />
            </button>
          )}
        </p>
        {card.early_viewers > 0 && <p className="kars-card-note">{t('hub.already_seen')}</p>}
        {card.shared_lead && <p className="kars-card-note kars-card-note--shared">{t('hub.shared_lead')}</p>}
        {demand && <p className="kars-card-note">{t('hub.demand_hint')}</p>}
      </div>

      {!id.member && (
        <ContactSheet author={card.author} user={user} open={contactOpen} onClose={() => setContactOpen(false)} />
      )}
    </section>
  );
}
