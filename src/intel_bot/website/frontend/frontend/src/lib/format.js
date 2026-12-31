import i18n from '../i18n';

const moneyFormatter = new Intl.NumberFormat('fr-FR');

/** "12 500 000 FCFA" (always fr-FR grouping, whatever the UI language). */
export function formatMoney(value) {
  const n = typeof value === 'string' ? parseInt(value.replace(/[^0-9]/g), '') : value;
  if (!Number.isFinite(n) || n === 0) return null;
  return `${moneyFormatter.format(n)} FCFA`;
}

export function parseMoney(value) {
  const n = parseInt(String(value ?? '').replace(/[^0-9]/g), '');
  return Number.isNaN(n) ? null : n;
}

export function locale() {
  return i18n.language?.startsWith('en') ? 'en-GB' : 'fr-FR';
}

export function formatDate(value, options = { dateStyle: 'medium', timeStyle: 'short' }) {
  if (!value) return '';
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat(locale(), options).format(d);
}

export function formatRelative(value) {
  if (!value) return '';
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  return new Intl.RelativeTimeFormat(locale(), { numeric: 'auto' }).format(
    Math.round((d.getTime() - Date.now()) / 60000),
    'minute'
  );
}

export function isNew(value) {
  if (!value) return false;
  const t = new Date(value).getTime();
  return !Number.isNaN(t) && Date.now() - t <= 24 * 3600 * 1000;
}

/** Digits only, for wa.me links. */
export function digits(phone) {
  return String(phone || '').replace(/[^0-9]/g), '';
}

export function waLink(phone) {
  const d = digits(phone);
  return d ? `https://wa.me/${d}` : null;
}

const CONDITION_LABELS = { 'O.E': 'condition.oe', 'P.C': 'condition.pc', 'O.C': 'condition.oc' };
export function conditionLabel(code) {
  const key = CONDITION_LABELS[code];
  return key ? i18n.t(key) : code || '';
}

export const LEAD_STATUSES = ['NEW', 'INTERESTED', 'CONTACTED', 'IGNORED', 'LOST'];
export const leadStatusLabel = (status) => i18n.t(`lead.${status}`);
export const tierLabel = (tier) => (tier ? i18n.t(`tier.${tier}`) : '');
export const postTypeLabel = (type) => i18n.t(`place.type.${type}`);
/** Label of a session status; an unknown value is shown as-is instead of a raw key. */
export function statusLabel(status) {
  if (!status) return '—';
  const key = `wa.status.${status}`;
  return i18n.exists(key) ? i18n.t(key) : String(status);
}

/** Gallery badges as the API sends them (computed server-side); legacy fallback on the dates. */
export const BADGES = ['NEW', 'OPPORTUNITY', 'FLASH', 'URGENT', 'SOLD', 'DEMAND', 'MINE'];
export function carBadges(car) {
  if (Array.isArray(car?.badges)) return car.badges;
  const out = [];
  if (car?.is_sold) out.push('SOLD');
  else {
    if (car?.type === 'ACHAT') out.push('DEMAND');
    if (isNew(car?.created_at) && car?.type === 'VENTE') out.push('NEW');
  }
  return out;
}
export const badgeLabel = (badge) => i18n.t(`badge.${badge}`);
export const badgeClass = (badge) => `kars-tag kars-tag--${badge.toLowerCase()}`;
/** Where a price sits against the market quote, in percent (null without a quote). */
export function quoteDelta(car) {
  if (!car?.quote?.median || !car?.price) return null;
  return Math.round(((Number(car.price) - Number(car.quote.median)) / Number(car.quote.median)) * 100);
}
export const tierKey = (tier) => `tier.${String(tier || '').toUpperCase()}`;
/** Origin of a listing as stated (brief §6.2): local second-hand or imported from Europe; unknown otherwise. */
export function originLabel(origin) {
  if (origin === 'LOCAL') return i18n.t('origin.LOCAL');
  if (origin === 'IMPORT') return i18n.t('origin.IMPORT');
  return '—';
}
/** "10,2 M" for a quote range (a price keeps its full "10 200 000 FCFA"). */
export function compactMoney(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n === 0) return '—';
  if (n >= 1000000) return `${(n / 1000000).toFixed(1).replace('.', ',')} M`;
  return `${Math.round(n / 1000)} k`;
}
/** Initials for an avatar: the first letters of the two first words. */
export function initials(name) {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return 'K';
  return parts.slice(0, 2).map((p) => p[0]).join('').toUpperCase();
}
