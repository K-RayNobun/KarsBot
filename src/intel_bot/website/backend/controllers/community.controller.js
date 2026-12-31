/**
 * The community layer of the product brief: the swipe cards of the Hub,
 * closed deals, the evening recap, comparables, the double channel
 * (internal comment vs WhatsApp reply), favorites, templates, public
 * profiles, notifications, support alerts and the undo of sensitive actions.
 * Everything shown is read from dated rows: nothing is fabricated.
 */
const { pool, parsePrice } = require('../../../../shared/database/main_db');
const { getHubStats, displayName } = require('../../../services/activity');
const { BADGE_FLAGS, normKey, QUOTE_MIN_QUALIFIED, QUOTE_YEAR_WINDOW } = require('../../../services/marketQuotes');
const { getUserTierConfig, templatesAllowed } = require('../../../services/tierManager');
const { createNotification } = require('../../../services/matching');
const { enqueueOutbound } = require('../../../whatsapp_bot/outbound');
const trust = require('../../../services/trust');
const { MEDIA_LATERAL, withMediaUrls, parseIntParam } = require('./_shared');

const SALE_PRICE_MIN = 50000;
const SALE_PRICE_MAX = 500000000;
const UNDO_WINDOW_S = 60;
const REPLY_COOLDOWN_S = 180;
const PUBLIC_WEB_URL = process.env.PUBLIC_WEB_URL || String(process.env.CORS_ORIGINS || '').split(',')[0].trim();
const PUBLIC_USERS = `(SELECT id FROM users WHERE share_consent = TRUE AND is_visitor = FALSE)`;
const CARD_SELECT = `SELECT c.*, ${BADGE_FLAGS}, g.subject AS group_name, med.urls FROM cars c LEFT JOIN whatsapp_groups g ON g.id = c.group_id ${MEDIA_LATERAL}`;
// The badges shown on a card, most important first: two at most are displayed.
const BADGE_PRIORITY = ['FLASH', 'OPPORTUNITY', 'NEW', 'RECHERCHE'];

const digits = trust.digits;
const log = (scope, err) => console.error(`❌ [${scope}] ${err.message}`);

/** Server evening: the recap card joins the feed from 18 h to midnight. */
function isEvening(now = new Date()) {
    return now.getHours() >= 18;
}

async function userRow(userId) {
    return (await pool.query('SELECT id, full_name, identifier, tier, wa_jid, wa_status, share_consent FROM users WHERE id = $1', [userId])).rows[0];
}

/** Members by number (WhatsApp jid or account phone) and by id: the authors of the feed. */
async function membersByDigits() {
    const rows = (await pool.query('SELECT id, full_name, identifier, wa_jid, wa_status, share_consent, phone_number, is_visitor FROM users WHERE is_visitor = FALSE')).rows;
    const map = new Map();
    const byId = new Map();
    for (const u of rows) {
        const entry = { id: u.id, name: displayName(u), wa_verified: u.wa_status === 'CONNECTED', public: Boolean(u.share_consent) };
        byId.set(u.id, entry);
        for (const key of [digits(u.wa_jid), digits(u.phone_number)]) if (key && !map.has(key)) map.set(key, entry);
    }
    return { byDigits: map, byId };
}

function quoteOf(row) {
    if (row.cote_median && Number(row.cote_sample) >= QUOTE_MIN_QUALIFIED) {
        return { low: Number(row.cote_low), median: Number(row.cote_median), high: Number(row.cote_high), sample: Number(row.cote_sample), origin: row.origin };
    }
    return null;
}

/** The author of a listing: a Kars account when the number has one, else the bare number (never clickable). */
function authorOf(row, members) {
    if (row.sender_jid === 'MANUAL_ENTRY') {
        const owner = members.byId.get(row.source_user_id) || { id: row.source_user_id, name: null };
        return { member: true, id: owner.id, name: owner.public ? owner.name : null, wa_verified: owner.wa_verified, public: owner.public };
    }
    const key = digits(row.sender_jid) || digits(row.phone);
    const member = key ? members.byDigits.get(key) : null;
    if (member) return { member: true, ...member, name: member.public ? member.name : null };
    return { member: false, number: key ? `+${key}` : null };
}

function cardBadges(row) {
    const flags = new Set();
    if (row.is_flash) flags.add('FLASH');
    if (row.cote_median && Number(row.cote_sample) >= QUOTE_MIN_QUALIFIED && row.price <= Number(row.cote_median) * 0.92) flags.add('OPPORTUNITY');
    if (row.is_new && row.type === 'VENTE') flags.add('NEW');
    if (row.type === 'ACHAT') flags.add('RECHERCHE');
    return BADGE_PRIORITY.filter((b) => flags.has(b)).slice(0, 2);
}

