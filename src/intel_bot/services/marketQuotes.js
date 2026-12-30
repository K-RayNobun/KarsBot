/**
 * Market quotes ("cote Kars"): median of recent active sale listings per
 * model / year / city. A quote exists only above a minimum sample (a wrong
 * quote is worse than none) and feeds the "below market" badge of the
 * gallery. Models are compared on a normalised key so RAV4, Rav 4 and
 * rav-4 are one model.
 */
const { pool } = require('../../shared/database/main_db');

const QUOTE_MIN_SAMPLE = parseInt(process.env.QUOTE_MIN_SAMPLE || '10', 10);
const RECENT_DAYS = 30;
const OPPORTUNITY_PCT = parseInt(process.env.OPPORTUNITY_PCT || '8', 10);
const MIN_PRICE = 200000;
const MAX_PRICE = 500000000;
const NEW_WINDOW_MIN = 120;

const NORM = `LOWER(REGEXP_REPLACE(COALESCE(%s, ''), '[^a-zA-Z0-9]', '', 'g'))`;
const KEY_MODEL = NORM.replace('%s', 'c.model');
const KEY_BRAND = NORM.replace('%s', 'c.brand');
const RECENT_CARS = `c.type = 'VENTE' AND c.is_sold = FALSE AND c.price IS NOT NULL AND c.price BETWEEN ${MIN_PRICE} AND ${MAX_PRICE}
    AND c.created_at >= NOW() - (${RECENT_DAYS} * INTERVAL '1 day')`;

function normKey(value) {
    return String(value || '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

/** Recompute every quote and refresh the quote columns of recent listings. */
async function computeQuotes() {
    const segments = await pool.query(
        `SELECT ${KEY_BRAND} AS brand, ${KEY_MODEL} AS model, COALESCE(c.year, '') AS year, COALESCE(c.city, '') AS city,
                COUNT(*)::int AS n,
                percentile_cont(0.25) WITHIN GROUP (ORDER BY c.price)::int AS low,
                percentile_cont(0.5) WITHIN GROUP (ORDER BY c.price)::int AS median,
                percentile_cont(0.75) WITHIN GROUP (ORDER BY c.price)::int AS high
         FROM cars c WHERE ${RECENT_CARS} AND c.brand IS NOT NULL
         GROUP BY 1, 2, 3, 4
         HAVING COUNT(*) >= $1`,
        [QUOTE_MIN_SAMPLE]
    );
    for (const seg of segments.rows) {
        await pool.query(
            `INSERT INTO market_quotes (brand, model, year, city, sample_count, price_low, price_median, price_high, computed_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW())
             ON CONFLICT (brand, model, year, city) DO UPDATE SET sample_count = EXCLUDED.sample_count,
                price_low = EXCLUDED.price_low, price_median = EXCLUDED.price_median, price_high = EXCLUDED.price_high, computed_at = NOW()`,
            [seg.brand, seg.model, seg.year, seg.city, seg.n, seg.low, seg.median, seg.high]
        );
    }
    // Segments that fell under the threshold disappear.
    await pool.query(`DELETE FROM market_quotes WHERE computed_at < NOW() - INTERVAL '1 hour'`);
    await refreshCarQuotes();
    return { segments: segments.rows.length };
}

/**
 * Copy the best available quote onto every recent sale listing: the exact
 * segment (year and city) when it exists, then year only, then model only.
 */
async function refreshCarQuotes() {
    await pool.query(
        `UPDATE cars SET cote_low = NULL, cote_median = NULL, cote_high = NULL, cote_sample = 0, cote_computed_at = NULL
         WHERE type = 'VENTE' AND created_at >= NOW() - (${RECENT_DAYS} * INTERVAL '1 day')`
    );
    const levels = [
        `q.year = COALESCE(c.year, '') AND q.city = COALESCE(c.city, '')`,
        `q.year = COALESCE(c.year, '') AND q.city = ''`,
        `q.year = '' AND q.city = ''`,
    ];
    for (const match of levels) {
        await pool.query(
            `UPDATE cars c SET cote_low = q.price_low, cote_median = q.price_median, cote_high = q.price_high,
                cote_sample = q.sample_count, cote_computed_at = NOW()
             FROM market_quotes q
             WHERE c.cote_computed_at IS NULL AND ${RECENT_CARS}
               AND q.brand = ${KEY_BRAND} AND q.model = ${KEY_MODEL} AND ${match}`
        );
    }
}

/** The quote that applies to one listing, and how far its price sits from the median. */
async function quoteForCar(car) {
    if (!car || car.type !== 'VENTE' || car.is_sold || !car.price) return null;
    if (Number(car.cote_sample) >= QUOTE_MIN_SAMPLE && car.cote_median) {
        return shape(car.price, car);
    }
    const res = await pool.query(
        `SELECT * FROM market_quotes q
         WHERE q.brand = $1 AND q.model = $2
         ORDER BY (q.year = $3 AND q.city = $4) DESC, (q.year = $3) DESC, q.year = '' DESC, q.sample_count DESC
         LIMIT 1`,
        [normKey(car.brand), normKey(car.model), String(car.year || ''), String(car.city || '')]
    );
    const q = res.rows[0];
    if (!q || q.sample_count < QUOTE_MIN_SAMPLE) return null;
    return shape(car.price, { cote_low: q.price_low, cote_median: q.price_median, cote_high: q.price_high, cote_sample: q.sample_count });
}

function shape(price, q) {
    const median = Number(q.cote_median);
    return {
        low: Number(q.cote_low), median, high: Number(q.cote_high), sample: Number(q.cote_sample),
        delta_pct: median ? Math.round(((Number(price) - median) / median) * 100) : null,
        opportunity: Boolean(median) && Number(q.cote_sample) >= QUOTE_MIN_SAMPLE && Number(price) <= median * (1 - OPPORTUNITY_PCT / 100),
    };
}

/** Persist the quote on a freshly inserted listing (one UPDATE per level hit). */
async function attachQuote(car) {
    const quote = await quoteForCar(car);
    if (!quote) return null;
    await pool.query(
        `UPDATE cars SET cote_low = $2, cote_median = $3, cote_high = $4, cote_sample = $5, cote_computed_at = NOW() WHERE id = $1 AND cote_computed_at IS NULL`,
        [car.id, quote.low, quote.median, quote.high, quote.sample]
    );
    return quote;
}

/**
 * SQL flags computed on the database clock: never compare a JavaScript
 * clock with a database timestamp (servers drift, sandboxes especially).
 */
const BADGE_FLAGS = `(c.created_at >= NOW() - INTERVAL '${NEW_WINDOW_MIN} minutes') AS is_new, (c.flash_until > NOW()) AS is_flash, (c.urgent_until > NOW()) AS is_urgent`;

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
    const delta = car.cote_median && Number(car.cote_sample) >= QUOTE_MIN_SAMPLE && car.price
        ? Math.round(((Number(car.price) - Number(car.cote_median)) / Number(car.cote_median)) * 100) : null;
    if (delta !== null && delta <= -OPPORTUNITY_PCT) badges.push('OPPORTUNITY');
    if (car.sender_jid === 'MANUAL_ENTRY') badges.push('MINE');
    return badges;
}

module.exports = { computeQuotes, refreshCarQuotes, quoteForCar, attachQuote, listingBadges, normKey, BADGE_FLAGS, QUOTE_MIN_SAMPLE, OPPORTUNITY_PCT, NEW_WINDOW_MIN };
