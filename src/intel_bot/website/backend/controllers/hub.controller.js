const { pool } = require('../../../../shared/database/main_db');
const { getUserTierConfig, getTierLimits, TIERS, trialDaysLeft, effectiveStockLimit, TRIAL_BONUS_PER_SALE, TRIAL_MAX_DAYS, TRIAL_BASE_DAYS, FREE_ACTIVE_STOCK } = require('../../../services/tierManager');
const { recordActivity, getFeed, getHubStats, displayName } = require('../../../services/activity');
const { computeQuotes, quoteForCar, listingBadges, normKey, OPPORTUNITY_PCT, QUOTE_MIN_QUALIFIED, QUOTE_MIN_ADS, BADGE_FLAGS } = require('../../../services/marketQuotes');
const { templatesAllowed } = require('../../../services/tierManager');
const { PUBLIC_USERS } = require('./community.controller');
const { promotionStats, promotableCars } = require('../../../services/hubPromotion');
const { createNotification, emitToUser } = require('../../../services/matching');
const { enqueueOutbound, pacingDelay } = require('../../../whatsapp_bot/outbound');
const { withMediaUrls, MEDIA_LATERAL, parseIntParam } = require('./_shared');

const COMMISSION_RATE = parseFloat(process.env.COMMISSION_RATE || '0.15');
/** Seconds before the first send of a diffusion: the undo banner (5 s) must always win. */
const UNDO_GRACE_MS = parseInt(process.env.UNDO_GRACE_MS || '6000', 10);
const FLASH_MIN_H = 6;
const FLASH_MAX_H = 96;
const URGENT_MAX_DAYS = 30;
const SALE_PRICE_MIN = 50000;
const SALE_PRICE_MAX = 500000000;

const log = (scope, err) => console.error(`❌ [${scope}] ${err.message}`);

async function ownerRow(userId) {
    const res = await pool.query('SELECT id, full_name, identifier, tier, activity_visible FROM users WHERE id = $1', [userId]);
    return res.rows[0];
}

function money(n) {
    // French grouping with plain spaces (reliable in a WhatsApp message).
    return `${Number(n).toLocaleString('fr-FR').replace(/[\u202f\u00a0]/g, ' ')} FCFA`;
}

/** One listing with its gallery badges and its quote. */
function presentCar(row, { quote = null } = {}) {
    const car = withMediaUrls(row);
    return { ...car, badges: listingBadges(row), quote: quote || (row.cote_median && Number(row.cote_sample) >= QUOTE_MIN_QUALIFIED
        ? { low: row.cote_low, median: row.cote_median, high: row.cote_high, sample: row.cote_sample } : null) };
}

// ------------------------------------------------------------------ the hub

exports.getHubFeed = async (req, res) => {
    const scope = req.query.scope === 'personal' ? 'personal' : 'collective';
    const items = await getFeed({ userId: req.user.userId, visitor: req.user.visitor, scope, limit: req.query.limit, before: req.query.before });
    res.set('Cache-Control', 'no-store');
    res.json({ items, scope, server_time: new Date().toISOString() });
};

exports.getHubStats = async (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json(await getHubStats());
};

