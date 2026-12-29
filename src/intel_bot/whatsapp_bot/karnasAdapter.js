/**
 * Control plane to the Karnas WhatsApp adapter.
 *
 * KarsBot owns no WhatsApp socket: the adapter (Karnas, `bailey_whatsapp`)
 * holds every linked account. This module talks to its command server
 * (sessions, pairing code, QR, groups, send) and is the only place that
 * knows the adapter URL and its shared secret.
 */
const axios = require('axios');
require('dotenv').config();

const ADAPTER_URL = process.env.KARNAS_ADAPTER_URL || 'http://127.0.0.1:3001';
const ADAPTER_SECRET = process.env.KARNAS_ADAPTER_SECRET || '';

const client = axios.create({
    baseURL: ADAPTER_URL,
    timeout: parseInt(process.env.KARNAS_ADAPTER_TIMEOUT_MS || '15000', 10),
    headers: { ...(ADAPTER_SECRET ? { 'x-adapter-secret': ADAPTER_SECRET } : {}) },
});

function errorOf(err) {
    return err.response?.data?.error || err.message || 'adapter unreachable';
}

function isAdapterError(err) {
    return Boolean(err.isAxiosError);
}

/** Pair a new device with a phone number; the adapter returns a pairing code. */
async function connectPairing(sessionJid, phoneNumber) {
    const { data } = await client.post('/sessions/connect', { userJid: sessionJid, phoneNumber, type: 'kars' });
    return data;
}

/** Pair with a QR code instead of a phone number. */
async function connectQr(sessionJid, phoneNumber = null) {
    const { data } = await client.post('/sessions/connect/qr', { userJid: sessionJid, phoneNumber, type: 'kars' });
    return data;
}

/** Live session state: connected, pairing code, QR, method. */
async function sessionStatus(sessionJid) {
    const { data } = await client.get(`/sessions/status/${encodeURIComponent(sessionJid)}`);
    return data;
}

/** End a session (the user unlinked or the account was revoked). */
async function disconnectSession(sessionJid) {
    const { data } = await client.post('/sessions/disconnect', { userJid: sessionJid });
    return data;
}

/** Every session the adapter currently holds. */
async function listSessions() {
    const { data } = await client.get('/sessions');
    return data;
}

/** Groups the linked account participates in. */
async function sessionGroups(sessionJid) {
    const { data } = await client.get(`/sessions/groups/${encodeURIComponent(sessionJid)}`);
    return data.groups || [];
}

/**
 * Send a text through a linked account.
 * Rejects (axios error) when the session is not connected, so the caller
 * keeps the message queued instead of dropping it.
 */
async function sendMessage(sessionJid, jid, text) {
    if (!sessionJid || !jid || text == null || text === '') {
        throw new Error('sendMessage requires sessionJid, jid and text');
    }
    const { data } = await client.post('/send-message', { userJid: sessionJid, jid, text });
    return data;
}

async function health() {
    const { data } = await client.get('/health');
    return data;
}

module.exports = {
    ADAPTER_URL,
    connectPairing,
    connectQr,
    sessionStatus,
    disconnectSession,
    listSessions,
    sessionGroups,
    sendMessage,
    health,
    errorOf,
    isAdapterError,
};
