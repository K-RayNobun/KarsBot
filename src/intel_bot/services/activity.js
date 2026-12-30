/**
 * Activity: one dated row per real thing that happened on the platform, and
 * the live feed built from it. The rule of the hub is absolute: nothing is
 * fabricated. An event enters the collective feed only when its author
 * accepted to appear there; personal events reach their author only.
 */
const { pool } = require('../../shared/database/main_db');
// Required lazily: matching records events too, and the graph must stay acyclic.
function emitters() { return require('./matching'); }

/** Retention of the feed (days). */
const RETENTION_DAYS = 30;
/** Above this many market events in one minute, the feed folds them into one line. */
const FOLD_THRESHOLD = 3;

const MARKET_TYPES = new Set(['NEW_AD', 'NEW_DEMAND']);

/** "Jean M." from a full name; never the phone number; "Membre N°12" otherwise. */
function displayName(user) {
    if (!user) return null;
    const full = String(user.full_name || '').replace(/\s+/g, ' ').trim();
    if (full) {
        const parts = full.split(' ');
        const first = parts[0];
        const last = parts.length > 1 ? parts[parts.length - 1][0] : null;
        return last ? `${first} ${last}.` : first;
    }
    const id = String(user.identifier || '');
    if (id.includes('@')) return id.split('@')[0];
    return `Membre N°${user.id}`;
}

function actorScope(user, wantedScope) {
    if (wantedScope === 'personal') return 'personal';
    return user && user.activity_visible ? 'collective' : 'personal';
}

/**
 * Record an event. `scope` is what the caller proposes; a collective scope is
 * downgraded to personal when the author did not accept to appear in the feed.
 */
async function recordActivity({ type, user = null, carId = null, postId = null, scope = 'personal', payload = {}, emit = true }) {
    if (!type) return null;
    const finalScope = actorScope(user, scope);
    const res = await pool.query(
        `INSERT INTO activity_events (type, user_id, actor_name, car_id, post_id, scope, payload)
         VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
        [type, user?.id || null, user ? displayName(user) : null, carId, postId, finalScope, JSON.stringify(payload)]
    );
    const event = res.rows[0];
    if (emit) {
        const { emitToUser, emitToHub } = emitters();
        if (finalScope === 'collective') emitToHub('NEW_ACTIVITY', present(event));
        else if (user?.id) emitToUser(user.id, 'NEW_ACTIVITY', present(event));
    }
    return event;
}

function present(row) {
    let payload = {};
    try { payload = typeof row.payload === 'string' ? JSON.parse(row.payload) : (row.payload || {}); } catch (_) {}
    const { payload: _p, ...rest } = row;
    return { ...rest, ...payload, is_mine: null };
}

/** Delete events older than the retention window. */
async function pruneActivity() {
    const res = await pool.query(`DELETE FROM activity_events WHERE created_at < NOW() - ($1 * INTERVAL '1 day')`, [RETENTION_DAYS]);
    return res.rowCount;
}

// ------------------------------------------------------------------- feed

/**
 * The live feed. Collective events are readable by every non-visitor member;
 * personal ones by their author only. Successive market events of the same
 * minute are folded ("14 annonces cette minute") above the threshold.
 */
async function getFeed({ userId, visitor = false, scope = 'collective', limit = 30, before = null }) {
    const safeLimit = Math.min(60, Math.max(1, Number(limit) || 30));
    const params = [];
    const conditions = [];
    if (scope === 'personal') {
        params.push(userId);
        conditions.push(`e.user_id = $1`);
    } else if (visitor) {
        // A visitor sees no one else: names are for members.
        params.push(userId);
        conditions.push(`e.scope = 'collective' AND e.user_id = $1`);
    } else {
        conditions.push(`e.scope = 'collective'`);
    }
    if (before) { params.push(parseInt(before, 10) || 0); conditions.push(`e.id < $${params.length}`); }

    const rows = await pool.query(
        `SELECT e.*, c.model AS car_model, c.brand AS car_brand, c.year AS car_year, c.price AS car_price,
                c.price_text AS car_price_text, c.city AS car_city, c.type AS car_type
         FROM activity_events e LEFT JOIN cars c ON c.id = e.car_id
         WHERE ${conditions.join(' AND ')}
         ORDER BY e.id DESC LIMIT $${params.length + 1}`,
        [...params, safeLimit * FOLD_THRESHOLD]
    );
    const events = rows.rows.map((r) => ({ ...present(r), is_mine: r.user_id === userId }));
    return fold(events, safeLimit);
}

/**
 * Fold consecutive market events of one minute into one aggregated line
 * ("14 annonces cette minute") above the threshold; everything else stays
 * as it was recorded. Names and sales are never folded.
 */
function fold(events, limit) {
    const out = [];
    let group = [];
    const flush = () => {
        if (group.length === 0) return;
        if (group.length > FOLD_THRESHOLD) {
            const head = group[0];
            out.push({
                kind: 'AGGREGATE', id: head.id, type: head.type, count: group.length, created_at: head.created_at,
                sample: (group.find((e) => e.car_model) || {}).car_model || null,
                names: [...new Set(group.map((e) => e.actor_name).filter(Boolean))].slice(0, 3),
                scope: 'collective', is_mine: group.some((e) => e.is_mine), before_id: group[group.length - 1].id,
            });
        } else {
            out.push(...group);
        }
        group = [];
    };
    for (const e of events) {
        const minute = Math.floor(new Date(e.created_at).getTime() / 60000);
        const key = MARKET_TYPES.has(e.type) ? `${e.type}-${minute}` : null;
        if (key && group.length && group[0]._key === key) { group.push(e); continue; }
        flush();
        if (key) group = [{ ...e, _key: key }];
        else out.push(e);
    }
    flush();
    return out.slice(0, limit).map(({ _key, ...rest }) => rest);
}

// ------------------------------------------------------------------ stats

/** Live counters, computed on real rows, never inflated. */
async function getHubStats() {
    const res = await pool.query(
        `SELECT
            (SELECT COUNT(*)::int FROM activity_events WHERE type = 'NEW_AD' AND created_at >= CURRENT_DATE) AS ads_today,
            (SELECT COUNT(*)::int FROM activity_events WHERE type = 'NEW_DEMAND' AND created_at >= CURRENT_DATE) AS demands_today,
            (SELECT COUNT(*)::int FROM sales_ledger WHERE created_at >= NOW() - INTERVAL '7 days') AS sales_week,
            (SELECT COUNT(DISTINCT user_id)::int FROM activity_events WHERE user_id IS NOT NULL AND created_at >= NOW() - INTERVAL '24 hours') AS active_members,
            (SELECT COUNT(*)::int FROM activity_events WHERE created_at >= NOW() - INTERVAL '5 minutes') AS last_minutes,
            (SELECT MAX(created_at) FROM activity_events) AS last_event_at`
    );
    const r = res.rows[0];
    return { adsToday: r.ads_today, demandsToday: r.demands_today, salesWeek: r.sales_week, activeMembers: r.active_members, recent: r.last_minutes, lastEventAt: r.last_event_at };
}

module.exports = { recordActivity, displayName, getFeed, getHubStats, pruneActivity, MARKET_TYPES, FOLD_THRESHOLD, RETENTION_DAYS };
