const { pool, getReadyPool, placeholders, parsePrice, generateTextHash } = require('../../../../shared/database/main_db');
const { recordActivity } = require('../../../services/activity');
const { listingBadges, QUOTE_MIN_QUALIFIED, OPPORTUNITY_PCT, BADGE_FLAGS } = require('../../../services/marketQuotes');
const { resolveQuery } = require('../../../services/search');
const { getUserTierConfig, checkPostDayLimit } = require('../../../services/tierManager');
const { matchNewCar, matchNewPost, createNotification } = require('../../../services/matching');
const { enqueueOutbound, enqueueBroadcast } = require('../../../whatsapp_bot/outbound');
const { setSocketIO } = require('../../../services/matching');

// A visitor sees what consenting members relayed; a member sees the data his
// own WhatsApp account received. Anything else is reached through the
// platform posts, never by browsing.
function visibility(req) {
    if (req.user.visitor) {
        return { where: `c.source_user_id IN (SELECT id FROM users WHERE share_consent = TRUE AND is_visitor = FALSE)`, params: [] };
    }
    return { where: `c.source_user_id = $1`, params: [req.user.userId] };
}

/** Public accounts share their own listings with the community. */
const PUBLIC_MANUAL = `(c.sender_jid = 'MANUAL_ENTRY' AND c.source_user_id IN (SELECT id FROM users WHERE share_consent = TRUE AND is_visitor = FALSE))`;

/** A listing is readable when it is mine, or a public account's own listing. */
function detailVisibility(req) {
    const vis = visibility(req);
    if (req.user.visitor) return vis;
    return { where: `(c.source_user_id = $1 OR ${PUBLIC_MANUAL})`, params: [req.user.userId] };
}

async function canSeeContact(req, car) {
    if (car.source_user_id === req.user.userId) return true;
    const config = await getUserTierConfig(req.user.tier);
    return config.detailsScope === 'global';
}

const { MEDIA_LATERAL, withMediaUrls, parseIntParam } = require('./_shared');

/** Others who saw the same listing before me: only real, dated views count. */
async function earlyViewers(req, car) {
    if (req.user.visitor || !car.content_hash) return 0;
    await pool.query('INSERT INTO ad_views (user_id, content_key) VALUES ($1, $2) ON CONFLICT DO NOTHING', [req.user.userId, car.content_hash]);
    const r = await pool.query('SELECT COUNT(DISTINCT user_id)::int AS n FROM ad_views WHERE content_key = $1 AND user_id <> $2', [car.content_hash, req.user.userId]);
    return r.rows[0].n;
}

// ------------------------------------------------------------------ listings

function present(row) {
    return { ...withMediaUrls(row), badges: listingBadges(row), quote: row.cote_median && Number(row.cote_sample) >= QUOTE_MIN_QUALIFIED
        ? { low: row.cote_low, median: row.cote_median, high: row.cote_high, sample: row.cote_sample } : null };
}

async function actor(userId) {
    const r = await pool.query('SELECT id, full_name, identifier, tier, activity_visible FROM users WHERE id = $1', [userId]);
    return r.rows[0];
}

