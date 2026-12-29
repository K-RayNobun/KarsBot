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
      onClick: () => go(n?.post_id ? `/place/${n.post_id}` : '/myspace'),
    });
  });
  socket.on('NEW_PROPOSAL', (p) => {
    notifyRefresh('place');
    toast(i18n.t('toast.new_proposal', { model: p?.car?.model || '' }), {
      icon: '🤝', duration: 6000, onClick: () => p?.post_id && go(`/place/${p.post_id}/proposals`),
    });
  });
  return socket;
}