/** The morning view: what the night brought to this member, in his own data. */
exports.getHubNight = async (req, res) => {
    if (req.user.visitor) return res.json({ hours: 12, opportunities: [], flash: [], urgent: [], demands: [], counts: {} });
    const hours = Math.min(48, Math.max(1, parseIntParam(req.query.hours, 12)));
    const config = await getUserTierConfig(req.user.tier);
    const delay = Number(config.demandDelayMinutes) || 0;
    const recent = `c.source_user_id = $1 AND c.created_at >= NOW() - (${hours} * INTERVAL '1 hour')`;
    const demands = await pool.query(
        `SELECT c.*, ${BADGE_FLAGS}, g.subject AS group_name, med.urls FROM cars c LEFT JOIN whatsapp_groups g ON g.id = c.group_id ${MEDIA_LATERAL}
         WHERE ${recent} AND c.hidden_at IS NULL AND c.type = 'ACHAT' AND c.created_at <= NOW() - (${delay} * INTERVAL '1 minute') ORDER BY c.created_at DESC LIMIT 12`,
        [req.user.userId]
    );
    const sales = await pool.query(
        `SELECT c.*, ${BADGE_FLAGS}, g.subject AS group_name, med.urls FROM cars c LEFT JOIN whatsapp_groups g ON g.id = c.group_id ${MEDIA_LATERAL}
         WHERE ${recent} AND c.hidden_at IS NULL AND c.type = 'VENTE' AND c.is_sold = FALSE ORDER BY c.created_at DESC LIMIT 60`,
        [req.user.userId]
    );
    const rows = sales.rows.map((r) => ({ ...r, _badges: listingBadges(r) }));
    const pick = (badge) => rows.filter((r) => r._badges.includes(badge)).map((r) => presentCar(r));
    res.set('Cache-Control', 'no-store');
    res.json({
        hours,
        opportunities: pick('OPPORTUNITY').slice(0, 6),
        flash: pick('FLASH').slice(0, 6),
        urgent: pick('URGENT').slice(0, 6),
        demands: demands.rows.map((r) => presentCar(r)),
        counts: { sales: sales.rows.length, demands: demands.rows.length, new: rows.filter((r) => r._badges.includes('NEW')).length },
    });
};

exports.getHubSettings = async (req, res) => {
    const r = await pool.query('SELECT activity_visible, hub_promotion FROM users WHERE id = $1', [req.user.userId]);
    res.json({ activity_visible: r.rows[0].activity_visible, hub_promotion: r.rows[0].hub_promotion });
};

exports.putHubSettings = async (req, res) => {
    const { activity_visible, hub_promotion } = req.body || {};
    const r = await pool.query(
        `UPDATE users SET
            activity_visible = CASE WHEN $2::boolean IS NULL THEN activity_visible ELSE $2::boolean END,
            hub_promotion = CASE WHEN $3::boolean IS NULL THEN hub_promotion ELSE $3::boolean END
         WHERE id = $1 RETURNING activity_visible, hub_promotion`,
        [req.user.userId, typeof activity_visible === 'boolean' ? activity_visible : null, typeof hub_promotion === 'boolean' ? hub_promotion : null]
    );
    res.json(r.rows[0]);
};