/** One feed row as a swipe / list card. */
function toCard(row, ctx, config) {
    const car = withMediaUrls(row);
    const quote = quoteOf(row);
    const badges = cardBadges(row);
    const delay = Number(config?.demandDelayMinutes) || 0;
    const delayedDemand = row.type === 'ACHAT' && delay > 0;
    return {
        id: car.id,
        type: car.type,
        model: car.model,
        brand: car.brand,
        year: car.year,
        price: car.price,
        price_text: car.price_text,
        city: car.city,
        characteristics: car.characteristics,
        condition: car.condition,
        origin: car.origin,
        image: car.media_urls[0] || null,
        media_urls: car.media_urls,
        media_count: car.media_urls.length,
        created_at: car.created_at,
        group_name: car.group_name,
        is_mine: car.source_user_id === ctx.me,
        is_direct: car.sender_jid === 'MANUAL_ENTRY',
        commission: car.commission,
        flash_until: car.flash_until,
        urgent_until: car.urgent_until,
        badges,
        meta: { is_new: Boolean(car.is_new), is_flash: Boolean(car.is_flash), is_urgent: Boolean(car.is_urgent), urgent_until: car.urgent_until, verified_park: Boolean(car.park_verified), depart: Boolean(car.is_urgent) },
        author: { ...authorOf(car, ctx.members), mine: car.source_user_id === ctx.me },
        quote,
        quote_state: quote ? 'READY' : 'FEW_ADS',
        comments_count: ctx.comments.get(car.content_hash) || 0,
        favorited: ctx.favorites.has(Number(car.id)),
        early_viewers: delayedDemand ? (ctx.early.get(car.content_hash) || 0) : 0,
        already_replied_at: ctx.replied.get(car.content_hash) || null,
        shared_lead: row.type === 'ACHAT' ? (ctx.shared.get(car.id) || false) : false,
    };
}

async function enrichCards(rows, { me, type, config, viewer }) {
    const keys = [...new Set(rows.map((r) => r.content_hash).filter(Boolean))];
    const members = await membersByDigits();
    const delay = Number(config?.demandDelayMinutes) || 0;
    const delayedDemands = type === 'ACHAT' && delay > 0 && Boolean(me);
    const [favorites, comments, replied, early] = await Promise.all([
        me ? trust.favoritesOf(me, rows.map((r) => Number(r.id))) : Promise.resolve(new Set()),
        keys.length ? pool.query(`SELECT content_key, COUNT(*)::int AS n FROM car_comments WHERE content_key = ANY($1::text[]) AND hidden_at IS NULL GROUP BY content_key`, [keys]) : { rows: [] },
        me && keys.length ? pool.query(`SELECT DISTINCT ON (content_key) content_key, created_at FROM message_replies WHERE user_id = $1 AND content_key = ANY($2::text[]) ORDER BY content_key, created_at DESC`, [me, keys]) : { rows: [] },
        // "Others already saw it": only counted for demands that waited for a delay.
        delayedDemands && keys.length ? pool.query(`SELECT content_key, COUNT(DISTINCT user_id)::int AS n FROM ad_views WHERE content_key = ANY($1::text[]) AND user_id <> $2 GROUP BY content_key`, [keys, me]) : { rows: [] },
    ]);
    // "Lead partagé": another public account also holds a listing for this demand.
    const shared = new Map();
    if (type === 'ACHAT' && me) {
        for (const r of rows) {
            const needle = String(r.model || '').toUpperCase().split(/\s+/).slice(0, 2).join(' ').trim();
            if (needle.length < 3) continue;
            const n = await pool.query(
                `SELECT COUNT(DISTINCT c.source_user_id)::int AS n FROM cars c
                 WHERE c.sender_jid = 'MANUAL_ENTRY' AND c.type = 'VENTE' AND c.is_sold = FALSE AND c.hidden_at IS NULL
                   AND c.source_user_id IN ${PUBLIC_USERS} AND c.source_user_id <> $1 AND UPPER(c.model) LIKE $2`,
                [me, `%${needle}%`]
            );
            shared.set(r.id, n.rows[0].n > 0);
        }
    }
    const ctx = {
        me, members, viewer,
        favorites,
        comments: new Map(comments.rows.map((x) => [x.content_key, Number(x.n)])),
        replied: new Map(replied.rows.map((x) => [x.content_key, x.created_at])),
        early: new Map(early.rows.map((x) => [x.content_key, Number(x.n)])),
        shared,
    };
    return rows.map((r) => toCard(r, ctx, config));
}

// ------------------------------------------------------------------ the hub

/** GET /hub/cards?type=VENTE|ACHAT&scope=mine|community&offset&limit&q — the swipe feed. */
exports.getCards = async (req, res) => {
    const type = req.query.type === 'ACHAT' ? 'ACHAT' : 'VENTE';
    const scope = req.query.scope === 'community' ? 'community' : 'mine';
    const offset = Math.max(0, parseIntParam(req.query.offset, 0));
    const limit = Math.min(30, Math.max(1, parseIntParam(req.query.limit, 10)));
    const conditions = ['c.type = $1', 'c.is_sold = FALSE', 'c.hidden_at IS NULL'];
    const params = [type];
    let config = null;
    if (req.user.visitor) {
        conditions.push(`c.source_user_id IN (SELECT id FROM users WHERE share_consent = TRUE AND is_visitor = FALSE)`);
    } else if (scope === 'mine') {
        conditions.push(`c.source_user_id = $${params.length + 1}`);
        params.push(req.user.userId);
        // Tier latency stays a server-side rule: never displayed, never explained in hours.
        config = await getUserTierConfig(req.user.tier);
        const delay = Number(config.demandDelayMinutes) || 0;
        if (type === 'ACHAT' && delay > 0) { params.push(delay); conditions.push(`c.created_at <= NOW() - ($${params.length} * INTERVAL '1 minute')`); }
    } else {
        const me = await pool.query('SELECT share_consent FROM users WHERE id = $1', [req.user.userId]);
        if (!me.rows[0].share_consent) return res.status(403).json({ error: 'Le flux communautaire est réservé aux comptes publics.', code: 'PERSONAL_ACCOUNT' });
        conditions.push(`c.sender_jid = 'MANUAL_ENTRY' AND c.source_user_id IN ${PUBLIC_USERS} AND c.source_user_id <> $${params.length + 1}`);
        params.push(req.user.userId);
    }
    if (req.query.q && String(req.query.q).trim().length >= 2) {
        params.push(`%${String(req.query.q).trim().toLowerCase()}%`);
        conditions.push(`LOWER(c.model) LIKE $${params.length}`);
    }
    const where = conditions.join(' AND ');
    const count = await pool.query(`SELECT COUNT(*)::int AS total FROM cars c WHERE ${where}`, params);
    const rows = await pool.query(`${CARD_SELECT} WHERE ${where} ORDER BY c.created_at DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`, [...params, limit, offset]);
    const items = await enrichCards(rows.rows, { me: req.user.visitor ? null : req.user.userId, type, config, viewer: req.user });
    res.set('Cache-Control', 'no-store');
    res.json({ items, total: count.rows[0].total, offset, limit, type, scope, recap_due: isEvening(), server_time: new Date().toISOString() });
};

