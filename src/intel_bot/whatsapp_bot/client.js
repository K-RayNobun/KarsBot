const {
    default: makeWASocket,
    DisconnectReason,
    fetchLatestBaileysVersion,
    downloadMediaMessage
} = require('@whiskeysockets/baileys');
const pino = require('pino');
const qrcode = require('qrcode-terminal');
const fs = require('fs');
const path = require('path');
const axios = require('axios');
const axiosRetry = require('axios-retry').default || require('axios-retry');
const { CircuitBreaker } = require('opossum');
const Redis = require('ioredis');
require('dotenv').config();

const {
    registry,
    SessionEntry,
    getSocket,
    getActiveSocket,
    registerSession,
    unregisterSession,
    getAllSessions
} = require('./sessionRegistry');

const { connectionStream } = require('../../services/connectionStream');
const notificationService = require('../../services/notificationService');

const redisHost = process.env.REDIS_HOST || 'localhost';
const redisPort = parseInt(process.env.REDIS_PORT) || 6379;
const redisDbBot = parseInt(process.env.REDIS_DB_BOT || '0');
const redis = new Redis({
    host: redisHost,
    port: redisPort,
    db: redisDbBot,
    lazyConnect: true,
    maxRetriesPerRequest: 3,
    retryStrategy(times) {
        if (times > 5) {
            console.error('🔴 [Redis] Max retries reached. Redis is unavailable. Running in degraded mode (no mutex/cache).');
            return null;
        }
        return Math.min(times * 500, 3000);
    },
    reconnectOnError(err) {
        return err.message.includes('READONLY');
    }
});

redis.on('error', (err) => {
    if (err.message.includes('ECONNREFUSED')) return;
    console.error('🔴 [Redis] CRITICAL ERROR:', err.message);
    if (err.code) console.error('🔴 [Redis] Error Code:', err.code);
});

const lockKeyPrefix = 'lock:intel_bot:session:';

const BACKEND_URL = process.env.INTEL_BACKEND_URL || 'http://localhost:3000';
const API_KEY = process.env.INTEL_API_KEY;

const apiClient = axios.create({
    baseURL: `${BACKEND_URL}/api/intel`,
    headers: {
        'x-api-key': API_KEY,
        'Content-Type': 'application/json'
    },
    timeout: 30000
});

axiosRetry(apiClient, {
    retries: 3,
    retryDelay: (retryCount) => Math.pow(2, retryCount) * 1000,
    retryCondition: (error) => !error.response || (error.response.status >= 500 && error.response.status < 600),
    shouldResetTimeout: true
});

const apiBreaker = new CircuitBreaker(async (config) => {
    const response = await apiClient({ method: config.method, url: config.url, data: config.data });
    return response;
}, {
    timeout: 30000,
    errorThresholdPercentage: 50,
    resetTimeout: 60000,
    onHalfOpen: () => console.log('🔌 [Circuit Breaker] Half-open: Testing API connectivity...'),
    onOpen: () => console.log('🔌 [Circuit Breaker] OPEN: Circuit is tripped. API calls will be blocked.'),
    onClose: () => console.log('🔌 [Circuit Breaker] CLOSED: Circuit is back to normal.')
});

apiBreaker.fallback(() => {
    console.log('🔌 [Circuit Breaker] Fallback: API calls are currently blocked.');
    return { data: { success: false, error: 'Service temporarily unavailable' } };
});

apiBreaker.on('open', () => console.log('🔌 [Circuit Breaker] Circuit opened due to failures.'));
apiBreaker.on('close', () => console.log('🔌 [Circuit Breaker] Circuit closed. API calls resumed.'));

const logger = pino({ level: 'silent' });

const BUFFER_SAVE_SIZE = 20;
const FLUSH_INTERVAL_MS = 30 * 1000;
const MAX_BUFFER_SIZE = 500;

const mediaDir = path.join(__dirname, '../../../../data/media');
if (!fs.existsSync(mediaDir)) {
    fs.mkdirSync(mediaDir, { recursive: true });
}

async function mutexCleanup(userJid) {
    try {
        await redis.del(`${lockKeyPrefix}${userJid}`);
    } catch (e) {}
}

function stopHeartbeat(entry) {
    if (entry.heartbeatInterval) {
        clearInterval(entry.heartbeatInterval);
        entry.heartbeatInterval = null;
    }
}

