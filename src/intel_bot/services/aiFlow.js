/**
 * Extraction pipeline: oldest unprocessed batch of ONE owner -> dedupe
 * within the owner -> LLM extraction -> listings + matching -> mark processed.
 * The batch belongs to a single tenant so extracted cars never leak to another.
 */
const {
    pool, getReadyPool, nextUnprocessedBatch, generateTextHash,
    saveFormulatedMessages, markMessagesAsProcessed,
} = require('../../shared/database/main_db');
const { extractCarData } = require('./extractor');
const { matchNewCar } = require('./matching');
const { recordActivity } = require('./activity');
const { attachQuote } = require('./marketQuotes');

let running = false;

function normalize(text) {
    return String(text || '').replace(/\s+/g, ' ').trim().toLowerCase();
}

async function runAIFlow({ limit = 40 } = {}) {
    if (running) return { skipped: true, reason: 'already running' };
    running = true;
    try {
        await getReadyPool();
        const { ownerId, messages } = await nextUnprocessedBatch(limit);
        if (!ownerId || messages.length === 0) {
            return { processed: 0, droppedDuplicates: 0, extractedCount: 0 };
        }

        // Exact duplicates already processed for this owner are dropped
        // without a model call; duplicates inside the batch keep one copy.
        const normTexts = messages.map((m) => normalize(m.text_content));
        let known = new Set();
        if (normTexts.length > 0) {
            const hashes = [...new Set(normTexts.map(generateTextHash))];
            const knownRows = await pool.query(
                `SELECT DISTINCT text_hash FROM raw_messages WHERE source_user_id = $1 AND processed = TRUE AND text_hash = ANY($2::text[])`,
                [ownerId, hashes]
            );
            known = new Set(knownRows.rows.map((r) => r.text_hash));
        }

        const duplicates = [];
        const unique = [];
        const seenInBatch = new Set();
        messages.forEach((m, i) => {
            const hash = generateTextHash(normTexts[i]);
            if (known.has(hash) || seenInBatch.has(hash)) duplicates.push(m.id);
            else {
                seenInBatch.add(hash);
                unique.push(m);
            }
        });
        if (duplicates.length > 0) await markMessagesAsProcessed(duplicates);

        let extracted = [];
        if (unique.length > 0) {
            const formatted = unique.map((m) => ({
                id: m.id,
                sender: m.sender,
                time: m.time,
                group: m.group_id,
                text: m.text_content,
                media_ids: Array.isArray(m.media_ids) ? m.media_ids : JSON.parse(m.media_ids || '[]'),
            }));
            extracted = (await extractCarData(formatted)) || [];
            const { filterBlocked } = require('./trust');
            extracted = await filterBlocked(extracted);
            const saved = await saveFormulatedMessages(extracted, unique, ownerId, (car) => matchNewCar(car, ownerId));
            if (saved.length) await recordExtractions(saved, ownerId).catch((err) => console.error(`❌ [activity] ${err.message}`));
            // Marked processed only after persistence succeeded: a crash
            // before this line leaves the batch to be redone, never lost.
            await markMessagesAsProcessed(unique.map((m) => m.id));
            return { processed: unique.length, droppedDuplicates: duplicates.length, extractedCount: saved.length, ownerId };
        }
        return { processed: 0, droppedDuplicates: duplicates.length, extractedCount: 0, ownerId };
    } finally {
        running = false;
    }
}

/**
 * Every extracted listing is a dated event of the live feed. The member is
 * named ("Jean M. a repéré...") only when he accepted to appear in the feed;
 * otherwise the event counts in the hub totals without a name. A listing far
 * under its market quote is an opportunity: its own event, always dated.
 */
async function recordExtractions(cars, ownerId) {
    const owner = (await pool.query('SELECT id, full_name, identifier, activity_visible FROM users WHERE id = $1', [ownerId])).rows[0];
    for (const car of cars) {
        if (car.type === 'VENTE') {
            const opportunity = await attachQuote(car).catch(() => null);
            if (opportunity) {
                const row = (await pool.query('SELECT cote_median FROM cars WHERE id = $1', [car.id])).rows[0];
                const delta = row && row.cote_median ? Math.round(((Number(car.price) - Number(row.cote_median)) / Number(row.cote_median)) * 100) : null;
                await recordActivity({ type: 'OPPORTUNITY_DETECTED', user: owner, carId: car.id, scope: 'collective', payload: { model: car.model, delta_pct: delta }, emit: false }).catch(() => {});
            }
        }
        await recordActivity({
            type: car.type === 'ACHAT' ? 'NEW_DEMAND' : 'NEW_AD', user: owner, carId: car.id, scope: 'collective', emit: false,
            payload: { model: car.model, price_text: car.price_text, city: car.city },
        }).catch(() => {});
    }
}

module.exports = { runAIFlow, recordExtractions };
