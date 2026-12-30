// Matching engine: new listing -> wanted cars + active platform demands,
// new post -> listing pool. Pure SQL against the platform's own tables.
const { pool } = require('../../shared/database/main_db');

let ioRef = null;
function setSocketIO(io) { ioRef = io; }
function emitToUser(userId, event, data) {
    if (ioRef && userId) ioRef.to(`user_${userId}`).emit(event, data);
}
/** Every signed-in member (the hub room); visitors are not in it. */
function emitToHub(event, data) {
    if (ioRef) ioRef.to('hub').emit(event, data);
}

async function createNotification(userId, type, title, body, { carId = null, postId = null } = {}) {
    if (!userId) return null;
    const res = await pool.query(
        `INSERT INTO notifications (user_id, type, title, body, car_id, post_id)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
        [userId, type, title, body, carId, postId]
    );
    const notification = res.rows[0];
    emitToUser(userId, 'NEW_NOTIFICATION', notification);
    return notification;
}

function yearOf(car) {
    const m = String(car.year || '').match(/\d{4}/);
    return m ? parseInt(m[0], 10) : null;
}

/**
 * Does a listing satisfy a structured demand? Every criterion is optional;
 * a demand without criteria matches every listing of the same type.
 */
function satisfiesDemand(car, demand, type = 'DEMAND') {
    if (!car) return false;
    if (type === 'PROMOTION') {
        // The post promotes a sale; a buyer demand is what it is matched with.
        return car.type === 'ACHAT';
    }
    if (car.type !== 'VENTE' || car.is_sold) return false;
    const make = String(demand.make || '').trim().toUpperCase();
    const model = String(demand.model || '').trim().toUpperCase();
    if (make && car.brand !== make && !String(car.model).toUpperCase().startsWith(make)) return false;
    if (model && !String(car.model).toUpperCase().includes(model)) return false;
    const year = yearOf(car);
    if (demand.min_year != null && year != null && year < Number(demand.min_year)) return false;
    if (demand.max_year != null && year != null && year > Number(demand.max_year)) return false;
    if (demand.budget_max != null && car.price != null && Number(car.price) > Number(demand.budget_max)) return false;
    if (demand.budget_min != null && car.price != null && Number(car.price) < Number(demand.budget_min)) return false;
    const city = String(demand.city || '').trim().toLowerCase();
    if (city && car.city && !String(car.city).toLowerCase().includes(city)) return false;
    return true;
}

/**
 * Called after a listing is inserted for `ownerUserId`.
 *  - alerts the owner when one of his wanted cars shows up in his own feed;
 *  - records the listing as a proposal for every active platform demand it
 *    satisfies (the demand owner is notified, the source owner is not
 *    exposed: he only relays his WhatsApp traffic).
 */
async function matchNewCar(car, ownerUserId) {
    if (!car || !ownerUserId) return { alerts: 0, proposals: 0 };
    const owner = (await pool.query('SELECT id, full_name, identifier, activity_visible FROM users WHERE id = $1', [ownerUserId]).catch(() => ({ rows: [] }))).rows[0] || null;

    let alerts = 0;
    const wanted = await pool.query(
        `SELECT * FROM wanted_cars WHERE user_id = $1 AND is_active = TRUE`,
        [ownerUserId]
    );

    for (const want of wanted.rows) {
        const needle = String(want.model || '').trim().toUpperCase();
        if (!needle || !String(car.model).toUpperCase().includes(needle)) continue;
        const already = await pool.query(
            `SELECT 1 FROM alerts WHERE user_id = $1 AND car_id = $2 LIMIT 1`,
            [ownerUserId, car.id]
        );
        if (already.rows.length > 0) continue;
        await pool.query(
            `INSERT INTO alerts (user_id, car_id, alert_type, message)
             VALUES ($1, $2, 'WANTED_MATCH', $3)`,
            [ownerUserId, car.id, `${car.model} ${car.year || ''} repéré dans vos groupes — ${car.price_text}`]
        );
        alerts += 1;
        await createNotification(ownerUserId, 'WANTED_MATCH', 'Véhicule repéré', `${car.model} ${car.year || ''} — ${car.price_text}${car.city ? ' à ' + car.city : ''}`, { carId: car.id });
        // The alert is the member's own: a personal event of his feed.
        require('./activity').recordActivity({ type: 'ALERT_TRIGGERED', user: owner, carId: car.id, scope: 'personal', payload: { model: car.model }, emit: false }).catch(() => {});
        emitToUser(ownerUserId, 'NEW_ALERT', { car_id: car.id, type: 'WANTED_MATCH', car });
    }

    let proposals = 0;
    const demands = await pool.query(
        `SELECT * FROM platform_posts
         WHERE type = 'DEMAND' AND status = 'ACTIVE'
           AND (expires_at IS NULL OR expires_at > NOW())`
    );
    for (const demand of demands.rows) {
        if (!satisfiesDemand(car, demand)) continue;
        const inserted = await pool.query(
            `INSERT INTO platform_matches (post_id, car_id) VALUES ($1, $2) ON CONFLICT DO NOTHING RETURNING post_id`,
            [demand.id, car.id]
        );
        if (inserted.rows.length === 0) continue;
        proposals += 1;
        if (demand.user_id !== ownerUserId) {
            await createNotification(demand.user_id, 'NEW_PROPOSAL', 'Nouvelle proposition', `${car.model} ${car.year || ''} — ${car.price_text}${car.city ? ' (' + car.city + ')' : ''}`, { carId: car.id, postId: demand.id });
            emitToUser(demand.user_id, 'NEW_PROPOSAL', { post_id: demand.id, car });
        }
    }

    emitToUser(ownerUserId, 'NEW_AD', car);
    return { alerts, proposals };
}

/**
 * Called after a post is created: match it against the listing pool.
 * A DEMAND gets sale listings; a PROMOTION gets buyer demands from the
 * owner's own feed, plus an interest to the listing owner when it is his.
 */
async function matchNewPost(post) {
    if (!post) return 0;
    const rows = await pool.query(
        `SELECT c.* FROM cars c
         WHERE c.is_sold = FALSE AND c.type = $1
         ORDER BY c.created_at DESC LIMIT 400`,
        [post.type === 'DEMAND' ? 'VENTE' : 'ACHAT']
    );
    let matched = 0;
    for (const car of rows.rows) {
        if (!satisfiesDemand(car, post, post.type)) continue;
        const inserted = await pool.query(
            `INSERT INTO platform_matches (post_id, car_id) VALUES ($1, $2) ON CONFLICT DO NOTHING RETURNING post_id`,
            [post.id, car.id]
        );
        if (inserted.rows.length > 0) matched += 1;
    }
    return matched;
}

module.exports = { matchNewCar, matchNewPost, satisfiesDemand, createNotification, setSocketIO, emitToUser, emitToHub };
