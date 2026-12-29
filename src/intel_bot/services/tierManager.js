// Tier enforcement and usage tracking layer for commands
const { pool } = require('../../../src/shared/database/main_db');
const redis = require('../../../../node_modules/ioredis');

const redisClient = new redis({ host: 'localhost', port: 6379 });

const TIER_CONFIGS = {
    OBSERVER: {
        maxStock: 0,
        maxCheckWeek: 3,
        maxAlertSlots: 1,
        alertDelayMinutes: 180,
        maxPostDay: 0,
        groupeDynamic: false,
        demandeHistoryDays: 1,
        detailsScope: 'none'
    },
    ASSOCIATE: {
        maxStock: 10,
        maxCheckWeek: 10,
        maxAlertSlots: 2,
        alertDelayMinutes: 60,
        maxPostDay: 3,
        groupeDynamic: false,
        demandeHistoryDays: 3,
        detailsScope: 'own'
    },
    SYNDICATE: {
        maxStock: null,
        maxCheckWeek: 200,
        maxAlertSlots: 5,
        alertDelayMinutes: 0,
        maxPostDay: null,
        groupeDynamic: true,
        demandeHistoryDays: 30,
        detailsScope: 'global'
    }
};

async function getUserTierConfig(phoneNumber) {
    try {
        const res = await pool.query('SELECT tier FROM users WHERE phone_number = $1', [phoneNumber]);
        const tier = res.rows[0]?.tier || 'OBSERVER';
        return TIER_CONFIGS[tier] || TIER_CONFIGS.OBSERVER;
    } catch {
        return TIER_CONFIGS.OBSERVER;
    }
}

async function getOrCreateUsage(userId) {
    const res = await pool.query('SELECT * FROM user_usage WHERE user_id = $1', [userId]);
    if (res.rows.length === 0) {
        const created = await pool.query(
            'INSERT INTO user_usage (user_id) VALUES ($1) RETURNING *',
            [userId]
        );
        return created.rows[0];
    }
    return res.rows[0];
}

function getWeekStart() {
    const d = new Date();
    const day = d.getDay();
    const diff = d.getDate() - day + (day === 0 ? -6 : 1);
    return new Date(d.setDate(diff)).toISOString().split('T')[0];
}

function getDayStart() {
    return new Date().toISOString().split('T')[0];
}

async function checkWeeklyCheckLimit(userId, config) {
    if (config.maxCheckWeek === null) return { allowed: true };
    
    const usage = await getOrCreateUsage(userId);
    const weekKey = getWeekStart();
    
    if (usage.check_week_start !== weekKey) {
        await pool.query('UPDATE user_usage SET check_count = 0, check_week_start = $1 WHERE user_id = $2', [weekKey, userId]);
        return { allowed: true };
    }
    
    if (usage.check_count >= config.maxCheckWeek) {
        return { 
            allowed: false, 
            reason: `Limite hebdomadaire de ${config.maxCheckWeek} recherches atteinte.` 
        };
    }
    
    return { allowed: true };
}

async function incrementCheckCount(userId) {
    const usage = await getOrCreateUsage(userId);
    const weekKey = getWeekStart();
    if (usage.check_week_start !== weekKey) {
        await pool.query('UPDATE user_usage SET check_count = 1, check_week_start = $1 WHERE user_id = $2', [weekKey, userId]);
    } else {
        await pool.query('UPDATE user_usage SET check_count = check_count + 1 WHERE user_id = $1', [userId]);
    }
}

async function checkPostDayLimit(userId, config) {
    if (config.maxPostDay === null) return { allowed: true };
    
    const usage = await getOrCreateUsage(userId);
    const today = getDayStart();
    
    if (usage.post_day !== today) {
        await pool.query('UPDATE user_usage SET post_count = 0, post_day = $1 WHERE user_id = $2', [today, userId]);
        return { allowed: true };
    }
    
    if (usage.post_count >= config.maxPostDay) {
        return { 
            allowed: false, 
            reason: `Limite quotidienne de ${config.maxPostDay} publications atteinte.` 
        };
    }
    
    return { allowed: true };
}

async function getActiveAlertCount(userId) {
    const res = await pool.query('SELECT COUNT(*) as count FROM alerts_v2 WHERE user_id = $1 AND is_active = TRUE', [userId]);
    return parseInt(res.rows[0]?.count || 0);
}

async function getActiveStockCount(userId) {
    const res = await pool.query('SELECT COUNT(*) as count FROM cars WHERE user_id = $1 AND is_sold = FALSE', [userId]);
    return parseInt(res.rows[0]?.count || 0);
}

module.exports = {
    TIER_CONFIGS,
    getUserTierConfig,
    checkWeeklyCheckLimit,
    incrementCheckCount,
    checkPostDayLimit,
    getActiveAlertCount,
    getActiveStockCount
};