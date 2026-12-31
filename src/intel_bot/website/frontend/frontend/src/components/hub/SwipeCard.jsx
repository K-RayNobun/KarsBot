import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Bookmark, CheckCircle2, ChevronRight, Flag, HandCoins, MessageCircle, Pencil, Search, Send, ShieldCheck, Sparkles, UserRound } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import { api, errorMessage, mediaUrl } from '../../lib/api';
import { formatMoney, compactMoney, originLabel } from '../../lib/format';
import { useUndo } from '../Undo';

const FRESH_DEMAND_MS = 2 * 3600000;

/** Who publishes: an account's name when it is public, else "Compte Kars", else the bare number. */
function authorIdentity(author, t) {
  if (!author) return { label: '—', link: null, verified: false, member: false };
  const verified = Boolean(author.wa_verified);
  if (author.member && (author.public || author.mine)) {
    return { label: author.mine ? t('hub.you') : author.name, link: author.mine ? '/profil' : `/membre/${author.id}`, verified, member: true };
  }
  if (author.member) return { label: t('hub.kars_account'), link: null, verified, member: true };
  return { label: author.number || '—', link: null, verified: false, member: false };
}

/** The label of a badge; the opportunity carries its percentage under the median. */
export function badgeLabel(badge, card, t) {
  if (badge === 'OPPORTUNITY') {
    const pct = card?.quote?.median && card?.price ? Math.round((1 - card.price / card.quote.median) * 100) : null;
    return Number.isFinite(pct) && pct > 0 ? t('badge.OPPORTUNITY', { pct }) : t('badge.UNDER');
  }
  return t(`badge.${badge}`);
}

function AuthorChip({ author, t }) {
  if (!author) return null;
  const id = authorIdentity(author, t);
  if (author.member && (author.public || author.mine)) {
    return (
      <span className="kars-card-author">
        <span className="kars-card-avatar" aria-hidden="true">{String(id.label || '?').slice(0, 1).toUpperCase()}</span>
        <span>{id.label}</span>
        {id.verified && <ShieldCheck size={14} aria-label={t('profile.wa_verified')} />}
      </span>
    );
  }
  if (author.member) {
    return <span className="kars-card-author" title={t('hub.personal_account')}><span className="kars-card-avatar" aria-hidden="true">K</span><span>{t('hub.kars_account')}</span>{verified}</span>;
  }
  // A bare number extracted from a group: shown as-is, never a link (brief §5.2).
  return <span className="kars-card-author">{author.number || '—'}</span>;
}

/** Avatar / profile of the rail (brief §5.2): a link only for a Kars account. */
function RailAuthor({ author, t }) {
  const id = authorIdentity(author, t);
  // A bare number is already written on the card (brief §5.2): nothing more to show or to open.
  if (!id.member) return null;
  const body = (
    <>
      <span className={`kars-card-avatar ${id.member ? '' : 'kars-card-avatar--num'}`} aria-hidden="true">{String(id.label).slice(0, 1).toUpperCase()}</span>
      <span>{id.label}</span>
    </>
  );
  if (id.link) return <Link to={id.link} className="kars-rail-author" aria-label={t('hub.see_author', { name: id.label })}>{body}</Link>;
  // A personal account: a name, never a link.
  return <span className="kars-rail-author" title={t('hub.personal_account')}>{body}</span>;
}

/** The quick switches of my own fiche: price and commission (brief §5.1). */
function OwnSwitches({ card, onUpdated }) {
  const { t } = useTranslation();
  const { offer } = useUndo();
  const [editing, setEditing] = useState(null); // 'price' | 'commission' | null
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => { setEditing(null); }, [card.id]);

  const savePrice = async (e) => {
    e.preventDefault();
    const price = parseInt(value.replace(/[^0-9]/g, ''), 10);
    if (!Number.isFinite(price) || price < 50000) { toast.error(t('publish.price_invalid')); return; }
    setBusy(true);
    try {
      const { data } = await api.patch(`/ads/${card.id}/price`, { price });
      setEditing(null);
      onUpdated();
      offer(t('hub.price_done', { price: formatMoney(price) }), async () => {
        await api.patch(`/ads/${card.id}/price`, { price: data.previous_price || card.price });
        onUpdated();
      });
    } catch (err) { toast.error(errorMessage(err)); } finally { setBusy(false); }
  };

  const saveCommission = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      const { data } = await api.put(`/ads/${card.id}/commission`, { commission: value });
      setEditing(null);
      onUpdated();
      toast.success(t('hub.commission_done'));
      void data;
    } catch (err) { toast.error(errorMessage(err)); } finally { setBusy(false); }
  };

  return (
    <div className="kars-card-own">
      {editing === 'price' ? (
        <form onSubmit={savePrice}>
          <label className="kars-sr" htmlFor={`price-${card.id}`}>{t('hub.price')}</label>
          <input id={`price-${card.id}`} inputMode="numeric" value={value} onChange={(e) => setValue(e.target.value)} placeholder={String(card.price || '')} autoFocus />
          <button type="submit" className="lux-btn lux-btn-primary" disabled={busy}>{t('common.save')}</button>
          <button type="button" className="lux-btn" onClick={() => setEditing(null)}>{t('common.cancel')}</button>
        </form>
      ) : editing === 'commission' ? (
        <form onSubmit={saveCommission}>
          <label className="kars-sr" htmlFor={`commission-${card.id}`}>{t('hub.commission')}</label>
          <input id={`commission-${card.id}`} value={value} onChange={(e) => setValue(e.target.value)} placeholder="100 000" maxLength={40} autoFocus />
          <button type="submit" className="lux-btn lux-btn-primary" disabled={busy}>{t('common.save')}</button>
          <button type="button" className="lux-btn" onClick={() => setEditing(null)}>{t('common.cancel')}</button>
        </form>
      ) : (
        <>
          <button type="button" onClick={() => { setValue(''); setEditing('price'); }}><Pencil size={15} aria-hidden="true" /> {t('hub.price')}</button>
          <button type="button" aria-pressed={Boolean(card.commission)} onClick={() => { setValue(card.commission || ''); setEditing(card.commission ? null : 'commission'); }}>
            <HandCoins size={15} aria-hidden="true" /> {t('hub.commission')} {card.commission ? `· ${card.commission}` : ''}
          </button>
        </>
      )}
    </div>
  );
}

