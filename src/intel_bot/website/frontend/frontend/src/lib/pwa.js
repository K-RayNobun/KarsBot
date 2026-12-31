import { createElement } from 'react';
import toast from 'react-hot-toast';
import i18n from '../i18n';

/**
 * The PWA side of the app: registers the service worker, offers the refresh
 * when a new version waits, tells when the connection is gone and back, and
 * hands the installation prompt to whoever asks for it.
 * Only in a built app: the dev server and plain HTTP keep the browser cache off.
 */
let deferredPrompt = null;
const installListeners = new Set();

export const isInstallable = () => Boolean(deferredPrompt);

export function canInstallSubscribe(fn) {
  installListeners.add(fn);
  return () => installListeners.delete(fn);
}

export async function installApp() {
  if (!deferredPrompt) return 'unavailable';
  const prompt = deferredPrompt;
  deferredPrompt = null;
  prompt.prompt();
  const { outcome } = await prompt.userChoice;
  if (outcome === 'accepted') return 'accepted';
  return 'dismissed';
}

function t(key) {
  return i18n.t(key);
}

export function setupPwa() {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredPrompt = e;
    installListeners.forEach((fn) => fn(true));
  });
  window.addEventListener('appinstalled', () => {
    deferredPrompt = null;
    installListeners.forEach((fn) => fn(false));
    toast.success(t('pwa.install_done'));
  });

  const showOffline = () => toast(t('pwa.offline'), { id: 'pwa-net', duration: Infinity, icon: '📴' });
  const showOnline = () => { toast.dismiss('pwa-net'); toast.success(t('pwa.online')); };
  window.addEventListener('offline', showOffline);
  window.addEventListener('online', showOnline);

  // The worker needs a secure context: HTTPS everywhere, plain HTTP only on this machine.
  const local = ['localhost', '127.0.0.1'].includes(window.location.hostname);
  if (!('serviceWorker' in navigator) || !import.meta.env.PROD || (window.location.protocol !== 'https:' && !local)) return;
  window.addEventListener('load', async () => {
    try {
      const registration = await navigator.serviceWorker.register('/sw.js', { scope: '/' });
      // The page reloads only when the member asked for the new version: the first
      // installation (the page gets controlled at once) must never reload it.
      let wantReload = false;
      let offeredFor = null; // the worker already proposed: one toast per version
      const offer = () => {
        if (wantReload || !navigator.serviceWorker.controller || !registration.waiting || offeredFor === registration.waiting) return;
        offeredFor = registration.waiting;
        // The library of this build has no action slot: the button lives in the message.
        toast.custom((id) => createElement(
          'span',
          { style: { display: 'inline-flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' } },
          createElement('span', { 'aria-hidden': 'true' }, '↻'),
          createElement('span', null, t('pwa.update')),
          createElement('button', {
            type: 'button',
            className: 'kars-toast-btn',
            onClick: () => { wantReload = true; toast.dismiss(id); registration.waiting?.postMessage({ type: 'SKIP_WAITING' }); },
          }, t('pwa.refresh')),
        ), { duration: Infinity });
      };
      // A version that waits while this page opens, or one that arrives while it stays open.
      if (registration.waiting) offer();
      registration.addEventListener('updatefound', () => {
        const next = registration.installing;
        next?.addEventListener('statechange', () => { if (next.state === 'installed' && registration.waiting) offer(); });
      });
      navigator.serviceWorker.addEventListener('controllerchange', () => { if (wantReload) window.location.reload(); });
      // A worker that lost its files (a cache flushed by the browser) is reinstalled at once.
      navigator.serviceWorker.addEventListener('message', (e) => { if (e.data && e.data.type === 'SW_UPDATE') offer(); });
    } catch {
      /* offline or blocked: the site still works online */
    }
  });
}
