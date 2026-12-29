/**
 * Kars bridge process (`npm run kars:bridge`).
 *
 *   Karnas adapter --(wa:kars:inbound)--> ingest --> raw_messages
 *   raw_messages --(AI extraction)-------> cars + alerts + platform proposals
 *   outbound_queue --(dispatcher)-------> adapter /send-message
 *   adapter /sessions/status ------------> users.wa_status, user groups
 *
 * No WhatsApp socket lives here: the adapter owns the connections.
 */
require('dotenv').config();

const path = require('path');
const { initDatabase, getReadyPool, saveRawMessages, countUnprocessedMessages } = require('../../shared/database/main_db');
const { StreamConsumer } = require('../../shared/redis/streams');
const { optimizeImage } = require('../../shared/utils/image');
const { runAIFlow } = require('../services/aiFlow');
const { handleOwnerCommand } = require('./commands');
const { startOutboundDispatcher } = require('./outbound');
const { startStatusSync, syncAll } = require('./statusSync');

const KARS_STREAM = process.env.WA_KARS_STREAM || 'wa:kars:inbound';
const KARS_GROUP = process.env.WA_KARS_GROUP || 'kars_group';
const KARS_DLQ = process.env.WA_KARS_DLQ_STREAM || 'wa:kars:dlq';
const AI_TRIGGER_THRESHOLD = parseInt(process.env.AI_TRIGGER_THRESHOLD || '10', 10);
const AI_SWEEP_INTERVAL_MS = parseInt(process.env.AI_SWEEP_INTERVAL_MS || '60000', 10);

const log = (...args) => console.log(new Date().toISOString(), ...args);

// A per-process flag: the extraction runs one batch at a time.
let aiTimer = null;
async function triggerAI(reason) {
    if (aiTimer) return;
    aiTimer = setTimeout(async () => {
        aiTimer = null;
        try {
            const pending = await countUnprocessedMessages();
            if (pending === 0) return;
            const result = await runAIFlow();
            if (result.processed || result.droppedDuplicates) {
                log(`🧠 [ai] ${reason}: ${JSON.stringify(result)}`);
            }
            if (result.processed > 0) triggerAI('drain'); // more entries may be waiting
        } catch (err) {
            console.error(`❌ [ai] ${err.message}`);
        }
    }, 1500);
    aiTimer.unref?.();
}

function toEpochSeconds(value) {
    if (!value) return Math.floor(Date.now() / 1000);
    const ms = Date.parse(value);
    return Number.isNaN(ms) ? Math.floor(Date.now() / 1000) : Math.floor(ms / 1000);
}

async function storeMedia(payload, user) {
    const paths = (payload.mediaPaths || []).filter(Boolean);
    const mediaIds = [];
    for (const filePath of paths) {
        try {
            const isImage = (payload.mediaType || path.extname(filePath)) && /\.(jpe?g|png|webp|gif)$/i.test(filePath);
            const storedPath = isImage ? await optimizeImage(filePath) : filePath;
            const res = await (await getReadyPool()).query(
                `INSERT INTO media_assets (file_path, file_type, sender, group_id, timestamp, whatsapp_msg_id, user_id, session_jid)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
                [storedPath, payload.mediaType || 'file', payload.senderJid, payload.group || null,
                 toEpochSeconds(payload.timestamp), payload.whatsappMsgId, user.id, payload.sessionJid]
            );
            mediaIds.push(res.rows[0].id);
        } catch (err) {
            console.error(`📂 [media] ${err.message}`);
        }
    }
    return mediaIds;
}

async function ingest(payload, meta) {
    if (!payload || payload.source !== 'kars_bridge' || !payload.sessionJid) {
        throw new Error(`unexpected payload on ${KARS_STREAM} (${meta.entryId})`);
    }
    const pool = await getReadyPool();
    const res = await pool.query(
        `SELECT id, wa_jid, tier, share_consent FROM users WHERE wa_jid = $1`,
        [payload.sessionJid]
    );
    const user = res.rows[0];
    if (!user) {
        // The adapter holds a session for an account Kars no longer knows.
        console.warn(`⚠️ [bridge] message for unknown session ${payload.sessionJid}: dropped`);
        return;
    }

    const timestamp = toEpochSeconds(payload.timestamp);
    const time = new Date(timestamp * 1000).toISOString();
    const mediaIds = await storeMedia(payload, user);

    // Owner commands: only a message the linked account sent to itself.
    if (payload.fromMe && payload.isPrivate && payload.text) {
        try {
            if (await handleOwnerCommand(user, payload.text)) return;
        } catch (err) {
            console.error(`❌ [command] ${err.message}`);
        }
    }

    if (!payload.text) return; // media without caption: kept as an asset only

    const saved = await saveRawMessages([{
        whatsapp_msg_id: payload.whatsappMsgId || payload.id,
        sender: payload.senderJid,
        time,
        timestamp,
        group: payload.group,
        text: payload.text,
        media_ids: mediaIds,
        source_user_id: user.id,
        session_jid: payload.sessionJid,
        is_private: Boolean(payload.isPrivate),
        push_name: payload.pushName,
    }]);
    if (saved > 0 && payload.group) {
        await pool.query(
            `INSERT INTO user_groups (user_id, group_id, session_jid) VALUES ($1, $2, $3)
             ON CONFLICT (user_id, group_id) DO UPDATE SET last_seen_at = CURRENT_TIMESTAMP`,
            [user.id, payload.group, payload.sessionJid]
        ).catch(() => {});
    }
    if (saved > 0 && (await countUnprocessedMessages(user.id)) >= AI_TRIGGER_THRESHOLD) triggerAI('threshold');
}

async function main() {
    await initDatabase();
    const adapter = require('./karnasAdapter');
    try {
        await adapter.health();
        log(`🔗 [bridge] Karnas adapter reachable at ${adapter.ADAPTER_URL}`);
    } catch (err) {
        log(`⚠️ [bridge] Karnas adapter not reachable at ${adapter.ADAPTER_URL} (${err.message}); ingesting what the stream holds.`);
    }

    const consumer = await new StreamConsumer({ stream: KARS_STREAM, group: KARS_GROUP, dlqStream: KARS_DLQ }).init();
    consumer.start(ingest).catch((err) => {
        console.error(`💥 [bridge] consumer crashed, exiting so the supervisor restarts it: ${err.message}`);
        process.exit(1);
    });
    log(`📥 [bridge] consuming ${KARS_STREAM} as group ${KARS_GROUP}`);

    startOutboundDispatcher();
    startStatusSync();
    const sweep = setInterval(() => {
        countUnprocessedMessages().then((n) => { if (n > 0) triggerAI('sweep'); }).catch(() => {});
    }, AI_SWEEP_INTERVAL_MS);
    sweep.unref?.();

    let stopping = false;
    const shutdown = async (signal) => {
        if (stopping) return;
        stopping = true;
        log(`🛑 ${signal} received, shutting down...`);
        clearInterval(sweep);
        try { await consumer.stop(); } catch (_) {}
        process.exit(0);
    };
    process.on('SIGINT', () => shutdown('SIGINT'));
    process.on('SIGTERM', () => shutdown('SIGTERM'));
    syncAll().catch((err) => console.error(`[bridge] initial status sync: ${err.message}`));
    log('✅ [bridge] ready');
}

if (require.main === module) {
    main().catch((err) => {
        console.error(`💥 [bridge] fatal: ${err.stack || err.message}`);
        process.exit(1);
    });
}

module.exports = { ingest, storeMedia, toEpochSeconds };
