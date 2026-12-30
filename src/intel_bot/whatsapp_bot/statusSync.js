/**
 * Mirrors the adapter's session state into users.* and keeps each linked
 * account's group list fresh. The API reads the database; the live state is
 * fetched from the adapter only on the linking screen.
 */
const { pool, getReadyPool } = require('../../shared/database/main_db');
const adapter = require('./karnasAdapter');

const GROUP_SYNC_INTERVAL_MS = 6 * 60 * 60 * 1000;
const lastGroupSync = new Map();

function mapStatus(adapterStatus) {
    switch (adapterStatus) {
        case 'CONNECTED': return 'CONNECTED';
        case 'QR_CODE': return 'WAITING_FOR_SCAN';
        case 'NOT_FOUND': return 'NOT_LINKED';
        default: return 'RECONNECTING';
    }
}

/** Upsert the groups of a linked account and attach them to its owner. */
async function syncGroups(userId, sessionJid) {
    const groups = await adapter.sessionGroups(sessionJid);
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        for (const g of groups) {
            await client.query(
                `INSERT INTO whatsapp_groups (id, subject, participants_count, last_updated)
                 VALUES ($1, $2, $3, CURRENT_TIMESTAMP)
                 ON CONFLICT (id) DO UPDATE SET subject = EXCLUDED.subject,
                    participants_count = EXCLUDED.participants_count, last_updated = CURRENT_TIMESTAMP`,
                [g.id, g.subject || g.id, g.participantsCount || 0]
            );
            await client.query(
                `INSERT INTO user_groups (user_id, group_id, session_jid, last_seen_at)
                 VALUES ($1, $2, $3, CURRENT_TIMESTAMP)
                 ON CONFLICT (user_id, group_id) DO UPDATE SET session_jid = EXCLUDED.session_jid, last_seen_at = CURRENT_TIMESTAMP`,
                [userId, g.id, sessionJid]
            );
        }
        await client.query('COMMIT');
        return groups.length;
    } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw err;
    } finally {
        client.release();
    }
}

async function syncUser(userId, sessionJid, { forceGroups = false } = {}) {
    let status;
    try {
        status = await adapter.sessionStatus(sessionJid);
    } catch (err) {
        console.warn(`[status] adapter unreachable for ${sessionJid}: ${err.message}`);
        return null;
    }
    const mapped = mapStatus(status.status);
    const connected = mapped === 'CONNECTED';
    const wasLinked = (await pool.query('SELECT wa_linked_at FROM users WHERE id = $1', [userId]).catch(() => ({ rows: [] }))).rows[0]?.wa_linked_at;
    await pool.query(
        `UPDATE users SET wa_status = $2, wa_last_seen = $3,
            wa_linked_at = CASE WHEN $4 THEN COALESCE(wa_linked_at, NOW()) ELSE wa_linked_at END,
            wa_pairing_code = CASE WHEN $4 THEN NULL ELSE wa_pairing_code END,
            wa_pairing_expires_ms = CASE WHEN $4 THEN NULL ELSE wa_pairing_expires_ms END,
            wa_qr = CASE WHEN $4 THEN NULL ELSE wa_qr END
         WHERE id = $1`,
        [userId, mapped, status.lastSeen || (connected ? new Date() : null), connected]
    );
    if (connected && !wasLinked) {
        // The first successful pairing is the moment the member joins the hub.
        const user = (await pool.query('SELECT id, full_name, identifier, activity_visible FROM users WHERE id = $1', [userId]).catch(() => ({ rows: [] }))).rows[0];
        if (user) {
            const groups = (await pool.query('SELECT COUNT(*)::int AS c FROM user_groups WHERE user_id = $1', [userId]).catch(() => ({ rows: [{ c: 0 }] }))).rows[0].c;
            require('../services/activity').recordActivity({ type: 'WHATSAPP_LINKED', user, scope: 'collective', payload: { groups }, emit: false }).catch(() => {});
        }
    }
    if (connected && (forceGroups || Date.now() - (lastGroupSync.get(userId) || 0) > GROUP_SYNC_INTERVAL_MS)) {
        try {
            await syncGroups(userId, sessionJid);
            lastGroupSync.set(userId, Date.now());
        } catch (err) {
            console.warn(`[status] group sync failed for ${sessionJid}: ${err.message}`);
        }
    }
    return mapped;
}

/** One pass over every linked account. */
async function syncAll() {
    await getReadyPool();
    const res = await pool.query(`SELECT id, wa_jid FROM users WHERE wa_jid IS NOT NULL`);
    for (const user of res.rows) {
        await syncUser(user.id, user.wa_jid).catch((err) => console.error(`[status] ${user.wa_jid}: ${err.message}`));
    }
    return res.rows.length;
}

function startStatusSync(intervalMs = 20000) {
    const timer = setInterval(() => {
        syncAll().catch((err) => console.error(`[status] sync: ${err.message}`));
    }, intervalMs);
    timer.unref?.();
    console.log('🛰️ [status] adapter status sync started');
    return timer;
}

module.exports = { syncAll, syncUser, syncGroups, mapStatus, startStatusSync };
