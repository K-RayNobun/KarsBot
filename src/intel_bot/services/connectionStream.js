const { EventEmitter } = require('events');
const axios = require('axios');
const axiosRetry = require('axios-retry').default || require('axios-retry');

const BACKEND_URL = process.env.INTEL_BACKEND_URL || 'http://localhost:3000';
const API_KEY = process.env.INTEL_API_KEY;

const networkClient = axios.create({
    baseURL: `${BACKEND_URL}/api/intel`,
    headers: { 'x-api-key': API_KEY },
    timeout: 5000
});

axiosRetry(networkClient, { retries: 2, retryDelay: 1000 });

class ConnectionStream extends EventEmitter {
    constructor() {
        super();
        this.isOnline = true;
        this.offlineSince = null;
        this.reconnectPause = false;
        this.maxOfflineDuration = 90 * 24 * 60 * 60 * 1000;
        this.networkCheckInterval = null;
        this.warmedSessions = new Set();
        this.warmingInterval = null;
        this.lastActivityTracker = new Map();
    }

    async checkConnectivity() {
        try {
            await networkClient.get('/health');
            if (!this.isOnline) {
                this.isOnline = true;
                this.offlineSince = null;
                this.emit('network:online');
                console.log('🌐 [Network] Connectivity restored.');
            }
            return true;
        } catch (err) {
            if (this.isOnline) {
                this.isOnline = false;
                this.offlineSince = Date.now();
                this.emit('network:offline');
                console.log('🌐 [Network] Connectivity lost.');
            }
            return false;
        }
    }

    startNetworkMonitoring() {
        this.checkConnectivity();
        this.networkCheckInterval = setInterval(() => this.checkConnectivity(), 30000);
        console.log('🌐 [Network] Monitoring started (30s interval).');
    }

    stopNetworkMonitoring() {
        if (this.networkCheckInterval) {
            clearInterval(this.networkCheckInterval);
            this.networkCheckInterval = null;
        }
    }

    getBackoffDelay(attemptCount, isOffline = false) {
        if (isOffline) {
            const offlineDuration = this.offlineSince ? Date.now() - this.offlineSince : 0;
            if (offlineDuration > this.maxOfflineDuration) {
                return null;
            }
            const baseDelay = 30000;
            const exponentialDelay = baseDelay * Math.pow(1.5, Math.min(attemptCount, 20));
            const cappedDelay = Math.min(exponentialDelay, 900000);
            return cappedDelay;
        }
        const baseDelay = 2000;
        const exponentialDelay = baseDelay * Math.pow(2, Math.min(attemptCount - 1, 15));
        return Math.min(exponentialDelay, 180000);
    }

    shouldLimitReconnectAttempts() {
        if (!this.offlineSince) return false;
        return (Date.now() - this.offlineSince) > this.maxOfflineDuration;
    }

    async warmConnection(sock, userJid) {
        if (!sock || sock.ws?.readyState !== 1) return false;
        
        try {
            const now = Date.now();
            const lastActivity = this.lastActivityTracker.get(userJid) || now;
            
            if (now - lastActivity < 4 * 60 * 60 * 1000) {
                return true;
            }

            const groups = await sock.groupFetchAllParticipating();
            const groupJids = Object.keys(groups).slice(0, 3);
            
            for (const jid of groupJids) {
                try {
                    await sock.sendPresenceUpdate('available', jid);
                    await new Promise(resolve => setTimeout(resolve, 1000 + Math.random() * 2000));
                } catch (e) {}
            }
            
            this.warmedSessions.add(userJid);
            this.lastActivityTracker.set(userJid, now);
            return true;
        } catch (err) {
            console.error(`⚠️ [Warm] Failed for ${userJid}:`, err.message);
            return false;
        }
    }

    getWarmStatus(userJid) {
        return this.warmedSessions.has(userJid);
    }

    registerSessionSocket(userJid, sock) {
        if (sock && sock.ws?.readyState === 1) {
            this.lastActivityTracker.set(userJid, Date.now());
        }
    }

    startWarmingScheduler(getAllSocketsFn) {
        this.warmingInterval = setInterval(async () => {
            if (!this.isOnline) return;
            
            const sessions = getAllSocketsFn ? getAllSocketsFn() : [];
            for (const { userJid, sock } of sessions) {
                if (sock && sock.ws?.readyState === 1) {
                    this.warmConnection(sock, userJid).catch(() => {});
                }
            }
        }, 4 * 60 * 60 * 1000);
        
        console.log('🔥 [Warm] Connection warming scheduler started (4h interval).');
    }

    stopWarmingScheduler() {
        if (this.warmingInterval) {
            clearInterval(this.warmingInterval);
            this.warmingInterval = null;
        }
    }
}

const connectionStream = new ConnectionStream();

module.exports = { connectionStream, ConnectionStream };