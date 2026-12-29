/**
 * Owner commands, typed by the linked account itself in its own chat
 * ("Message yourself"). Only that account can run them: the bridge passes a
 * command here when the entry is fromMe AND the chat is the account's own JID.
 * A stranger sending "/stock" in a DM is data, never a command.
 *
 * Replies and posts go through the outbound queue (paced, retried), never
 * straight to WhatsApp.
 */
const { pool } = require('../../shared/database/main_db');
const {
    getUserTierConfig, checkWeeklyCheckLimit, incrementCheckCount,
    checkPostDayLimit, incrementPostCount, getActiveAlertCount,
} = require('../services/tierManager');
const { enqueueOutbound, enqueueBroadcast } = require('./outbound');

const MAX_SELECTED_GROUPS = 5;
const userStates = new Map();

function formatCarFeed(cars) {
    if (!cars || cars.length === 0) return 'Aucun résultat trouvé pour le moment.';
    return cars.map((car) =>
        `📌 *${car.type === 'ACHAT' ? 'DEMANDE' : 'VENTE'} #${car.id}*\n` +
        `🚘 Modèle: ${car.model} (${car.year || 'N/A'})\n` +
        `💰 Prix: ${car.price_text}\n` +
        `📍 Ville: ${car.city || 'N/A'}\n` +
        `📞 Contact: ${car.phone || car.sender_jid || 'N/A'}\n` +
        '-----------------------------------------'
    ).join('\n\n');
}

const HELP = [
    '🤖 *ASSISTANT KARS - AIDE*',
    '',
    'Tapez ces commandes dans cette discussion (votre propre chat).',
    '',
    '📦 */stock* - Vos annonces de vente à votre nom',
    '🔍 */demandes* - Recherches d\'achats repérées dans vos groupes',
    '🔎 */check [marque/modèle]* - Chercher une offre dans vos groupes',
    '🔔 */alerte [marque/modèle]* - Créer une alerte (ex: /alerte Toyota Rav4)',
    '🔕 */alertes* - Voir et gérer vos alertes (*/alerte_off [numéro]*)',
    '🌐 */recherche [véhicule] | [budget max] | [ville]* - Transmettre une recherche à la plateforme',
    '🚗 */promo [texte]* - Mettre en avant un véhicule auprès de la plateforme',
    '🤝 */partage on|off* - Autoriser ou non la retransmission de vos données',
    '📤 */post [texte]* - Publier dans vos groupes sélectionnés',
    '⚙️ */groupes* - Choisir les groupes de publication',
    '🆔 */sold [ID]* - Marquer un de vos véhicules vendu',
    '📊 */statut* - Vos limites',
    '🆔 */details [ID]* - Détail d\'une annonce',
    '❌ */cancel* - Annuler la sélection en cours',
].join('\n');

async function reply(user, text) {
    await enqueueOutbound({ userId: user.id, sessionJid: user.wa_jid, jid: user.wa_jid, text });
}

function parseBudget(token) {
    if (!token) return null;
    const m = String(token).replace(/\s/g, '').replace(',', '.').match(/^(\d+(?:\.\d+)?)m$/i);
    if (m) return Math.round(parseFloat(m[1]) * 1000000);
    if (/^\d+$/.test(token)) return parseInt(token, 10);
    return null;
}

/**
 * "/recherche Toyota Rav4 | 10M | Douala" -> structured demand.
 * Tolerates missing sections: "/recherche Toyota Rav4" is valid.
 */
function parseResearch(text) {
    const raw = text.replace(/^\/recherche\s+/i, '').trim();
    if (!raw) return null;
    const sections = raw.split('|').map((s) => s.trim()).filter(Boolean);
    const model = (sections[0] || '').trim();
    if (model.length < 2) return null;
    const budget = sections[1] ? parseBudget(sections[1]) : null;
    const city = sections[2] || null;
    const make = model.split(/\s+/)[0].toUpperCase();
    return { model: model.toUpperCase(), make, budget_max: budget, city, title: model };
}

/**
 * Handle one command.
 * @param {object} user owner row (id, wa_jid, tier)
 * @param {string} text trimmed message
 * @returns {Promise<boolean>} true when the message was a command
 */