/** GET /hub/closed — the declared sales of the feed: the "affaires conclues" band. */
exports.getClosedDeals = async (req, res) => {
    const scopeWhere = req.user.visitor
        ? 'c.source_user_id IN (SELECT id FROM users WHERE share_consent = TRUE AND is_visitor = FALSE)'
        : `c.source_user_id = $1 AND c.sender_jid = 'MANUAL_ENTRY'`;
    const rows = await pool.query(
        `SELECT c.id, c.model, c.year, c.city, c.price_text, c.sale_price, c.sold_at, c.type, med.urls FROM cars c ${MEDIA_LATERAL}
         WHERE ${scopeWhere} AND c.is_sold = TRUE AND c.sold_at IS NOT NULL AND c.hidden_at IS NULL
           AND c.sold_at >= NOW() - INTERVAL '60 days' ORDER BY c.sold_at DESC LIMIT 40`,
        req.user.visitor ? [] : [req.user.userId]
    );
    res.set('Cache-Control', 'no-store');
    res.json(rows.rows.map((r) => ({ id: r.id, model: r.model, year: r.year, city: r.city, price_text: r.price_text, sale_price: r.sale_price, sold_at: r.sold_at, image: withMediaUrls(r).media_urls[0] || null })));
};

/** GET /hub/recap — the "bilan du soir": the day's real figures. */
exports.getRecap = async (req, res) => {
    const stats = await getHubStats();
    let mine = null;
    if (!req.user.visitor) {
        const r = await pool.query(
            `SELECT COUNT(*) FILTER (WHERE c.type = 'VENTE')::int AS ads, COUNT(*) FILTER (WHERE c.type = 'ACHAT')::int AS demands,
                    COUNT(*) FILTER (WHERE c.is_sold AND c.sold_at >= date_trunc('day', NOW()))::int AS sold
             FROM cars c WHERE c.source_user_id = $1 AND c.created_at >= date_trunc('day', NOW()) AND c.hidden_at IS NULL`,
            [req.user.userId]
        );
        mine = r.rows[0];
    }
    // The public accounts that published in the last day: the facepile of the evening recap.
    const f = await pool.query(
        `SELECT DISTINCT ON (u.id) u.id, u.full_name, u.identifier FROM cars c JOIN users u ON u.id = c.source_user_id
         WHERE u.share_consent = TRUE AND u.is_visitor = FALSE AND c.hidden_at IS NULL AND c.created_at >= NOW() - INTERVAL '24 hours'
         ORDER BY u.id, c.created_at DESC LIMIT 6`
    );
    res.set('Cache-Control', 'no-store');
    res.json({
        adsToday: stats.adsToday, demandsToday: stats.demandsToday, salesWeek: stats.salesWeek, members: stats.activeMembers, mine,
        faces: f.rows.map((u) => ({ id: u.id, name: displayName(u) })),
    });
};

/** Read a listing the viewer may read (own feed, or a public account's own listing), never a hidden one. */
async function readableCar(req, id) {
    const params = [];
    let where;
    if (req.user.visitor) where = `c.source_user_id IN (SELECT id FROM users WHERE share_consent = TRUE AND is_visitor = FALSE)`;
    else { where = `(c.source_user_id = $1 OR (c.sender_jid = 'MANUAL_ENTRY' AND c.source_user_id IN ${PUBLIC_USERS}))`; params.push(req.user.userId); }
    params.push(parseIntParam(id, 0));
    const rows = await pool.query(
        `SELECT c.*, g.subject AS group_name FROM cars c LEFT JOIN whatsapp_groups g ON g.id = c.group_id WHERE c.id = $${params.length} AND ${where}`,
        params
    );
    const car = rows.rows[0];
    if (!car) return null;
    // A hidden copy of a reported ad is unreadable for every holder; the member's
    // own fiche stays readable to him, marked hidden.
    if (car.hidden_at && !(car.sender_jid === 'MANUAL_ENTRY' && car.source_user_id === req.user.userId)) return null;
    return car;
}

