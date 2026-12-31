import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { BellPlus, Bookmark, Car, CheckCheck, Moon, Plus } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import { api, errorMessage, mediaUrl, notifyRefresh } from '../lib/api';
import { useAuth } from '../lib/auth.jsx';
import { useAsync, useRefreshListener } from '../lib/hooks';
import { useUndo } from '../components/Undo';
import { EmptyState, ErrorState, Spinner } from '../components/Feedback';
import Modal from '../components/Modal';
import SwipeCard from '../components/hub/SwipeCard';
import ViewSwitch from '../components/hub/ViewSwitch';
import { ClosedDeals, ComparablesSheet, ExchangeSheet, ReportSheet } from '../components/hub/Sheets';
import { Facepile, StatTiles } from '../components/StatTiles';

const LIMIT = 10;
const RECAP_AFTER = 2; // the recap card follows the third card of the stream
const positionKey = (type, scope) => `kars:hub:${type}:${scope}`;
const recapKey = () => `kars:recap:${new Date().toISOString().slice(0, 10)}`;

/** The "bilan du soir": the real figures of the day, as a card of the stream. */
function RecapCard({ data, onSeen }) {
  const { t } = useTranslation();
  if (!data) return null;
  const mine = data.mine || {};
  const tiles = [
    { key: 'ads', value: data.adsToday, label: t('recap.ads'), tone: 'accent' },
    { key: 'demands', value: data.demandsToday, label: t('recap.demands'), tone: 'demand' },
    { key: 'sales', value: data.salesWeek, label: t('recap.sales'), tone: 'ok' },
    { key: 'members', value: data.members, label: t('recap.members'), tone: 'info', extra: data.faces?.length ? <Facepile faces={data.faces} /> : null },
  ];
  return (
    <section className="kars-card kars-recap" aria-label={t('recap.title')}>
      <Moon size={26} aria-hidden="true" />
      <h2>{t('recap.title')}</h2>
      <p className="kars-muted">{t('recap.intro')}</p>
      <StatTiles items={tiles} />
      {mine && Number.isFinite(mine.ads) && (
        <p className="kars-card-note">{t('recap.mine', { ads: mine.ads, demands: mine.demands, sold: mine.sold })}</p>
      )}
      <button type="button" className="lux-btn lux-btn--sm" onClick={onSeen}><CheckCheck size={16} aria-hidden="true" /> {t('recap.seen')}</button>
    </section>
  );
}

/** Enregistrer / Alerte: a favourite, or a surveillance on this model (brief §5.2). */
function SaveSheet({ card, open, onClose, onSaved }) {
  const { t } = useTranslation();
  const { run, pending } = useAsync();
  const save = async () => {
    const on = !card.favorited;
    const { ok, error } = await run(() => api.put(`/ads/${card.id}/favorite`, { on }).then((r) => r.data));
    if (!ok) { toast.error(errorMessage(error)); return; }
    toast.success(on ? t('hub.saved') : t('hub.unsaved'));
    onSaved({ ...card, favorited: on });
    onClose();
  };
  const alert = async () => {
    const { ok, error } = await run(() => api.post('/wanted-cars', { model: card.model, max_price: card.price || undefined }).then((r) => r.data));
    if (!ok) { toast.error(errorMessage(error)); return; }
    toast.success(t('hub.alert_created', { model: card.model }));
    notifyRefresh('alerts');
    onClose();
  };
  return (
    <Modal open={open} onClose={onClose} sheet title={card.model}>
      <div className="kars-choice">
        <button type="button" disabled={pending} onClick={save} data-autofocus><Bookmark size={20} aria-hidden="true" /><span>{card.favorited ? t('hub.unsave') : t('hub.save')}<br /><small>{t('hub.save_hint')}</small></span></button>
        {card.type === 'VENTE' && (
          <button type="button" disabled={pending} onClick={alert}><BellPlus size={20} aria-hidden="true" /><span>{t('hub.alert')}<br /><small>{t('hub.alert_hint')}</small></span></button>
        )}
      </div>
    </Modal>
  );
}

/**
 * Hub En Direct (brief §4–6): the stream of the member's groups as
 * full-screen cards, one per screen, scrolled vertically with a magnetic
 * snap. Sold cars never enter the stream; the evening recap is a card of it.
 */
