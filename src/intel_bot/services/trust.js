/**
 * Trust rules of the product brief (§10): a single report never hides
 * anything; a listing is hidden once REPORTS_TO_HIDE distinct accounts
 * reported it; a sender is blocked once enough distinct accounts reported
 * enough of its listings and at least one of them was hidden. A member
 * identified by that number is handed to the support for a direct contact.
 * Everything here is symmetric: cancelling a report un-hides / un-blocks.
 */
const { pool, parseCarLine } = require('../../shared/database/main_db');
const { createNotification } = require('./matching');

const REPORTS_TO_HIDE = 3;
const REPORTERS_TO_BLOCK = 3;
const LISTINGS_TO_BLOCK = 2;
const REASONS = ['WRONG_INFO', 'UNAVAILABLE', 'SUSPICIOUS'];

const digits = (value) => String(value || '').replace(/\D/g, '');
const SAME_SENDER = `REGEXP_REPLACE(COALESCE(c.sender_jid, ''), '\\D', '', 'g') = $1 OR REGEXP_REPLACE(COALESCE(c.phone, ''), '\\D', '', 'g') = $1`;

/** Digits of every blocked sender. */
async function blockedDigits() {
    const r = await pool.query('SELECT jid_digits FROM blocked_senders');
    return new Set(r.rows.map((x) => x.jid_digits));
}

/** Extraction results of a blocked number are dropped before persistence. */
async function filterBlocked(lines) {
    const blocked = await blockedDigits();
    if (!blocked.size) return lines;
    const kept = [];
    for (const line of lines) {
        const parsed = parseCarLine(line);
        if (parsed && blocked.has(digits(parsed.phone))) continue;
        kept.push(line);
    }
    return kept;
}

async function senderReporters(senderDigits, excludeKey = null) {
    // excludeKey: evaluate the rule as if one listing (the one being judged) did not count.
    const r = await pool.query(
        `SELECT COUNT(DISTINCT reporter_user_id)::int AS reporters, COUNT(DISTINCT content_key)::int AS listings FROM reports
         WHERE sender_digits = $1 AND cancelled_at IS NULL AND content_key <> COALESCE($2, '')`,
        [senderDigits, excludeKey]
    );
    const h = await pool.query(
        `SELECT COUNT(DISTINCT r.content_key)::int AS hidden FROM reports r JOIN cars c ON c.content_hash = r.content_key
         WHERE r.sender_digits = $1 AND r.cancelled_at IS NULL AND c.hidden_at IS NOT NULL AND r.content_key <> COALESCE($2, '')`,
        [senderDigits, excludeKey]
    );
    return { ...r.rows[0], hidden: h.rows[0].hidden };
}

async function memberByDigits(senderDigits) {
    const r = await pool.query(
        `SELECT id, full_name, identifier FROM users
         WHERE REGEXP_REPLACE(COALESCE(wa_jid, ''), '\\D', '', 'g') = $1 OR REGEXP_REPLACE(COALESCE(phone_number, ''), '\\D', '', 'g') = $1
         LIMIT 1`,
        [senderDigits]
    );
    return r.rows[0];
}

/** Apply (or lift) the block of one sender. */
async function applySenderRules(senderDigits, { excludeKey = null } = {}) {
    if (!senderDigits) return null;
    const state = await senderReporters(senderDigits, excludeKey);
    // Blocked once enough distinct accounts reported, and at least LISTINGS_TO_BLOCK
    // of this sender's listings are actually hidden (the confirmed ones).
    const shouldBlock = state.reporters >= REPORTERS_TO_BLOCK && state.hidden >= LISTINGS_TO_BLOCK;
    const isBlocked = await pool.query('SELECT 1 FROM blocked_senders WHERE jid_digits = $1', [senderDigits]);
    if (shouldBlock && isBlocked.rows.length === 0) {
        await pool.query('INSERT INTO blocked_senders (jid_digits, reason) VALUES ($1, $2) ON CONFLICT (jid_digits) DO UPDATE SET blocked_at = NOW()', [senderDigits, `Signalements confirmés par ${state.reporters} comptes`]);
        await pool.query(`UPDATE cars c SET hidden_at = NOW() WHERE c.hidden_at IS NULL AND c.sender_jid <> 'MANUAL_ENTRY' AND (${SAME_SENDER})`, [senderDigits]);
        const member = await memberByDigits(senderDigits);
        if (member) {
            const open = await pool.query(`SELECT 1 FROM support_requests WHERE user_id = $1 AND kind = 'MEMBER_CHECK' AND status = 'OPEN'`, [member.id]);
            if (open.rows.length === 0) {
                await pool.query(`INSERT INTO support_requests (user_id, kind, context) VALUES ($1, 'MEMBER_CHECK', $2::jsonb)`, [member.id, JSON.stringify({ sender_digits: senderDigits, reporters: state.reporters })]);
            }
            await createNotification(member.id, 'MEMBER_CHECK', 'Vérification de votre compte', 'Plusieurs annonces associées à votre numéro ont été signalées. Notre équipe vous contactera directement pour vérifier la situation.', {}).catch(() => {});
        }
        return { blocked: true, member: member ? member.id : null };
    }
    if (!shouldBlock && isBlocked.rows.length > 0) {
        await pool.query('DELETE FROM blocked_senders WHERE jid_digits = $1', [senderDigits]);
        const stillHidden = `SELECT r.content_key FROM reports r WHERE r.sender_digits = $1 AND r.cancelled_at IS NULL GROUP BY r.content_key HAVING COUNT(DISTINCT r.reporter_user_id) >= ${REPORTS_TO_HIDE}`;
        await pool.query(`UPDATE cars c SET hidden_at = NULL WHERE c.hidden_at IS NOT NULL AND (${SAME_SENDER}) AND c.content_hash NOT IN (${stillHidden})`, [senderDigits]);
        return { blocked: false };
    }
    return null;
}

