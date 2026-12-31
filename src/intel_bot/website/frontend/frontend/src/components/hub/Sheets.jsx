import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, CheckCircle2, MessagesSquare, Search, SendHorizontal } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import Modal from '../Modal';
import { api, errorMessage, mediaUrl } from '../../lib/api';
import { useAsync } from '../../lib/hooks';
import { useUndo } from '../Undo';
import { compactMoney, formatDate, formatMoney, originLabel } from '../../lib/format';

export const REPORT_REASONS = ['WRONG_INFO', 'UNAVAILABLE', 'SUSPICIOUS'];

/**
 * The drawer of a fiche (brief §7): two clearly separated channels.
 *  - Commenter: public, internal to Kars, under the fiche.
 *  - Répondre: a private WhatsApp answer through the outbound queue, with
 *    a 3-minute anti-spam protection and a reminder when the member already
 *    wrote about this fiche. Never a redirection to WhatsApp.
 */
export function ExchangeSheet({ card, open, onClose, onChanged }) {
  const { t, i18n } = useTranslation();
  const [channel, setChannel] = useState('comment'); // comment | reply
  const [thread, setThread] = useState([]);
  const [body, setBody] = useState('');
  const [cooldown, setCooldown] = useState(0);
  const { run, pending } = useAsync();

  useEffect(() => {
    if (!open || !card) return;
    setChannel('comment');
    setBody('');
    setCooldown(0);
    api.get(`/ads/${card.id}/comments`, { silent: true }).then((r) => setThread(r.data || [])).catch(() => setThread([]));
  }, [open, card]);

  useEffect(() => {
    if (!cooldown) return undefined;
    const id = setInterval(() => setCooldown((s) => Math.max(0, s - 1)), 1000);
    return () => clearInterval(id);
  }, [cooldown]);

  const submit = async (e) => {
    e.preventDefault();
    const text = body.trim();
    if (text.length < 2) return;
    const call = channel === 'comment'
      ? () => api.post(`/ads/${card.id}/comments`, { body: text }).then((r) => r.data)
      : () => api.post(`/ads/${card.id}/reply`, { message: text }).then((r) => r.data);
    const { ok, data, error } = await run(call);
    if (!ok) {
      if (error.response?.status === 429 && error.response.data?.code === 'COOLDOWN') {
        setCooldown(Number(error.response.data.retry_after_s || 180));
        toast(t('reply.protection', { minutes: Math.ceil(Number(error.response.data.retry_after_s || 180) / 60) }), { icon: '🛡️' });
      } else if (error.response?.status === 409 && error.response.data?.code === 'WA_NOT_LINKED') {
        toast.error(t('reply.link_first'));
      } else if (error.response?.status === 429) {
        toast(t('comment.pace'));
      } else toast.error(errorMessage(error));
      return;
    }
    setBody('');
    if (channel === 'comment') {
      setThread((prev) => [...prev, data]);
      toast.success(t('comment.posted'));
      onChanged?.();
    } else {
      toast.success(t('reply.queued'), { icon: '✅' });
      setCooldown(data.cooldown_s || 180);
      onChanged?.();
      onClose();
    }
  };

  // The WhatsApp answer needs a number that is not mine: otherwise only the internal channel stays.
  const canReply = Boolean(card) && !(card.is_direct && (card.author?.mine || card.is_mine)) && card.reply_to !== null;
  const tabProps = (key) => ({ type: 'button', role: 'tab', 'aria-selected': channel === key, onClick: () => setChannel(key), disabled: key === 'reply' && !canReply });
  return (
    <Modal open={open} onClose={onClose} sheet title={card?.model || ''}>
      <div className="kars-exchange-tabs" role="tablist" aria-label={t('exchange.channels')}>
        <button {...tabProps('comment')}><MessagesSquare size={16} aria-hidden="true" /> {t('comment.title')}</button>
        <button {...tabProps('reply')}><SendHorizontal size={16} aria-hidden="true" /> {t('reply.title')}</button>
      </div>
      {!canReply && open && <p className="kars-muted kars-hint">{t('reply.no_number')}</p>}
      {channel === 'comment' && (
        <>
          <p className="kars-muted kars-hint">{t('comment.visibility')}</p>
          <ul className="kars-thread" aria-live="polite">
            {thread.length === 0 && <li className="kars-muted">{t('comment.empty')}</li>}
            {thread.map((c) => (
              <li key={c.id} className="kars-comment">
                <strong>{c.is_mine ? t('hub.you') : c.author}</strong> <time dateTime={c.created_at}>{formatDate(c.created_at, { dateStyle: 'medium', timeStyle: 'short' })}</time>
                <p>{c.body}</p>
              </li>
            ))}
          </ul>
          <form onSubmit={submit} className="kars-form">
            <label className="kars-label" htmlFor="exchange-body">{t('comment.label')}
              <textarea id="exchange-body" className="kars-input" rows={3} maxLength={500} value={body} onChange={(e) => setBody(e.target.value)} placeholder={t('comment.placeholder')} data-autofocus />
            </label>
            <button type="submit" className="lux-btn lux-btn-primary" disabled={pending || body.trim().length < 2}>{t('comment.publish')}</button>
          </form>
        </>
      )}
      {channel === 'reply' && (
        <>
          <p className="kars-muted kars-hint">{t('reply.visibility')}</p>
          {card?.already_replied_at && (
            <p className="kars-hint" role="status"><AlertTriangle size={14} aria-hidden="true" /> {t('reply.reminder', { date: formatDate(card.already_replied_at, { dateStyle: 'medium', timeStyle: 'short' }) })}</p>
          )}
          <form onSubmit={submit} className="kars-form">
            <label className="kars-label" htmlFor="reply-body">{t('reply.label')}
              <textarea id="reply-body" className="kars-input" rows={4} maxLength={500} value={body} onChange={(e) => setBody(e.target.value)} placeholder={t('reply.placeholder')} data-autofocus />
            </label>
            <p className="kars-muted kars-hint">{t('reply.enriched', { model: card?.model || '' })}</p>
            {cooldown > 0 && <p className="kars-hint" role="status">🛡️ {t('reply.wait', { minutes: Math.ceil(cooldown / 60) })}</p>}
            <Link to="/onboarding/sync" className="kars-muted">{t('reply.link_whatsapp')}</Link>
            <button type="submit" className="lux-btn lux-btn-primary" disabled={pending || cooldown > 0 || body.trim().length < 2}>
              <SendHorizontal size={18} aria-hidden="true" /> {t('reply.send')}
            </button>
          </form>
        </>
      )}
    </Modal>
  );
}

