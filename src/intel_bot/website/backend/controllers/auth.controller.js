const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const { pool, getReadyPool, normalizeIdentifier, normalizeJid, normalizePhone } = require('../../../../shared/database/main_db');
const adapter = require('../../../whatsapp_bot/karnasAdapter');
const { syncUser, syncGroups } = require('../../../whatsapp_bot/statusSync');
const { recordActivity } = require('../../../services/activity');

const JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET || JWT_SECRET.length < 32) {
    console.warn('⚠️ [auth] JWT_SECRET missing or shorter than 32 characters: refusing to issue tokens in production.');
}
const TOKEN_TTL_MEMBER = process.env.JWT_TTL || '7d';
const TOKEN_TTL_VISITOR = '2h';
const BCRYPT_ROUNDS = parseInt(process.env.BCRYPT_ROUNDS || '10', 10);

// ---------------------------------------------------------------- login throttle
// In-memory sliding window per IP+identifier: cheap, and enough to make
// password guessing impractical on a single deployment.
const attempts = new Map();
const WINDOW_MS = 15 * 60 * 1000;
const MAX_FAILURES = 8;

function registerFailure(key) {
    const now = Date.now();
    const list = (attempts.get(key) || []).filter((t) => now - t < WINDOW_MS);
    list.push(now);
    attempts.set(key, list);
    return list.length;
}
function isThrottled(key) {
    const now = Date.now();
    const list = (attempts.get(key) || []).filter((t) => now - t < WINDOW_MS);
    attempts.set(key, list);
    return list.length >= MAX_FAILURES;
}
function throttleKey(req, identifier) {
    return `${req.ip}|${String(identifier || '').toLowerCase()}`;
}

function canIssueTokens() {
    return Boolean(JWT_SECRET) && (JWT_SECRET.length >= 32 || process.env.NODE_ENV !== 'production');
}

function sign(user, isVisitor = false) {
    return jwt.sign(
        { userId: user.id, tier: user.tier, visitor: Boolean(user.is_visitor || isVisitor) },
        JWT_SECRET,
        { expiresIn: (user.is_visitor || isVisitor) ? TOKEN_TTL_VISITOR : TOKEN_TTL_MEMBER }
    );
}