function scheduleReconnect(entry, delayMs, isOffline = false) {
    if (entry.reconnectPending) {
        console.log(`🔄 [Reconnect] Already scheduled for ${entry.userJid}. Skipping duplicate trigger.`);
        return;
    }
    entry.reconnectPending = true;
    entry.isInternalReconnect = true;

    const effectiveDelay = isOffline && connectionStream.isOnline === false
        ? connectionStream.getBackoffDelay(entry.connectionAttempts, true)
        : delayMs;

    const jitter = Math.random() * 2000 - 1000;
    const jitteredDelay = Math.max(1000, effectiveDelay + jitter);

    console.log(`🔄 [Reconnect] Scheduled in ${(jitteredDelay/1000).toFixed(1)}s for ${entry.userJid} (with jitter: ${jitter > 0 ? '+' : ''}${jitter.toFixed(0)}ms)`);

    setTimeout(() => {
        entry.reconnectPending = false;
        createSession(entry.userJid);
    }, jitteredDelay);
}

async function flushBufferToBackend(entry) {
    if (!entry || entry.messageBuffer.length === 0) return;
    const currentChunk = [...entry.messageBuffer];
    entry.messageBuffer = [];

    try {
        console.log(`[LIFECYCLE] 📤 Step 2: Bot flushing ${currentChunk.length} messages to Backend...`);
        const response = await apiBreaker.fire({
            method: 'post',
            url: '/messages',
            data: { messages: currentChunk }
        });
        console.log(`[LIFECYCLE] ✅ Step 3: Backend confirmed ingestion. Total unprocessed in DB: ${response.data.totalUnprocessed}`);

        if (response.data.totalUnprocessed >= 10) {
            console.log("🔵 [BOT] 🧠 Trigger du process AI en background...");
            apiClient.post('/process').catch(e => console.error("🔵 [BOT] ❌ Echec trigger AI:", e.message));
        }
    } catch (error) {
        console.error('❌ Erreur lors de l\'envoi au backend:', error.message);
        const combined = [...currentChunk, ...entry.messageBuffer];
        if (combined.length > MAX_BUFFER_SIZE) {
            const dropped = combined.length - MAX_BUFFER_SIZE;
            console.warn(`⚠️ [Buffer] OOM Protection: Dropping ${dropped} oldest messages. Buffer capped at ${MAX_BUFFER_SIZE}.`);
            entry.messageBuffer = combined.slice(dropped);
        } else {
            entry.messageBuffer = combined;
        }
    }
}