/** "Correspondances": demands of my feed x my stock, wanted cars x my feed. */
exports.getHubMatches = async (req, res) => {
    const matches = [];
    if (req.user.visitor) return res.json({ matches, count: 0 });
    const config = await getUserTierConfig(req.user.tier);
    const delay = Number(config.demandDelayMinutes) || 0;
    const demands = await pool.query(
        `SELECT c.* FROM cars c WHERE c.source_user_id = $1 AND c.type = 'ACHAT' AND c.is_sold = FALSE AND c.hidden_at IS NULL
           AND c.created_at >= NOW() - INTERVAL '7 days' AND c.created_at <= NOW() - (${delay} * INTERVAL '1 minute') ORDER BY c.created_at DESC LIMIT 100`,
        [req.user.userId]
    );
    const stock = await pool.query(
        `SELECT * FROM cars WHERE source_user_id = $1 AND sender_jid = 'MANUAL_ENTRY' AND is_sold = FALSE AND hidden_at IS NULL ORDER BY created_at DESC LIMIT 100`,
        [req.user.userId]
    );
    for (const demand of demands.rows) {
        const needle = String(demand.model || '').toUpperCase().split(/\s+/).slice(0, 2).join(' ');
        if (!needle) continue;
        const car = stock.rows.find((c) => String(c.model).toUpperCase().includes(needle));
        if (car) {
            // "Lead partagé": another public account also holds a listing for this demand.
            const others = await pool.query(
                `SELECT COUNT(DISTINCT c.source_user_id)::int AS n FROM cars c WHERE c.sender_jid = 'MANUAL_ENTRY' AND c.type = 'VENTE' AND c.is_sold = FALSE AND c.hidden_at IS NULL
                   AND c.source_user_id IN ${PUBLIC_USERS} AND c.source_user_id <> $1 AND UPPER(c.model) LIKE $2`,
                [req.user.userId, `%${needle}%`]
            );
            matches.push({ kind: 'DEMAND_FOR_MY_STOCK', demand, car, shared_lead: others.rows[0].n > 0, created_at: demand.created_at });
        }
    }
    const wanted = await pool.query('SELECT * FROM wanted_cars WHERE user_id = $1 AND is_active = TRUE', [req.user.userId]);
    const fresh = await pool.query(
        `SELECT c.*, ${BADGE_FLAGS}, g.subject AS group_name, med.urls FROM cars c LEFT JOIN whatsapp_groups g ON g.id = c.group_id ${MEDIA_LATERAL}
         WHERE c.source_user_id = $1 AND c.type = 'VENTE' AND c.is_sold = FALSE AND c.hidden_at IS NULL AND c.created_at >= NOW() - INTERVAL '24 hours' ORDER BY c.created_at DESC LIMIT 200`,
        [req.user.userId]
    );
    for (const w of wanted.rows) {
        const needle = String(w.model || '').toUpperCase();
        if (!needle) continue;
        for (const car of fresh.rows) {
            if (String(car.model).toUpperCase().includes(needle)) matches.push({ kind: 'WANTED_FOUND', wanted: w, car: presentCar(car), created_at: car.created_at });
        }
    }
    matches.sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
    res.set('Cache-Control', 'no-store');
    res.json({ matches: matches.slice(0, 40), count: matches.length });
};

exports.getHubPromotions = async (req, res) => {
    if (req.user.visitor) return res.json({ cars: [], total: 0, members: 0, quota: 0, enabled: false });
    const config = await getUserTierConfig(req.user.tier);
    const stats = await promotionStats(req.user.userId);
    const pref = await pool.query('SELECT hub_promotion FROM users WHERE id = $1', [req.user.userId]);
    res.json({ ...stats, quota: config.hubCars, enabled: pref.rows[0].hub_promotion });
};

// --------------------------------------------------------------- the market

exports.listQuotes = async (req, res) => {
    const limit = Math.min(100, Math.max(1, parseIntParam(req.query.limit, 40)));
    const rows = await pool.query(
        `SELECT * FROM market_quotes WHERE sample_count >= $1 AND model_total >= ${QUOTE_MIN_ADS} ORDER BY sample_count DESC, computed_at DESC LIMIT $2`,
        [QUOTE_MIN_QUALIFIED, limit]
    );
    res.json(rows.rows);
};

exports.getQuote = async (req, res) => {
    const { brand, model, year, origin } = req.query;
    if (!model) return res.status(400).json({ error: 'Modèle requis' });
    const params = [normKey(model)];
    let sql = `SELECT * FROM market_quotes WHERE model LIKE '%' || $1 || '%' AND model_total >= ${QUOTE_MIN_ADS}`;
    if (brand) { params.push(normKey(brand)); sql += ` AND brand = $${params.length}`; }
    if (year) { params.push(String(year)); sql += ` AND year = $${params.length}`; }
    if (origin && ['LOCAL', 'IMPORT'].includes(String(origin).toUpperCase())) { params.push(String(origin).toUpperCase()); sql += ` AND origin = $${params.length}`; }
    sql += ' ORDER BY sample_count DESC, computed_at DESC LIMIT 1';
    const rows = await pool.query(sql, params);
    if (!rows.rows[0]) return res.status(404).json({ error: 'Pas encore de cote pour ce modèle' });
    res.json(rows.rows[0]);
};