const Origin = ({ origin }) => (origin ? originLabel(origin) : '—');

/** Clic on the quote: the comparables (same origin, ± 2 years), or the similar listings (brief §6.2). */
export function ComparablesSheet({ card, open, onClose }) {
  const { t } = useTranslation();
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  useEffect(() => {
    if (!open || !card) return;
    setData(null); setError(null);
    api.get(`/ads/${card.id}/comparables`, { silent: true }).then((r) => setData(r.data)).catch((e) => setError(e));
  }, [open, card]);
  const row = (c) => (
    <li key={c.id} className="kars-comparable">
      {c.image ? <img src={mediaUrl(c.image)} alt="" loading="lazy" /> : <span aria-hidden="true">—</span>}
      <div>
        <Link to={`/car/${c.id}`}>{c.model} {c.year || ''}</Link>
        <span>{c.city || '—'} · {t('common.year', { year: c.year || '—' })} · <Origin origin={c.origin} />{c.sender ? ` · ${c.sender}` : ''}</span>
        {c.quote && <span>{t('hub.quote', { low: compactMoney(c.quote.low), high: compactMoney(c.quote.high) })}</span>}
      </div>
      <strong>{c.price_text && c.price_text !== '—' ? formatMoney(c.price) : '—'}</strong>
    </li>
  );
  return (
    <Modal open={open} onClose={onClose} sheet title={t('compare.title', { model: card?.model || '' })}>
      {error && <p className="kars-error-state">{t('common.error_generic')}</p>}
      {!data && !error && <p className="kars-muted">{t('common.loading')}</p>}
      {data && (
        <>
          {data.origin_known ? (
            <>
              <p className="kars-muted kars-hint">{t('compare.rule', { origin: originLabel(data.car?.origin), years: 2 })}</p>
              <ul className="kars-list">
                {data.comparables.length === 0 && <li className="kars-muted">{t('compare.empty')}</li>}
                {data.comparables.map(row)}
              </ul>
            </>
          ) : (
            <p className="kars-muted kars-hint">{t('compare.no_origin')}</p>
          )}
          <h3 className="chars-title"><Search size={16} aria-hidden="true" /> {t('compare.similar')}</h3>
          <ul className="kars-list">
            {data.similar.length === 0 && <li className="kars-muted">{t('compare.empty')}</li>}
            {data.similar.map(row)}
          </ul>
        </>
      )}
    </Modal>
  );
}