// === COMMAND SERVER — initialized ONCE at startup ===
function initCommandServer() {
    const express = require('express');
    const botApp = express();
    botApp.use(express.json());

    botApp.post('/send-message', async (req, res) => {
        const { jid, text, userJid } = req.body;
        
        let targetSock = null;
        if (userJid) {
            targetSock = getSocket(userJid);
        } else {
            targetSock = getActiveSocket();
        }
        
        if (!targetSock) {
            return res.status(404).json({ error: 'No active session found. Use POST /sessions/connect first.' });
        }
        if (!jid || !text) return res.status(400).json({ error: 'Missing jid or text' });

        try {
            await targetSock.sendMessage(jid, { text });
            console.log(`📤 [Command] Message sent to ${jid} via ${userJid || 'default session'}`);
            res.json({ success: true });
        } catch (err) {
            console.error(`❌ [Command] Send failed:`, err.message);
            res.status(500).json({ error: err.message });
        }
    });

    botApp.post('/reboot', async (req, res) => {
        const { userJid } = req.body;
        console.log(`🔄 [Remote Command] Rebooting bot for ${userJid || 'default'} by request...`);
        res.json({ success: true });

        if (userJid) {
            const entry = registry.get(userJid);
            if (entry) {
                stopHeartbeat(entry);
                await mutexCleanup(userJid);
                if (entry.sock) entry.sock.logout().catch(() => {});
                unregisterSession(userJid);
                setTimeout(() => createSession(userJid), 1000);
            }
        } else if (getActiveSocket()) {
            const all = getAllSessions();
            for (const s of all) {
                const entry = registry.get(s.userJid);
                if (entry) {
                    stopHeartbeat(entry);
                    if (entry.sock) entry.sock.logout().catch(() => {});
                    unregisterSession(entry.userJid);
                }
            }
            setTimeout(() => {
                const entries = getAllSessions();
                entries.forEach(s => createSession(s.userJid));
            }, 1000);
        }
    });

    botApp.post('/logout', async (req, res) => {
        const { userJid } = req.body;
        console.log(`👋 [Remote Command] Logging out ${userJid || 'default'} by request...`);
        
        try {
            if (userJid) {
                const entry = registry.get(userJid);
                if (entry) {
                    stopHeartbeat(entry);
                    await mutexCleanup(userJid);
                    if (entry.sock) await entry.sock.logout();
                    unregisterSession(userJid);
                }
            } else if (getActiveSocket()) {
                const all = getAllSessions();
                for (const s of all) {
                    const entry = registry.get(s.userJid);
                    if (entry) {
                        stopHeartbeat(entry);
                        await mutexCleanup(entry.userJid);
                        if (entry.sock) await entry.sock.logout();
                        unregisterSession(entry.userJid);
                    }
                }
            }
            res.json({ success: true });
        } catch (err) {
            console.error(`❌ [Command] Logout failed:`, err.message);
            res.status(500).json({ error: err.message });
        }
    });

    botApp.post('/sessions/connect', async (req, res) => {
        const { userJid, phoneNumber } = req.body;
        
        if (!userJid) {
            return res.status(400).json({ error: 'Missing userJid' });
        }

        try {
            const existing = registry.get(userJid);
            if (existing && existing.sock && existing.sock.ws && existing.sock.ws.readyState === 1) {
                return res.status(409).json({ error: 'Session already active', status: 'CONNECTED' });
            }

            await createSession(userJid, phoneNumber);
            res.json({ success: true, userJid, status: 'CONNECTING' });
        } catch (err) {
            console.error(`❌ [Session] Connect failed for ${userJid}:`, err.message);
            res.status(500).json({ error: err.message });
        }
    });

    botApp.post('/sessions/disconnect', async (req, res) => {
        const { userJid } = req.body;
        
        if (!userJid) {
            return res.status(400).json({ error: 'Missing userJid' });
        }

        try {
            await destroySession(userJid);
            res.json({ success: true, userJid });
        } catch (err) {
            console.error(`❌ [Session] Disconnect failed for ${userJid}:`, err.message);
            res.status(500).json({ error: err.message });
        }
    });

    botApp.get('/sessions', async (req, res) => {
        try {
            const sessions = getAllSessions();
            res.json({ sessions, count: sessions.length });
        } catch (err) {
            res.status(500).json({ error: err.message });
        }
    });

    const BOT_CMD_PORT = process.env.BOT_CMD_PORT || 3001;
    botApp.listen(BOT_CMD_PORT, '0.0.0.0', () => {
        console.log(`📡 Bot Internal Command Server listening on port ${BOT_CMD_PORT}`);

        const botUrl = process.env.BOT_PUBLIC_URL || `http://localhost:${BOT_CMD_PORT}`;
        apiClient.post('/register-bot', { url: botUrl })
            .then(() => console.log(`🔗 Bot command URL (${botUrl}) registered with backend.`))
            .catch(e => console.warn(`⚠️ Could not register bot URL: ${e.message}`));
    });
}