exports.runQuotes = async (_req, res) => {
    const result = await computeQuotes();
    res.json(result);
};

// ---------------------------------------------------------- listing types

/** POST /ads/:id/flash { hours, price? } — the owner brades his own listing. */
exports.setFlash = async (req, res) => {
    const carId = parseIntParam(req.params.id, 0);
    const hours = Math.min(FLASH_MAX_H, Math.max(FLASH_MIN_H, parseIntParam(req.body?.hours, 48)));
    const price = req.body?.price != null && req.body.price !== '' ? Math.round(Number(req.body.price)) : null;
    if (price !== null && (!Number.isFinite(price) || price < SALE_PRICE_MIN)) return res.status(400).json({ error: 'Prix flash invalide' });
    const r = await pool.query(
        `UPDATE cars SET flash_until = NOW() + (${hours} * INTERVAL '1 hour'), price = COALESCE($3, price), updated_at = NOW()
         WHERE id = $1 AND source_user_id = $2 AND sender_jid = 'MANUAL_ENTRY' AND is_sold = FALSE
         RETURNING *, (created_at >= NOW() - INTERVAL '120 minutes') AS is_new, (flash_until > NOW()) AS is_flash, (urgent_until > NOW()) AS is_urgent`,
        [carId, req.user.userId, price]
    );
    if (!r.rows[0]) return res.status(404).json({ error: 'Seul le propriétaire peut mettre en vente flash son propre véhicule.' });
    await recordActivity({ type: 'FLASH_DECLARED', user: await ownerRow(req.user.userId), carId, scope: 'collective', payload: { hours } }).catch((e) => log('activity', e));
    res.json({ success: true, car: presentCar(r.rows[0]) });
};

exports.clearFlash = async (req, res) => {
    const r = await pool.query(
        `UPDATE cars SET flash_until = NULL, updated_at = NOW() WHERE id = $1 AND source_user_id = $2 AND sender_jid = 'MANUAL_ENTRY' RETURNING id`,
        [parseIntParam(req.params.id, 0), req.user.userId]
    );
    if (!r.rowCount) return res.status(404).json({ error: 'Annonce introuvable' });
    res.json({ success: true });
};

exports.setUrgent = async (req, res) => {
    const carId = parseIntParam(req.params.id, 0);
    const until = req.body?.until ? new Date(req.body.until) : new Date(Date.now() + 7 * 86400000);
    if (Number.isNaN(until.getTime()) || until <= new Date() || until > new Date(Date.now() + URGENT_MAX_DAYS * 86400000)) {
        return res.status(400).json({ error: `Date de départ entre maintenant et ${URGENT_MAX_DAYS} jours.` });
    }
    const r = await pool.query(
        `UPDATE cars SET urgent_until = $3, updated_at = NOW() WHERE id = $1 AND source_user_id = $2 AND sender_jid = 'MANUAL_ENTRY' AND is_sold = FALSE RETURNING *`,
        [carId, req.user.userId, until]
    );
    if (!r.rows[0]) return res.status(404).json({ error: 'Seul le propriétaire peut déclarer un départ imminent.' });
    await recordActivity({ type: 'URGENT_DECLARED', user: await ownerRow(req.user.userId), carId, scope: 'collective', payload: { until } }).catch((e) => log('activity', e));
    res.json({ success: true, car: presentCar(r.rows[0]) });
};

exports.clearUrgent = async (req, res) => {
    const r = await pool.query(
        `UPDATE cars SET urgent_until = NULL, updated_at = NOW() WHERE id = $1 AND source_user_id = $2 AND sender_jid = 'MANUAL_ENTRY' RETURNING id`,
        [parseIntParam(req.params.id, 0), req.user.userId]
    );
    if (!r.rowCount) return res.status(404).json({ error: 'Annonce introuvable' });
    res.json({ success: true });
};

// ------------------------------------------------------ freemium and sales