exports.getAds = async (req, res) => {
    const vis = visibility(req);
    let resolved = null;
    const conditions = [vis.where, 'c.hidden_at IS NULL'];
    const params = [...vis.params];

    const { type, q, city, brand, minPrice, maxPrice, minYear, maxYear, sort = 'recent', badge } = req.query;
    const page = Math.max(1, parseIntParam(req.query.page, 1));
    const limit = Math.min(100, Math.max(1, parseIntParam(req.query.limit, 50)));

    // Tier latency: a demand reaches a member after the delay of his plan.
    if (!req.user.visitor) {
        const config = await getUserTierConfig(req.user.tier);
        const delay = Number(config.demandDelayMinutes) || 0;
        if (delay > 0) { params.push(delay); conditions.push(`(c.type <> 'ACHAT' OR c.created_at <= NOW() - ($${params.length} * INTERVAL '1 minute'))`); }
    }

    if (type === 'VENTE' || type === 'ACHAT') { params.push(type); conditions.push(`c.type = $${params.length}`); }
    if (q && String(q).trim().length >= 2) {
        resolved = await resolveQuery(q, params.length);
        if (resolved.condition) {
            // The condition is renumbered by resolveQuery from the params already bound.
            params.push(...resolved.params);
            conditions.push(resolved.condition);
        }
        if (resolved.priceMax && minPrice == null) { params.push(resolved.priceMax); conditions.push(`c.price <= $${params.length}`); }
    }
    // Gallery badges that SQL can express (the rest is computed per row).
    if (badge === 'opportunity') conditions.push(`c.cote_median IS NOT NULL AND c.cote_sample >= ${QUOTE_MIN_QUALIFIED} AND c.hidden_at IS NULL AND c.price <= c.cote_median * ${(1 - OPPORTUNITY_PCT / 100).toFixed(2)}`);
    if (badge === 'flash') conditions.push(`c.flash_until > NOW()`);
    if (badge === 'urgent') conditions.push(`c.urgent_until > NOW()`);
    if (badge === 'new') conditions.push(`c.type = 'VENTE' AND c.created_at >= NOW() - INTERVAL '120 minutes'`);
    if (badge === 'mine') conditions.push(`c.sender_jid = 'MANUAL_ENTRY'`);
    if (city) { params.push(`%${String(city).toLowerCase()}%`); conditions.push(`LOWER(c.city) LIKE $${params.length}`); }
    if (brand) { params.push(String(brand).toUpperCase()); conditions.push(`c.brand = $${params.length}`); }
    const min = parseIntParam(minPrice); if (min != null) { params.push(min); conditions.push(`c.price >= $${params.length}`); }
    const max = parseIntParam(maxPrice); if (max != null) { params.push(max); conditions.push(`c.price <= $${params.length}`); }
    const minY = parseIntParam(minYear); if (minY != null) { params.push(minY); conditions.push(`c.year ~ '^[0-9]{4}' AND c.year::int >= $${params.length}`); }
    const maxY = parseIntParam(maxYear); if (maxY != null) { params.push(maxY); conditions.push(`c.year ~ '^[0-9]{4}' AND c.year::int <= $${params.length}`); }

    const where = conditions.join(' AND ');
    const orders = {
        recent: 'c.created_at DESC',
        price_asc: 'c.price ASC NULLS LAST, c.created_at DESC',
        price_desc: 'c.price DESC NULLS LAST, c.created_at DESC',
    };
    const orderBy = orders[sort] || orders.recent;

    const count = await pool.query(`SELECT COUNT(*)::int AS total FROM cars c WHERE ${where}`, params);
    const rows = await pool.query(
        `SELECT c.*, ${BADGE_FLAGS}, g.subject AS group_name, med.urls FROM cars c
         LEFT JOIN whatsapp_groups g ON g.id = c.group_id
         ${MEDIA_LATERAL}
         WHERE ${where} ORDER BY ${orderBy}
         LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
        [...params, limit, (page - 1) * limit]
    );
    res.set('Cache-Control', 'no-store');
    res.json({ items: rows.rows.map(present), total: count.rows[0].total, page, limit, pages: Math.max(1, Math.ceil(count.rows[0].total / limit)), expanded: resolved ? resolved.expanded : [] });
};

exports.getAdFacets = async (req, res) => {
    const vis = visibility(req);
    const brands = await pool.query(
        `SELECT c.brand AS value, COUNT(*)::int AS count FROM cars c WHERE ${vis.where} AND c.brand IS NOT NULL
         GROUP BY c.brand ORDER BY count DESC LIMIT 40`, vis.params
    );
    const cities = await pool.query(
        `SELECT c.city AS value, COUNT(*)::int AS count FROM cars c WHERE ${vis.where} AND c.city IS NOT NULL
         GROUP BY c.city ORDER BY count DESC LIMIT 40`, vis.params
    );
    res.json({ brands: brands.rows, cities: cities.rows });
};

exports.getAdById = async (req, res) => {
    const vis = detailVisibility(req);
    const result = await pool.query(
        `SELECT c.*, ${BADGE_FLAGS}, g.subject AS group_name, med.urls FROM cars c
         LEFT JOIN whatsapp_groups g ON g.id = c.group_id
         ${MEDIA_LATERAL}
         WHERE c.id = $1 AND ${vis.where}`.replace('$1', `$${vis.params.length + 1}`),
        [...vis.params, parseIntParam(req.params.id, 0)]
    );
    const car = result.rows[0];
    if (!car) return res.status(404).json({ error: 'Annonce introuvable' });
    // A listing hidden after several reports stays readable to its owner only.
    if (car.hidden_at && !(car.sender_jid === 'MANUAL_ENTRY' && car.source_user_id === req.user.userId)) return res.status(404).json({ error: 'Annonce introuvable' });

    const contactVisible = await canSeeContact(req, car);
    const rawMessages = [];
    const sourceIds = typeof car.raw_message_ids === 'string' ? JSON.parse(car.raw_message_ids) : (car.raw_message_ids || []);
    if (contactVisible && Array.isArray(sourceIds) && sourceIds.length) {
        const msgs = await pool.query(`SELECT * FROM raw_messages WHERE id = ANY($1::int[]) ORDER BY timestamp`, [sourceIds]);
        rawMessages.push(...msgs.rows);
    }
    const lead = await pool.query('SELECT status, notes FROM car_leads WHERE user_id = $1 AND car_id = $2', [req.user.userId, car.id]);
    res.json({
        ...present(car),
        contact_visible: contactVisible,
        phone: contactVisible ? car.phone : null,
        sender_jid: contactVisible ? car.sender_jid : null,
        // The number a WhatsApp answer goes to: the ad's own contact, else its sender.
        reply_to: car.phone || (car.sender_jid !== 'MANUAL_ENTRY' ? car.sender_jid : null),
        early_viewers: await earlyViewers(req, car),
        source_messages: rawMessages,
        lead_status: lead.rows[0]?.status || 'NEW',
        is_mine: car.source_user_id === req.user.userId,
        hidden: Boolean(car.hidden_at),
    });
};

const LEAD_STATUSES = ['NEW', 'INTERESTED', 'CONTACTED', 'IGNORED', 'LOST'];

exports.updateAdStatus = async (req, res) => {
    const { status, notes } = req.body || {};
    if (!LEAD_STATUSES.includes(status)) return res.status(400).json({ error: 'Statut invalide' });
    const carId = parseIntParam(req.params.id, 0);
    const vis = visibility(req);
    const car = await pool.query(`SELECT c.id FROM cars c WHERE c.id = $1 AND ${vis.where}`.replace('$1', `$${vis.params.length + 1}`), [...vis.params, carId]);
    if (car.rows.length === 0) return res.status(404).json({ error: 'Annonce introuvable' });

    await pool.query(
        `INSERT INTO car_leads (user_id, car_id, status, notes) VALUES ($1, $2, $3, $4)
         ON CONFLICT (user_id, car_id) DO UPDATE SET
            status = EXCLUDED.status,
            notes = CASE WHEN $4::text IS NULL THEN car_leads.notes ELSE EXCLUDED.notes END,
            updated_at = NOW()`,
        [req.user.userId, carId, status, notes == null ? null : String(notes).slice(0, 1000)]
    );
    res.json({ success: true, status });
};

exports.markSold = async (req, res) => {
    const carId = parseIntParam(req.params.id, 0);
    const result = await pool.query(
        `UPDATE cars SET is_sold = TRUE, updated_at = NOW()
         WHERE id = $1 AND source_user_id = $2 AND (is_direct = TRUE OR sender_jid = 'MANUAL_ENTRY') RETURNING id`,
        [carId, req.user.userId]
    );
    if (result.rows.length === 0) return res.status(404).json({ error: 'Seul le propriétaire peut marquer vendu un véhicule qu\'il a saisi.' });
    res.json({ success: true });
};

exports.registerManualAd = async (req, res) => {
    const { model, year, price, city, fuel, transmission, condition, characteristics, phone, inventoryId } = req.body || {};
    const cleanModel = String(model || '').trim();
    if (cleanModel.length < 2) return res.status(400).json({ error: 'Modèle requis (2 caractères minimum)' });

    const config = await getUserTierConfig(req.user.tier);
    const { effectiveStockLimit } = require('../../../services/tierManager');
    const maxStock = await effectiveStockLimit(req.user.userId, config);
    const stock = await pool.query(
        `SELECT COUNT(*)::int AS count FROM cars WHERE source_user_id = $1 AND sender_jid = 'MANUAL_ENTRY' AND is_sold = FALSE`,
        [req.user.userId]
    );
    if (stock.rows[0].count >= maxStock) {
        return res.status(403).json({ error: `Limite de stock atteinte (${maxStock}). Déclarez une vente ou passez à un palier supérieur.` });
    }

    const priceNumeric = parsePrice(price) || 0;
    const priceText = priceNumeric ? `${priceNumeric.toLocaleString('fr-FR').replace(/[\u202f\u00a0]/g, ' ')} FCFA` : String(price || '—');
    // The origin is the member's own statement (O.C local, O.E from Europe); anything else stays unknown.
    const origin = condition === 'O.C' ? 'LOCAL' : condition === 'O.E' ? 'IMPORT' : null;
    const parts = [fuel && `Carburant: ${fuel}`, transmission && `Boîte: ${transmission}`, characteristics].filter(Boolean).join(' | ');
    const user = await pool.query('SELECT wa_jid, phone_number FROM users WHERE id = $1', [req.user.userId]);
    const u = user.rows[0];
    const contact = String(phone || '').replace(/[^0-9]/g, '') || (u.wa_jid ? u.wa_jid.split('@')[0] : (u.phone_number && /^\d+$/.test(u.phone_number) ? u.phone_number : null));

    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const result = await client.query(
            `INSERT INTO cars (type, model, brand, year, price, price_text, city, characteristics, condition, user_id, source_user_id,
                               sender_jid, phone, is_direct, is_sold, content_hash, origin)
             VALUES ('VENTE', $1, $2, $3, $4, $5, $6, $7, $8, $9, $9, 'MANUAL_ENTRY', $10, TRUE, FALSE, $11, $12)
             ON CONFLICT DO NOTHING RETURNING *, (created_at >= NOW() - INTERVAL '120 minutes') AS is_new`,
            [cleanModel.toUpperCase(), cleanModel.trim().split(/\s+/)[0].toUpperCase(), year ? String(year) : null, priceNumeric, priceText,
             city || null, parts || null, condition || null, req.user.userId, contact,
             generateTextHash(`VENTE|${cleanModel.toUpperCase()}|MANUAL`), origin]
        );
        const car = result.rows[0];
        if (!car) { await client.query('ROLLBACK'); return res.status(409).json({ error: 'Ce véhicule est déjà dans votre stock.' }); }
        if (inventoryId) {
            const owned = await client.query('SELECT id FROM inventories WHERE id = $1 AND user_id = $2', [inventoryId, req.user.userId]);
            if (owned.rows.length === 0) { await client.query('ROLLBACK'); return res.status(403).json({ error: 'Inventaire invalide' }); }
            await client.query('INSERT INTO inventory_items (inventory_id, car_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [inventoryId, car.id]);
        }
        await client.query('COMMIT');
        await matchNewCar(car, req.user.userId).catch((err) => console.error('match manual ad:', err.message));
        const { attachQuote } = require('../../../services/marketQuotes');
        attachQuote(car).catch(() => {});
        recordActivity({ type: 'AD_PUBLISHED', user: await actor(req.user.userId), carId: car.id, scope: 'collective', payload: { model: car.model, price_text: car.price_text }, emit: false })
            .catch((err) => console.error('activity:', err.message));
        res.status(201).json({ success: true, id: car.id, car: present(car) });
    } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        console.error('registerManualAd:', err.message);
        res.status(500).json({ error: 'Erreur serveur' });
    } finally {
        client.release();
    }
};

exports.exportAds = async (req, res) => {
    const vis = visibility(req);
    const rows = await pool.query(
        `SELECT c.id, c.type, c.model, c.brand, c.year, c.price, c.city, c.condition, c.is_sold, c.created_at
         FROM cars c WHERE ${vis.where} AND c.hidden_at IS NULL ORDER BY c.created_at DESC LIMIT 5000`, vis.params
    );
    const escape = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const head = ['id', 'type', 'modele', 'marque', 'annee', 'prix_fcfa', 'ville', 'etat', 'vendu', 'cree_le'];
    const lines = [head.join(';'), ...rows.rows.map((r) => [r.id, r.type, r.model, r.brand, r.year, r.price, r.city, r.condition, r.is_sold, r.created_at?.toISOString()].map(escape).join(';'))];
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="kars-annonces.csv"');
    res.send('\uFEFF' + lines.join('\n'));
};

// --------------------------------------------------------------- inventories

exports.createInventory = async (req, res) => {
    const name = String(req.body?.name || '').trim();
    if (!name) return res.status(400).json({ error: 'Nom requis' });
    if (name.length > 80) return res.status(400).json({ error: 'Nom trop long' });
    const count = await pool.query('SELECT COUNT(*)::int AS c FROM inventories WHERE user_id = $1', [req.user.userId]);
    if (count.rows[0].c >= 30) return res.status(403).json({ error: '30 inventaires maximum.' });
    const result = await pool.query(
        'INSERT INTO inventories (user_id, name, description) VALUES ($1, $2, $3) RETURNING *',
        [req.user.userId, name, req.body.description ? String(req.body.description).slice(0, 500) : null]
    );
    res.status(201).json(result.rows[0]);
};

exports.getInventories = async (req, res) => {
    const result = await pool.query(
        `SELECT i.*, (SELECT COUNT(*) FROM inventory_items ii WHERE ii.inventory_id = i.id)::int AS items_count
         FROM inventories i WHERE i.user_id = $1 ORDER BY i.created_at DESC`,
        [req.user.userId]
    );
    res.json(result.rows);
};

exports.deleteInventory = async (req, res) => {
    const result = await pool.query('DELETE FROM inventories WHERE id = $1 AND user_id = $2', [parseIntParam(req.params.id, 0), req.user.userId]);
    if (result.rowCount === 0) return res.status(404).json({ error: 'Inventoire introuvable' });
    res.json({ success: true });
};

exports.addToInventory = async (req, res) => {
    const { inventory_id, car_id } = req.body || {};
    const inv = await pool.query('SELECT id FROM inventories WHERE id = $1 AND user_id = $2', [inventory_id, req.user.userId]);
    if (inv.rows.length === 0) return res.status(403).json({ error: 'Inventaire invalide' });
    const vis = visibility(req);
    const car = await pool.query(`SELECT id FROM cars c WHERE c.id = $1 AND ${vis.where}`.replace('$1', `$${vis.params.length + 1}`), [...vis.params, car_id]);
    if (car.rows.length === 0) return res.status(404).json({ error: 'Annonce introuvable' });
    await pool.query('INSERT INTO inventory_items (inventory_id, car_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [inventory_id, car_id]);
    res.status(201).json({ success: true });
};

exports.removeFromInventory = async (req, res) => {
    const result = await pool.query(
        `DELETE FROM inventory_items WHERE inventory_id = $1 AND car_id = $2
           AND inventory_id IN (SELECT id FROM inventories WHERE user_id = $3)`,
        [parseIntParam(req.params.id, 0), req.body?.car_id, req.user.userId]
    );
    res.json({ success: result.rowCount > 0 });
};

exports.getInventoryItems = async (req, res) => {
    const inv = await pool.query('SELECT * FROM inventories WHERE id = $1 AND user_id = $2', [req.params.id, req.user.userId]);
    if (inv.rows.length === 0) return res.status(404).json({ error: 'Inventoire introuvable' });
    const result = await pool.query(
        `SELECT c.*, med.urls FROM cars c ${MEDIA_LATERAL}
         JOIN inventory_items ii ON ii.car_id = c.id WHERE ii.inventory_id = $1 ORDER BY ii.id`,
        [inv.rows[0].id]
    );
    res.json({ inventory: inv.rows[0], items: result.rows.map(withMediaUrls) });
};

// ------------------------------------------------------- alerts & notifications

exports.getAlerts = async (req, res) => {
    const alerts = await pool.query(
        `SELECT a.*, c.model, c.price_text, c.city, c.year FROM alerts a JOIN cars c ON c.id = a.car_id
         WHERE a.user_id = $1 ORDER BY a.created_at DESC LIMIT 50`,
        [req.user.userId]
    );
    const notifications = await pool.query(
        `SELECT * FROM notifications WHERE user_id = $1 ORDER BY created_at DESC LIMIT 50`,
        [req.user.userId]
    );
    const wanted = await pool.query('SELECT * FROM wanted_cars WHERE user_id = $1 AND is_active = TRUE ORDER BY id', [req.user.userId]);
    res.json({ alerts: alerts.rows, notifications: notifications.rows, wanted: wanted.rows });
};

exports.markNotificationsRead = async (req, res) => {
    await pool.query('UPDATE notifications SET read_at = NOW() WHERE user_id = $1 AND read_at IS NULL', [req.user.userId]);
    await pool.query('UPDATE alerts SET read_at = NOW() WHERE user_id = $1 AND read_at IS NULL', [req.user.userId]);
    res.json({ success: true });
};

exports.getUnreadCount = async (req, res) => {
    const n = await pool.query(
        `SELECT (SELECT COUNT(*) FROM notifications WHERE user_id = $1 AND read_at IS NULL)
              + (SELECT COUNT(*) FROM alerts WHERE user_id = $1 AND read_at IS NULL) AS count`,
        [req.user.userId]
    );
    res.json({ count: parseInt(n.rows[0].count, 10) });
};

exports.createWantedCar = async (req, res) => {
    const { model, min_year, max_year, max_price } = req.body || {};
    const clean = String(model || '').trim();
    if (clean.length < 2) return res.status(400).json({ error: 'Modèle requis' });
    const config = await getUserTierConfig(req.user.tier);
    const count = await pool.query('SELECT COUNT(*)::int AS c FROM wanted_cars WHERE user_id = $1 AND is_active = TRUE', [req.user.userId]);
    if (count.rows[0].c >= config.maxAlertSlots) return res.status(403).json({ error: `Limite atteinte: ${config.maxAlertSlots} alerte(s) active(s).` });
    const result = await pool.query(
        `INSERT INTO wanted_cars (user_id, make, model, min_year, max_year, max_price)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
        [req.user.userId, clean.split(/\s+/)[0].toUpperCase(), clean,
         parseIntParam(min_year) || null, parseIntParam(max_year) || null, parseIntParam(max_price) || null]
    );
    recordActivity({ type: 'ALERT_CREATED', user: await actor(req.user.userId), scope: 'personal', payload: { model: clean }, emit: false }).catch(() => {});
    res.status(201).json(result.rows[0]);
};