// === BOT SOCKET FACTORY — per userJid ===
async function createSession(userJid, phoneNumber) {
    const entry = new SessionEntry(userJid);

    const lockKey = `${lockKeyPrefix}${userJid}`;
    try {
        const isLocked = await redis.get(lockKey);
        if (isLocked) {
            throw new Error(`Session for ${userJid} is already initializing.`);
        }
    } catch (err) {
        console.warn(`⚠️ [MUTEX WARNING] Redis unavailable for ${userJid}:`, err.message);
    }

    try {
        await redis.set(lockKey, 'active', 'EX', 30);
    } catch (err) {
        console.warn(`⚠️ [MUTEX WARNING] Could not set lock for ${userJid}:`, err.message);
    }

    entry.reconnectPending = false;
    entry.isInternalReconnect = false;

    const { usePostgresAuthState } = require('../../shared/auth/baileys_auth');
    const { state, saveCreds } = await usePostgresAuthState(userJid);
    const { version } = await fetchLatestBaileysVersion();

    const chromeVersion = '124.0.0.0';
    console.log(`🔌 [${userJid}] WhatsApp v${version.join('.')} (PostgreSQL Session) | Browser: Chrome ${chromeVersion}`);

    entry.sock = makeWASocket({
        version,
        auth: state,
        logger,
        browser: ['Windows', 'Chrome', chromeVersion],
        markOnlineOnConnect: false,
        keepAliveIntervalMs: 20000,
        defaultQueryTimeoutMs: 60000
    });

    entry.sock.ev.on('creds.update', saveCreds);

    if (!entry.sock.authState.creds.registered) {
        const phone = phoneNumber || process.env.WHATSAPP_PHONE_NUMBER;
        if (phone) {
            const cleanPhone = phone.replace(/[^0-9]/g, '');
            console.log(`📲 [${userJid}] [Pairing] Requesting pairing code for phone number: +${cleanPhone}...`);
            setTimeout(async () => {
                try {
                    const code = await entry.sock.requestPairingCode(cleanPhone);
                    console.log(`\n====================================`);
                    console.log(`✅ WHATSAPP PAIRING CODE for ${userJid}: ${code}`);
                    console.log(`====================================\n`);
                    apiClient.post('/qr', { qr: `PAIRING_CODE:${code}`, userJid }).catch(() => {});
                } catch (err) {
                    console.error(`❌ [${userJid}] Failed to request pairing code:`, err.message);
                }
            }, 3000);
        }
    }

    const startHeartbeat = () => {
        stopHeartbeat(entry);
        entry.heartbeatInterval = setInterval(async () => {
            const isSocketAlive = entry.sock && entry.sock.ws && entry.sock.ws.readyState === 1;
            if (isSocketAlive) {
                entry.lastSeen = new Date();
                entry.connectionStatus = 'CONNECTED';
                apiClient.post('/status', { status: 'CONNECTED', lastSeen: entry.lastSeen, userJid }).catch(() => {});
                try { await redis.set(lockKey, 'active', 'EX', 30); } catch (e) {}
            } else {
                console.error(`❤️‍🩹 [${userJid}] [Heartbeat] WebSocket state is not OPEN. Forcing reconnect...`);
                stopHeartbeat(entry);
                if (entry.sock) {
                    try { entry.sock.end(); } catch (err) {}
                }
                const isOffline = connectionStream.isOnline === false;
                if (isOffline) {
                    entry.connectionAttempts = (entry.connectionAttempts || 0) + 1;
                }
                scheduleReconnect(entry, 5000, isOffline);
            }
        }, registry.heartbeatIntervalMs);
    };

    entry.sock.ev.on('connection.update', async (update) => {
        const { connection, lastDisconnect, qr } = update;

        if (qr && !phoneNumber && !process.env.WHATSAPP_PHONE_NUMBER) {
            console.log(`🔲 [${userJid}] KARSBOT INTEL - Scanner ce QR Code :`);
            qrcode.generate(qr, { small: true });
            apiClient.post('/qr', { qr, userJid }).catch(err => console.error("❌ Echec envoi QR au backend:", err.message));
            apiClient.post('/status', { status: 'WAITING_FOR_SCAN', userJid }).catch(() => {});
        }

        if (connection === 'close') {
            stopHeartbeat(entry);
            await mutexCleanup(userJid);
            const error = lastDisconnect?.error;
            const statusCode = error?.output?.statusCode || error?.statusCode;

            console.log(`📡 [${userJid}] Connexion interrompue. Code: ${statusCode}`);

            const shouldReconnect = statusCode !== DisconnectReason.loggedOut;

            if (shouldReconnect) {
                entry.connectionAttempts++;
                const isOffline = connectionStream.isOnline === false;
                const baseDelay = statusCode === DisconnectReason.restartRequired ? 0 : 2000;
                let backoffDelay = baseDelay * Math.pow(2, entry.connectionAttempts - 1);
                const progressiveMaxDelay = entry.connectionAttempts > 10 ? 1800000 : 300000;
                backoffDelay = Math.min(backoffDelay, progressiveMaxDelay);

                console.log(`⏳ [${userJid}] [Attempt ${entry.connectionAttempts}] Reconnexion dans ${(backoffDelay/1000).toFixed(1)}s... (Network: ${isOffline ? 'OFFLINE' : 'ONLINE'})`);
                scheduleReconnect(entry, backoffDelay, isOffline);
                entry.connectionStatus = 'RECONNECTING';
                apiClient.post('/status', { status: 'RECONNECTING', userJid }).catch(() => {});
                if (isOffline) {
                    notificationService.notifyConnectionIssue(userJid, 'Réseau indisponible').catch(() => {});
                }
            } else {
                console.log(`❌ [${userJid}] Session invalidée (Logged Out). Re-scan nécessaire.`);
                entry.connectionStatus = 'DISCONNECTED';
                apiClient.post('/status', { status: 'DISCONNECTED', userJid }).catch(() => {});
                apiClient.post('/qr', { qr: null, userJid }).catch(() => {});

                notificationService.notifyUserAboutLoggedOutState(userJid).catch(() => {});

                const { pool } = require('../../shared/database/main_db');
                await pool.query('DELETE FROM authentication WHERE id = $1', [userJid]);
                console.log(`🔄 [${userJid}] Redémarrage du bot pour générer un nouveau QR Code...`);
                scheduleReconnect(entry, 2000);
            }
        }
        else if (connection === 'open') {
            console.log(`✅ [${userJid}] Karsbot Intel est connecté !`);
            entry.connectionAttempts = 0;
            entry.connectionStatus = 'CONNECTED';
            apiClient.post('/qr', { qr: null, userJid }).catch(e => console.error(e));
            apiClient.post('/status', { status: 'CONNECTED', lastSeen: new Date(), userJid }).catch(() => {});

            connectionStream.registerSessionSocket(userJid, entry.sock);

            if (entry.isInternalReconnect) {
                notificationService.notifyUserReconnected(userJid).catch(() => {});
            }

            startHeartbeat();

            setTimeout(async () => {
                try {
                    const groups = await entry.sock.groupFetchAllParticipating();
                    const groupsArray = Object.values(groups).map(g => ({
                        id: g.id,
                        subject: g.subject,
                        participantsCount: g.participants ? g.participants.length : 0
                    }));
                    apiClient.post('/groups', { groups: groupsArray, userJid }).catch(e => {});
                } catch(e) {}
            }, 5000);
        }
    });

    entry.sock.ev.on('messages.upsert', async ({ messages, type }) => {
        if (type !== 'notify' && type !== 'append') return;
        entry.lastSeen = new Date();

        for (const msg of messages) {
            if (msg.key.fromMe) continue;

            const remoteJid = msg.key.remoteJid;
            const sender = msg.participant || remoteJid;
            const timestamp = msg.messageTimestamp;

            let text = msg.message?.conversation
                    || msg.message?.extendedTextMessage?.text
                    || msg.message?.imageMessage?.caption
                    || msg.message?.videoMessage?.caption;

            const isImage = !!msg.message?.imageMessage;
            const isAudio = !!msg.message?.audioMessage;

            const isPrivate = remoteJid.endsWith('@s.whatsapp.net');
            if (isPrivate && text) {
                try {
                    const { handlePrivateCommand } = require('./commands');
                    const handled = await handlePrivateCommand(entry.sock, msg, text, sender);
                    if (handled) {
                        continue;
                    }
                } catch (cmdErr) {
                    console.error(`❌ [${userJid}] Error parsing private bot command:`, cmdErr.message);
                }
            }

            let attachedMediaIds = [];

            if (isImage || isAudio) {
                try {
                    const downloadWithTimeout = Promise.race([
                        downloadMediaMessage(msg, 'buffer', {}, { logger, readeableStream: false }),
                        new Promise((_, reject) => setTimeout(() => reject(new Error('TIMEOUT_STANDARD')), 60000))
                    ]);

                    const buffer = await downloadWithTimeout;
                    if (buffer) {
                        const ext = isImage ? 'jpg' : 'ogg';
                        const fileType = isImage ? 'image' : 'audio';
                        const fileName = `${fileType}_${Date.now()}_${Math.floor(Math.random() * 1000)}.${ext}`;
                        const filePath = path.join(mediaDir, fileName);

                        fs.writeFileSync(filePath, buffer);

                        const mediaResponse = await apiBreaker.fire({
                            method: 'post',
                            url: '/media',
                            data: {
                                filePath,
                                fileType,
                                sender,
                                groupId: remoteJid,
                                timestamp,
                                whatsapp_msg_id: msg.key.id,
                                userJid
                            }
                        });

                        if (mediaResponse.data.success) {
                            attachedMediaIds.push(mediaResponse.data.mediaId);
                            console.log(`📂 [${userJid}] [Média] Enregistré par le Backend : ${fileName}`);
                        }
                    }
                } catch (err) {
                    console.error(`⚠️ [${userJid}] [Média] Timeout/Erreur. Signalement au backend...`);
                    apiBreaker.fire({
                        method: 'post',
                        url: '/media',
                        data: {
                            msg,
                            fileType: isImage ? 'image' : 'audio',
                            failed: true,
                            userJid
                        }
                    }).catch(e => console.error("❌ Echec signalement erreur média:", e.message));
                }
            }

            if (text) {
                console.log(`[LIFECYCLE] 📥 [${userJid}] Step 1: Message received. Buffer size: ${entry.messageBuffer.length + 1}/50`);
                entry.messageBuffer.push({
                    whatsapp_msg_id: msg.key.id,
                    sender: sender,
                    time: new Date(timestamp * 1000).toLocaleString(),
                    timestamp: timestamp,
                    group: remoteJid,
                    text: text,
                    media_ids: attachedMediaIds,
                    userJid
                });

                if (entry.messageBuffer.length >= BUFFER_SAVE_SIZE) {
                    flushBufferToBackend(entry);
                    if (entry.flushTimer) clearTimeout(entry.flushTimer);
                } else {
                    if (entry.flushTimer) clearTimeout(entry.flushTimer);
                    entry.flushTimer = setTimeout(() => {
                        if (entry.messageBuffer.length > 0) flushBufferToBackend(entry);
                    }, FLUSH_INTERVAL_MS);
                }
            }
        }
    });

    registerSession(userJid, entry);
    console.log(`📝 [${userJid}] Session registered. Active sessions: ${getAllSessions().length}`);
}

