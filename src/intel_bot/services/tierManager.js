// Tier limits: read from user_tier_limits (single source of truth shared with
// the API), constants only as a fallback when the table is unreachable.
const { pool } = require('../../shared/database/main_db');
require('dotenv').config();

const TIER_CONFIGS = {
    OBSERVER: { maxStock: 0, maxCheckWeek: 3, maxAlertSlots: 1, alertDelayMinutes: 180, maxPostDay: 0, groupeDynamic: false, demandeHistoryDays: 1, detailsScope: 'none' },
    ASSOCIATE: { maxStock: 10, maxCheckWeek: 10, maxAlertSlots: 2, alertDelayMinutes: 60, maxPostDay: 3, groupeDynamic: false, demandeHistoryDays: 3, detailsScope: 'own' },
    SYNDICATE: { maxStock: null, maxCheckWeek: 200, maxAlertSlots: 5, alertDelayMinutes: 0, maxPostDay: null, groupeDynamic: true, demandeHistoryDays: 30, detailsScope: 'global' },
};

const KEY_MAP = {
    max_stock: 'maxStock', max_check_week: 'maxCheckWeek', max_alert_slots: 'maxAlertSlots',
    alert_delay_minutes: 'alertDelayMinutes', max_post_day: 'maxPostDay', groupe_dynamic: 'groupeDynamic',
    demande_history_days: 'demandeHistoryDays', details_scope: 'detailsScope',
};

const cache = new Map();

async function getTierLimits(tier) {
    const name = String(tier || 'OBSERVER').toUpperCase();
    if (!TIER_CONFIGS[name]) return { ...TIER_CONFIGS.OBSERVER };
    if (cache.has(name)) return cache.get(name);
    let config = { ...TIER_CONFIGS[name] };
    try {
        const res = await pool.query('SELECT * FROM user_tier_limits WHERE tier = $1', [name]);
        const row = res.rows[0];
        if (row) {
            for (const [col, key] of Object.entries(KEY_MAP)) {
                if (row[col] !== undefined && row[col] !== null) config[key] = row[col];
            }
        }
        cache.set(name, config);
    } catch (_) {
        // table unreachable: documented defaults apply
    }
    return config;
}

async function getUserTierConfig(user) {
    if (!user) return getTierLimits('OBSERVER');
    if (typeof user === 'string') {
        // A tier name (from the JWT) resolves directly; anything else is an
        // account identifier to look up.
        if (TIER_CONFIGS[String(user).toUpperCase()]) return getTierLimits(user);
        try {
            const res = await pool.query('SELECT tier FROM users WHERE id = $1 OR wa_jid = $1 OR phone_number = $1', [user, user, user]);
            return getTierLimits(res.rows[0]?.tier);
        } catch (_) {
            return getTierLimits('OBSERVER');
        }
    }
    return getTierLimits(user.tier);
}

async function getOrCreateUsage(userId) {
    const res = await pool.query('SELECT * FROM user_usage WHERE user_id = $1', [userId]);
    if (res.rows.length === 0) {
        try {
            const created = await pool.query('INSERT INTO user_usage (user_id) VALUES ($1) RETURNING *', [userId]);
            return created.rows[0];
        } catch (err) {
            const again = await pool.query('SELECT * FROM user_usage WHERE user_id = $1', [userId]);
            return again.rows[0];
        }
    }
    return res.rows[0];
}

function isoDate(d) {
    return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().split('T')[0];
}
function getWeekStart() {
    const d = new Date();
    const day = d.getDay();
    const diff = d.getDate() - day + (day === 0 ? -6 : 1);
    return isoDate(new Date(d.setDate(diff)));
}
function getDayStart() {
    return isoDate(new Date());
}

async function checkWeeklyCheckLimit(userId, config) {
    if (config.maxCheckWeek === null) return { allowed: true };
    const usage = await getOrCreateUsage(userId);
    const weekKey = getWeekStart();
    if (usage.check_week_start && isoDate(new Date(usage.check_week_start)) !== weekKey) {
        await pool.query('UPDATE user_usage SET check_count = 0, check_week_start = $1 WHERE user_id = $2', [weekKey, userId]);
        return { allowed: true };
    }
    if ((usage.check_count || 0) >= config.maxCheckWeek) {
        return { allowed: false, reason: `Limite hebdomadaire de ${config.maxCheckWeek} recherches atteinte.` };
    }
    return { allowed: true };
}

async function incrementCheckCount(userId) {
    const usage = await getOrCreateUsage(userId);
    const weekKey = getWeekStart();
    if (usage.check_week_start && isoDate(new Date(usage.check_week_start)) !== weekKey) {
        await pool.query('UPDATE user_usage SET check_count = 1, check_week_start = $1 WHERE user_id = $2', [weekKey, userId]);
    } else {
        await pool.query('UPDATE user_usage SET check_count = COALESCE(check_count, 0) + 1 WHERE user_id = $1', [userId]);
    }
}

async function checkPostDayLimit(userId, config) {
    if (config.maxPostDay === null) return { allowed: true };
    const usage = await getOrCreateUsage(userId);
    const today = getDayStart();
    if (usage.post_day && isoDate(new Date(usage.post_day)) !== today) {
        await pool.query('UPDATE user_usage SET post_count = 0, post_day = $1 WHERE user_id = $2', [today, userId]);
        return { allowed: true };
    }
    if ((usage.post_count || 0) >= config.maxPostDay) {
        return { allowed: false, reason: `Limite quotidienne de ${config.maxPostDay} publications atteinte.` };
    }
    return { allowed: true };
}

async function incrementPostCount(userId) {
    await getOrCreateUsage(userId);
    await pool.query('UPDATE user_usage SET post_count = COALESCE(post_count, 0) + 1 WHERE user_id = $1', [userId]);
}

async function getActiveAlertCount(userId) {
    const res = await pool.query('SELECT COUNT(*)::int AS count FROM wanted_cars WHERE user_id = $1 AND is_active = TRUE', [userId]);
    return res.rows[0]?.count || 0;
}

async function getActiveStockCount(userId) {
    const res = await pool.query(
        'SELECT COUNT(*)::int AS count FROM cars WHERE source_user_id = $1 AND type = $2 AND is_sold = FALSE AND sender_jid = $3',
        [userId, 'VENTE', 'MANUAL_ENTRY']
    );
    return res.rows[0]?.count || 0;
}

function clearTierCache() {
    cache.clear();
}

module.exports = {
    TIER_CONFIGS,
    getTierLimits,
    getUserTierConfig,
    checkWeeklyCheckLimit,
    incrementCheckCount,
    checkPostDayLimit,
    incrementPostCount,
    getActiveAlertCount,
    getActiveStockCount,
    clearTierCache,
};
