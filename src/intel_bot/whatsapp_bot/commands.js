const Redis = require('ioredis');
const { Queue } = require('bullmq');
const { pool } = require('../../../src/shared/database/main_db');

require('dotenv').config();

const redisHost = process.env.REDIS_HOST || 'localhost';
const redisPort = parseInt(process.env.REDIS_PORT) || 6379;

const redis = new Redis({ host: redisHost, port: redisPort });
const broadcastQueue = new Queue('broadcastQueue', { 
    connection: { host: redisHost, port: redisPort } 
});

const { 
    getUserTierConfig, 
    checkWeeklyCheckLimit, 
    incrementCheckCount,
    checkPostDayLimit,
    getActiveAlertCount,
    getActiveStockCount 
} = require('../../services/tierManager');

const userStates = {};

function getNormalizedPhone(jid) {
    const rawNumber = jid.split('@')[0];
    return rawNumber.startsWith('+') ? rawNumber : `+${rawNumber}`;
}

function formatCarFeed(cars, maxAgeDays = null) {
    if (!cars || cars.length === 0) {
        return "Aucun résultat trouvé pour le moment.";
    }
    return cars.map(car => {
        return `📌 *${car.type === 'ACHAT' ? 'DEMANDE' : 'VENTE'} #${car.id}*\n` +
               `🚘 Modèle: ${car.model} (${car.year || 'N/A'})\n` +
               `💰 Prix: ${car.price_text}\n` +
               `📍 Ville: ${car.city || 'N/A'}\n` +
               `📞 Contact: ${car.sender_jid || 'N/A'}\n` +
               `-----------------------------------------`;
    }).join('\n\n');
}

function formatTierStatus(config, user) {
    const lines = [
        `📊 *STATUT DU COMPTE*`,
        `🏷️ Tier: ${user.tier}`,
        `\n📦 *Stock*:`,
        `   Max véhicules: ${config.maxStock === null ? 'Illimité' : config.maxStock}`
    ];
    
    if (user.tier === 'ASSOCIATE') {
        lines.push(`\n🔍 *Recherches (/check)*:`);
        lines.push(`   Quota hebdomadaire: ${config.maxCheckWeek}`);
    } else if (user.tier === 'SYNDICATE') {
        lines.push(`\n🔍 *Recherches (/check)*:`);
        lines.push(`   Quota hebdomadaire: ${config.maxCheckWeek}`);
    }
    
    if (user.tier === 'OBSERVER') {
        lines.push(`\n⚠️ Tier Observateur: Limité à 3 recherches/semaine.`);
    }
    
    return lines.join('\n');
}

