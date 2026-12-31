import i18n from '../i18n';
import { io } from 'socket.io-client';
import toast from 'react-hot-toast';
import { API_ORIGIN, getToken, notifyRefresh } from './api';

/**
 * Connect to the realtime namespace of the API with the session token.
 * Emits a toast + a `kars:refresh` window event for every push, so the pages
 * can reload their data. Returns the socket, or null when there is no token.
 */
export function createSocket() {
  const token = getToken();
  if (!token) return null;
  const socket = io(API_ORIGIN, { auth: { token } });

  const go = (path) => window.dispatchEvent(new CustomEvent('kars:navigate', { detail: path }));

  socket.on('NEW_AD', (car) => {
    notifyRefresh('ads');
    if (!car?.model) return;
    toast(i18n.t('toast.new_ad', { model: car.model }), { icon: '🚗', duration: 5000, onClick: () => go(`/car/${car.id}`) });
  });
  socket.on('NEW_ALERT', (payload) => {
    notifyRefresh('alerts');
    const model = payload?.car?.model || '';
    toast(i18n.t(payload?.type === 'WANTED_MATCH' ? 'toast.wanted_match' : 'toast.buyer_found', { model }), {
      icon: '🔔', duration: 6000, onClick: () => payload?.car_id && go(`/car/${payload.car_id}`),
    });
  });
  socket.on('NEW_NOTIFICATION', (n) => {
    notifyRefresh('notifications');
    toast(`${n?.title || i18n.t('toast.notification')}${n?.body ? ` — ${n.body}` : ''}`, {
      icon: '📣', duration: 6000,
      onClick: () => go(n?.post_id ? `/place/${n.post_id}` : n?.car_id ? `/car/${n.car_id}` : '/notifications'),
    });
  });
  socket.on('NEW_PROPOSAL', (p) => {
    notifyRefresh('place');
    toast(i18n.t('toast.new_proposal', { model: p?.car?.model || '' }), {
      icon: '🤝', duration: 6000, onClick: () => p?.post_id && go(`/place/${p.post_id}/proposals`),
    });
  });
  // The live hub: one event pushes the feed, the rare ones also as a toast.
  let lastToastAt = 0;
  const TOAST_TYPES = new Set(['CAR_SOLD', 'FLASH_DECLARED', 'OPPORTUNITY_DETECTED', 'URGENT_DECLARED', 'MEMBER_JOINED']);
  socket.on('NEW_ACTIVITY', (ev) => {
    notifyRefresh('hub');
    window.dispatchEvent(new CustomEvent('kars:activity', { detail: ev }));
    if (!ev || ev.is_mine || !TOAST_TYPES.has(ev.type)) return;
    const now = Date.now();
    if (now - lastToastAt < 45000) return; // one toast of activity at most every 45 s
    lastToastAt = now;
    const who = ev.actor_name || '';
    const model = ev.car_model || ev.model || '';
    const text = {
      CAR_SOLD: i18n.t('toast.sold', { who, model }),
      FLASH_DECLARED: i18n.t('toast.flash', { who, model }),
      OPPORTUNITY_DETECTED: i18n.t('toast.opportunity', { model, pct: Math.abs(ev.delta_pct || 0) }),
      URGENT_DECLARED: i18n.t('toast.urgent', { who, model }),
      MEMBER_JOINED: i18n.t('toast.joined', { who }),
    }[ev.type];
    toast(text, { icon: '⚡', duration: 5000, onClick: () => ev.car_id && go(`/car/${ev.car_id}`) });
  });
  socket.on('NEW_HUB_PROMO', (p) => {
    notifyRefresh('hub');
    toast(i18n.t('toast.hub_promo', { model: p?.model || '', price: p?.price_text || '' }), { icon: '📣', duration: 6000, onClick: () => p?.car_id && go(`/car/${p.car_id}`) });
  });
  socket.on('SOLD_DECLARED', () => {
    notifyRefresh('ads'); notifyRefresh('hub');
  });
  // Back to the app after a while (phone locked, tunnel): the socket may have
  // dropped. Reconnect, and ask every screen to reload its data once back.
  let wasConnected = false;
  const onVisible = () => {
    if (document.visibilityState !== 'visible') return;
    if (socket.disconnected) socket.connect();
    else notifyRefresh('all');
  };
  socket.on('connect', () => {
    if (wasConnected) notifyRefresh('all');
    wasConnected = true;
  });
  document.addEventListener('visibilitychange', onVisible);
  socket.cleanup = () => document.removeEventListener('visibilitychange', onVisible);
  return socket;
}