exports.getSubscription = async (req, res) => {
    const u = await pool.query(
        `SELECT u.*, (SELECT COUNT(*)::int FROM sales_ledger s WHERE s.user_id = u.id) AS sales_total,
                (SELECT COALESCE(SUM(commission_amount), 0)::int FROM sales_ledger s WHERE s.user_id = u.id) AS commission_total
         FROM users u WHERE u.id = $1`, [req.user.userId]
    );
    const user = u.rows[0];
    const config = await getUserTierConfig(user.tier);
    const trial = trialDaysLeft(user);
    const salesLeft = Math.max(0, Math.floor((TRIAL_MAX_DAYS - (trial.granted)) / TRIAL_BONUS_PER_SALE));
    res.json({
        tier: user.tier,
        tier_label: user.tier,
        trial: { ...trial, base_days: TRIAL_BASE_DAYS, bonus_per_sale: TRIAL_BONUS_PER_SALE, max_days: TRIAL_MAX_DAYS, sales_left_for_bonus: salesLeft,
            trial_end: trial.paid ? null : new Date(new Date(user.trial_started_at).getTime() + trial.granted * 86400000).toISOString() },
        stock_limit_active: config.maxStock,
        stock_limit_after_trial: Math.min(config.maxStock ?? Infinity, FREE_ACTIVE_STOCK),
        hub_cars: config.hubCars,
        max_groups: config.maxGroups,
        commission_rate: COMMISSION_RATE,
        sales_total: user.sales_total,
        commission_total: user.commission_total,
        paid_until: user.plan_paid_until,
        templates_allowed: await templatesAllowed(user.id, config),
        visitor: Boolean(user.is_visitor),
    });
};

exports.listSales = async (req, res) => {
    const rows = await pool.query(
        `SELECT s.*, c.model, c.brand, c.year FROM sales_ledger s JOIN cars c ON c.id = s.car_id
         WHERE s.user_id = $1 ORDER BY s.created_at DESC LIMIT 100`, [req.user.userId]
    );
    const totals = rows.rows.reduce((acc, s) => ({ commission: acc.commission + (Number(s.commission_amount) || 0), sales: acc.sales + 1 }), { commission: 0, sales: 0 });
    res.json({ items: rows.rows, totals });
};