exports.deleteWantedCar = async (req, res) => {
    const result = await pool.query('UPDATE wanted_cars SET is_active = FALSE WHERE id = $1 AND user_id = $2', [parseIntParam(req.params.id, 0), req.user.userId]);
    if (result.rowCount === 0) return res.status(404).json({ error: 'Alerte introuvable' });
    res.json({ success: true });
};

// ------------------------------------------------------------------- platform

const POST_TYPES = ['DEMAND', 'PROMOTION'];
const POST_DAILY_LIMIT = { OBSERVER: 0, ASSOCIATE: 5, SYNDICATE: null };

async function refreshMatchesSafe(postId) {
    const post = (await pool.query('SELECT * FROM platform_posts WHERE id = $1', [postId])).rows[0];
    if (post) await matchNewPost(post);
}

exports.createPlatformPost = async (req, res) => {
    const { type, title, description, make, model, min_year, max_year, budget_min, budget_max, city, car_id, contact_pref } = req.body || {};
    if (!POST_TYPES.includes(type)) return res.status(400).json({ error: 'type doit valoir DEMAND ou PROMOTION' });
    const cleanTitle = String(title || '').trim();
    if (cleanTitle.length < 2 || cleanTitle.length > 120) return res.status(400).json({ error: 'Titre de 2 à 120 caractères requis' });
    if (contact_pref && !['IN_APP', 'WHATSAPP'].includes(contact_pref)) return res.status(400).json({ error: 'Préférence de contact invalide' });

    const limit = POST_DAILY_LIMIT[req.user.tier] ?? 0;
    if (limit === 0) return res.status(403).json({ error: 'Publier sur la plateforme nécessite un palier Associate ou Syndicate.' });
    if (limit !== null) {
        const today = await pool.query(
            `SELECT COUNT(*)::int AS c FROM platform_posts WHERE user_id = $1 AND created_at::date = CURRENT_DATE`, [req.user.userId]
        );
        if (today.rows[0].c >= limit) return res.status(429).json({ error: `Limite quotidienne atteinte (${limit} publications).` });
    }
    let car = null;
    if (car_id) {
        const owned = await pool.query(
            `SELECT * FROM cars WHERE id = $1 AND source_user_id = $2 AND (is_direct = TRUE OR sender_jid = 'MANUAL_ENTRY')`,
            [parseIntParam(car_id, 0), req.user.userId]
        );
        if (owned.rows.length === 0) return res.status(403).json({ error: 'Vous ne pouvez promouvoir que vos propres véhicules.' });
        car = owned.rows[0];
    }

    const result = await pool.query(
        `INSERT INTO platform_posts (user_id, type, title, description, make, model, min_year, max_year, budget_min, budget_max, city, car_id, contact_pref,
                                     status, expires_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, 'ACTIVE', NOW() + INTERVAL '30 days')
         RETURNING *`,
        [req.user.userId, type, cleanTitle, description ? String(description).slice(0, 2000) : null,
         String(make || '').trim().toUpperCase() || null, String(model || '').trim().toUpperCase() || null,
         parseIntParam(min_year) || null, parseIntParam(max_year) || null, parseIntParam(budget_min) || null, parseIntParam(budget_max) || null,
         city ? String(city).slice(0, 80) : null, car ? car.id : null, contact_pref || 'IN_APP']
    );
    const post = result.rows[0];

    // Posting to the platform is the explicit consent to relay.
    await pool.query('UPDATE users SET share_consent = TRUE WHERE id = $1', [req.user.userId]);
    await refreshMatchesSafe(post.id).catch((err) => console.error('match post:', err.message));
    recordActivity({ type: 'POST_CREATED', user: await actor(req.user.userId), postId: post.id, carId: post.car_id, scope: 'collective', payload: { title: post.title, kind: post.type, city: post.city }, emit: false })
        .catch((err) => console.error('activity:', err.message));
    res.status(201).json(post);
};