/** GET /ads/:id/comparables — same model ± 2 years, same origin; plus the similar listings. */
exports.getComparables = async (req, res) => {
    const car = await readableCar(req, req.params.id);
    if (!car) return res.status(404).json({ error: 'Annonce introuvable' });
    const key = (v) => `LOWER(REGEXP_REPLACE(COALESCE(${v}, ''), '[^a-zA-Z0-9]', '', 'g'))`;
    const bind = (values) => (v) => { values.push(v); return `$${values.length}`; };
    const base = (values) => {
        const b = bind(values);
        const readable = req.user.visitor
            ? 'c.source_user_id IN (SELECT id FROM users WHERE share_consent = TRUE AND is_visitor = FALSE)'
            : `(c.source_user_id = ${b(req.user.userId)} OR (c.sender_jid = 'MANUAL_ENTRY' AND c.source_user_id IN ${PUBLIC_USERS}))`;
        return `SELECT c.*, ${BADGE_FLAGS}, g.subject AS group_name, med.urls FROM cars c LEFT JOIN whatsapp_groups g ON g.id = c.group_id ${MEDIA_LATERAL}
                WHERE ${readable} AND c.type = 'VENTE' AND c.is_sold = FALSE AND c.hidden_at IS NULL AND c.id <> ${b(car.id)}
                  AND ${key('c.brand')} = ${b(normKey(car.brand))} AND ${key('c.model')} = ${b(normKey(car.model))}`;
    };
    const year = String(car.year || '').match(/^[0-9]{4}$/) ? Number(car.year) : null;
    const originKnown = Boolean(car.origin) && year !== null;
    const price = Number(car.price) || 0;
    let comparables = [];
    let similar = [];
    if (year !== null) {
        if (originKnown) {
            const values = [];
            const b = bind(values);
            comparables = (await pool.query(
                `${base(values)} AND c.origin = ${b(car.origin)} AND c.year ~ '^[0-9]{4}' AND ABS(c.year::int - ${b(year)}) <= ${QUOTE_YEAR_WINDOW}
                 ORDER BY ABS(COALESCE(c.price, 0) - ${b(price)}), c.created_at DESC LIMIT 12`,
                values
            )).rows;
        }
        // "Voitures similaires": same model ± 2 years, origin not required, prices close when known.
        const values = [];
        const b = bind(values);
        similar = (await pool.query(
            `${base(values)} AND c.year ~ '^[0-9]{4}' AND ABS(c.year::int - ${b(year)}) <= ${QUOTE_YEAR_WINDOW} ${price ? `AND c.price BETWEEN ${b(price)} * 0.75 AND ${b(price)} * 1.25` : ''}
             ORDER BY ABS(COALESCE(c.price, 0) - ${b(price)}), c.created_at DESC LIMIT 12`,
            values
        )).rows;
    }
    const present = (r) => {
        const k = digits(r.sender_jid) || digits(r.phone);
        return {
            id: r.id, model: r.model, year: r.year, city: r.city, price: r.price, price_text: r.price_text, origin: r.origin,
            created_at: r.created_at, group_name: r.group_name, image: withMediaUrls(r).media_urls[0] || null,
            quote: quoteOf(r), is_mine: r.source_user_id === req.user.userId, sender: k ? `+${k}` : null,
        };
    };
    const comparableIds = new Set(comparables.map((c) => c.id));
    res.set('Cache-Control', 'no-store');
    res.json({
        car: { id: car.id, model: car.model, year: car.year, origin: car.origin, price: car.price, price_text: car.price_text },
        origin_known: originKnown,
        comparables: comparables.map(present),
        similar: similar.filter((r) => !comparableIds.has(r.id)).map(present),
    });
};

// ------------------------------------------------------- the double channel

/** GET /ads/:id/comments — the internal thread of a listing (every copy of it). */
exports.listComments = async (req, res) => {
    const car = await readableCar(req, req.params.id);
    if (!car) return res.status(404).json({ error: 'Annonce introuvable' });
    const rows = await pool.query(
        `SELECT cm.id, cm.body, cm.created_at, cm.user_id, u.full_name, u.identifier
         FROM car_comments cm JOIN users u ON u.id = cm.user_id
         WHERE cm.content_key = $1 AND cm.hidden_at IS NULL ORDER BY cm.created_at ASC LIMIT 100`,
        [car.content_hash]
    );
    res.set('Cache-Control', 'no-store');
    res.json(rows.rows.map((r) => ({ id: r.id, body: r.body, created_at: r.created_at, author: displayName(r), is_mine: r.user_id === req.user.userId })));
};

/** POST /ads/:id/comments { body } — an internal comment, public under the fiche. */
exports.createComment = async (req, res) => {
    const body = String(req.body?.body || '').replace(/\s+/g, ' ').trim();
    if (body.length < 2 || body.length > 500) return res.status(400).json({ error: 'Commentaire de 2 à 500 caractères.' });
    const car = await readableCar(req, req.params.id);
    if (!car) return res.status(404).json({ error: 'Annonce introuvable' });
    const rate = await pool.query(`SELECT 1 FROM car_comments WHERE user_id = $1 AND created_at > NOW() - INTERVAL '30 seconds'`, [req.user.userId]);
    if (rate.rows.length) return res.status(429).json({ error: 'Un instant entre deux commentaires.' });
    const inserted = (await pool.query(
        'INSERT INTO car_comments (content_key, user_id, body) VALUES ($1, $2, $3) RETURNING *',
        [car.content_hash, req.user.userId, body]
    )).rows[0];
    // The owners of an own listing of this content are told about the comment.
    const owners = await pool.query(
        `SELECT DISTINCT c.id AS car_id, c.source_user_id FROM cars c WHERE c.content_hash = $1 AND c.sender_jid = 'MANUAL_ENTRY' AND c.source_user_id <> $2`,
        [car.content_hash, req.user.userId]
    );
    for (const o of owners.rows) {
        await createNotification(o.source_user_id, 'COMMENT_RECEIVED', 'Nouveau commentaire', `${displayName(await userRow(req.user.userId))} a commenté votre annonce ${car.model}.`, { carId: o.car_id }).catch(() => {});
    }
    res.status(201).json({ id: inserted.id, body: inserted.body, created_at: inserted.created_at, is_mine: true });
};