function publicUser(user) {
    return {
        id: user.id,
        identifier: user.identifier,
        full_name: user.full_name,
        phone_number: /^pending:/.test(user.phone_number) ? null : user.phone_number,
        tier: user.tier,
        language: user.language,
        isVisitor: Boolean(user.is_visitor),
        wa_status: user.wa_status,
        wa_linked: Boolean(user.wa_jid) && user.wa_status === 'CONNECTED',
        share_consent: Boolean(user.share_consent),
    };
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function validPassword(password) {
    return typeof password === 'string' && password.length >= 8 && password.length <= 200;
}

// -------------------------------------------------------------------- accounts

exports.register = async (req, res) => {
    const { identifier, password, full_name, phone_number, language, account_mode } = req.body || {};
    const id = normalizeIdentifier(identifier);
    const isEmail = EMAIL_RE.test(id);
    const isPhone = /^\d{5,20}$/.test(id);
    if (!isEmail && !isPhone) return res.status(400).json({ error: 'Identifiant invalide (email ou numéro de téléphone).' });
    if (!validPassword(password)) return res.status(400).json({ error: 'Le mot de passe doit contenir au moins 8 caractères.' });
    if (full_name && String(full_name).length > 80) return res.status(400).json({ error: 'Nom trop long.' });

    const phone = normalizePhone(phone_number) || (isPhone ? id : null) || `pending:${crypto.randomBytes(6).toString('hex')}`;
    const lang = ['fr', 'en'].includes(language) ? language : 'fr';
    try {
        const hash = await bcrypt.hash(password, BCRYPT_ROUNDS);
        // Account mode is chosen once, at signup (UI audit): public shares in the community feed.
        const shareConsent = account_mode === 'PUBLIC';
        const result = await pool.query(
            `INSERT INTO users (phone_number, tier, language, identifier, password_hash, full_name, share_consent)
             VALUES ($1, 'ASSOCIATE', $2, $3, $4, $5, $6) RETURNING *`,
            [phone, lang, id, hash, String(full_name || '').trim() || null, shareConsent]
        );
        res.status(201).json({ success: true, token: sign(result.rows[0]), user: publicUser(result.rows[0]) });
        if (!result.rows[0].is_visitor) recordActivity({ type: 'MEMBER_JOINED', user: result.rows[0], scope: 'collective', payload: {}, emit: false }).catch(() => {});
    } catch (err) {
        if (err.code === '23505') {
            if (err.constraint && err.constraint !== 'users_phone_number_key' && !/identifier/.test(err.constraint)) console.error('register unique violation:', err.constraint, err.detail || '');
            return res.status(409).json({ error: 'Un compte existe déjà avec cet identifiant.' });
        }
        console.error('register failed:', err.message, err.detail || '', err.constraint || '');
        res.status(500).json({ error: 'Erreur serveur' });
    }
};

exports.login = async (req, res) => {
    const { identifier, password } = req.body || {};
    const id = normalizeIdentifier(identifier);
    const key = throttleKey(req, id);
    if (isThrottled(key)) return res.status(429).json({ error: 'Trop de tentatives. Réessayez dans quelques minutes.' });
    if (!id || !password) return res.status(400).json({ error: 'Identifiant et mot de passe requis.' });

    try {
        const result = await pool.query(
            `SELECT * FROM users WHERE identifier = $1 OR ($2 ~ '^[0-9]{5,20}$' AND phone_number = $2)`,
            [id, id]
        );
        const user = result.rows[0];
        const hash = user?.password_hash;
        // Compare against a dummy hash when the account is unknown so the
        // response time does not reveal whether the identifier exists.
        const ok = hash
            ? await bcrypt.compare(password, hash)
            : await bcrypt.compare(password, '$2b$10$C6UzMDM.H6dfI/f/IKcEeO7ZBpUvHxaEaZaGZm2YnF0dUqzD4L9ya').then(() => false);
        if (!ok) {
            registerFailure(key);
            return res.status(401).json({ error: 'Identifiants invalides.' });
        }
        if (!canIssueTokens()) return res.status(503).json({ error: 'Service non configuré (JWT_SECRET).' });
        await pool.query('UPDATE users SET last_login_at = NOW() WHERE id = $1', [user.id]);
        res.json({ success: true, token: sign(user), user: publicUser(user) });
    } catch (err) {
        console.error('login failed:', err.message);
        res.status(500).json({ error: 'Erreur serveur' });
    }
};

// Read-only demo account: lets a visitor browse the shared pool without
// owning data. Every mutation is refused by the visitor guard in server.js.
exports.visitorLogin = async (req, res) => {
    if (process.env.ALLOW_VISITOR_LOGIN === '0') return res.status(403).json({ error: 'Accès visiteur désactivé.' });
    if (!canIssueTokens()) return res.status(503).json({ error: 'Service non configuré (JWT_SECRET).' });
    const id = `visitor:${crypto.randomBytes(6).toString('hex')}`;
    try {
        const result = await pool.query(
            `INSERT INTO users (phone_number, tier, language, identifier, password_hash, is_visitor)
             VALUES ($1, 'OBSERVER', 'fr', $2, NULL, TRUE) RETURNING *`,
            [`pending:${id}`, id]
        );
        const user = result.rows[0];
        res.json({ success: true, token: sign(user), user: publicUser(user) });
    } catch (err) {
        console.error('visitor login failed:', err.message);
        res.status(500).json({ error: 'Impossible de créer un accès visiteur.' });
    }
};

exports.me = async (req, res) => {
    const result = await pool.query('SELECT * FROM users WHERE id = $1', [req.user.userId]);
    const user = result.rows[0];
    if (!user) return res.status(401).json({ error: 'Compte inconnu' });
    res.json(publicUser(user));
};

exports.updateMe = async (req, res) => {
    const { full_name, language, share_consent } = req.body || {};
    if (language && !['fr', 'en'].includes(language)) return res.status(400).json({ error: 'Langue non supportée' });
    if (full_name != null && String(full_name).length > 80) return res.status(400).json({ error: 'Nom trop long' });
    const result = await pool.query(
        `UPDATE users SET
            full_name = COALESCE($2, full_name),
            language = COALESCE($3, language),
            share_consent = CASE WHEN $4::boolean IS NULL THEN share_consent ELSE $4::boolean END
         WHERE id = $1 RETURNING *`,
        [req.user.userId, full_name != null ? String(full_name).trim() || null : null, language || null,
         typeof share_consent === 'boolean' ? share_consent : null]
    );
    res.json(publicUser(result.rows[0]));
};

// ------------------------------------------------------------------ WhatsApp

async function requireUser(req) {
    const result = await pool.query('SELECT * FROM users WHERE id = $1', [req.user.userId]);
    return result.rows[0];
}

/** POST /whatsapp/link { phone } -> pairing code to enter in WhatsApp. */
exports.linkWhatsApp = async (req, res) => {
    const { phone } = req.body || {};
    const digits = normalizePhone(phone);
    if (!digits || digits.length < 8) return res.status(400).json({ error: 'Numéro WhatsApp invalide (indicatif pays requis, ex: 2376XXXXXXXX).' });
    const sessionJid = normalizeJid(digits);
    const taken = await pool.query('SELECT id FROM users WHERE wa_jid = $1 AND id <> $2', [sessionJid, req.user.userId]);
    if (taken.rows.length) return res.status(409).json({ error: 'Ce numéro WhatsApp est déjà lié à un autre compte.' });

    let adapterRes;
    try {
        adapterRes = await adapter.connectPairing(sessionJid, digits);
    } catch (err) {
        return res.status(502).json({ error: 'WhatsApp est temporairement indisponible. Vérifiez votre connexion internet, puis réessayez.', code: 'ADAPTER_UNREACHABLE' });
    }
    const code = adapterRes.codeSecret && adapterRes.codeSecret !== 'pending' ? adapterRes.codeSecret : null;
    await pool.query(
        `UPDATE users SET wa_jid = $2, wa_status = 'WAITING_FOR_SCAN', wa_pairing_code = $3,
            wa_pairing_expires_ms = $4, wa_qr = NULL WHERE id = $1`,
        [req.user.userId, sessionJid, code, Date.now() + 120000]
    );
    if (code) {
        // The owner receives the code in his own WhatsApp chat as well.
        require('../../../whatsapp_bot/outbound').notifyOwner(req.user.userId, sessionJid,
            `🔗 Kars — code d'appairage WhatsApp : *${code}*\nWhatsApp > Appareils liés > Relier un appareil > Relier avec le numéro de téléphone.\nCe code expire dans 2 minutes.`).catch(() => {});
    }
    res.status(201).json({ success: true, sessionJid, pairingCode: code, status: 'WAITING_FOR_SCAN' });
};

/** POST /whatsapp/link/qr -> QR shown on the linking screen. */
exports.linkWhatsAppQr = async (req, res) => {
    const user = await requireUser(req);
    const sessionJid = user.wa_jid || (normalizeJid(req.body?.phone) || null);
    if (!sessionJid) return res.status(400).json({ error: 'Numéro WhatsApp requis au premier lien.' });
    try {
        await adapter.connectQr(sessionJid);
    } catch (err) {
        return res.status(502).json({ error: 'WhatsApp est temporairement indisponible. Vérifiez votre connexion internet, puis réessayez.', code: 'ADAPTER_UNREACHABLE' });
    }
    await pool.query(
        `UPDATE users SET wa_jid = $2, wa_status = 'WAITING_FOR_SCAN' WHERE id = $1`,
        [user.id, sessionJid]
    );
    res.json({ success: true, sessionJid, status: 'WAITING_FOR_SCAN' });
};

/** GET /whatsapp/status -> live state from the adapter. */
exports.whatsappStatus = async (req, res) => {
    const user = await requireUser(req);
    if (!user.wa_jid) return res.json({ status: 'NOT_LINKED', connected: false });

    let live;
    try {
        live = await adapter.sessionStatus(user.wa_jid);
    } catch (err) {
        return res.status(502).json({ error: 'WhatsApp est temporairement indisponible. Vérifiez votre connexion internet, puis réessayez.', code: 'ADAPTER_UNREACHABLE', status: 'RECONNECTING', connected: false });
    }
    const mapped = await syncUser(user.id, user.wa_jid, { forceGroups: live.connected });
    const pairingExpired = Boolean(user.wa_pairing_expires_ms) && Number(user.wa_pairing_expires_ms) < Date.now();
    const qr = live.qrBase64 || (pairingExpired ? null : user.wa_qr) || null;
    res.set('Cache-Control', 'no-store');
    res.json({
        status: mapped,
        connected: mapped === 'CONNECTED',
        method: live.method,
        pairingCode: mapped === 'CONNECTED' || pairingExpired ? null : (live.pairingCode || user.wa_pairing_code),
        qr,
        lastSeen: live.lastSeen || user.wa_last_seen,
    });
};

/** POST /whatsapp/unlink */
exports.unlinkWhatsApp = async (req, res) => {
    const user = await requireUser(req);
    if (user.wa_jid) {
        try { await adapter.disconnectSession(user.wa_jid); } catch (_) {}
    }
    await pool.query(
        `UPDATE users SET wa_status = 'NOT_LINKED', wa_pairing_code = NULL, wa_pairing_expires_ms = NULL,
            wa_qr = NULL, wa_last_seen = NULL WHERE id = $1`,
        [user.id]
    );
    res.json({ success: true, message: 'WhatsApp déconnecté' });
};

/** GET /whatsapp/groups -> groups of the linked account (+ selection). */
exports.getGroups = async (req, res) => {
    const user = await requireUser(req);
    if (user.wa_jid && user.wa_status === 'CONNECTED') {
        try { await syncGroups(user.id, user.wa_jid); } catch (_) {}
    }
    const result = await pool.query(
        `SELECT g.id, g.subject, g.participants_count, s.group_id IS NOT NULL AS selected
         FROM user_groups ug JOIN whatsapp_groups g ON g.id = ug.group_id
         LEFT JOIN user_selected_groups s ON s.user_id = ug.user_id AND s.group_id = ug.group_id
         WHERE ug.user_id = $1 ORDER BY g.participants_count DESC NULLS LAST`,
        [user.id]
    );
    res.json({ groups: result.rows });
};

/** PUT /whatsapp/groups { groupIds: [] } */
exports.selectGroups = async (req, res) => {
    const user = await requireUser(req);
    const groupIds = Array.isArray(req.body?.groupIds) ? [...new Set(req.body.groupIds.map(String))] : null;
    if (!groupIds) return res.status(400).json({ error: 'groupIds (tableau) requis' });
    const config = await require('../../../services/tierManager').getUserTierConfig(user);
    if (!config.groupeDynamic && groupIds.length > 5) return res.status(400).json({ error: '5 groupes maximum pour votre palier.' });

    const owned = await pool.query('SELECT group_id FROM user_groups WHERE user_id = $1', [user.id]);
    const known = new Set(owned.rows.map((r) => r.group_id));
    const unknown = groupIds.filter((g) => !known.has(g));
    if (unknown.length) return res.status(403).json({ error: 'Ces groupes ne figurent pas parmi vos groupes WhatsApp.' });

    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        await client.query('DELETE FROM user_selected_groups WHERE user_id = $1', [user.id]);
        for (const gid of groupIds) {
            await client.query('INSERT INTO user_selected_groups (user_id, group_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [user.id, gid]);
        }
        await client.query('COMMIT');
    } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw err;
    } finally {
        client.release();
    }
    res.json({ success: true, selected: groupIds });
};
