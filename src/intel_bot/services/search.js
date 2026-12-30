/**
 * Tolerant search: the WhatsApp search misses "Toyotta", "Rav 4" or "8M".
 * Each word of the query is matched against the vocabulary the listings
 * already contain (brands, models, cities); a near spelling (one or two
 * edits) is added as an alternative. A "8M" / "8,5M" token becomes a price
 * ceiling. Pure functions, no state.
 */
const { pool } = require('../../shared/database/main_db');

function levenshtein(a, b) {
    const s = String(a).toLowerCase();
    const t = String(b).toLowerCase();
    if (s === t) return 0;
    if (!s.length || !t.length) return Math.max(s.length, t.length);
    const prev = new Array(t.length + 1);
    for (let j = 0; j <= t.length; j += 1) prev[j] = j;
    for (let i = 1; i <= s.length; i += 1) {
        let last = prev[0];
        prev[0] = i;
        for (let j = 1; j <= t.length; j += 1) {
            const tmp = prev[j];
            prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, last + (s[i - 1] === t[j - 1] ? 0 : 1));
            last = tmp;
        }
    }
    return prev[t.length];
}

const SYNONYMS = {
    '4x4': ['4x4'], 'pick': ['pickup'], 'break': ['break'], 'berline': ['berline'], 'suv': ['suv'],
};

/** Tokens of the query with their spelling alternatives. */
function tokenVariants(query, vocabulary) {
    // Price expressions ("8M", "8,5M", "8 000 000", "9000k") are read as a ceiling, not as words.
    const words = String(query || '').toLowerCase()
        .replace(/\d+(?:[.,]\d+)?\s*(m|millions?)\b/g, ' ')
        .replace(/\d{3,}\s*k\b/g, ' ')
        .replace(/\d{1,3}(?:\s\d{3}){2,}\b/g, ' ');
    const tokens = words.replace(/[^\w\sà-ÿ]/g, ' ').split(/\s+/).filter((t) => t.length >= 2);
    const out = [];
    for (const token of tokens) {
        const alts = new Set(SYNONYMS[token] || []);
        if (token.length >= 4 && vocabulary.length) {
            const maxEdits = token.length >= 8 ? 2 : 1;
            for (const word of vocabulary) {
                if (Math.abs(word.length - token.length) > maxEdits) continue;
                if (levenshtein(token, word) <= maxEdits) alts.add(word);
            }
        }
        out.push({ token, alts: [...alts].slice(0, 6) });
    }
    return out;
}

/** "8M", "8,5M", "8.5M", "8000k", "8 000 000" -> a price ceiling (FCFA). */
function priceCeiling(query) {
    const m = String(query || '').toLowerCase().match(/(\d+(?:[.,]\d+)?)\s*(m|millions?)\b/);
    if (m) return Math.round(parseFloat(m[1].replace(',', '.')) * 1000000);
    const k = String(query || '').match(/(\d{3,})\s*k\b/);
    if (k) return parseInt(k[1], 10) * 1000;
    const full = String(query || '').match(/(\d{1,3}(?:\s\d{3}){2,})\b/);
    if (full) return parseInt(full[1].replace(/\s/g, ''), 10);
    return null;
}

async function vocabulary() {
    const res = await pool.query(
        `SELECT DISTINCT LOWER(w) AS w FROM (
            SELECT UNNEST(STRING_TO_ARRAY(LOWER(CONCAT_WS(' ', c.brand, c.model, c.city)), ' ')) AS w
            FROM cars c WHERE c.brand IS NOT NULL AND c.created_at >= NOW() - INTERVAL '60 days'
         ) t WHERE LENGTH(w) >= 3`
    );
    return res.rows.map((r) => r.w);
}

/**
 * Resolve a query into SQL pieces: one condition per token (the word or any
 * of its alternatives, anywhere in the listing) and an optional price ceiling.
 */
async function resolveQuery(query, offset = 0) {
    const clean = String(query || '').trim();
    if (clean.length < 2) return { clean, condition: null, params: [], priceMax: null, expanded: [] };
    // `offset`: number of parameters the caller already bound ($1..$offset).
    const variants = tokenVariants(clean, await vocabulary());
    const params = Array.from({ length: offset }, () => undefined);
    const pieces = [];
    for (const { token, alts } of variants) {
        // One parameter per (word, column) pair: word or any of its spellings.
        const ors = [];
        for (const word of [token, ...alts]) {
            for (const column of ['c.model', "COALESCE(c.brand, '')", "COALESCE(c.characteristics, '')", "COALESCE(c.city, '')"]) {
                params.push(`%${word}%`);
                ors.push(`LOWER(${column}) LIKE $${params.length}`);
            }
        }
        pieces.push(`(${ors.join(' OR ')})`);
    }
    return { clean, condition: pieces.join(' AND '), params: params.slice(offset), priceMax: priceCeiling(clean), expanded: variants.flatMap((v) => v.alts) };
}

module.exports = { levenshtein, tokenVariants, priceCeiling, resolveQuery };