function postVisible(req) {
    return `p.status = 'ACTIVE' AND (p.expires_at IS NULL OR p.expires_at > NOW())
        AND (p.user_id = $1 OR p.user_id IN (SELECT id FROM users WHERE share_consent = TRUE AND is_visitor = FALSE))`;
}

exports.getPlatformFeed = async (req, res) => {
    const { type, q, city } = req.query;
    const conditions = [postVisible(req)];
    const params = [req.user.userId];
    if (POST_TYPES.includes(type)) { params.push(type); conditions.push(`p.type = $${params.length}`); }
    if (q && String(q).trim().length >= 2) { params.push(`%${String(q).trim().toLowerCase()}%`); conditions.push(`(LOWER(p.title) LIKE $${params.length} OR LOWER(COALESCE(p.model, '')) LIKE $${params.length})`); }
    if (city) { params.push(`%${String(city).toLowerCase()}%`); conditions.push(`LOWER(COALESCE(p.city, '')) LIKE $${params.length}`); }
    const result = await pool.query(
        `SELECT p.*, u.full_name AS author_name, u.tier AS author_tier,
                (p.user_id = $1) AS is_mine,
                (SELECT COUNT(*) FROM platform_matches m WHERE m.post_id = p.id)::int AS matches_count,
                (SELECT COUNT(*) FROM platform_interests i WHERE i.post_id = p.id)::int AS interests_count
         FROM platform_posts p JOIN users u ON u.id = p.user_id
         WHERE ${conditions.join(' AND ')}
         ORDER BY p.created_at DESC LIMIT 100`,
        params
    );
    res.json(result.rows);
};