/** POST /ads/:id/sold { sale_price?, margin? } — declare a sale of my own listing. */
exports.markSold = async (req, res) => {
    const carId = parseIntParam(req.params.id, 0);
    const salePrice = req.body?.sale_price != null && req.body.sale_price !== '' ? Math.round(Number(req.body.sale_price)) : null;
    const margin = req.body?.margin != null && req.body.margin !== '' ? Math.round(Number(req.body.margin)) : null;
    for (const [label, v] of [['Prix de vente', salePrice], ['Marge', margin]]) {
        if (v !== null && (!Number.isFinite(v) || v < 0 || v > SALE_PRICE_MAX)) return res.status(400).json({ error: `${label} invalide.` });
    }
    if (salePrice !== null && salePrice < SALE_PRICE_MIN) return res.status(400).json({ error: 'Prix de vente invalide.' });

    const client = await pool.connect();
    let bonus;
    try {
        await client.query('BEGIN');
        const car = (await client.query(
            `UPDATE cars SET is_sold = TRUE, sold_at = NOW(), sale_price = $3, sale_margin = $4, flash_until = NULL, urgent_until = NULL, updated_at = NOW()
             WHERE id = $1 AND source_user_id = $2 AND (is_direct = TRUE OR sender_jid = 'MANUAL_ENTRY') AND is_sold = FALSE
             RETURNING *`,
            [carId, req.user.userId, salePrice, margin]
        )).rows[0];
        if (!car) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'Seul le propriétaire peut marquer vendu un véhicule qu\'il a saisi.' }); }

        // The commission base is the margin the member declares (never the
        // sale price): a margin nobody declares would protect nobody.
        const commission = margin !== null ? Math.round(margin * COMMISSION_RATE) : null;
        const before = (await client.query('SELECT trial_extra_days FROM users WHERE id = $1', [req.user.userId])).rows[0];
        const granted = TRIAL_BASE_DAYS + (Number(before.trial_extra_days) || 0);
        bonus = Math.max(0, Math.min(TRIAL_BONUS_PER_SALE, TRIAL_MAX_DAYS - granted));
        await client.query(
            `UPDATE users SET trial_extra_days = trial_extra_days + $2, sales_count = COALESCE(sales_count, 0) + 1 WHERE id = $1`,
            [req.user.userId, bonus]
        );
        const ledger = (await client.query(
            `INSERT INTO sales_ledger (user_id, car_id, sale_price, margin_amount, commission_rate, commission_amount, bonus_days)
             VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
            [req.user.userId, car.id, salePrice, margin, COMMISSION_RATE, commission, bonus]
        )).rows[0];
        await client.query('COMMIT');
        ledger.bonus_days = bonus;
        ledger.commission_amount = commission;

        await recordActivity({
            type: 'CAR_SOLD', user: await ownerRow(req.user.userId), carId: car.id, scope: 'collective',
            payload: { model: car.model, price_text: salePrice ? money(salePrice) : null },
        }).catch((e) => log('activity', e));
        if (bonus > 0) {
            await createNotification(req.user.userId, 'TRIAL_EXTENDED', 'Vente enregistrée', `Merci d'avoir déclaré cette vente : votre essai gratuit est prolongé de ${bonus} jour(s).`, { carId: car.id }).catch(() => {});
        }
        emitToUser(req.user.userId, 'SOLD_DECLARED', { car_id: car.id, bonus_days: bonus, commission });
        res.json({ success: true, sale: ledger, bonus_days: bonus, commission_amount: commission });
    } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        log('markSold', err);
        res.status(500).json({ error: 'Erreur serveur' });
    } finally {
        client.release();
    }
};

// ------------------------------------------------------------- publishing

/**
 * The message the platform composes from a listing: sent as an original
 * message from the member's own account, never as a forward. A template
 * of the member is his own wording, filled with what the fiche knows.
 */
function fillTemplate(template, car, shown, commission, contact) {
    const values = {
        model: car.model, year: car.year || '—', city: car.city || '—',
        price: shown ? money(shown) : String(car.price_text || '—'),
        commission: commission || '—', contact: contact || car.phone || '—',
    };
    return String(template || '').replace(/\{\{\s*(\w+)\s*\}\}/gi, (m, key) => {
        const k = String(key).toLowerCase();
        return Object.prototype.hasOwnProperty.call(values, k) ? values[k] : '';
    }).trim().slice(0, 500);
}

function composeCarMessage(car, { price = null, commission = null, contact = null, note = null, template = null } = {}) {
    const shown = price != null && price !== '' ? Number(price) : Number(car.price);
    const parts = [`🚗 *${String(car.model).toUpperCase()}${car.year ? ` ${car.year}` : ''}*`];
    if (shown) parts.push(`💰 ${money(shown)}`);
    if (car.city) parts.push(`📍 ${car.city}`);
    if (car.characteristics) parts.push(`⚙️ ${car.characteristics}`);
    if (template) parts.push(fillTemplate(template, car, shown, commission, contact));
    if (note) parts.push(String(note).slice(0, 300));
    if (commission) parts.push(`🤝 Commission: ${String(commission).slice(0, 40)}`);
    parts.push(`📞 Contact: ${contact || car.phone || ''}`);
    parts.push('— Kars');
    return parts.join('\n');
}

