/**
 * Background jobs of the API process: quotes (every 15 min), hub promotion
 * (hourly), digest (once a day at DIGEST_HOUR, server time), feed pruning
 * (nightly). Disabled with KARS_JOBS=0 (tests, workers that only serve).
 */
const { computeQuotes } = require('./marketQuotes');
const { runHubPromotionPass } = require('./hubPromotion');
const { runDailyDigest, DIGEST_HOUR } = require('./digest');
const { pruneActivity } = require('./activity');
const { runTrialReminders } = require('./trialReminders');
const { acquireLock, releaseLock } = require('../../shared/database/main_db');

const timers = [];
const log = (name, result) => console.log(new Date().toISOString(), `⏱️ [jobs] ${name}: ${JSON.stringify(result)}`);

async function every(name, ms, fn) {
    const run = async () => {
        let locked = false;
        try {
            locked = await acquireLock(`kars_job_${name}`);
            if (!locked) return;
            log(name, await fn());
        } catch (err) {
            console.error(`❌ [jobs] ${name}: ${err.message}`);
        } finally {
            if (locked) await releaseLock(`kars_job_${name}`).catch(() => {});
        }
    };
    await run();
    const t = setInterval(run, ms);
    t.unref?.();
    timers.push(t);
}

function startJobs() {
    if (process.env.KARS_JOBS === '0') return null;
    every('quotes', 15 * 60000, computeQuotes);
    every('promotion', 60 * 60000, runHubPromotionPass);
    every('prune', 24 * 3600000, pruneActivity);
    every('trialReminders', 6 * 3600000, runTrialReminders);
    // The digest is hourly-checked and sends once a day, at DIGEST_HOUR.
    let lastDigestDay = null;
    const t = setInterval(async () => {
        const now = new Date();
        if (now.getHours() !== DIGEST_HOUR || lastDigestDay === now.getDate()) return;
        lastDigestDay = now.getDate();
        try { log('digest', await runDailyDigest()); } catch (err) { console.error(`❌ [jobs] digest: ${err.message}`); }
    }, 60 * 1000);
    t.unref?.();
    timers.push(t);
    console.log('⏱️ [jobs] scheduled');
    return timers;
}

function stopJobs() {
    for (const t of timers.splice(0)) clearInterval(t);
}

module.exports = { startJobs, stopJobs };