exports.deleteComment = async (req, res) => {
    const r = await pool.query('UPDATE car_comments SET hidden_at = NOW() WHERE id = $1 AND user_id = $2 AND hidden_at IS NULL RETURNING id', [parseIntParam(req.params.id, 0), req.user.userId]);
    if (!r.rows.length) return res.status(404).json({ error: 'Commentaire introuvable.' });
    res.json({ success: true });
}

/** POST /ads/:id/reply { message } — a WhatsApp answer, queued like every send. */
async function replyCooldown(userId) {
    const r = await pool.query(`SELECT EXTRACT(EPOCH FROM (NOW() - created_at))::int AS s FROM message_replies WHERE user_id = $1 ORDER BY created_at DESC LIMIT 1`, [userId]);
    if (!r.rows.length) return 0;
    return Math.max(0, REPLY_COOLDOWN_S - Number(r.rows[0].s));
}

exports.replyToAd = async (req, res) => {
    const message = String(req.body?.message || '').replace(/\s+/g, ' ').trim();
    if (message.length < 2 || message.length > 500) return res.status(400).json({ error: 'Message de 2 à 500 caractères.' });
    const u = await userRow(req.user.userId);
    if (!u.wa_jid || u.wa_status !== 'CONNECTED') return res.status(409).json({ error: 'Liez d\'abord votre WhatsApp pour répondre.', code: 'WA_NOT_LINKED' });
    const car = await readableCar(req, req.params.id);
    if (!car) return res.status(404).json({ error: 'Annonce introuvable' });
    const wait = await replyCooldown(req.user.userId);
    if (wait > 0) {
        res.set('Retry-After', String(wait));
        return res.status(429).json({ error: 'Protection anti-spam : réessayez dans quelques minutes.', code: 'COOLDOWN', retry_after_s: wait });
    }
    // The number the answer goes to: the ad's contact, its sender, or the public author.
    let to = digits(car.phone) || (car.sender_jid !== 'MANUAL_ENTRY' ? digits(car.sender_jid) : null);
    if (!to && car.sender_jid === 'MANUAL_ENTRY') {
        const owner = (await pool.query('SELECT wa_jid, phone_number FROM users WHERE id = $1', [car.source_user_id])).rows[0];
        to = digits(owner?.wa_jid) || digits(owner?.phone_number);
    }
    if (!to || to.length < 5) return res.status(404).json({ error: 'Aucun numéro disponible pour cette annonce.' });
    const previous = await pool.query('SELECT created_at FROM message_replies WHERE user_id = $1 AND content_key = $2 ORDER BY created_at DESC LIMIT 1', [req.user.userId, car.content_hash]);
    const text = [
        `Bonjour, je vous écris au sujet de votre ${car.model}${car.year ? ` ${car.year}` : ''}${car.price_text && car.price_text !== '—' ? ` (${car.price_text})` : ''}.`,
        message,
        `— via Kars${PUBLIC_WEB_URL ? ` · ${PUBLIC_WEB_URL}` : ''}`,
    ].join('\n');
    await enqueueOutbound({ userId: u.id, sessionJid: u.wa_jid, jid: `${to}@s.whatsapp.net`, text, delayMs: 0 });
    // created_at is written on the database clock, like the cooldown that reads it.
    await pool.query('INSERT INTO message_replies (user_id, car_id, content_key, jid, text, created_at) VALUES ($1, $2, $3, $4, $5, NOW())', [u.id, car.id, car.content_hash, `${to}@s.whatsapp.net`, text]);
    res.status(202).json({ queued: true, already_replied_before: Boolean(previous.rows.length), previously_at: previous.rows[0]?.created_at || null, cooldown_s: REPLY_COOLDOWN_S });
};

// ------------------------------------------------- favorites and quick edits

