/**
 * Trial reminder (product brief §9.3): no permanent countdown, no banner.
 * Fifteen days before a free trial ends, one neutral notification says what
 * will change — and says it once.
 */
const { pool } = require('../../shared/database/main_db');
const { TRIAL_BASE_DAYS, FREE_ACTIVE_STOCK } = require('./tierManager');
const { createNotification } = require('./matching');

const REMINDER_DAYS = 15;
const ENDS_IN = `(u.trial_started_at + (${TRIAL_BASE_DAYS} + COALESCE(u.trial_extra_days, 0)) * INTERVAL '1 day')`;

async function runTrialReminders() {
    const due = await pool.query(
        `SELECT u.id, ${ENDS_IN} AS ends_at FROM users u
         WHERE u.is_visitor = FALSE AND (u.plan_paid_until IS NULL OR u.plan_paid_until < NOW())
           AND ${ENDS_IN} BETWEEN NOW() AND NOW() + INTERVAL '${REMINDER_DAYS} days'
           AND NOT EXISTS (SELECT 1 FROM notifications n WHERE n.user_id = u.id AND n.type = 'TRIAL_ENDING' AND n.created_at >= u.trial_started_at)`,
        []
    );
    let sent = 0;
    for (const row of due.rows) {
        const date = new Date(row.ends_at).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
        await createNotification(
            row.id, 'TRIAL_ENDING', 'Votre essai gratuit arrive à échéance',
            `Votre période d'essai se termine le ${date}. Ensuite, vous continuez gratuitement avec ${FREE_ACTIVE_STOCK} voitures publiées à la fois. Rien ne change sans votre décision.`,
            {}
        ).catch(() => {});
        sent += 1;
    }
    return { reminded: sent };
}

module.exports = { runTrialReminders, REMINDER_DAYS };
