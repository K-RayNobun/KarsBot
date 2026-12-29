import axios from 'axios';
import toast from 'react-hot-toast';

export const API_URL = import.meta.env.VITE_API_URL || '/api/intel';
export const API_ORIGIN = new URL(API_URL, window.location.origin).origin;

const TOKEN_KEY = 'token';

export function getToken() {
  return localStorage.getItem(TOKEN_KEY);
}

export function setSession(token, user) {
  localStorage.setItem(TOKEN_KEY, token);
  localStorage.setItem('user', JSON.stringify(user || null));
}

export function clearSession() {
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem('user');
}

/** Full URL for a media path returned by the API (`/api/intel/media/x.webp`). */
export function mediaUrl(path) {
  if (!path) return null;
  if (/^(https?:)?\/\//i.test(path) || path.startsWith('data:')) return path;
  return `${API_ORIGIN}${path.startsWith('/') ? '' : '/'}${path}`;
}

/** Auth public endpoints: a 401 there is a bad credential, not an expired session. */
const AUTH_ENDPOINTS = ['/login', '/register', '/visitor-login'];

export const api = axios.create({
  baseURL: API_URL,
  timeout: 20000,
});

api.interceptors.request.use((config) => {
  const token = getToken();
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

let lastErrorAt = 0;
api.interceptors.response.use(
  (response) => response,
  (error) => {
    const status = error.response?.status;
    const message = error.response?.data?.error;
    const url = error.config?.url || '';
    const silent = error.config?.silent;
    const isAuthCall = AUTH_ENDPOINTS.some((p) => url.includes(p));

    if (status === 401 && !isAuthCall) {
      clearSession();
      window.dispatchEvent(new Event('kars:logout'));
      return Promise.reject(error);
    }

    // Toast once per message (and never for background polling marked `silent`).
    if (!silent) {
      const now = Date.now();
      if (now - lastErrorAt > 400) {
        lastErrorAt = now;
        toast.error(message || 'Erreur de connexion. Réessayez.', { id: 'api-error' });
      }
    }
    return Promise.reject(error);
  }
);

export function errorMessage(err, fallback = 'Erreur de connexion. Réessayez.') {
  return err?.response?.data?.error || fallback;
}

/** CSV download with the Bearer header (axios would parse the body as text). */
export async function downloadCsv(url, filename) {
  const res = await fetch(`${API_URL}${url}`, {
    headers: { Authorization: `Bearer ${getToken()}` },
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    toast.error(body.error || 'Erreur de connexion. Réessayez.');
    throw new Error(body.error || `HTTP ${res.status}`);
  }
  const blob = await res.blob();
  const objectUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = objectUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(objectUrl), 2000);
}

/** My own listings (manual entries + direct cars): what I can promote / propose. */
export async function fetchMyCars() {
  const res = await api.get('/ads', { params: { type: 'VENTE', limit: 100 } });
  return (res.data.items || []).filter((c) => c.is_direct || c.sender_jid === 'MANUAL_ENTRY');
}

/** Broadcast a refresh hint to the pages that listen (realtime events). */
export function notifyRefresh(scope = 'all') {
  window.dispatchEvent(new CustomEvent('kars:refresh', { detail: { scope } }));
}
