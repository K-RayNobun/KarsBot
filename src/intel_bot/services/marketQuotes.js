/**
 * Market quotes ("cote Kars") follow the 15 / 5 rule of the product brief:
 *  - a model is quotable once it has at least QUOTE_MIN_ADS active listings;
 *  - an estimation is computed for a reference year (every listing within
 *    ± QUOTE_YEAR_WINDOW years) and one explicit origin (LOCAL or IMPORT);
 *  - it needs at least QUOTE_MIN_QUALIFIED priced listings of that origin;
 *  - a listing whose origin is not stated is never counted.
 * The estimation is the median of the sample, the range its quartiles (a mean
 * is skewed by a single absurd price; the brief speaks of "moyenne / estimation").
 * Models are compared on a normalised key so RAV4, Rav 4 and rav-4 are one.
 */
const { pool } = require('../../shared/database/main_db');

const QUOTE_MIN_ADS = parseInt(process.env.QUOTE_MIN_ADS || '15', 10);
const QUOTE_MIN_QUALIFIED = parseInt(process.env.QUOTE_MIN_QUALIFIED || '5', 10);
const QUOTE_YEAR_WINDOW = 2;
const RECENT_DAYS = 30;
const OPPORTUNITY_PCT = parseInt(process.env.OPPORTUNITY_PCT || '8', 10);
const MIN_PRICE = 200000;
const MAX_PRICE = 500000000;
const NEW_WINDOW_MIN = 120;
const ORIGINS = ['LOCAL', 'IMPORT'];

const NORM = `LOWER(REGEXP_REPLACE(COALESCE(%s, ''), '[^a-zA-Z0-9]', '', 'g'))`;
const KEY_MODEL = NORM.replace('%s', 'c.model');
const KEY_BRAND = NORM.replace('%s', 'c.brand');
const ACTIVE_SALE = `c.type = 'VENTE' AND c.is_sold = FALSE AND c.hidden_at IS NULL AND c.created_at >= NOW() - (${RECENT_DAYS} * INTERVAL '1 day')`;
const PRICED = `c.price IS NOT NULL AND c.price BETWEEN ${MIN_PRICE} AND ${MAX_PRICE}`;