async function handlePrivateCommand(sock, msg, text, senderJid) {
    const textClean = text.trim();
    const senderPhone = getNormalizedPhone(senderJid);
    
    if (userStates[senderPhone]) {
        const stateData = userStates[senderPhone];
        
        if (textClean.toLowerCase() === '/cancel') {
            delete userStates[senderPhone];
            await sock.sendMessage(senderJid, { text: "❌ Configuration annulée." });
            return true;
        }
        
        if (stateData.state === 'WAITING_FOR_GROUPS') {
            const selections = textClean.split(',')
                .map(s => parseInt(s.trim()))
                .filter(n => !isNaN(n));
            
            if (selections.length === 0) {
                await sock.sendMessage(senderJid, { 
                    text: "⚠️ Entrée invalide. Répondez avec les numéros séparés par des virgules (Ex: 1,3,4) ou /cancel." 
                });
                return true;
            }
            
            const selectedJids = [];
            const invalidIndices = [];
            
            selections.forEach(idx => {
                const groupObj = stateData.groupsList[idx - 1];
                if (groupObj) selectedJids.push(groupObj.id);
                else invalidIndices.push(idx);
            });
            
            if (invalidIndices.length > 0) {
                await sock.sendMessage(senderJid, { 
                    text: `⚠️ Le(s) numéro(s) [${invalidIndices.join(', ')}] n'existe(nt) pas. Réessayez.` 
                });
                return true;
            }
            
            try {
                let userRes = await pool.query('SELECT * FROM users WHERE phone_number = $1', [senderPhone]);
                let user = userRes.rows[0];
                if (!user) {
                    userRes = await pool.query(
                        'INSERT INTO users (phone_number, tier) VALUES ($1, $2) RETURNING *',
                        [senderPhone, 'ASSOCIATE']
                    );
                    user = userRes.rows[0];
                }
                
                if (stateData.isDynamic) {
                    await pool.query('DELETE FROM user_selected_groups WHERE user_id = $1', [user.id]);
                    for (const groupJid of selectedJids) {
                        await pool.query(
                            'INSERT INTO user_selected_groups (user_id, group_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
                            [user.id, groupJid]
                        );
                    }
                    await sock.sendMessage(senderJid, { 
                        text: `✅ Groupes mis à jour ! ${selectedJids.length} cibles actives.` 
                    });
                } else {
                    if (selectedJids.length > 5) {
                        await sock.sendMessage(senderJid, { text: "⚠️ Limite: 5 groupes max pour les Associate." });
                        return true;
                    }
                    await pool.query('DELETE FROM user_selected_groups WHERE user_id = $1', [user.id]);
                    for (const groupJid of selectedJids) {
                        await pool.query(
                            'INSERT INTO user_selected_groups (user_id, group_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
                            [user.id, groupJid]
                        );
                    }
                    await sock.sendMessage(senderJid, { 
                        text: `✅ Configuration réussie ! ${selectedJids.length} groupes de publication.` 
                    });
                }
                
                delete userStates[senderPhone];
            } catch (dbErr) {
                console.error("❌ Error persisting groups:", dbErr.message);
                await sock.sendMessage(senderJid, { text: "❌ Erreur technique lors de l'enregistrement." });
                delete userStates[senderPhone];
            }
            return true;
        }
    }
    
    if (textClean.startsWith('/')) {
        const parts = textClean.split(' ');
        const command = parts[0].toLowerCase();
        
        let config = await getUserTierConfig(senderPhone);
        
        switch (command) {
            case '/help':
                const helpMsg = 
                    `🤖 *ASSISTANT AUTO KARS - AIDE*\n\n` +
                    `📦 */stock* - Voir votre inventaire\n` +
                    `🔍 */demandes* - Acheteurs actifs\n` +
                    `🔎 */check [marque/modèle]* - Recherche supply\n` +
                    `🔔 */alerte [marque/modèle]* - Créer alerte\n` +
                    `📤 */post [texte]* - Publier auto\n` +
                    `⚙️ */groupes* - Configurer cibles\n` +
                    `📊 */statut* - Voir limites\n` +
                    `🆔 */sold [ID]* - Marquer vendu`;
                await sock.sendMessage(senderJid, { text: helpMsg });
                return true;
                
            case '/stock':
                try {
                    const userRes = await pool.query('SELECT * FROM users WHERE phone_number = $1', [senderPhone]);
                    const user = userRes.rows[0];
                    if (!user) {
                        await sock.sendMessage(senderJid, { text: "ℹ️ Aucun compte. Connectez-vous via le bot WhatsApp." });
                        return true;
                    }
                    
                    const stockCount = await getActiveStockCount(user.id);
                    const tierConfig = await getUserTierConfig(senderPhone);
                    
                    if (tierConfig.maxStock === 0) {
                        await sock.sendMessage(senderJid, { text: "⚠️ Non autorisé pour les observateurs. Connectez votre compte pour accéder au stock." });
                        return true;
                    }
                    
                    const stockRes = await pool.query(
                        'SELECT * FROM cars WHERE user_id = $1 AND is_sold = FALSE ORDER BY created_at DESC LIMIT ' + (tierConfig.maxStock || 50),
                        [user.id]
                    );
                    
                    if (stockRes.rows.length === 0) {
                        await sock.sendMessage(senderJid, { text: "📦 Votre stock est vide." });
                        return true;
                    }
                    
                    const feed = formatCarFeed(stockRes.rows);
                    await sock.sendMessage(senderJid, { text: `📦 *Stock (${stockRes.rows.length}/${tierConfig.maxStock || '∞'}):*\n\n${feed}` });
                } catch (dbErr) {
                    console.error("❌ Error in /stock:", dbErr.message);
                }
                return true;
                
            case '/demandes':
                try {
                    const userRes = await pool.query('SELECT * FROM users WHERE phone_number = $1', [senderPhone]);
                    const user = userRes.rows[0];
                    if (!user) {
                        await sock.sendMessage(senderJid, { text: "ℹ️ Aucun compte." });
                        return true;
                    }
                    
                    const config2 = await getUserTierConfig(senderPhone);
                    const daysLimit = config2.demandeHistoryDays;
                    const cutoffDate = new Date();
                    cutoffDate.setDate(cutoffDate.getDate() - daysLimit);
                    
                    const demandsRes = await pool.query(
                        "SELECT * FROM cars WHERE type = 'ACHAT' AND is_sold = FALSE AND created_at >= $1 ORDER BY created_at DESC LIMIT 20",
                        [cutoffDate.toISOString()]
                    );
                    
                    const feed = formatCarFeed(demandsRes.rows);
                    await sock.sendMessage(senderJid, { text: `📋 *Demandes (${daysLimit}j):*\n\n${feed}` });
                } catch (dbErr) {
                    console.error("❌ Error in /demandes:", dbErr.message);
                }
                return true;
                
            case '/check':
                const query = parts.slice(1).join(' ').trim();
                if (!query) {
                    await sock.sendMessage(senderJid, { text: "⚠️ Usage: /check [marque ou modèle] (Ex: /check Toyota Hilux)" });
                    return true;
                }
                
                try {
                    const limitCheck = await checkWeeklyCheckLimit(1, config);
                    if (!limitCheck.allowed) {
                        await sock.sendMessage(senderJid, { text: `⚠️ ${limitCheck.reason}` });
                        return true;
                    }
                    
                    const searchPattern = `%${query.toLowerCase()}%`;
                    const searchRes = await pool.query(
                        `SELECT * FROM cars WHERE LOWER(model) LIKE $1 AND type = 'VENTE' AND is_sold = FALSE 
                         ORDER BY created_at DESC LIMIT 10`,
                        [searchPattern]
                    );
                    
                    await incrementCheckCount(1);
                    
                    if (searchRes.rows.length === 0) {
                        await sock.sendMessage(senderJid, { text: `🔍 Aucun véhicule "${query}" disponible actuellement.` });
                    } else {
                        await sock.sendMessage(senderJid, { text: `🔍 *Résultats pour "${query}" (${searchRes.rows.length}):*\n\n${formatCarFeed(searchRes.rows)}` });
                    }
                } catch (dbErr) {
                    console.error("❌ Error in /check:", dbErr.message);
                }
                return true;
                
            case '/alerte':
                const alertQuery = parts.slice(1).join(' ').trim();
                if (!alertQuery) {
                    await sock.sendMessage(senderJid, { text: "⚠️ Usage: /alerte [marque/modèle] (Ex: /alerte Toyota)" });
                    return true;
                }
                
                try {
                    const userRes = await pool.query('SELECT * FROM users WHERE phone_number = $1', [senderPhone]);
                    const user = userRes.rows[0];
                    if (!user) {
                        await sock.sendMessage(senderJid, { text: "ℹ️ Aucun compte." });
                        return true;
                    }
                    
                    const userConfig = await getUserTierConfig(senderPhone);
                    const currentAlerts = await getActiveAlertCount(user.id);
                    
                    if (currentAlerts >= userConfig.maxAlertSlots) {
                        await sock.sendMessage(senderJid, { 
                            text: `⚠️ Limite atteinte: ${userConfig.maxAlertSlots} alertes actives max (Tier ${user.tier}).` 
                        });
                        return true;
                    }
                    
                    await pool.query(
                        'INSERT INTO alerts_v2 (user_id, make, model) VALUES ($1, $2, $3)',
                        [user.id, alertQuery.toLowerCase(), alertQuery.toLowerCase()]
                    );
                    
                    const delayText = userConfig.alertDelayMinutes === 0 ? 'Instantanée' : `+${userConfig.alertDelayMinutes}min`;
                    await sock.sendMessage(senderJid, { 
                        text: `✅ Alerte créée pour "${alertQuery}".\n📊 Slots: ${currentAlerts + 1}/${userConfig.maxAlertSlots}\n⏱️ Délai: ${delayText}` 
                    });
                } catch (dbErr) {
                    console.error("❌ Error in /alerte:", dbErr.message);
                }
                return true;
                
            case '/post':
                const postContent = parts.slice(1).join(' ').trim();
                if (!postContent) {
                    await sock.sendMessage(senderJid, { 
                        text: "⚠️ Usage: /post [contenu de l'annonce]" 
                    });
                    return true;
                }
                
                try {
                    const postLimits = await checkPostDayLimit(1, config);
                    if (!postLimits.allowed) {
                        await sock.sendMessage(senderJid, { text: `⚠️ ${postLimits.reason}` });
                        return true;
                    }
                    
                    const targetRes = await pool.query(
                        'SELECT group_id FROM user_selected_groups WHERE user_id = $1',
                        [1]
                    );
                    const targetGroupJids = targetRes.rows.map(row => row.group_id);
                    
                    if (targetGroupJids.length === 0) {
                        await sock.sendMessage(senderJid, { text: "⚠️ Aucun groupe configuré. Utilisez /groupes d'abord." });
                        return true;
                    }
                    
                    await pool.query('UPDATE user_usage SET post_count = post_count + 1 WHERE user_id = $1', [1]);
                    
                    const crypto = require('crypto');
                    const jobId = crypto.randomUUID();
                    
                    await broadcastQueue.add('sendBroadcast', {
                        job_id: jobId,
                        user_id: 1,
                        source_session_jid: senderJid,
                        routing_targets: targetGroupJids,
                        payload_content: { text_body: postContent },
                        retry_count: 0,
                        max_retries: 3
                    });
                    
                    await sock.sendMessage(senderJid, { 
                        text: `✅ Annonce programmée sur ${targetGroupJids.length} groupes !` 
                    });
                } catch (dbErr) {
                    console.error("❌ Error in /post:", dbErr.message);
                }
                return true;
                
            case '/groupes':
                try {
                    const userRes = await pool.query('SELECT * FROM users WHERE phone_number = $1', [senderPhone]);
                    const user = userRes.rows[0];
                    if (!user) {
                        await sock.sendMessage(senderJid, { text: "ℹ️ Aucun compte." });
                        return true;
                    }
                    
                    const userConfig = await getUserTierConfig(senderPhone);
                    const groupsRes = await pool.query("SELECT * FROM whatsapp_groups ORDER BY participants_count DESC LIMIT 50");
                    const groupsList = groupsRes.rows;
                    
                    if (groupsList.length === 0) {
                        await sock.sendMessage(senderJid, { text: "⚠️ Aucun groupe indexé." });
                        return true;
                    }
                    
                    userStates[senderPhone] = {
                        state: 'WAITING_FOR_GROUPS',
                        groupsList: groupsList,
                        isDynamic: userConfig.groupeDynamic
                    };
                    
                    const limitText = userConfig.groupeDynamic ? '(Dynamique - Tier 2)' : '(5 max - Tier 1)';
                    let menuText = `⚙️ *SÉLECTION DES GROUPES* ${limitText}\n\n`;
                    
                    groupsList.forEach((g, i) => {
                        menuText += `[${i + 1}] ${g.subject} (${g.participants_count || 0} membres)\n`;
                    });
                    
                    menuText += `\nRépondez avec les numéros (Ex: 1,3,5) ou /cancel.`;
                    await sock.sendMessage(senderJid, { text: menuText });
                } catch (dbErr) {
                    console.error("❌ Error in /groupes:", dbErr.message);
                }
                return true;
                
            case '/sold':
                const listingId = parseInt(parts[1]?.trim());
                if (isNaN(listingId)) {
                    await sock.sendMessage(senderJid, { text: "⚠️ Usage: /sold [ID]" });
                    return true;
                }
                try {
                    const carRes = await pool.query('SELECT * FROM cars WHERE id = $1', [listingId]);
                    const car = carRes.rows[0];
                    if (!car) {
                        await sock.sendMessage(senderJid, { text: "⚠️ Cette annonce n'existe pas." });
                        return true;
                    }
                    
                    const userRes = await pool.query('SELECT id FROM users WHERE phone_number = $1', [senderPhone]);
                    const user = userRes.rows[0];
                    if (!user) {
                        await sock.sendMessage(senderJid, { text: "ℹ️ Aucun compte." });
                        return true;
                    }
                    
                    await pool.query("UPDATE cars SET is_sold = TRUE, lead_status = 'IGNORED' WHERE id = $1 AND (user_id = $2 OR sender_jid = $3)", 
                        [listingId, user.id, senderPhone]);
                    
                    await sock.sendMessage(senderJid, { 
                        text: `✅ Véhicule #${listingId} marqué comme VENDU.` 
                    });
                } catch (dbErr) {
                    console.error("❌ Error in /sold:", dbErr.message);
                }
                return true;
                
            case '/statut':
                try {
                    const userRes = await pool.query('SELECT * FROM users WHERE phone_number = $1', [senderPhone]);
                    const user = userRes.rows[0];
                    if (!user) {
                        await sock.sendMessage(senderJid, { text: "ℹ️ Aucun compte." });
                        return true;
                    }
                    
                    const finalConfig = await getUserTierConfig(senderPhone);
                    await sock.sendMessage(senderJid, { text: formatTierStatus(finalConfig, user) });
                } catch (dbErr) {
                    console.error("❌ Error in /statut:", dbErr.message);
                }
                return true;
                
            case '/details':
                const detailArg = parts[1]?.trim();
                if (!detailArg) {
                    await sock.sendMessage(senderJid, { text: "⚠️ Usage: /details [ID]" });
                    return true;
                }
                try {
                    const carId = parseInt(detailArg);
                    const carRes = await pool.query('SELECT * FROM cars WHERE id = $1', [carId]);
                    const car = carRes.rows[0];
                    if (!car) {
                        await sock.sendMessage(senderJid, { text: "⚠️ Véhicule introuvable." });
                        return true;
                    }
                    
                    const detailMsg = 
                        `📋 *DÉTAILS #${car.id}*\n` +
                        `🚘: ${car.type} | ${car.model}\n` +
                        `Année: ${car.year || 'N/A'} | Carburant: ${car.characteristics || 'N/A'}\n` +
                        `💰: ${car.price_text}\n` +
                        `📍: ${car.city || 'N/A'}\n` +
                        `📞: ${car.sender_jid || 'N/A'}\n` +
                        `📊 Status: ${car.lead_status}`;
                    await sock.sendMessage(senderJid, { text: detailMsg });
                } catch (dbErr) {
                    console.error("❌ Error in /details:", dbErr.message);
                }
                return true;
        }
    }
    
    return false;
}

module.exports = {
    handlePrivateCommand
};