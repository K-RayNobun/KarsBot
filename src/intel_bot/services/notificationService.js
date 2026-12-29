const { getSocket, getAllSessions } = require('../whatsapp_bot/sessionRegistry');

const RATE_LIMIT_WINDOW_MS = 5 * 60 * 1000;
const rateLimitTracker = new Map();

async function sendNotification(userJid, message) {
    if (!userJid || !message) return false;
    
    const now = Date.now();
    const lastNotify = rateLimitTracker.get(userJid) || 0;
    if (now - lastNotify < RATE_LIMIT_WINDOW_MS) {
        return false;
    }

    const session = getAllSessions().find(s => s.userJid === userJid);
    if (!session || session.status !== 'CONNECTED') {
        return false;
    }

    try {
        const socket = getSocket(userJid);
        if (socket && socket.ws && socket.ws.readyState === 1) {
            await socket.sendMessage(userJid, { text: message });
            rateLimitTracker.set(userJid, now);
            return true;
        }
    } catch (err) {
        console.error(`⚠️ [Notification] Failed to notify ${userJid}:`, err.message);
    }
    return false;
}

async function notifyUserAboutLoggedOutState(userJid) {
    const message = `⚠️ Attention: Votre session WhatsApp s'est déconnectée. Utilisez la commande /connect pour rétablir la connexion.`;
    return sendNotification(userJid, message);
}

async function notifyUserReconnected(userJid) {
    const message = `✅ Votre session WhatsApp est reconnectée. L'automatisation reprend.`;
    return sendNotification(userJid, message);
}

async function notifyConnectionIssue(userJid, issue) {
    const message = `⚠️ Problème de connexion détecté: ${issue}. Tentative de reconnexion automatique en cours...`;
    return sendNotification(userJid, message);
}

module.exports = {
    sendNotification,
    notifyUserAboutLoggedOutState,
    notifyUserReconnected,
    notifyConnectionIssue
};