/** Apply (or lift) the hiding of every copy of a listing, then of its senders. */
async function applyListingRules(contentKey) {
    const r = await pool.query('SELECT COUNT(DISTINCT reporter_user_id)::int AS n FROM reports WHERE content_key = $1 AND cancelled_at IS NULL', [contentKey]);
    const reporters = r.rows[0].n;
    let hidden;
    if (reporters >= REPORTS_TO_HIDE) {
        const h = await pool.query('UPDATE cars SET hidden_at = NOW() WHERE content_hash = $1 AND hidden_at IS NULL RETURNING source_user_id, sender_jid', [contentKey]);
        hidden = true;
        for (const owner of new Set(h.rows.filter((x) => x.sender_jid === 'MANUAL_ENTRY').map((x) => x.source_user_id))) {
            await createNotification(owner, 'LISTING_HIDDEN', 'Annonce masquée', 'Plusieurs membres ont signalé une de vos annonces : elle est masquée pour tous. Contactez le support si vous pensez qu\'il s\'agit d\'une erreur.', {}).catch(() => {});
        }
    } else {
        // A blocked sender that no longer meets the rule without this listing is
        // unblocked first, so the copies of the listing can reappear.
        const reported = await pool.query('SELECT DISTINCT sender_digits FROM reports WHERE content_key = $1 AND sender_digits IS NOT NULL', [contentKey]);
        for (const s of reported.rows) await applySenderRules(s.sender_digits, { excludeKey: contentKey });
        await pool.query(
            `UPDATE cars c SET hidden_at = NULL WHERE c.content_hash = $1 AND c.hidden_at IS NOT NULL
             AND NOT EXISTS (SELECT 1 FROM blocked_senders b WHERE REGEXP_REPLACE(COALESCE(c.sender_jid, ''), '\\D', '', 'g') = b.jid_digits)`,
            [contentKey]
        );
        hidden = false;
    }
    const senders = await pool.query('SELECT DISTINCT sender_digits FROM reports WHERE content_key = $1 AND sender_digits IS NOT NULL', [contentKey]);
    let blocked = false;
    for (const s of senders.rows) {
        const result = await applySenderRules(s.sender_digits);
        if (result && result.blocked) blocked = true;
    }
    return { reporters, hidden, blocked };
}

/** POST /ads/:id/reports — one gesture, one mandatory reason. */
async function reportListing({ userId, car, reason }) {
    if (!REASONS.includes(reason)) return { status: 400, error: 'Motif de signalement invalide.' };
    if (car.source_user_id === userId && car.sender_jid === 'MANUAL_ENTRY') return { status: 403, error: 'Vous ne pouvez pas signaler votre propre annonce.' };
    if (!car.content_hash) return { status: 404, error: 'Annonce introuvable.' };
    const senderDigits = car.sender_jid === 'MANUAL_ENTRY' ? null : (digits(car.sender_jid) || digits(car.phone) || null);
    const r = await pool.query(
        `INSERT INTO reports (reporter_user_id, car_id, content_key, sender_digits, owner_user_id, reason)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (reporter_user_id, content_key) DO UPDATE SET reason = EXCLUDED.reason, cancelled_at = NULL, created_at = NOW(), car_id = EXCLUDED.car_id
         RETURNING id`,
        [userId, car.id, car.content_hash, senderDigits, car.source_user_id, reason]
    );
    const rules = await applyListingRules(car.content_hash);
    return { status: 201, body: { id: r.rows[0].id, reason, ...rules } };
}

/** Undo of a report within the 5 s window (or later from the history). */
async function cancelReport(reportId, userId) {
    const r = await pool.query('UPDATE reports SET cancelled_at = NOW() WHERE id = $1 AND reporter_user_id = $2 AND cancelled_at IS NULL RETURNING content_key', [reportId, userId]);
    if (!r.rows.length) return { status: 404, error: 'Signalement introuvable.' };
    const rules = await applyListingRules(r.rows[0].content_key);
    return { body: { success: true, ...rules } };
}

async function favoritesOf(userId, carIds) {
    if (!carIds.length) return new Set();
    const r = await pool.query('SELECT car_id FROM favorites WHERE user_id = $1 AND car_id = ANY($2::int[])', [userId, carIds]);
    return new Set(r.rows.map((x) => Number(x.car_id)));
}

module.exports = {
    REASONS, REPORTS_TO_HIDE, REPORTERS_TO_BLOCK, LISTINGS_TO_BLOCK,
    filterBlocked, reportListing, cancelReport, favoritesOf, digits,
};