/** Signaler: one gesture, one mandatory reason among three (brief §10), undo of 5 s. */
export function ReportSheet({ card, open, onClose }) {
  const { t } = useTranslation();
  const { offer } = useUndo();
  const { run, pending } = useAsync();
  const report = async (reason) => {
    const { ok, data, error } = await run(() => api.post(`/ads/${card.id}/reports`, { reason }).then((r) => r.data));
    if (!ok) { toast.error(errorMessage(error)); return; }
    onClose();
    offer(t('report.done', { reason: t(`report.reason.${reason}`) }), async () => {
      await api.delete(`/reports/${data.id}`).catch(() => {});
    });
  };
  const ICONS = { WRONG_INFO: AlertTriangle, UNAVAILABLE: CheckCircle2, SUSPICIOUS: ShieldAlert };
  return (
    <Modal open={open} onClose={onClose} sheet title={t('report.title', { model: card?.model || '' })}>
      <div className="kars-choice" role="group" aria-label={t('report.reason_label')}>
        {REPORT_REASONS.map((r) => {
          const Icon = ICONS[r];
          return (
            <button key={r} type="button" disabled={pending} onClick={() => report(r)} data-autofocus={r === 'WRONG_INFO' || undefined}>
              <Icon size={20} aria-hidden="true" />
              <span>{t(`report.reason.${r}`)}<br /><small>{t(`report.hint.${r}`)}</small></span>
            </button>
          );
        })}
      </div>
      <p className="kars-muted kars-hint">{t('report.never_alone')}</p>
    </Modal>
  );
}

function ShieldAlert(props) {
  return <AlertTriangle {...props} />;
}

/** The closed deals: sold cars live here, never in the active stream (brief §5.1, §6.1). */
export function ClosedDeals({ open, onClose }) {
  const { t } = useTranslation();
  const [items, setItems] = useState(null);
  useEffect(() => {
    if (!open) return;
    setItems(null);
    api.get('/hub/closed', { silent: true }).then((r) => setItems(r.data || [])).catch(() => setItems([]));
  }, [open]);
  return (
    <Modal open={open} onClose={onClose} sheet title={t('closed.title')}>
      {items === null && <p className="kars-muted">{t('common.loading')}</p>}
      {items && items.length === 0 && <p className="kars-muted">{t('closed.empty')}</p>}
      <ul className="kars-list">
        {(items || []).map((c) => (
          <li key={c.id} className="kars-closed">
            {c.image ? <img src={mediaUrl(c.image)} alt="" loading="lazy" /> : <span aria-hidden="true">—</span>}
            <div>
              <strong>{c.model} {c.year || ''}</strong>
              <span>{c.city || '—'} · {c.price_text && c.price_text !== '—' ? c.price_text : '—'}</span>
            </div>
            <em>{t('closed.sold_on', { date: formatDate(c.sold_at, { dateStyle: 'medium' }) })}</em>
          </li>
        ))}
      </ul>
    </Modal>
  );
}
