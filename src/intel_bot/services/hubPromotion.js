/**
 * Hub promotion: the platform shows the cars a member published to a
 * rotating sample of other members, in-app and in their WhatsApp digest.
 * Fair by construction: a given car is shown once to a given member, and
 * the sample is redrawn at every pass.
 */
const { pool } = require('../../shared/database/main_db');
const { recordActivity } = require('./activity');
const { createNotification, emitToUser } = require('./matching');

const SAMPLE_PER_PASS = parseInt(process.env.HUB_SAMPLE_PER_PASS || '8', 10);
/** One promotion pass per member per day at most. */
const PASS_HOURS = 24;

/** Manual, unsold, recent cars of a member, up to the tier's promoted quota. */
async function promotableCars(ownerId, maxCars) {
    const res = await pool.query(
        `SELECT c.* FROM cars c
         WHERE c.source_user_id = $1 AND c.sender_jid = 'MANUAL_ENTRY' AND c.is_sold = FALSE
           AND c.created_at >= NOW() - INTERVAL '30 days'
         ORDER BY c.created_at DESC`,
        [ownerId]
    );
    return maxCars === null ? res.rows : res.rows.slice(0, Math.max(0, Number(maxCars) || 0));
}

/** How many members saw the promoted cars of one member. */
async function promotionStats(ownerId) {
    const cars = await pool.query(
        `SELECT c.id, c.model, c.created_at,
                (SELECT COUNT(DISTINCT p.shown_user_id)::int FROM hub_promotions p WHERE p.car_id = c.id) AS shown
         FROM cars c WHERE c.source_user_id = $1 AND c.sender_jid = 'MANUAL_ENTRY' AND c.is_sold = FALSE
         ORDER BY c.created_at DESC`,
        [ownerId]
    );
    const total = cars.rows.reduce((n, c) => n + c.shown, 0);
    return { cars: cars.rows, total, members: cars.rows.reduce((set, c) => set + c.shown, 0) };
}

/**
 * One pass: for every member who accepts promotion and owns promotable cars,
 * show them to a fresh sample of other connected members. Never to the
 * owner, never twice to the same member, and not within PASS_HOURS.
 */
async function runHubPromotionPass() {
    const owners = await pool.query(
        `SELECT u.id, u.tier, u.full_name, u.identifier FROM users u
         WHERE u.hub_promotion = TRUE AND u.is_visitor = FALSE AND u.wa_status = 'CONNECTED'
           AND EXISTS (SELECT 1 FROM cars c WHERE c.source_user_id = u.id AND c.sender_jid = 'MANUAL_ENTRY' AND c.is_sold = FALSE)`
    );
    let shown = 0;
    for (const owner of owners.rows) {
        const { getUserTierConfig } = require('./tierManager');
        const config = await getUserTierConfig(owner.tier);
        const cars = await promotableCars(owner.id, config.hubCars);
        if (cars.length === 0) continue;
        const lastPass = await pool.query(
            `SELECT MAX(created_at) AS at FROM hub_promotions WHERE owner_user_id = $1`, [owner.id]
        );
        if (lastPass.rows[0].at && Date.now() - new Date(lastPass.rows[0].at).getTime() < PASS_HOURS * 3600000) continue;

        const audience = await pool.query(
            `SELECT u.id, u.full_name, u.identifier, u.activity_visible, u.language FROM users u
             WHERE u.id <> $1 AND u.is_visitor = FALSE AND u.activity_visible = TRUE
             ORDER BY RANDOM() LIMIT $2`,
            [owner.id, SAMPLE_PER_PASS * cars.length]
        );
        for (const car of cars) {
            for (const member of audience.rows) {
                const ins = await pool.query(
                    `INSERT INTO hub_promotions (car_id, owner_user_id, shown_user_id) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING RETURNING id`,
                    [car.id, owner.id, member.id]
                );
                if (ins.rowCount === 0) continue;
                shown += 1;
                await createNotification(member.id, 'HUB_PROMO', 'Voiture à vendre sur Kars', `${car.model} ${car.year || ''} — ${car.price_text}`, { carId: car.id }).catch(() => {});
                emitToUser(member.id, 'NEW_HUB_PROMO', { car_id: car.id, model: car.model, price_text: car.price_text });
            }
        }
        await recordActivity({ type: 'HUB_PROMOTED', user: owner, carId: null, scope: 'personal', payload: { cars: cars.length, members: audience.rows.length }, emit: false });
    }
    return { owners: owners.rows.length, shown };
}

module.exports = { promotableCars, promotionStats, runHubPromotionPass, SAMPLE_PER_PASS, PASS_HOURS };