exports.setFavorite = async (req, res) => {
    const carId = parseIntParam(req.params.id, 0);
    const car = await readableCar(req, carId);
    if (!car) return res.status(404).json({ error: 'Annonce introuvable' });
    const on = req.body?.on !== false;
    if (on) await pool.query('INSERT INTO favorites (user_id, car_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [req.user.userId, carId]);
    else await pool.query('DELETE FROM favorites WHERE user_id = $1 AND car_id = $2', [req.user.userId, carId]);
    res.json({ success: true, on });
};

/** PATCH /ads/:id/price { price } — the "modifier le prix" quick switch on my own fiche. */
exports.updatePrice = async (req, res) => {
    const price = Math.round(Number(req.body?.price));
    if (!Number.isFinite(price) || price < SALE_PRICE_MIN || price > SALE_PRICE_MAX) return res.status(400).json({ error: 'Prix invalide.' });
    const before = (await pool.query('SELECT price, price_text FROM cars WHERE id = $1 AND source_user_id = $2 AND sender_jid = \'MANUAL_ENTRY\' AND is_sold = FALSE', [parseIntParam(req.params.id, 0), req.user.userId])).rows[0];
    if (!before) return res.status(404).json({ error: 'Seul le propriétaire peut modifier le prix de sa fiche.' });
    const priceText = `${price.toLocaleString('fr-FR').replace(/[\u202f\u00a0]/g, ' ')} FCFA`;
    await pool.query('UPDATE cars SET price = $3, price_text = $4, updated_at = NOW() WHERE id = $1 AND source_user_id = $2', [parseIntParam(req.params.id, 0), req.user.userId, price, priceText]);
    res.json({ success: true, price, price_text: priceText, previous_price: before.price, previous_price_text: before.price_text });
};

/** PUT /ads/:id/commission { commission } — the "afficher la commission" switch. */
exports.setCommission = async (req, res) => {
    const carId = parseIntParam(req.params.id, 0);
    const value = req.body?.commission == null || String(req.body.commission).trim() === '' ? null : String(req.body.commission).trim().slice(0, 40);
    const r = await pool.query(
        'UPDATE cars SET commission = $3, updated_at = NOW() WHERE id = $1 AND source_user_id = $2 AND sender_jid = \'MANUAL_ENTRY\' RETURNING commission',
        [carId, req.user.userId, value]
    );
    if (!r.rows.length) return res.status(404).json({ error: 'Seul le propriétaire peut modifier sa fiche.' });
    res.json({ success: true, commission: r.rows[0].commission });
};

/** POST /ads/:id/unsold — the undo of a declared sale, only right after it. */
exports.unsold = async (req, res) => {
    const carId = parseIntParam(req.params.id, 0);
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const car = (await client.query(
            `SELECT id FROM cars WHERE id = $1 AND source_user_id = $2 AND is_sold = TRUE AND sold_at >= NOW() - INTERVAL '${UNDO_WINDOW_S} seconds' FOR UPDATE`,
            [carId, req.user.userId]
        )).rows[0];
        if (!car) { await client.query('ROLLBACK'); return res.status(409).json({ error: 'Cette vente ne peut plus être annulée.', code: 'UNDO_EXPIRED' }); }
        const ledger = (await client.query('DELETE FROM sales_ledger WHERE car_id = $1 RETURNING bonus_days', [carId])).rows[0];
        if (ledger) {
            await client.query(
                'UPDATE users SET trial_extra_days = GREATEST(0, trial_extra_days - $2), sales_count = GREATEST(0, sales_count - 1) WHERE id = $1',
                [req.user.userId, Number(ledger.bonus_days) || 0]
            );
        }
        await client.query('UPDATE cars SET is_sold = FALSE, sold_at = NULL, sale_price = NULL, sale_margin = NULL, updated_at = NOW() WHERE id = $1', [carId]);
        await client.query(`DELETE FROM activity_events WHERE type = 'CAR_SOLD' AND car_id = $1`, [carId]);
        await client.query(`DELETE FROM notifications WHERE user_id = $1 AND type = 'TRIAL_EXTENDED' AND car_id = $2`, [req.user.userId, carId]);
        await client.query('COMMIT');
        res.json({ success: true });
    } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        log('unsold', err);
        res.status(500).json({ error: 'Erreur serveur' });
    } finally {
        client.release();
    }
};

/** GET /prospects — the listings I follow as leads, by status (brief §4.1: "prospects"). */
exports.listProspects = async (req, res) => {
    if (req.user.visitor) return res.json({ items: [] });
    const rows = await pool.query(
        `SELECT l.status, l.notes, l.updated_at, c.id, c.model, c.brand, c.year, c.city, c.price, c.price_text, c.is_sold, c.type, med.urls
         FROM car_leads l JOIN cars c ON c.id = l.car_id ${MEDIA_LATERAL}
         WHERE l.user_id = $1 AND l.status IN ('INTERESTED', 'CONTACTED') AND c.hidden_at IS NULL
         ORDER BY (l.status = 'CONTACTED') DESC, l.updated_at DESC LIMIT 100`,
        [req.user.userId]
    );
    res.set('Cache-Control', 'no-store');
    res.json({ items: rows.rows.map((r) => ({ id: r.id, model: r.model, year: r.year, city: r.city, price: r.price, price_text: r.price_text, is_sold: r.is_sold, type: r.type, status: r.status, notes: r.notes, updated_at: r.updated_at, image: withMediaUrls(r).media_urls[0] || null })) });
}

// -------------------------------------------------------- message templates

async function templateQuota(userId, tier) {
    const { templatesAllowed: allowed } = require('../../../services/tierManager');
    const config = await getUserTierConfig(tier);
    return allowed(userId, config);
}

exports.listTemplates = async (req, res) => {
    const rows = await pool.query('SELECT id, name, body, created_at, updated_at FROM message_templates WHERE user_id = $1 ORDER BY id', [req.user.userId]);
    res.json({ items: rows.rows, allowed: await templateQuota(req.user.userId, req.user.tier) });
};