async function destroySession(userJid) {
    const entry = registry.get(userJid);
    if (!entry) {
        console.warn(`⚠️ [${userJid}] No session found to destroy.`);
        return;
    }

    stopHeartbeat(entry);
    if (entry.flushTimer) clearTimeout(entry.flushTimer);
    await mutexCleanup(userJid);

    if (entry.sock) {
        try { entry.sock.end(); } catch (e) {}
        try { await entry.sock.logout(); } catch (e) {}
    }

    unregisterSession(userJid);
    console.log(`🗑️ [${userJid}] Session destroyed. Active sessions: ${getAllSessions().length}`);
}

async function reRegisterBotUrl() {
    try {
        const botUrl = process.env.BOT_PUBLIC_URL || `http://localhost:${process.env.BOT_CMD_PORT || 3001}`;
        console.log(`🔗 [Bot] Re-registering URL with backend: ${botUrl}`);

        const response = await apiClient.post('/register-bot', { url: botUrl });
        if (response.data.success) {
            console.log(`✅ [Bot] URL re-registered successfully with backend.`);
        } else {
            console.warn(`⚠️ [Bot] URL re-registration failed: ${response.data.message}`);
        }
    } catch (error) {
        console.error(`❌ [Bot] Failed to re-register URL with backend:`, error.message);
    }
}