async function handleOwnerCommand(user, text) {
    const clean = String(text || '').trim();
    if (!clean.startsWith('/') && !userStates.has(user.id)) return false;

    const parts = clean.split(/\s+/);
    const command = parts[0].toLowerCase();

    if (command === '/cancel') {
        userStates.delete(user.id);
        await reply(user, '❌ Configuration annulée.');
        return true;
    }

    const state = userStates.get(user.id);
    if (state && state.state === 'WAITING_FOR_GROUPS') {
        const picks = clean.split(',').map((s) => parseInt(s.trim(), 10)).filter((n) => !Number.isNaN(n));
        if (picks.length === 0) {
            await reply(user, "⚠️ Entrée invalide. Répondez avec les numéros séparés par des virgules (Ex: 1,3,4) ou /cancel.");
            return true;
        }
        const chosen = [];
        const bad = [];
        picks.forEach((idx) => {
            const g = state.groups[idx - 1];
            if (g) chosen.push(g.group_id); else bad.push(idx);
        });
        if (bad.length) {
            await reply(user, `⚠️ Le(s) numéro(s) [${bad.join(', ')}] n'existe(nt) pas. Réessayez.`);
            return true;
        }
        const config = await getUserTierConfig(user);
        if (!config.groupeDynamic && chosen.length > MAX_SELECTED_GROUPS) {
            await reply(user, `⚠️ Limite: ${MAX_SELECTED_GROUPS} groupes max pour votre palier.`);
            return true;
        }
        await pool.query('DELETE FROM user_selected_groups WHERE user_id = $1', [user.id]);
        for (const gid of chosen) {
            await pool.query('INSERT INTO user_selected_groups (user_id, group_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [user.id, gid]);
        }
        userStates.delete(user.id);
        await reply(user, `✅ ${chosen.length} groupe(s) de publication configuré(s).`);
        return true;
    }

    if (!clean.startsWith('/')) return false;

    const config = await getUserTierConfig(user);
    const arg = parts.slice(1).join(' ').trim();

    switch (command) {
        case '/help':
        case '/aide':
            await reply(user, HELP);
            return true;

        case '/stock': {
            if (config.maxStock === 0) {
                await reply(user, "⚠️ Non autorisé pour le palier Observateur.");
                return true;
            }
            const res = await pool.query(
                `SELECT * FROM cars WHERE source_user_id = $1 AND sender_jid = 'MANUAL_ENTRY' AND is_sold = FALSE
                 ORDER BY created_at DESC LIMIT $2`,
                [user.id, config.maxStock || 50]
            );
            await reply(user, res.rows.length ? `📦 *Stock (${res.rows.length}/${config.maxStock || '∞'}):*\n\n${formatCarFeed(res.rows)}` : '📦 Votre stock est vide.');
            return true;
        }

        case '/demandes': {
            const cutoff = new Date(Date.now() - config.demandeHistoryDays * 86400000);
            const res = await pool.query(
                `SELECT * FROM cars WHERE source_user_id = $1 AND type = 'ACHAT' AND created_at >= $2
                 ORDER BY created_at DESC LIMIT 20`,
                [user.id, cutoff]
            );
            await reply(user, `📋 *Demandes (${config.demandeHistoryDays}j):*\n\n${formatCarFeed(res.rows)}`);
            return true;
        }

        case '/check': {
            if (!arg) {
                await reply(user, "⚠️ Usage: /check [marque ou modèle] (Ex: /check Toyota Hilux)");
                return true;
            }
            const limit = await checkWeeklyCheckLimit(user.id, config);
            if (!limit.allowed) {
                await reply(user, `⚠️ ${limit.reason}`);
                return true;
            }
            const res = await pool.query(
                `SELECT * FROM cars WHERE source_user_id = $1 AND LOWER(model) LIKE $2 AND type = 'VENTE' AND is_sold = FALSE
                 ORDER BY created_at DESC LIMIT 10`,
                [user.id, `%${arg.toLowerCase()}%`]
            );
            await incrementCheckCount(user.id);
            await reply(user, res.rows.length
                ? `🔍 *Résultats pour "${arg}" (${res.rows.length}):*\n\n${formatCarFeed(res.rows)}`
                : `🔍 Aucun véhicule "${arg}" disponible actuellement.`);
            return true;
        }

        case '/alerte': {
            if (!arg) {
                await reply(user, "⚠️ Usage: /alerte [marque/modèle] (Ex: /alerte Toyota Rav4)");
                return true;
            }
            const count = await getActiveAlertCount(user.id);
            if (count >= config.maxAlertSlots) {
                await reply(user, `⚠️ Limite atteinte: ${config.maxAlertSlots} alerte(s) active(s) max.`);
                return true;
            }
            const make = arg.split(/\s+/)[0].toUpperCase();
            await pool.query('INSERT INTO wanted_cars (user_id, make, model) VALUES ($1, $2, $3)', [user.id, make, arg]);
            await reply(user, `✅ Alerte créée pour "${arg}". Slots: ${count + 1}/${config.maxAlertSlots}.`);
            return true;
        }

        case '/alertes': {
            const res = await pool.query('SELECT id, model FROM wanted_cars WHERE user_id = $1 AND is_active = TRUE ORDER BY id', [user.id]);
            if (res.rows.length === 0) {
                await reply(user, "🔕 Aucune alerte active. Créez-en une: /alerte [modèle]");
                return true;
            }
            await reply(user, '🔔 *Vos alertes:*\n' + res.rows.map((r, i) => `[${i + 1}] #${r.id} ${r.model}`).join('\n') + '\nDésactiver: /alerte_off [numéro]');
            return true;
        }

        case '/alerte_off': {
            const idx = parseInt(arg, 10);
            const res = await pool.query('SELECT id, model FROM wanted_cars WHERE user_id = $1 AND is_active = TRUE ORDER BY id', [user.id]);
            const target = res.rows[idx - 1];
            if (!target) {
                await reply(user, '⚠️ Numéro invalide. /alertes pour lister.');
                return true;
            }
            await pool.query('UPDATE wanted_cars SET is_active = FALSE WHERE id = $1', [target.id]);
            await reply(user, `🔕 Alerte "${target.model}" désactivée.`);
            return true;
        }

        case '/recherche': {
            const demand = parseResearch(clean);
            if (!demand) {
                await reply(user, "⚠️ Usage: /recherche [véhicule] | [budget max] | [ville]  (Ex: /recherche Toyota Rav4 | 10M | Douala)");
                return true;
            }
            const res = await pool.query(
                `INSERT INTO platform_posts (user_id, type, title, model, make, budget_max, city, status)
                 VALUES ($1, 'DEMAND', $2, $2, $3, $4, $5, 'ACTIVE') RETURNING id`,
                [user.id, demand.model, demand.make, demand.budget_max, demand.city]
            );
            await reply(user, `🌐 Votre recherche "${demand.model}" a été transmise à la plateforme. Les propositions apparaîtront ici et sur votre espace.`);
            user.lastPlatformPostId = res.rows[0].id;
            return true;
        }

        case '/partage': {
            const on = /^on|oui|true|1$/i.test(arg);
            const off = /^off|non|false|0$/i.test(arg);
            if (!on && !off) {
                await reply(user, `ℹ️ Partage actuel: ${(user.share_consent ? 'ON' : 'OFF')}. Usage: /partage on ou /partage off`);
                return true;
            }
            await pool.query('UPDATE users SET share_consent = $1 WHERE id = $2', [on, user.id]);
            await reply(user, on
                ? '🤝 Vos recherches et promotions peuvent maintenant être transmises aux autres membres.'
                : '🔒 Vos recherches et promotions ne seront plus transmises.');
            return true;
        }

        case '/promo': {
            if (!arg) {
                await reply(user, '🚗 Usage: /promo [texte de l\'annonce à mettre en avant]');
                return true;
            }
            await pool.query(
                `INSERT INTO platform_posts (user_id, type, title, description, status) VALUES ($1, 'PROMOTION', $2, $3, 'ACTIVE') RETURNING id`,
                [user.id, arg.slice(0, 80), arg]
            );
            await reply(user, '🚗 Votre véhicule est mis en avant auprès des membres qui recherchent ce modèle.');
            return true;
        }

        case '/post': {
            if (!arg) {
                await reply(user, '⚠️ Usage: /post [contenu de l\'annonce]');
                return true;
            }
            const limits = await checkPostDayLimit(user.id, config);
            if (!limits.allowed) {
                await reply(user, `⚠️ ${limits.reason}`);
                return true;
            }
            const targets = await pool.query('SELECT group_id FROM user_selected_groups WHERE user_id = $1', [user.id]);
            if (targets.rows.length === 0) {
                await reply(user, '⚠️ Aucun groupe configuré. Utilisez /groupes d\'abord.');
                return true;
            }
            await incrementPostCount(user.id);
            await enqueueBroadcast({
                userId: user.id, sessionJid: user.wa_jid,
                targets: targets.rows.map((r) => r.group_id), text: arg,
            });
            await reply(user, `✅ Annonce programmée sur ${targets.rows.length} groupe(s).`);
            return true;
        }

        case '/groupes': {
            const res = await pool.query(
                `SELECT g.id AS group_id, g.subject, g.participants_count, s.group_id IS NOT NULL AS selected
                 FROM user_groups ug JOIN whatsapp_groups g ON g.id = ug.group_id
                 LEFT JOIN user_selected_groups s ON s.user_id = ug.user_id AND s.group_id = ug.group_id
                 WHERE ug.user_id = $1 ORDER BY g.participants_count DESC NULLS LAST LIMIT 50`,
                [user.id]
            );
            if (res.rows.length === 0) {
                await reply(user, '⚠️ Aucun groupe indexé. Votre compte doit être connecté (onglet WhatsApp du site).');
                return true;
            }
            userStates.set(user.id, { state: 'WAITING_FOR_GROUPS', groups: res.rows });
            await reply(user,
                `⚙️ *SÉLECTION DES GROUPES* (${config.groupeDynamic ? 'dynamique' : MAX_SELECTED_GROUPS + ' max'})\n\n` +
                res.rows.map((g, i) => `[${i + 1}] ${g.subject} (${g.participants_count || 0} membres)${g.selected ? ' ✓' : ''}`).join('\n') +
                '\n\nRépondez avec les numéros (Ex: 1,3,5) ou /cancel.');
            return true;
        }

        case '/sold': {
            const id = parseInt(arg, 10);
            if (Number.isNaN(id)) {
                await reply(user, '⚠️ Usage: /sold [ID]');
                return true;
            }
            const res = await pool.query(
                'UPDATE cars SET is_sold = TRUE WHERE id = $1 AND source_user_id = $2 RETURNING id',
                [id, user.id]
            );
            await reply(user, res.rows.length ? `✅ Véhicule #${id} marqué comme VENDU.` : "⚠️ Cette annonce n'existe pas dans vos données.");
            return true;
        }

        case '/statut': {
            const usage = await pool.query('SELECT * FROM user_usage WHERE user_id = $1', [user.id]);
            const u = usage.rows[0] || {};
            await reply(user,
                '📊 *STATUT DU COMPTE*\n' +
                `🏷️ Palier: ${user.tier}\n` +
                `📦 Stock max: ${config.maxStock === null ? 'Illimité' : config.maxStock}\n` +
                `🔍 Recherches: ${u.check_count || 0}/${config.maxCheckWeek === null ? '∞' : config.maxCheckWeek} cette semaine\n` +
                `📤 Publications: ${u.post_count || 0}/${config.maxPostDay === null ? '∞' : config.maxPostDay} aujourd'hui\n` +
                `🤝 Partage plateforme: ${user.share_consent ? 'ON' : 'OFF'} (/partage on|off)`);
            return true;
        }

        case '/details': {
            const id = parseInt(arg, 10);
            const res = await pool.query('SELECT * FROM cars WHERE id = $1', [id]);
            const car = res.rows[0];
            if (!car) {
                await reply(user, '⚠️ Véhicule introuvable.');
                return true;
            }
            const own = car.source_user_id === user.id || config.detailsScope === 'global';
            await reply(user,
                `📋 *DÉTAILS #${car.id}*\n` +
                `🚘: ${car.type === 'ACHAT' ? 'RECHERCHE' : 'VENTE'} | ${car.model}\n` +
                `Année: ${car.year || 'N/A'} | ${car.characteristics || 'N/A'}\n` +
                `💰: ${car.price_text}\n📍: ${car.city || 'N/A'}\n` +
                `📞: ${own ? (car.phone || car.sender_jid || 'N/A') : 'via la plateforme'}\n` +
                `📊: ${car.is_sold ? 'VENDU' : 'DISPONIBLE'}`);
            return true;
        }

        default:
            return false;
    }
}

module.exports = { handleOwnerCommand, parseResearch, formatCarFeed, HELP };