export default function Hub() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const navigate = useNavigate();
  const { offer } = useUndo();
  const [sp, setSp] = useSearchParams();
  const type = sp.get('type') === 'ACHAT' ? 'ACHAT' : 'VENTE';
  const scope = sp.get('scope') === 'community' ? 'community' : 'mine';
  const isVisitor = Boolean(user?.isVisitor);

  const [items, setItems] = useState([]);
  const [total, setTotal] = useState(0);
  const [meta, setMeta] = useState({ recap_due: false });
  const [status, setStatus] = useState('loading'); // loading | ready | empty | error
  const [error, setError] = useState(null);
  const [active, setActive] = useState(0);
  const [sheet, setSheet] = useState(null); // { kind, card }
  const [closedCount, setClosedCount] = useState(0);
  const [isPublic, setIsPublic] = useState(false);
  const [recap, setRecap] = useState(null);
  const [recapShown, setRecapShown] = useState(() => sessionStorage.getItem(recapKey()) === '1');
  const recapInStream = Boolean(recap) && !recapShown;
  const scroller = useRef(null);
  const restored = useRef(false);

  const patch = useCallback((kv) => {
    const next = new URLSearchParams(sp);
    Object.entries(kv).forEach(([k, v]) => { if (v == null || v === '' || v === 'mine' || v === 'VENTE') next.delete(k); else next.set(k, String(v)); });
    setSp(next, { replace: true });
  }, [sp, setSp]);

  const fetchPage = useCallback(async (offset) => {
    const res = await api.get('/hub/cards', { params: { type, scope, offset, limit: LIMIT }, silent: true });
    return res.data;
  }, [type, scope]);

  const load = useCallback(async () => {
    setStatus('loading');
    setError(null);
    try {
      const data = await fetchPage(0);
      setItems(data.items || []);
      setTotal(data.total || 0);
      setMeta({ recap_due: Boolean(data.recap_due) });
      setStatus((data.items || []).length ? 'ready' : 'empty');
    } catch (err) {
      setError(err);
      setStatus('error');
    }
  }, [fetchPage]);

  // A personal account cannot read the community stream: back to my groups.
  useEffect(() => {
    api.get('/profile', { silent: true }).then((r) => setIsPublic(r.data?.settings?.mode === 'PUBLIC')).catch(() => {});
    api.get('/hub/closed', { silent: true }).then((r) => setClosedCount((r.data || []).length)).catch(() => {});
  }, []);
  // A realtime push reloads the stream only while the member is at its top: a swipe in progress is never interrupted.
  useRefreshListener(['ads', 'hub'], () => { if (status === 'ready' && active === 0) load().catch(() => {}); });

  // First page, then the saved position.
  useEffect(() => {
    restored.current = false;
    load();
  }, [load]);

  // Position of the stream -> index of its card (the recap card is not a car).
  const positionOfItem = [];
  items.forEach((card, i) => {
    positionOfItem[i] = i + (recapInStream && i > RECAP_AFTER ? 1 : 0);
  });
  const activeItem = positionOfItem.findIndex((p) => p === active);

  // Preload the image of the next card only; more cards when the end of the page comes (brief §12).
  useEffect(() => {
    if (status !== 'ready' || activeItem < 0) return;
    const next = items[activeItem + 1];
    if (next?.image) { const url = mediaUrl(next.image); if (url) { const img = new Image(); img.src = url; } }
    if (items.length < total && activeItem >= items.length - 3) {
      fetchPage(items.length).then((data) => setItems((prev) => [...prev, ...(data.items || []).filter((c) => !prev.some((p) => p.id === c.id))])).catch(() => {});
    }
  }, [activeItem, items, total, status, fetchPage]);

  // The evening recap, once a day, when the server says the evening has come.
  useEffect(() => {
    if (!meta.recap_due || recapShown || recap || type !== 'VENTE' || scope !== 'mine') return;
    api.get('/hub/recap', { silent: true }).then((r) => setRecap(r.data)).catch(() => {});
  }, [meta.recap_due, recapShown, recap, type, scope]);

  useEffect(() => {
    if (status !== 'ready' || restored.current || !scroller.current) return;
    const saved = Number(sessionStorage.getItem(positionKey(type, scope)) || 0);
    if (saved > 0) {
      const section = scroller.current.querySelector(`[data-position="${saved}"]`);
      if (section) scroller.current.scrollTop = section.offsetTop;
    }
    restored.current = true;
  }, [status, type, scope]);

  // The card in the middle of the screen is the active one.
  useEffect(() => {
    const root = scroller.current;
    if (!root || status !== 'ready') return undefined;
    const observer = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting && entry.intersectionRatio >= 0.6) {
          const position = Number(entry.target.dataset.position);
          setActive(position);
          sessionStorage.setItem(positionKey(type, scope), String(position));
        }
      });
    }, { root, threshold: [0.6] });
    root.querySelectorAll('[data-position]').forEach((el) => observer.observe(el));
    return () => observer.disconnect();
  }, [status, items, recap, type, scope]);

  const updateCard = (id, patchFn) => setItems((prev) => prev.map((c) => (c.id === id ? patchFn(c) : c)));

  const shareOwn = async (card) => {
    try {
      const { data } = await api.get('/my/cars', { silent: true });
      const groups = (data.groups || []).filter((g) => g.selected).map((g) => g.id);
      if (!groups.length) { navigate(`/publier?car=${card.id}`); return; }
      const res = await api.post('/broadcast/compose', { car_id: card.id, group_ids: groups, commission: card.commission || undefined });
      notifyRefresh('hub');
      offer(t('hub.shared_undo', { count: res.data.targets }), async () => {
        await api.post('/broadcast/undo', { ids: res.data.outbound_ids || [] }).catch(() => {});
      });
    } catch (err) {
      if (err.response?.status === 409 && /WhatsApp/.test(err.response?.data?.error || '')) navigate('/onboarding/sync');
      else toast.error(errorMessage(err));
    }
  };

  const onAction = (kind, card) => {
    if (kind === 'save') { setSheet({ kind: 'save', card }); return; }
    if (kind === 'share') {
      if (card.is_direct && card.author?.mine) shareOwn(card);
      else navigate(`/publier?car=${card.id}&direct=1`);
      return;
    }
    setSheet({ kind, card });
  };

  const cards = [];
  items.forEach((card, i) => {
    cards.push({ key: `c-${card.id}`, node: <SwipeCard card={card} index={i} active={i === active} canWrite={!isVisitor} onAction={onAction} onUpdated={() => load().catch(() => {})} /> });
    if (i === RECAP_AFTER && recapInStream) cards.push({ key: 'recap', node: <RecapCard data={recap} onSeen={() => { sessionStorage.setItem(recapKey(), '1'); setRecapShown(true); setRecap(null); }} /> });
  });

  const sheetCard = sheet?.card;
  return (
    <div className="kars-hub">
      <div className="kars-hub-top">
        <ViewSwitch view="swipe" type={type} scope={scope} />
        <div className="kars-seg" role="group" aria-label={t('hub.type_label')}>
          <button type="button" aria-pressed={type === 'VENTE'} onClick={() => patch({ type: 'VENTE' })}>{t('hub.type.VENTE')}</button>
          <button type="button" aria-pressed={type === 'ACHAT'} onClick={() => patch({ type: 'ACHAT' })}>{t('hub.type.ACHAT')}</button>
        </div>
        {(isPublic && !isVisitor || closedCount > 0) && <span className="kars-hub-top-break" aria-hidden="true" />}
        {isPublic && !isVisitor && (
          <div className="kars-seg" role="group" aria-label={t('hub.scope_label2')}>
            <button type="button" aria-pressed={scope === 'mine'} onClick={() => patch({ scope: 'mine' })}>{t('hub.source.mine')}</button>
            <button type="button" aria-pressed={scope === 'community'} onClick={() => patch({ scope: 'community' })}>{t('hub.source.community')}</button>
          </div>
        )}
        <span className="kars-hub-top-spacer" />
        {closedCount > 0 && (
          <button type="button" className="kars-hub-chip kars-hub-chip--ok" onClick={() => setSheet({ kind: 'closed', card: null })}>
            {t('hub.closed', { count: closedCount })}
          </button>
        )}
      </div>

      <div className="kars-swipe" ref={scroller} aria-busy={status === 'loading'}>
        {status === 'loading' && <div className="kars-hub-state"><Spinner label={t('common.loading')} /></div>}
        {status === 'error' && (
          <div className="kars-hub-state">
            <ErrorState message={errorMessage(error, t('common.error_generic'))} onRetry={() => load().catch(() => {})} />
          </div>
        )}
        {status === 'empty' && (
          <div className="kars-hub-state">
            <EmptyState
              icon={<Car size={36} />}
              title={scope === 'community' ? t('hub.empty_community_title') : type === 'ACHAT' ? t('hub.empty_demands_title') : t('hub.empty_ads_title')}
              description={type === 'ACHAT' && scope === 'mine' ? t('hub.empty_demands') : scope === 'community' ? t('hub.empty_community') : t('hub.empty_ads')}
              action={!isVisitor && (
                <Link to="/publier" className="lux-btn lux-btn-primary"><Plus size={18} aria-hidden="true" /> {t('nav.publish')}</Link>
              )}
            />
          </div>
        )}
        {status === 'ready' && cards.map((entry, position) => (
          <div key={entry.key} data-position={position} style={{ height: '100%', scrollSnapAlign: 'start', scrollSnapStop: 'always' }}>{entry.node}</div>
        ))}
      </div>

      <Modal
        open={sp.get('support') === '1'}
        onClose={() => { const next = new URLSearchParams(sp); next.delete('support'); setSp(next, { replace: true }); }}
        title={t('sync.support_title')}
        footer={<button type="button" className="lux-btn lux-btn-primary" data-autofocus onClick={() => { const next = new URLSearchParams(sp); next.delete('support'); setSp(next, { replace: true }); }}>{t('common.understood')}</button>}
      >
        <p>{t('sync.support_body')}</p>
        <p className="kars-muted">{t('sync.support_next')}</p>
      </Modal>
      <ExchangeSheet card={sheetCard} open={sheet?.kind === 'exchange'} onClose={() => setSheet(null)} onChanged={() => load().catch(() => {})} />
      <ComparablesSheet card={sheetCard} open={sheet?.kind === 'compare'} onClose={() => setSheet(null)} />
      <ReportSheet card={sheetCard} open={sheet?.kind === 'report'} onClose={() => setSheet(null)} />
      <ClosedDeals open={sheet?.kind === 'closed'} onClose={() => setSheet(null)} />
      {sheet?.kind === 'save' && (
        <SaveSheet card={sheetCard} open onClose={() => setSheet(null)} onSaved={(next) => updateCard(next.id, () => next)} />
      )}
    </div>
  );
}
