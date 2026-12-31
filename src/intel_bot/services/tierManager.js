// Tier limits: read from user_tier_limits (single source of truth shared with
// the API), constants only as a fallback when the table is unreachable.
const { pool } = require('../../shared/database/main_db');
require('dotenv').config();

// The latency values (alertDelayMinutes, demandDelayMinutes) are server-side
// rules: they apply, they are never displayed (brief §9.3).
const TIER_CONFIGS = {
    OBSERVER: { maxStock: 0, maxCheckWeek: 3, maxAlertSlots: 1, alertDelayMinutes: 180, maxPostDay: 0, groupeDynamic: false, demandeHistoryDays: 1, detailsScope: 'none', demandDelayMinutes: 1440, hubCars: 0, maxGroups: 0, messageTemplates: 1 },
    ASSOCIATE: { maxStock: 10, maxCheckWeek: 10, maxAlertSlots: 2, alertDelayMinutes: 60, maxPostDay: 3, groupeDynamic: false, demandeHistoryDays: 3, detailsScope: 'own', demandDelayMinutes: 360, hubCars: 2, maxGroups: 5, messageTemplates: 3 },
    BROKER: { maxStock: 30, maxCheckWeek: 50, maxAlertSlots: 5, alertDelayMinutes: 30, maxPostDay: 10, groupeDynamic: false, demandeHistoryDays: 15, detailsScope: 'own', demandDelayMinutes: 60, hubCars: 5, maxGroups: 8, messageTemplates: 5 },
    PREMIUM: { maxStock: 100, maxCheckWeek: 200, maxAlertSlots: 15, alertDelayMinutes: 0, maxPostDay: 30, groupeDynamic: false, demandeHistoryDays: 30, detailsScope: 'global', demandDelayMinutes: 0, hubCars: 10, maxGroups: 12, messageTemplates: 5 },
    SYNDICATE: { maxStock: null, maxCheckWeek: 200, maxAlertSlots: 5, alertDelayMinutes: 0, maxPostDay: null, groupeDynamic: true, demandeHistoryDays: 30, detailsScope: 'global', demandDelayMinutes: 0, hubCars: null, maxGroups: null, messageTemplates: null },
};

const TIERS = Object.keys(TIER_CONFIGS);

const KEY_MAP = {
    max_stock: 'maxStock', max_check_week: 'maxCheckWeek', max_alert_slots: 'maxAlertSlots',
    alert_delay_minutes: 'alertDelayMinutes', max_post_day: 'maxPostDay', groupe_dynamic: 'groupeDynamic',
    demande_history_days: 'demandeHistoryDays', details_scope: 'detailsScope',
    demand_delay_minutes: 'demandDelayMinutes', hub_cars: 'hubCars', max_groups: 'maxGroups',
    message_templates: 'messageTemplates',
};

/** The keys a client is never told: the exact delays stay internal. */
const INTERNAL_KEYS = ['alertDelayMinutes', 'demandDelayMinutes'];

/** What a tier looks like from outside: its limits, without the internal delays. */
function publicTierConfig(config) {
    const out = { ...config };
    for (const k of INTERNAL_KEYS) delete out[k];
    return out;
}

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

/** Trial and plan: the first month is free, each declared sale adds days. */
/** Message templates on the free plan. */
const FREE_TEMPLATES = 1;
const TRIAL_BASE_DAYS = 30;
const TRIAL_BONUS_PER_SALE = 15;
const TRIAL_MAX_DAYS = 45;
/** Cars a member keeps publishing for free once the trial is over. */
const FREE_ACTIVE_STOCK = 2;

function trialDaysLeft(user, now = Date.now()) {
    const start = user?.trial_started_at ? new Date(user.trial_started_at).getTime() : now;
    const granted = TRIAL_BASE_DAYS + (Number(user?.trial_extra_days) || 0);
    const end = start + granted * 86400000;
    if (user?.plan_paid_until && new Date(user.plan_paid_until).getTime() > now) return { daysLeft: null, granted, active: true, paid: true };
    return { daysLeft: Math.max(0, Math.ceil((end - now) / 86400000)), granted, active: end > now, paid: false };
}

/** The stock limit that applies now: full while the plan is active, FREE_ACTIVE_STOCK after. */
async function effectiveStockLimit(userId, config) {
    const res = await pool.query('SELECT trial_started_at, trial_extra_days, plan_paid_until FROM users WHERE id = $1', [userId]);
    const trial = trialDaysLeft(res.rows[0]);
    const full = config.maxStock === null ? Infinity : config.maxStock;
    return trial.active ? full : Math.min(full, FREE_ACTIVE_STOCK);
}

/**
 * Message templates: one on the free plan, the tier's quota (3 to 5) on a
 * paid plan or a higher tier.
 */
async function templatesAllowed(userId, config) {
    const tierQuota = config.messageTemplates === null || config.messageTemplates === undefined ? 1 : Number(config.messageTemplates);
    const res = await pool.query('SELECT trial_started_at, trial_extra_days, plan_paid_until FROM users WHERE id = $1', [userId]);
    if (!res.rows[0]) return 1;
    const trial = trialDaysLeft(res.rows[0]);
    return trial.paid ? Math.max(1, tierQuota) : FREE_TEMPLATES;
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
    TIERS,
    TRIAL_BASE_DAYS,
    TRIAL_BONUS_PER_SALE,
    TRIAL_MAX_DAYS,
    FREE_ACTIVE_STOCK,
    trialDaysLeft,
    effectiveStockLimit,
    templatesAllowed,
    FREE_TEMPLATES,
    publicTierConfig,
};
