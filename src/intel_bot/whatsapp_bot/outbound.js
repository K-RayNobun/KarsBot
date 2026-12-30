/**
 * Outbound WhatsApp traffic: a table-backed queue with a "not before" date
 * and a dispatcher. Request handlers never call WhatsApp; broadcasting to
 * several groups spreads the sends over time (anti-ban pacing) and a failed
 * send is retried with backoff, then parked.
 */
const { pool, getReadyPool } = require('../../shared/database/main_db');
const adapter = require('./karnasAdapter');
const { recordActivity } = require('../services/activity');

const MAX_ATTEMPTS = 5;
const BASE_BACKOFF_MS = 15000;
/** Spacing between two group posts of one broadcast: 60s + 0..45s. */
function pacingDelay(index) {
    return index * (60000 + Math.floor(Math.random() * 45000));
}

/**
 * Queue one message. `delayMs` shifts the send into the future.
 * @returns {Promise<number>} queue row id
 */
async function enqueueOutbound({ userId, sessionJid, jid, text, mediaPath = null, delayMs = 0 }) {
    await getReadyPool();
    if (!sessionJid || !jid || !text) throw new Error('enqueueOutbound requires sessionJid, jid and text');
    const res = await pool.query(
        `INSERT INTO outbound_queue (user_id, session_jid, jid, text, media_path, not_before)
         VALUES ($1, $2, $3, $4, $5, NOW() + ($6 * INTERVAL '1 millisecond'))
         RETURNING id`,
        [userId || null, sessionJid, jid, text, mediaPath, Math.max(0, delayMs | 0)]
    );
    return res.rows[0].id;
}

/**
 * Queue the same text to several groups, paced. Resolves once every row is
 * queued: the dispatcher sends them over the next minutes.
 */
async function enqueueBroadcast({ userId, sessionJid, targets, text }) {
    if (!Array.isArray(targets) || targets.length === 0) return [];
    const ids = [];
    for (let i = 0; i < targets.length; i += 1) {
        ids.push(await enqueueOutbound({ userId, sessionJid, jid: targets[i], text, delayMs: pacingDelay(i) }));
    }
    return ids;
}

async function notifyOwner(userId, sessionJid, text) {
    if (!sessionJid) return null;
    try {
        return await enqueueOutbound({ userId, sessionJid, jid: sessionJid, text });
    } catch (err) {
        console.error(`[outbound] notify failed for user ${userId}: ${err.message}`);
        return null;
    }
}

/** Send what is due. Exported so tests can drive it without the interval. */
async function dispatchDue(limit = 10) {
    const client = await pool.connect();
    const results = [];
    try {
        await client.query('BEGIN');
        const due = await client.query(
            `SELECT * FROM outbound_queue
             WHERE status = 'pending' AND not_before <= NOW()
             ORDER BY not_before ASC
             LIMIT $1 FOR UPDATE SKIP LOCKED`,
            [limit]
        );
        for (const row of due.rows) {
            try {
                await adapter.sendMessage(row.session_jid, row.jid, row.text);
                await client.query(
                    `UPDATE outbound_queue SET status = 'sent', attempts = attempts + 1, updated_at = NOW(), last_error = NULL WHERE id = $1`,
                    [row.id]
                );
                results.push({ id: row.id, status: 'sent' });
            } catch (err) {
                const attempts = (row.attempts || 0) + 1;
                const giveUp = attempts >= MAX_ATTEMPTS;
                await client.query(
                    `UPDATE outbound_queue
                     SET status = $2, attempts = $3, last_error = $4, updated_at = NOW(),
                         not_before = NOW() + ($5 * INTERVAL '1 millisecond')
                     WHERE id = $1`,
                    [row.id, giveUp ? 'failed' : 'pending', attempts, String(err.message).slice(0, 500), BASE_BACKOFF_MS * Math.pow(2, attempts - 1)]
                );
                results.push({ id: row.id, status: giveUp ? 'failed' : 'retrying', error: err.message });
            }
        }
        await client.query('COMMIT');
        await recordDelivered(due.rows, results);
    } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw err;
    } finally {
        client.release();
    }
    return results;
}

/** "Message livré dans 4/5 groupes": one personal event per member per pass. */
async function recordDelivered(rows, results) {
    const byUser = new Map();
    for (const r of results) {
        const row = rows.find((x) => x.id === r.id);
        if (!row?.user_id) continue;
        const acc = byUser.get(row.user_id) || { sent: 0, total: 0 };
        acc.total += 1;
        if (r.status === 'sent') acc.sent += 1;
        byUser.set(row.user_id, acc);
    }
    for (const [userId, acc] of byUser) {
        if (!acc.sent) continue;
        try {
            const user = (await pool.query('SELECT id, full_name, identifier, activity_visible FROM users WHERE id = $1', [userId])).rows[0];
            await recordActivity({ type: 'BROADCAST_DELIVERED', user, scope: 'personal', payload: { delivered: acc.sent, total: acc.total }, emit: false });
        } catch (_) {}
    }
}

function startOutboundDispatcher(intervalMs = 5000) {
    let running = false;
    const timer = setInterval(async () => {
        if (running) return;
        running = true;
        try {
            await dispatchDue();
        } catch (err) {
            console.error(`[outbound] dispatcher: ${err.message}`);
        } finally {
            running = false;
        }
    }, intervalMs);
    timer.unref?.();
    console.log('📤 [outbound] dispatcher started');
    return timer;
}

module.exports = { enqueueOutbound, enqueueBroadcast, notifyOwner, dispatchDue, startOutboundDispatcher, pacingDelay, MAX_ATTEMPTS };