function normKey(value) {
    return String(value || '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

function quantile(sorted, q) {
    if (!sorted.length) return null;
    const pos = (sorted.length - 1) * q;
    const lo = Math.floor(pos);
    const hi = Math.ceil(pos);
    return Math.round(sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo));
}

/**
 * Recompute the quotes of one model (when a listing is inserted) or of every
 * model (the periodic job), then refresh the quote columns of the listings.
 */
async function computeQuotes({ brand = null, model = null } = {}) {
    const scoped = brand && model;
    const scopeSql = scoped ? `AND ${KEY_BRAND} = $1 AND ${KEY_MODEL} = $2` : '';
    const scopeParams = scoped ? [brand, model] : [];

    // 1. How many active listings a model has (any year, any origin, priced or not).
    const totals = await pool.query(
        `SELECT ${KEY_BRAND} AS brand, ${KEY_MODEL} AS model, COUNT(*)::int AS n
         FROM cars c WHERE ${ACTIVE_SALE} AND c.brand IS NOT NULL ${scopeSql}
         GROUP BY 1, 2 HAVING COUNT(*) >= $${scoped ? 3 : 1}`,
        [...scopeParams, QUOTE_MIN_QUALIFIED]
    );
    // 2. Every priced listing with a stated origin and a four-digit year.
    const rows = await pool.query(
        `SELECT ${KEY_BRAND} AS brand, ${KEY_MODEL} AS model, c.year::int AS year, c.price, c.origin
         FROM cars c WHERE ${ACTIVE_SALE} AND ${PRICED} AND c.origin IN (${ORIGINS.map((o) => `'${o}'`).join(', ')})
             AND c.year ~ '^[0-9]{4}' ${scopeSql}`,
        scopeParams
    );
    const groups = new Map();
    for (const r of rows.rows) {
        const key = `${r.brand}|${r.model}|${r.origin}|${r.year}`;
        groups.set(key, [...(groups.get(key) || []), Number(r.price)]);
    }
    const totalOf = new Map(totals.rows.map((t) => [`${t.brand}|${t.model}`, Number(t.n)]));
    let written = 0;
    for (const [key, prices] of groups) {
        const [brandKey, modelKey, origin, center] = key.split('|');
        const modelTotal = totalOf.get(`${brandKey}|${modelKey}`) || 0;
        if (modelTotal < QUOTE_MIN_ADS) continue;
        // The window: every listing of this model and origin within ± 2 years of the reference year.
        const sample = [];
        for (const [other, otherPrices] of groups) {
            const [ob, om, oo, oy] = other.split('|');
            if (ob === brandKey && om === modelKey && oo === origin && Math.abs(Number(oy) - Number(center)) <= QUOTE_YEAR_WINDOW) sample.push(...otherPrices);
        }
        if (sample.length < QUOTE_MIN_QUALIFIED) continue;
        const sorted = [...sample].sort((a, b) => a - b);
        await pool.query(
            `INSERT INTO market_quotes (brand, model, year, origin, sample_count, price_low, price_median, price_high, model_total, computed_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, NOW())
             ON CONFLICT (brand, model, year, origin) DO UPDATE SET sample_count = EXCLUDED.sample_count,
                price_low = EXCLUDED.price_low, price_median = EXCLUDED.price_median, price_high = EXCLUDED.price_high,
                model_total = EXCLUDED.model_total, computed_at = NOW()`,
            [brandKey, modelKey, String(center), origin, sample.length, quantile(sorted, 0.25), quantile(sorted, 0.5), quantile(sorted, 0.75), modelTotal]
        );
        written += 1;
    }
    if (!scoped) await pool.query(`DELETE FROM market_quotes WHERE computed_at < NOW() - INTERVAL '1 hour'`);
    await refreshCarQuotes(scoped ? { brand, model } : {});
    return { quotes: written };
}

/** Copy the quote of its model / year / origin onto every recent sale listing. */
async function refreshCarQuotes({ brand = null, model = null } = {}) {
    const scoped = brand && model;
    const scopeSql = scoped ? `AND ${KEY_BRAND} = $1 AND ${KEY_MODEL} = $2` : '';
    const scopeParams = scoped ? [brand, model] : [];
    await pool.query(
        `UPDATE cars c SET cote_low = NULL, cote_median = NULL, cote_high = NULL, cote_sample = 0, cote_computed_at = NULL
         WHERE c.type = 'VENTE' AND c.created_at >= NOW() - (${RECENT_DAYS} * INTERVAL '1 day') ${scopeSql}`,
        scopeParams
    );
    await pool.query(
        `UPDATE cars c SET cote_low = q.price_low, cote_median = q.price_median, cote_high = q.price_high,
                cote_sample = q.sample_count, cote_computed_at = NOW()
         FROM market_quotes q
         WHERE ${ACTIVE_SALE} AND q.year = COALESCE(c.year, '') AND q.origin = COALESCE(c.origin, '')
           AND q.brand = ${KEY_BRAND} AND q.model = ${KEY_MODEL} AND q.model_total >= $${scoped ? 3 : 1} ${scopeSql}`,
        [...scopeParams, QUOTE_MIN_ADS]
    );
}

/** The quote that applies to one listing, and how far its price sits from the estimation. */
async function quoteForCar(car) {
    if (!car || car.type !== 'VENTE' || car.is_sold || !car.price || !car.origin || !/^\d{4}$/.test(String(car.year || ''))) return null;
    if (Number(car.cote_sample) >= QUOTE_MIN_QUALIFIED && car.cote_median) return shape(car.price, car);
    // A listing outside a quotable model: compute its model once, then read.
    await computeQuotes({ brand: normKey(car.brand), model: normKey(car.model) });
    const res = await pool.query('SELECT cote_low, cote_median, cote_high, cote_sample FROM cars WHERE id = $1', [car.id]);
    const row = res.rows[0];
    if (!row || Number(row.cote_sample) < QUOTE_MIN_QUALIFIED || !row.cote_median) return null;
    return shape(car.price, row);
}

function shape(price, q) {
    const median = Number(q.cote_median);
    return {
        low: Number(q.cote_low), median, high: Number(q.cote_high), sample: Number(q.cote_sample),
        delta_pct: median ? Math.round(((Number(price) - median) / median) * 100) : null,
        opportunity: Boolean(median) && Number(q.cote_sample) >= QUOTE_MIN_QUALIFIED && Number(price) <= median * (1 - OPPORTUNITY_PCT / 100),
    };
}

/** Persist the quote on a freshly inserted listing (its model is recomputed once). */
async function attachQuote(car) {
    const quote = await quoteForCar(car);
    return quote ? quote.opportunity : false;
}

/**
 * SQL flags computed on the database clock: never compare a JavaScript
 * clock with a database timestamp (servers drift, sandboxes especially).
 */
const BADGE_FLAGS = `(c.created_at >= NOW() - INTERVAL '${NEW_WINDOW_MIN} minutes') AS is_new, (c.flash_until > NOW()) AS is_flash, (c.urgent_until > NOW()) AS is_urgent`;

/** A listing priced under the estimation of its origin / model / year window. */
function isOpportunity(car) {
    if (!car.price || !car.cote_median || Number(car.cote_sample) < QUOTE_MIN_QUALIFIED) return false;
    return Number(car.price) <= Number(car.cote_median) * (1 - OPPORTUNITY_PCT / 100);
}

/** Badges of the gallery for one listing row (computed, never declared free). */
function listingBadges(car, now = Date.now()) {
    const badges = [];
    if (car.is_sold) { badges.push('SOLD'); return badges; }
    if (car.type === 'ACHAT') badges.push('DEMAND');
    const isNew = car.is_new !== undefined ? Boolean(car.is_new) : now - new Date(car.created_at).getTime() < NEW_WINDOW_MIN * 60000;
    if (isNew && car.type === 'VENTE') badges.push('NEW');
    const flash = car.is_flash !== undefined ? Boolean(car.is_flash) : Boolean(car.flash_until && new Date(car.flash_until).getTime() > now);
    if (flash) badges.push('FLASH');
    const urgent = car.is_urgent !== undefined ? Boolean(car.is_urgent) : Boolean(car.urgent_until && new Date(car.urgent_until).getTime() > now);
    if (urgent) badges.push('URGENT');
    if (isOpportunity(car)) badges.push('OPPORTUNITY');
    if (car.sender_jid === 'MANUAL_ENTRY') badges.push('MINE');
    return badges;
}

module.exports = {
    computeQuotes, refreshCarQuotes, quoteForCar, attachQuote, listingBadges, isOpportunity, normKey, BADGE_FLAGS,
    QUOTE_MIN_ADS, QUOTE_MIN_QUALIFIED, QUOTE_YEAR_WINDOW, OPPORTUNITY_PCT, NEW_WINDOW_MIN, ACTIVE_SALE,
};
