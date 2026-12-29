const { registry } = require('./sessionRegistry');
require('dotenv').config();

const JANITOR_INTERVAL_MS = 5 * 60 * 1000;
const DISCONNECTED_GRACE_MS = parseInt(process.env.SESSION_DISCONNECTED_GRACE_MS || (90 * 24 * 60 * 60 * 1000));
const IDLE_GRACE_MS = parseInt(process.env.SESSION_IDLE_TIMEOUT_MS || (90 * 24 * 60 * 60 * 1000));

function startJanitor() {
    setInterval(() => {
        const now = Date.now();
        const sessions = registry.getAll();

        for (const s of sessions) {
            const entry = registry.get(s.userJid);
            if (!entry) continue;

            if (s.status === 'DISCONNECTED' || s.status === 'FAILED') {
                const lastSeenMs = s.lastSeen ? new Date(s.lastSeen).getTime() : 0;
                const disconnectedDuration = now - lastSeenMs;
                if (disconnectedDuration > DISCONNECTED_GRACE_MS) {
                    console.log(`🧹 [Janitor] Cleaning up session disconnected for ${Math.floor(disconnectedDuration / 3600000)}h: ${s.userJid}`);
                    const entry = registry.get(s.userJid);
                    if (entry && entry.sock) {
                        try { entry.sock.end(); } catch (e) {}
                        try { entry.sock.logout(); } catch (e) {}
                    }
                    registry.unregister(s.userJid);
                }
            }

            if (s.status === 'CONNECTED') {
                const lastSeenMs = s.lastSeen ? new Date(s.lastSeen).getTime() : now;
                const idleDuration = now - lastSeenMs;
                if (idleDuration > IDLE_GRACE_MS) {
                    console.log(`🧹 [Janitor] Cleaning up idle session: ${s.userJid} (idle ${Math.floor(idleDuration / 3600000)}h)`);
                    const entry = registry.get(s.userJid);
                    if (entry && entry.sock) {
                        try { entry.sock.end(); } catch (e) {}
                        try { entry.sock.logout(); } catch (e) {}
                    }
                    registry.unregister(s.userJid);
                }
            }
        }

        while (registry.getAll().length > registry.maxSessions) {
            const all = registry.getAll();
            if (all.length === 0) break;
            const evict = all[0];
            console.log(`🧹 [Janitor] Evicting session to respect cap: ${evict.userJid}`);
            const { destroySession } = require('./client');
            destroySession(evict.userJid).catch(() => {});
        }
    }, JANITOR_INTERVAL_MS);

    console.log(`🧹 Session janitor started (DISCONNECTED grace: ${DISCONNECTED_GRACE_MS / 3600000}h, IDLE grace: ${IDLE_GRACE_MS / 3600000}h).`);
}

module.exports = { startJanitor };