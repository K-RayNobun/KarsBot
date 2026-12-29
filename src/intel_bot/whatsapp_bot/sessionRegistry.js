const Redis = require('ioredis');
const redisHost = process.env.REDIS_HOST || 'localhost';
const redisPort = parseInt(process.env.REDIS_PORT) || 6379;
const redisDbBot = parseInt(process.env.REDIS_DB_BOT || '0');
const redisBot = new Redis({ host: redisHost, port: redisPort, db: redisDbBot });

class SessionRegistry {
    constructor() {
        this.sessions = new Map();
        this.maxSessions = parseInt(process.env.MAX_CONCURRENT_TIER2_SESSIONS || '10');
        this.idleTimeoutMs = parseInt(process.env.SESSION_IDLE_TIMEOUT_MS || '14400000');
        this.heartbeatIntervalMs = parseInt(process.env.SESSION_HEARTBEAT_MS || '15000');
    }

    register(userJid, entry) {
        if (this.sessions.size >= this.maxSessions) {
            throw new Error(`Max sessions reached (${this.maxSessions}). Cannot create session for ${userJid}.`);
        }
        if (this.sessions.has(userJid)) {
            throw new Error(`Session already exists for ${userJid}.`);
        }
        this.sessions.set(userJid, entry);
    }

    unregister(userJid) {
        const entry = this.sessions.get(userJid);
        if (entry) {
            this._cleanup(entry);
            this.sessions.delete(userJid);
        }
    }

    get(userJid) {
        return this.sessions.get(userJid) || null;
    }

    getAll() {
        return Array.from(this.sessions.entries()).map(([jid, entry]) => ({
            userJid: jid,
            status: entry.sock?.ws?.readyState === 1 ? 'CONNECTED' : entry.connectionStatus || 'DISCONNECTED',
            connectionAttempts: entry.connectionAttempts,
            lastSeen: entry.lastSeen
        }));
    }

    async shutdownAll() {
        const entries = Array.from(this.sessions.values());
        this.sessions.clear();
        await Promise.all(entries.map(e => this._cleanup(e)));
    }

    _cleanup(entry) {
        if (entry.heartbeatInterval) {
            clearInterval(entry.heartbeatInterval);
            entry.heartbeatInterval = null;
        }
        if (entry.flushTimer) {
            clearTimeout(entry.flushTimer);
            entry.flushTimer = null;
        }
        if (entry.sock) {
            try { entry.sock.end(); } catch (e) {}
            try { entry.sock.logout(); } catch (e) {}
        }
    }
}

const registry = new SessionRegistry();

class SessionEntry {
    constructor(userJid) {
        this.userJid = userJid;
        this.sock = null;
        this.heartbeatInterval = null;
        this.connectionAttempts = 0;
        this.reconnectPending = false;
        this.isInternalReconnect = false;
        this.messageBuffer = [];
        this.flushTimer = null;
        this.lastSeen = null;
        this.connectionStatus = 'DISCONNECTED';
    }
}

module.exports = {
    registry,
    SessionEntry,
    SessionRegistry,
    getSessionRegistry: () => registry,
    getSession: (userJid) => registry.get(userJid),
    getSocket: (userJid) => {
        const entry = registry.get(userJid);
        return entry ? entry.sock : null;
    },
    getActiveSocket: () => {
        const all = registry.getAll();
        return all.length === 1 ? registry.get(all[0].userJid)?.sock : null;
    },
    registerSession: (userJid, entry) => registry.register(userJid, entry),
    unregisterSession: (userJid) => registry.unregister(userJid),
    getAllSessions: () => registry.getAll(),
    shutdownAllSessions: () => registry.shutdownAll()
};
