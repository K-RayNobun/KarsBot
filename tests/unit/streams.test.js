const test = require('node:test');
const assert = require('node:assert/strict');
const { StreamConsumer, fieldsToObject } = require('../../src/shared/redis/streams');
const { createFakeRedis } = require('./helpers/fakeRedis');

const quiet = { log() {}, warn() {}, error() {} };

function makeConsumer(redis) {
    return new StreamConsumer({
        stream: 'wa:kars:inbound', group: 'kars_group', redis, blockingRedis: redis,
        blockMs: 10, count: 10, maxDeliveryAttempts: 2, dlqStream: 'wa:kars:dlq', logger: quiet,
    });
}

async function waitFor(fn, timeoutMs = 2000) {
    const start = Date.now();
    for (;;) {
        if (fn()) return;
        if (Date.now() - start > timeoutMs) throw new Error('timeout');
        await new Promise((r) => setTimeout(r, 10));
    }
}

test('fieldsToObject pairs fields and values', () => {
    assert.deepEqual(fieldsToObject(['payload', '{"a":1}', 'source', 'x']), { payload: '{"a":1}', source: 'x' });
    assert.deepEqual(fieldsToObject(null), {});
});

test('a processed entry is acknowledged and deleted', async () => {
    const redis = createFakeRedis();
    const consumer = await makeConsumer(redis).init();
    const seen = [];
    const loop = consumer.start(async (payload, meta) => { seen.push({ payload, meta }); });
    await redis.xadd('wa:kars:inbound', '*', 'payload', JSON.stringify({ text: 'hello' }));
    await waitFor(() => seen.length === 1);
    await consumer.stop(); await loop;
    assert.equal(seen[0].payload.text, 'hello');
    assert.equal(redis._store.get('wa:kars:inbound').length, 0, 'entry deleted after ack');
    assert.equal(redis._pel.size, 0, 'nothing left pending');
    assert.ok(redis.calls.some((c) => c[0] === 'xgroup' && c[1] === 'wa:kars:inbound' && c[2] === 'kars_group'));
});

test('a failing handler is retried, then dead-lettered and acknowledged', async () => {
    const redis = createFakeRedis();
    const consumer = await makeConsumer(redis).init();
    // A failed entry stays pending until a reclaim sweep picks it up again.
    consumer.claimIntervalMs = 30;
    const loop = consumer.start(async () => { throw new Error('boom'); });
    await redis.xadd('wa:kars:inbound', '*', 'payload', JSON.stringify({ text: 'x' }));
    await waitFor(() => redis._store.get('wa:kars:dlq')?.length === 1);
    await consumer.stop(); await loop;
    const dlq = redis._store.get('wa:kars:dlq')[0][1];
    assert.equal(dlq[1], '{"text":"x"}');
    assert.equal(dlq[dlq.indexOf('reason') + 1], 'boom');
    assert.equal(redis._pel.size, 0);
    assert.equal(consumer.stats.deadLettered, 1);
});

test('a malformed payload goes straight to the dead-letter stream', async () => {
    const redis = createFakeRedis();
    const consumer = await makeConsumer(redis).init();
    let called = 0;
    const loop = consumer.start(async () => { called += 1; });
    await redis.xadd('wa:kars:inbound', '*', 'payload', '{not json');
    await waitFor(() => redis._store.get('wa:kars:dlq')?.length === 1);
    await consumer.stop(); await loop;
    assert.equal(called, 0, 'handler never called for malformed JSON');
});

test('reclaim re-delivers entries left pending by a dead consumer', async () => {
    const redis = createFakeRedis();
    const consumer = await makeConsumer(redis).init();
    await redis.xadd('wa:kars:inbound', '*', 'payload', JSON.stringify({ text: 'again' }));
    // Simulate a crash after the read: entry in the PEL, never acknowledged.
    await redis.xreadgroup('GROUP', 'kars_group', 'dead_consumer', 'COUNT', 10, 'BLOCK', 1, 'STREAMS', 'wa:kars:inbound', '>');
    assert.equal(redis._pel.size, 1);
    let reclaimed = 0;
    await consumer.reclaimPending(async () => { reclaimed += 1; });
    assert.equal(reclaimed, 1);
    assert.equal(redis._pel.size, 0, 'acknowledged once handled');
});

test('constructor validates its contract', () => {
    assert.throws(() => new StreamConsumer({ stream: '', group: 'g' }), TypeError);
    assert.throws(() => new StreamConsumer({ stream: 's', group: '' }), TypeError);
});
