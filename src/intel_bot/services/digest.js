/**
 * Daily digest: one WhatsApp message per connected member, in the morning,
 * with what the night brought to HIM: listings matching his wanted cars,
 * fresh demands, proposals received, and how far his own cars travelled.
 */
const { pool } = require('../../shared/database/main_db');
const { enqueueOutbound } = require('../whatsapp_bot/outbound');
const { promotionStats } = require('./hubPromotion');

const DIGEST_HOUR = parseInt(process.env.DIGEST_HOUR || '8', 10);

function pad(n) { return String(n).padStart(2, '0'); }

async function buildDigest(userId, tierConfig) {
    const nightHours = 14;
    const wanted = await pool.query(
        `SELECT w.model, COUNT(c.id)::int AS n, MIN(c.price_text) AS from_price
         FROM wanted_cars w
         LEFT JOIN cars c ON c.is_sold = FALSE AND c.type = 'VENTE' AND c.source_user_id = $1
            AND LOWER(c.model) LIKE '%' || LOWER(w.model) || '%'
            AND c.created_at >= NOW() - (${nightHours} * INTERVAL '1 hour')
         WHERE w.user_id = $1 AND w.is_active = TRUE GROUP BY w.model`, [userId]
    );
    const delay = Number(tierConfig?.demandDelayMinutes) || 0;
    const demands = await pool.query(
        `SELECT COUNT(*)::int AS n FROM cars c
         WHERE c.source_user_id = $1 AND c.type = 'ACHAT' AND c.created_at >= NOW() - (${nightHours} * INTERVAL '1 hour')
           AND c.created_at <= NOW() - (${delay} * INTERVAL '1 minute')`, [userId]
    );
    const opportunities = await pool.query(
        `SELECT c.model, c.price_text FROM cars c
         WHERE c.source_user_id = $1 AND c.type = 'VENTE' AND c.is_sold = FALSE AND c.cote_median IS NOT NULL
           AND c.cote_sample >= 5 AND c.hidden_at IS NULL AND c.price <= c.cote_median * 0.92 AND c.created_at >= NOW() - (${nightHours} * INTERVAL '1 hour')
         ORDER BY c.created_at DESC LIMIT 3`, [userId]
    );
    const proposals = await pool.query(
        `SELECT COUNT(*)::int AS n FROM platform_matches m JOIN platform_posts p ON p.id = m.post_id
         WHERE p.user_id = $1 AND m.created_at >= NOW() - (${nightHours} * INTERVAL '1 hour')`, [userId]
    );
    const promo = await promotionStats(userId);
    const lines = [];
    if (wanted.rows.length) {
        lines.push('🚗 *Dans vos groupes cette nuit*');
        for (const w of wanted.rows) lines.push(`• ${w.model.toUpperCase()} : ${w.n} annonce(s)${w.from_price ? ` à partir de ${w.from_price}` : ''}`);
    }
    if (opportunities.rows.length) {
        lines.push('💰 *Sous la cote*');
        for (const o of opportunities.rows) lines.push(`• ${o.model} — ${o.price_text}`);
    }
    if (demands.rows[0].n) lines.push(`📝 ${demands.rows[0].n} demande(s) d'achat nouvelle(s)`);
    if (proposals.rows[0].n) lines.push(`🤝 ${proposals.rows[0].n} nouvelle(s) proposition(s) sur la Place`);
    if (promo.total) lines.push(`📣 Vos voitures ont été montrées à ${promo.total} démarcheur(s) par le hub`);
    if (!lines.length) lines.push('Rien de nouveau dans vos groupes cette nuit — la journée commence.');
    lines.push('Kars — votre matin en 30 secondes.');
    return lines.join('\n');
}

/** Sends the digest to every connected member who has something to read. */
async function runDailyDigest() {
    const { getUserTierConfig } = require('./tierManager');
    const users = await pool.query(`SELECT id, wa_jid, tier FROM users WHERE wa_status = 'CONNECTED' AND is_visitor = FALSE`);
    let sent = 0;
    for (const u of users.rows) {
        const config = await getUserTierConfig(u.tier);
        const text = await buildDigest(u.id, config);
        await enqueueOutbound({ userId: u.id, sessionJid: u.wa_jid, jid: u.wa_jid, text }).catch((err) => console.error(`[digest] user ${u.id}: ${err.message}`));
        sent += 1;
    }
    return { sent };
}

module.exports = { buildDigest, runDailyDigest, DIGEST_HOUR };