exports.getMyPlatformPosts = async (req, res) => {
    const result = await pool.query(
        `SELECT p.*, (SELECT COUNT(*) FROM platform_matches m WHERE m.post_id = p.id)::int AS matches_count,
                (SELECT COUNT(*) FROM platform_interests i WHERE i.post_id = p.id)::int AS interests_count
         FROM platform_posts p WHERE p.user_id = $1 ORDER BY p.created_at DESC LIMIT 100`,
        [req.user.userId]
    );
    res.json(result.rows);
};

async function loadPost(req) {
    const result = await pool.query(
        `SELECT p.*, u.full_name AS author_name, (p.user_id = $1) AS is_mine FROM platform_posts p JOIN users u ON u.id = p.user_id
         WHERE p.id = $2 AND ${postVisible(req)}`,
        [req.user.userId, parseIntParam(req.params.id, 0)]
    );
    return result.rows[0];
}

exports.getPlatformPost = async (req, res) => {
    const post = await loadPost(req);
    if (!post) return res.status(404).json({ error: 'Annonce plateforme introuvable' });
    const interests = post.is_mine
        ? (await pool.query(
            `SELECT i.*, CASE WHEN i.status = 'ACCEPTED' THEN i.phone ELSE NULL END AS phone
             FROM platform_interests i WHERE i.post_id = $1 ORDER BY i.created_at DESC`, [post.id])).rows
        : [];
    res.json({ ...post, interests });
};