exports.createTemplate = async (req, res) => {
    const name = String(req.body?.name || '').trim().slice(0, 40);
    const body = String(req.body?.body || '').trim();
    if (name.length < 2 || body.length < 5 || body.length > 600) return res.status(400).json({ error: 'Nom et texte du modèle requis (600 caractères maximum).' });
    const allowed = await templateQuota(req.user.userId, req.user.tier);
    const count = await pool.query('SELECT COUNT(*)::int AS n FROM message_templates WHERE user_id = $1', [req.user.userId]);
    if (Number(count.rows[0].n) >= allowed) return res.status(403).json({ error: `Limite atteinte : ${allowed} modèle(s) de message pour votre palier.`, code: 'TEMPLATE_LIMIT' });
    const row = (await pool.query('INSERT INTO message_templates (user_id, name, body) VALUES ($1, $2, $3) RETURNING *', [req.user.userId, name, body])).rows[0];
    res.status(201).json(row);
};

exports.updateTemplate = async (req, res) => {
    const name = String(req.body?.name || '').trim().slice(0, 40);
    const body = String(req.body?.body || '').trim();
    if (name.length < 2 || body.length < 5 || body.length > 600) return res.status(400).json({ error: 'Nom et texte du modèle requis (600 caractères maximum).' });
    const row = (await pool.query(
        'UPDATE message_templates SET name = $3, body = $4, updated_at = NOW() WHERE id = $1 AND user_id = $2 RETURNING *',
        [parseIntParam(req.params.id, 0), req.user.userId, name, body]
    )).rows[0];
    if (!row) return res.status(404).json({ error: 'Modèle introuvable.' });
    res.json(row);
};

exports.deleteTemplate = async (req, res) => {
    const r = await pool.query('DELETE FROM message_templates WHERE id = $1 AND user_id = $2 RETURNING id', [parseIntParam(req.params.id, 0), req.user.userId]);
    if (!r.rows.length) return res.status(404).json({ error: 'Modèle introuvable.' });
    res.json({ success: true });
};

// ---------------------------------------------------------------- profiles

/** The public facts of a member: nothing that rates the person. */
async function profileOf(user, viewerId) {
    const key = digits(user.wa_jid) || digits(user.phone_number);
    const reach = await pool.query('SELECT COUNT(DISTINCT shown_user_id)::int AS n FROM hub_promotions WHERE owner_user_id = $1', [user.id]);
    const volume = key
        ? await pool.query(`SELECT COUNT(DISTINCT content_hash)::int AS n FROM cars WHERE type = 'VENTE' AND hidden_at IS NULL AND created_at >= NOW() - INTERVAL '90 days' AND (REGEXP_REPLACE(COALESCE(sender_jid, ''), '\\D', '', 'g') = $1 OR REGEXP_REPLACE(COALESCE(phone, ''), '\\D', '', 'g') = $1)`, [key])
        : { rows: [{ n: 0 }] };
    const cars = await pool.query(
        `SELECT c.id, c.type, c.model, c.year, c.price_text, c.created_at, c.is_sold FROM cars c
         WHERE c.source_user_id = $1 AND c.sender_jid = 'MANUAL_ENTRY' AND c.hidden_at IS NULL ORDER BY c.created_at DESC LIMIT 60`,
        [user.id]
    );
    const posts = await pool.query(
        `SELECT p.id, p.type, p.title, p.created_at, p.status FROM platform_posts p WHERE p.user_id = $1 ORDER BY p.created_at DESC LIMIT 60`,
        [user.id]
    );
    const catalogue = [
        ...cars.rows.map((c) => ({ kind: c.type === 'ACHAT' ? 'DEMAND' : 'CAR', id: c.id, title: `${c.model}${c.year ? ` ${c.year}` : ''}`, price_text: c.price_text, created_at: c.created_at, is_sold: c.is_sold })),
        ...posts.rows.map((p) => ({ kind: 'POST', id: p.id, title: p.title, created_at: p.created_at, closed: p.status !== 'ACTIVE' })),
    ].sort((a, b) => new Date(b.created_at) - new Date(a.created_at)).slice(0, 60);
    return {
        id: user.id,
        display_name: displayName(user),
        city: user.city || null,
        tier: user.tier,
        wa_verified: user.wa_status === 'CONNECTED',
        sales_count: user.sales_count || 0,
        hub_reach: reach.rows[0].n,
        volume_estimated: volume.rows[0].n,
        catalogue,
        is_me: user.id === viewerId,
    };
}

/** GET /profile — my own profile and settings. */
exports.getMyProfile = async (req, res) => {
    const u = (await pool.query('SELECT * FROM users WHERE id = $1', [req.user.userId])).rows[0];
    const { trialDaysLeft } = require('../../../services/tierManager');
    const trial = trialDaysLeft(u);
    const templates = await templateQuota(u.id, u.tier);
    res.set('Cache-Control', 'no-store');
    res.json({
        ...await profileOf(u, u.id),
        settings: { mode: u.share_consent ? 'PUBLIC' : 'PERSONNEL', activity_visible: Boolean(u.activity_visible), hub_promotion: Boolean(u.hub_promotion), language: u.language, color_mode: null },
        subscription: { tier: u.tier, trial_end: trial.paid ? null : new Date(new Date(u.trial_started_at).getTime() + trial.granted * 86400000).toISOString(), paid: trial.paid, templates_allowed: templates },
    });
};

/** GET /members/:id — a public account's profile; a personal account is not readable. */
exports.getMemberProfile = async (req, res) => {
    const id = parseIntParam(req.params.id, 0);
    const u = (await pool.query('SELECT * FROM users WHERE id = $1 AND is_visitor = FALSE', [id])).rows[0];
    if (!u || (!u.share_consent && u.id !== req.user.userId)) return res.status(404).json({ error: 'Ce compte est personnel : son profil n\'est pas public.' });
    res.set('Cache-Control', 'no-store');
    res.json(await profileOf(u, req.user.userId));
};