/**
 * One full-screen card of the Hub (brief §5): media in the background under a
 * dark veil, up to two priority badges and the author on top, the key facts
 * and the price with its quote at the bottom, the action rail on the right.
 * Everything shown comes from the server: nothing is invented when missing.
 */
export default function SwipeCard({ card, index, active, canWrite, onAction, onUpdated }) {
  const { t } = useTranslation();
  const mine = card.is_direct && card.author?.mine;
  const fresh = card.type === 'ACHAT' && new Date(card.created_at).getTime() > Date.now() - FRESH_DEMAND_MS;
  const tone = card.meta?.is_flash ? 'kars-card--flash' : fresh ? 'kars-card--fresh-demand' : '';
  const badges = (card.badges || []).slice(0, 2);
  const quote = card.quote;
  const demand = card.type === 'ACHAT';

  return (
    <section className={`kars-card ${tone}`} aria-label={`${card.model} ${card.price_text || ''}`} data-card-id={card.id}>
      {card.image
        ? <img className="kars-card-img" src={mediaUrl(card.image)} alt="" loading={active ? 'eager' : 'lazy'} decoding="async" />
        : <div className="kars-card-placeholder" aria-hidden="true"><Sparkles size={48} /></div>}
      <div className="kars-card-veil" aria-hidden="true" />

      <header className="kars-card-head">
        <div className="kars-cardbadges">
          {badges.map((b) => <span key={b} className={`kars-cardbadge kars-cardbadge--${b.toLowerCase()}`}>{badgeLabel(b, card, t)}</span>)}
        </div>
        <AuthorChip author={card.author} t={t} />
      </header>

      <div className="kars-card-info">
        {mine && <OwnSwitches card={card} onUpdated={onUpdated} />}
        <h2 className="kars-card-model">{card.model || '—'}</h2>
        <p className="kars-card-meta">
          <strong>{card.year || '—'}</strong>
          {' · '}{card.city || '—'}
          {' · '}{originLabel(card.origin)}
        </p>
        <p className="kars-card-price">
          {card.price_text && card.price_text !== '—' && <strong>{card.price_text}</strong>}
          {quote
            ? <button type="button" className={`kars-card-quote ${quote.median && card.price <= quote.median * 0.92 ? 'kars-card-quote--ok' : ''}`} onClick={() => onAction('compare', card)}>
                {t('hub.quote', { low: compactMoney(quote.low), high: compactMoney(quote.high) })} <ChevronRight size={14} aria-hidden="true" />
              </button>
            : !demand && <button type="button" className="kars-card-quote" onClick={() => onAction('compare', card)}>{t('hub.similar')} <Search size={14} aria-hidden="true" /></button>}
        </p>
        {card.early_viewers > 0 && <p className="kars-card-note">{t('hub.already_seen')}</p>}
        {card.shared_lead && <p className="kars-card-note kars-card-note--shared">{t('hub.shared_lead')}</p>}
        {mine && card.commission && <p className="kars-card-commission">{t('hub.commission')} : {card.commission}</p>}
        {demand && <p className="kars-card-note">{t('hub.demand_hint')}</p>}
      </div>

      <div className="kars-rail" role="toolbar" aria-label={t('hub.actions')}>
        <RailAuthor author={card.author} t={t} />
        {canWrite && (
          <>
            <button type="button" aria-pressed={card.favorited} onClick={() => onAction('save', card)} title={t('hub.save')}>
              <span className="kars-icon-svg"><Bookmark size={22} aria-hidden="true" /></span>{t('hub.save')}
            </button>
            <button type="button" onClick={() => onAction('exchange', card)} title={t('hub.comment')}>
              <span className="kars-icon-svg"><MessageCircle size={22} aria-hidden="true" /></span>{t('hub.comment')}
            </button>
          </>
        )}
        {!demand && (
          <button type="button" onClick={() => onAction('compare', card)} title={t('hub.compare')}>
            <span className="kars-icon-svg"><CheckCircle2 size={22} aria-hidden="true" /></span>{t('hub.compare_rail')}
          </button>
        )}
        {canWrite && (
          <button type="button" onClick={() => onAction('share', card)} title={t('hub.share')}>
            <span className="kars-icon-svg"><Send size={22} aria-hidden="true" /></span>{t('hub.share')}
          </button>
        )}
        {canWrite && !mine && (
          <button type="button" onClick={() => onAction('report', card)} title={t('hub.report')}>
            <span className="kars-icon-svg"><Flag size={22} aria-hidden="true" /></span>{t('hub.report')}
          </button>
        )}
      </div>
    </section>
  );
}