/** Listings proposed for a demand / buyer demands matched to a promotion. */
exports.getPlatformProposals = async (req, res) => {
    const post = await loadPost(req);
    if (!post) return res.status(404).json({ error: 'Annonce plateforme introuvable' });
    const result = await pool.query(
        `SELECT c.*, g.subject AS group_name, med.urls FROM platform_matches m
         JOIN cars c ON c.id = m.car_id
         LEFT JOIN whatsapp_groups g ON g.id = c.group_id
         ${MEDIA_LATERAL}
         WHERE m.post_id = $1 ORDER BY c.created_at DESC LIMIT 200`,
        [post.id]
    );
    const config = await getUserTierConfig(req.user.tier);
    const global = config.detailsScope === 'global';
    const items = result.rows.map((row) => {
        const own = row.source_user_id === req.user.userId;
        const visible = global || own;
        return { ...withMediaUrls(row), contact_visible: visible, phone: visible ? row.phone : null, sender_jid: visible ? row.sender_jid : null, source_user_id: undefined };
    });
    res.json({ post, items });
};

exports.closePlatformPost = async (req, res) => {
    const result = await pool.query(
        `UPDATE platform_posts SET status = 'CLOSED', updated_at = NOW() WHERE id = $1 AND user_id = $2 RETURNING id, title`,
        [parseIntParam(req.params.id, 0), req.user.userId]
    );
    if (result.rows.length === 0) return res.status(404).json({ error: 'Annonce introuvable' });
    recordActivity({ type: 'POST_CLOSED', user: await actor(req.user.userId), postId: result.rows[0].id, scope: 'personal', payload: { title: result.rows[0].title }, emit: false }).catch(() => {});
    res.json({ success: true });
};