// Graceful shutdown
process.once('SIGINT', async () => {
    console.log('🛑 SIGINT received. Shutting down all sessions...');
    connectionStream.stopWarmingScheduler();
    connectionStream.stopNetworkMonitoring();
    await registry.shutdownAll();
    process.exit(0);
});
process.once('SIGTERM', async () => {
    console.log('🛑 SIGTERM received. Shutting down all sessions...');
    connectionStream.stopWarmingScheduler();
    connectionStream.stopNetworkMonitoring();
    await registry.shutdownAll();
    process.exit(0);
});

async function restorePersistedSessions() {
    try {
        const { pool } = require('../../shared/database/main_db');
        const result = await pool.query(
            'SELECT id FROM authentication WHERE id LIKE $1',
            ['%:creds']
        );
        const persistedSessions = result.rows.map(r => r.id.replace(':creds', ''));
        console.log(`🔄 [Startup] Found ${persistedSessions.length} persisted sessions to restore.`);
        for (const userJid of persistedSessions) {
            setTimeout(() => {
                createSession(userJid).catch(err => {
                    console.error(`❌ [Startup] Failed to restore session ${userJid}:`, err.message);
                });
            }, 1000);
        }
    } catch (err) {
        console.error('❌ [Startup] Error restoring persisted sessions:', err.message);
    }
}

// Initialize command server (no auto-session creation)
initCommandServer();

// Initialize BullMQ Queue Worker
const { initWorker } = require('./worker');
initWorker();

// Start network monitoring for connectivity detection
connectionStream.startNetworkMonitoring();

// Start connection warming scheduler
connectionStream.startWarmingScheduler(() => {
    const all = getAllSessions();
    return all.map(s => ({ userJid: s.userJid, sock: getSocket(s.userJid) }));
});

// Restore persisted sessions on startup
restorePersistedSessions();

// Optional: session janitor for idle/disconnected cleanup
const { startJanitor } = require('./sessionJanitor');
startJanitor();

module.exports = {
    createSession,
    destroySession,
    getSocket,
    getActiveSocket,
    getAllSessions,
    registry
};
