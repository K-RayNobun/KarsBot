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
            const saved = await saveFormulatedMessages(extracted, unique, ownerId, (car) => matchNewCar(car, ownerId));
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

module.exports = { runAIFlow };