/** Answer a demand (proposal from a seller) or ask about a promotion. */
exports.createPlatformInterest = async (req, res) => {
    const post = await loadPost(req);
    if (!post) return res.status(404).json({ error: 'Annonce plateforme introuvable' });
    if (post.is_mine) return res.status(400).json({ error: 'Vous ne pouvez pas répondre à votre propre annonce.' });
    const { message, car_id } = req.body || {};
    const cleanMessage = String(message || '').trim().slice(0, 1000);
    if (cleanMessage.length < 5) return res.status(400).json({ error: 'Message de 5 caractères minimum' });

    let car = null;
    if (car_id) {
        const vis = visibility(req);
        const found = await pool.query(`SELECT c.* FROM cars c WHERE c.id = $1 AND ${vis.where}`.replace('$1', `$${vis.params.length + 1}`), [...vis.params, parseIntParam(car_id, 0)]);
        if (found.rows.length === 0) return res.status(404).json({ error: 'Véhicule introuvable' });
        car = found.rows[0];
    }
    const me = await pool.query('SELECT * FROM users WHERE id = $1', [req.user.userId]);
    const myPhone = me.rows[0].wa_jid ? me.rows[0].wa_jid.split('@')[0] : (/^\d+$/.test(me.rows[0].phone_number) ? me.rows[0].phone_number : null);

    let interest;
    try {
        interest = (await pool.query(
            `INSERT INTO platform_interests (post_id, owner_user_id, user_id, car_id, message, phone)
             VALUES ($1, $2, $3, $4, $5, $6)
             ON CONFLICT (post_id, user_id) DO UPDATE SET message = EXCLUDED.message, car_id = EXCLUDED.car_id, created_at = NOW()
             RETURNING *`,
            [post.id, post.user_id, req.user.userId, car ? car.id : null, cleanMessage, myPhone]
        )).rows[0];
        if (car) await pool.query('INSERT INTO platform_matches (post_id, car_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [post.id, car.id]);
    } catch (err) {
        if (err.code === '23505') return res.status(409).json({ error: 'Vous avez déjà répondu à cette annonce.' });
        throw err;
    }

    // Tell the author, in-app and (when his WhatsApp is linked) on WhatsApp.
    const what = post.type === 'DEMAND'
        ? `Un membre propose un véhicule pour votre recherche "${post.title}".`
        : `Un membre s'intéresse à votre annonce "${post.title}".`;
    await createNotification(post.user_id, 'PLATFORM_INTEREST', 'Réponse à votre annonce', `${what} ${cleanMessage}`, { postId: post.id, carId: car ? car.id : null }).catch(() => {});
    // A proposal (to a demand) or an interest (to a promotion): the act is
    // visible, never the message.
    recordActivity({
        type: post.type === 'DEMAND' ? 'PROPOSAL_SENT' : 'INTEREST_RECEIVED', user: await actor(req.user.userId), carId: car ? car.id : null,
        postId: post.id, scope: 'collective', payload: { kind: post.type, title: post.title, model: car ? car.model : null }, emit: false,
    }).catch(() => {});
    const owner = await pool.query('SELECT wa_jid, wa_status FROM users WHERE id = $1', [post.user_id]);
    if (owner.rows[0]?.wa_jid && owner.rows[0]?.wa_status === 'CONNECTED') {
        const text = `🤝 *Kars — réponse à votre annonce "${post.title}"*\n${cleanMessage}${car ? `\n🚗 Véhicule proposé: ${car.model} ${car.year || ''} — ${car.price_text}` : ''}\n📞 Contact: +${myPhone || 'non communiqué'}\nRépondez directement sur WhatsApp.`;
        enqueueOutbound({ userId: post.user_id, sessionJid: owner.rows[0].wa_jid, jid: owner.rows[0].wa_jid, text }).catch(() => {});
    }
    res.status(201).json({ ...interest, message_delivered: true });
};

exports.acceptInterest = async (req, res) => {
    // The interest must belong to one of MY posts: scoped through the join.
    const result = await pool.query(
        `UPDATE platform_interests i SET status = 'ACCEPTED'
         FROM platform_posts p
         WHERE i.id = $1 AND p.id = i.post_id AND p.user_id = $2
         RETURNING i.*`,
        [parseIntParam(req.params.interestId, 0), req.user.userId]
    );
    if (result.rows.length === 0) return res.status(404).json({ error: 'Réponse introuvable' });
    const interest = result.rows[0];
    await createNotification(interest.user_id, 'INTEREST_ACCEPTED', 'Réponse acceptée', 'Votre interlocuteur a accepté votre message. Vous pouvez échanger.', { postId: interest.post_id }).catch(() => {});
    recordActivity({ type: 'INTEREST_ACCEPTED', user: await actor(req.user.userId), carId: interest.car_id, postId: interest.post_id, scope: 'collective', payload: {}, emit: false }).catch(() => {});
    res.json({ success: true, interest });
};

// ------------------------------------------------------------------ messaging

/** POST /broadcast { groupId, message } -> paced send to one of my groups. */
exports.broadcastToGroup = async (req, res) => {
    const { groupId, message } = req.body || {};
    const text = String(message || '').trim();
    if (!groupId || text.length < 2) return res.status(400).json({ error: 'groupId et message requis' });
    if (text.length > 4000) return res.status(400).json({ error: 'Message trop long' });
    const user = await pool.query('SELECT * FROM users WHERE id = $1', [req.user.userId]);
    const u = user.rows[0];
    if (!u.wa_jid || u.wa_status !== 'CONNECTED') return res.status(409).json({ error: 'Votre compte WhatsApp n\'est pas connecté.' });
    const owned = await pool.query('SELECT 1 FROM user_groups WHERE user_id = $1 AND group_id = $2', [u.id, String(groupId)]);
    if (owned.rows.length === 0) return res.status(403).json({ error: 'Ce groupe ne figure pas parmi vos groupes WhatsApp.' });

    const config = await getUserTierConfig(u.tier);
    if (config.maxPostDay === 0) return res.status(403).json({ error: 'Publications non autorisées pour le palier Observateur.' });
    if (config.maxPostDay !== null) {
        const { incrementPostCount } = require('../../../services/tierManager');
        const usage = await pool.query('SELECT * FROM user_usage WHERE user_id = $1', [u.id]);
        const today = new Date().toISOString().slice(0, 10);
        const count = usage.rows[0]?.post_day && new Date(usage.rows[0].post_day).toISOString().slice(0, 10) === today ? usage.rows[0].post_count : 0;
        if (count >= config.maxPostDay) return res.status(429).json({ error: `Limite quotidienne atteinte (${config.maxPostDay} publications).` });
        await incrementPostCount(u.id);
    }
    const id = await enqueueOutbound({ userId: u.id, sessionJid: u.wa_jid, jid: String(groupId), text });
    res.status(202).json({ success: true, queued: id, message: 'Message programmé' });
};

exports.getMeStats = async (req, res) => {
    if (req.user.visitor) {
        const shared = await pool.query(`SELECT COUNT(*)::int AS c FROM cars c JOIN users u ON u.id = c.source_user_id WHERE u.share_consent = TRUE`);
        return res.json({ cars: shared.rows[0].c, demands: 0, proposals: 0, unread: 0, wanted: 0, posts: 0, unprocessed: 0 });
    }
    const me = req.user.userId;
    const cars = await pool.query('SELECT COUNT(*)::int AS c FROM cars WHERE source_user_id = $1', [me]);
    const demands = await pool.query('SELECT COUNT(*)::int AS c FROM cars WHERE source_user_id = $1 AND type = \'ACHAT\'', [me]);
    const proposals = await pool.query(
        `SELECT COUNT(*)::int AS c FROM platform_matches m JOIN platform_posts p ON p.id = m.post_id WHERE p.user_id = $1 AND p.type = 'DEMAND'`, [me]
    );
    const unread = await pool.query(
        `SELECT (SELECT COUNT(*) FROM notifications WHERE user_id = $1 AND read_at IS NULL) + (SELECT COUNT(*) FROM alerts WHERE user_id = $1 AND read_at IS NULL) AS c`, [me]
    );
    const wanted = await pool.query('SELECT COUNT(*)::int AS c FROM wanted_cars WHERE user_id = $1 AND is_active = TRUE', [me]);
    const posts = await pool.query('SELECT COUNT(*)::int AS c FROM platform_posts WHERE user_id = $1 AND status = \'ACTIVE\'', [me]);
    const unprocessed = await pool.query('SELECT COUNT(*)::int AS c FROM raw_messages WHERE source_user_id = $1 AND processed = FALSE', [me]);
    const opportunities = await pool.query(
        `SELECT COUNT(*)::int AS c FROM cars c WHERE c.source_user_id = $1 AND c.type = 'VENTE' AND c.is_sold = FALSE AND c.cote_median IS NOT NULL AND c.cote_sample >= ${QUOTE_MIN_QUALIFIED} AND c.hidden_at IS NULL AND c.price <= c.cote_median * ${(1 - OPPORTUNITY_PCT / 100).toFixed(2)}`, [me]);
    const flash = await pool.query(
        `SELECT COUNT(*)::int AS c FROM cars c WHERE c.source_user_id = $1 AND (c.flash_until > NOW() OR c.urgent_until > NOW())`, [me]);
    res.json({ cars: cars.rows[0].c, demands: demands.rows[0].c, proposals: proposals.rows[0].c, unread: parseInt(unread.rows[0].c, 10), wanted: wanted.rows[0].c, posts: posts.rows[0].c, unprocessed: unprocessed.rows[0].c, opportunities: opportunities.rows[0].c, flash: flash.rows[0].c });
};

// ------------------------------------------------------------------- feedback

exports.submitFeedback = async (req, res) => {
    const { subject, message } = req.body || {};
    const cleanSubject = String(subject || '').trim().slice(0, 120);
    const cleanMessage = String(message || '').trim();
    if (!cleanSubject || cleanMessage.length < 5) return res.status(400).json({ error: 'Sujet et message (5 caractères minimum) requis' });
    if (cleanMessage.length > 5000) return res.status(400).json({ error: 'Message trop long' });
    const result = await pool.query(
        'INSERT INTO feedback (user_id, subject, message) VALUES ($1, $2, $3) RETURNING id',
        [req.user.userId, cleanSubject, cleanMessage]
    );
    res.status(201).json({ success: true, id: result.rows[0].id });
};

exports.getStatus = async (req, res) => {
    const user = await pool.query('SELECT wa_status, wa_last_seen FROM users WHERE id = $1', [req.user.userId]);
    const unprocessed = await pool.query('SELECT COUNT(*)::int AS c FROM raw_messages WHERE source_user_id = $1 AND processed = FALSE', [req.user.userId]);
    res.json({ status: user.rows[0]?.wa_status || 'NOT_LINKED', lastHeartbeat: user.rows[0]?.wa_last_seen, unprocessedCount: unprocessed.rows[0].c });
};

exports.initRealtime = (io) => setSocketIO(io);