exports.getBroadcastPreview = async (req, res) => {
    const carId = parseIntParam(req.query.car_id, 0);
    const vis = req.user.visitor ? null : req.user.userId;
    const car = (await pool.query('SELECT * FROM cars WHERE id = $1 AND source_user_id = $2', [carId, vis])).rows[0];
    if (!car) return res.status(404).json({ error: 'Véhicule introuvable' });
    const u = (await pool.query('SELECT wa_jid, phone_number FROM users WHERE id = $1', [req.user.userId])).rows[0];
    const contact = u.wa_jid ? `+${u.wa_jid.split('@')[0]}` : (u.phone_number && /^\d+$/.test(u.phone_number) ? `+${u.phone_number}` : null);
    const template = req.query.template_id ? (await pool.query('SELECT body FROM message_templates WHERE id = $1 AND user_id = $2', [parseIntParam(req.query.template_id, 0), req.user.userId])).rows[0] : null;
    if (req.query.template_id && !template) return res.status(404).json({ error: 'Modèle de message introuvable.' });
    res.json({ text: composeCarMessage(car, { price: req.query.price, commission: req.query.commission, contact, template: template?.body }), contact });
};

/**
 * POST /broadcast/compose { car_id, group_ids, contacts, price, commission, note, not_before }
 * -> the composed message, queued per target with pacing, optionally later.
 */
exports.broadcastComposed = async (req, res) => {
    const { car_id, group_ids = [], contacts = [], price, commission, note, not_before, template_id } = req.body || {};
    const u = (await pool.query('SELECT * FROM users WHERE id = $1', [req.user.userId])).rows[0];
    if (!u.wa_jid || u.wa_status !== 'CONNECTED') return res.status(409).json({ error: 'Votre compte WhatsApp n\'est pas connecté.' });
    const template = template_id ? (await pool.query('SELECT body FROM message_templates WHERE id = $1 AND user_id = $2', [parseIntParam(template_id, 0), req.user.userId])).rows[0] : null;
    if (template_id && !template) return res.status(404).json({ error: 'Modèle de message introuvable.' });
    const car = (await pool.query('SELECT * FROM cars WHERE id = $1 AND source_user_id = $2', [parseIntParam(car_id, 0), req.user.userId])).rows[0];
    if (!car) return res.status(404).json({ error: 'Véhicule introuvable' });

    const config = await getUserTierConfig(u.tier);
    const allowedGroups = new Set((await pool.query('SELECT group_id FROM user_groups WHERE user_id = $1', [u.id])).rows.map((r) => r.group_id));
    const groups = [...new Set((Array.isArray(group_ids) ? group_ids : []).map(String))].filter((g) => allowedGroups.has(g));
    const unknown = [...new Set((Array.isArray(group_ids) ? group_ids : []).map(String))].filter((g) => !allowedGroups.has(g));
    if (unknown.length) return res.status(403).json({ error: 'Certains groupes ne figurent pas parmi vos groupes WhatsApp.' });
    if (groups.length > (Number(config.maxGroups) || 0)) return res.status(403).json({ error: `${config.maxGroups} groupes maximum par envoi pour votre palier.` });
    const numbers = [...new Set((Array.isArray(contacts) ? contacts : []).map((c) => String(c || '').replace(/[^0-9]/g, '')).filter((d) => d.length >= 5))];
    const targets = [...groups, ...numbers.map((d) => `${d}@s.whatsapp.net`)];
    if (targets.length === 0) return res.status(400).json({ error: 'Choisissez au moins un groupe ou un contact.' });

    const { checkPostDayLimit, incrementPostCount } = require('../../../services/tierManager');
    if (config.maxPostDay === 0) return res.status(403).json({ error: 'Publications non autorisées pour ce palier.' });
    const limit = await checkPostDayLimit(u.id, config);
    if (!limit.allowed) return res.status(429).json({ error: limit.reason });
    await incrementPostCount(u.id);

    const shownPrice = price != null && price !== '' ? Number(price) : null;
    if (shownPrice !== null && (!Number.isFinite(shownPrice) || shownPrice < SALE_PRICE_MIN)) return res.status(400).json({ error: 'Prix invalide.' });
    const contact = u.wa_jid ? `+${u.wa_jid.split('@')[0]}` : (u.phone_number && /^\d+$/.test(u.phone_number) ? `+${u.phone_number}` : null);
    const text = composeCarMessage(car, { price: shownPrice, commission, contact, note, template: template?.body });
    const baseDelay = not_before ? Math.max(0, new Date(not_before).getTime() - Date.now()) : 0;
    if (not_before && (Number.isNaN(baseDelay) || baseDelay > 30 * 86400000)) return res.status(400).json({ error: 'Date d\'envoi invalide (30 jours maximum).' });

    // The first sends wait a few seconds: the "Annuler" of the diffusion (5 s) always holds.
    const ids = [];
    for (let i = 0; i < targets.length; i += 1) {
        ids.push(await enqueueOutbound({ userId: u.id, sessionJid: u.wa_jid, jid: targets[i], text, delayMs: baseDelay + UNDO_GRACE_MS + pacingDelay(i) }));
    }
    if (not_before) await pool.query('UPDATE outbound_queue SET is_scheduled = TRUE WHERE id = ANY($1::int[])', [ids]);
    await recordActivity({ type: 'BROADCAST_QUEUED', user: await ownerRow(u.id), carId: car.id, scope: 'personal', payload: { targets: targets.length, later: Boolean(not_before) } }).catch((e) => log('activity', e));
    res.status(202).json({ success: true, queued: ids.length, targets: targets.length, text, outbound_ids: ids, first_send_at: new Date(Date.now() + baseDelay + UNDO_GRACE_MS).toISOString() });
};