/** PUT /profile/mode { mode: PUBLIC | PERSONNEL } — what I share with the community. */
exports.setProfileMode = async (req, res) => {
    const mode = req.body?.mode === 'PUBLIC' ? 'PUBLIC' : req.body?.mode === 'PERSONNEL' ? 'PERSONNEL' : null;
    if (!mode) return res.status(400).json({ error: 'Mode invalide.' });
    await pool.query('UPDATE users SET share_consent = $2 WHERE id = $1', [req.user.userId, mode === 'PUBLIC']);
    res.json({ success: true, mode });
};

// ----------------------------------------------------- notifications, support

/** GET /notifications — alerts, notifications and the status of my support requests. */
exports.listNotifications = async (req, res) => {
    const notifications = await pool.query('SELECT * FROM notifications WHERE user_id = $1 ORDER BY created_at DESC LIMIT 100', [req.user.userId]);
    const alerts = await pool.query(
        `SELECT a.*, c.model, c.price_text, c.city, c.year, c.id AS car_id FROM alerts a JOIN cars c ON c.id = a.car_id
         WHERE a.user_id = $1 AND c.hidden_at IS NULL ORDER BY a.created_at DESC LIMIT 50`,
        [req.user.userId]
    );
    const support = await pool.query('SELECT id, kind, context, status, answer, created_at, updated_at FROM support_requests WHERE user_id = $1 ORDER BY created_at DESC LIMIT 20', [req.user.userId]);
    res.set('Cache-Control', 'no-store');
    res.json({ notifications: notifications.rows, alerts: alerts.rows, support: support.rows });
};

/** POST /support/alerts { kind, context } — the pairing failure alert (and any later kind). */
exports.createSupportAlert = async (req, res) => {
    const kind = String(req.body?.kind || '').toUpperCase();
    // MEMBER_CHECK is opened by the server alone (trust.js), never by a member.
    if (!['PAIRING', 'OTHER'].includes(kind)) return res.status(400).json({ error: 'Type de demande invalide.' });
    const context = {};
    for (const k of ['attempt', 'code', 'message']) if (req.body?.context?.[k] != null) context[k] = String(req.body.context[k]).replace(/[^\w\s:.@-]/g, '').slice(0, 200);
    const open = await pool.query(`SELECT id FROM support_requests WHERE user_id = $1 AND kind = $2 AND status = 'OPEN'`, [req.user.userId, kind]);
    if (open.rows.length) return res.status(200).json({ id: open.rows[0].id, status: 'OPEN', already: true });
    const row = (await pool.query('INSERT INTO support_requests (user_id, kind, context) VALUES ($1, $2, $3::jsonb) RETURNING *', [req.user.userId, kind, JSON.stringify(context)])).rows[0];
    res.status(201).json({ id: row.id, status: row.status, created_at: row.created_at });
};

/** POST /broadcast/undo { ids } — the undo of a diffusion: its queued sends are cancelled. */
exports.undoBroadcast = async (req, res) => {
    const ids = (Array.isArray(req.body?.ids) ? req.body.ids : []).map((x) => parseInt(x, 10)).filter(Number.isFinite).slice(0, 20);
    if (!ids.length) return res.json({ success: true, cancelled: 0 });
    const r = await pool.query(
        `UPDATE outbound_queue SET status = 'cancelled', updated_at = NOW() WHERE user_id = $1 AND id = ANY($2::int[]) AND status = 'pending' RETURNING id`,
        [req.user.userId, ids]
    );
    res.json({ success: true, cancelled: r.rows.length });
};

/** PUT /ads/:id/sale-margin { margin } — the margin of a declared sale, stated after the fact; the commission follows. */
exports.setSaleMargin = async (req, res) => {
    const margin = req.body?.margin == null || req.body.margin === '' ? null : Math.round(Number(req.body.margin));
    if (margin !== null && (!Number.isFinite(margin) || margin < 0 || margin > SALE_PRICE_MAX)) return res.status(400).json({ error: 'Marge invalide.' });
    const carId = parseIntParam(req.params.id, 0);
    const car = (await pool.query('SELECT id FROM cars WHERE id = $1 AND source_user_id = $2 AND is_sold = TRUE AND (is_direct = TRUE OR sender_jid = \'MANUAL_ENTRY\')', [carId, req.user.userId])).rows[0];
    if (!car) return res.status(404).json({ error: 'Seul le propriétaire déclare la marge de sa vente.' });
    const rate = parseFloat(process.env.COMMISSION_RATE || '0.15');
    const commission = margin === null ? null : Math.round(margin * rate);
    await pool.query('UPDATE cars SET sale_margin = $2, updated_at = NOW() WHERE id = $1', [carId, margin]);
    await pool.query('UPDATE sales_ledger SET margin_amount = $2, commission_amount = $3 WHERE car_id = $1', [carId, margin, commission]);
    res.json({ success: true, margin, commission_amount: commission });
};

module.exports = {
    ...exports,
    readableCar,
    enrichCards,
    CARD_SELECT,
    PUBLIC_USERS,
    REPLY_COOLDOWN_S,
    UNDO_WINDOW_S,
};