/** My outbound queue (pending and recent), so a scheduled send can be cancelled. */
exports.listOutbound = async (req, res) => {
    const rows = await pool.query(
        `SELECT id, jid, status, not_before, attempts, LEFT(text, 120) AS excerpt, created_at, is_scheduled
         FROM outbound_queue WHERE user_id = $1 AND (status <> 'pending' OR is_scheduled = TRUE)
         ORDER BY created_at DESC LIMIT 60`,
        [req.user.userId]
    );
    res.json(rows.rows);
};

exports.cancelOutbound = async (req, res) => {
    const r = await pool.query(
        `UPDATE outbound_queue SET status = 'cancelled', updated_at = NOW() WHERE id = $1 AND user_id = $2 AND status = 'pending' RETURNING id`,
        [parseIntParam(req.params.id, 0), req.user.userId]
    );
    if (!r.rowCount) return res.status(404).json({ error: 'Envoi introuvable ou déjà parti.' });
    res.json({ success: true });
};

/** My publishable fiches (manual cars), with what the hub does for them. */
exports.listMyCars = async (req, res) => {
    const rows = await pool.query(
        `SELECT c.*, ${BADGE_FLAGS}, med.urls FROM cars c ${MEDIA_LATERAL}
         WHERE c.source_user_id = $1 AND c.sender_jid = 'MANUAL_ENTRY' AND c.hidden_at IS NULL ORDER BY c.is_sold ASC, c.created_at DESC LIMIT 100`,
        [req.user.userId]
    );
    const groups = await pool.query(
        `SELECT g.id, g.subject, g.participants_count, s.group_id IS NOT NULL AS selected
         FROM user_groups ug JOIN whatsapp_groups g ON g.id = ug.group_id
         LEFT JOIN user_selected_groups s ON s.user_id = ug.user_id AND s.group_id = ug.group_id
         WHERE ug.user_id = $1 ORDER BY g.participants_count DESC NULLS LAST`,
        [req.user.userId]
    );
    const stats = await promotionStats(req.user.userId);
    res.json({ cars: rows.rows.map((r) => presentCar(r)), groups: groups.rows, promotion: stats });
};

module.exports = { ...exports, composeCarMessage };
