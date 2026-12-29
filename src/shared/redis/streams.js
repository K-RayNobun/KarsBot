/**
 * Redis stream consumer with the Karnas contract: XREADGROUP on a consumer
 * group, XACK after success, XAUTOCLAIM to recover entries a crashed process
 * left pending, and a dead-letter stream once an entry exhausted its tries.
 *
 * Every dependency is injectable so the loop is unit-testable without Redis.
 */
const Redis = require('ioredis');
require('dotenv').config();

const PAYLOAD_FIELD = 'payload';

function buildOptions({ blocking = false } = {}) {
    return {
        host: process.env.REDIS_HOST || 'localhost',
        port: parseInt(process.env.REDIS_PORT || '6379', 10),
        password: process.env.REDIS_PASSWORD || undefined,
        db: parseInt(process.env.REDIS_DB_STREAMS || process.env.REDIS_DB_BOT || '0', 10),
        maxRetriesPerRequest: blocking ? null : 3,
        retryStrategy(times) {
            return Math.min(times * 200, 5000);
        },
    };
}

function createRedisClient(role, options = {}) {
    const client = new Redis(buildOptions(options));
    client.on('error', (err) => {
        if (err.code === 'ECONNREFUSED') return;
        console.error(`[redis:${role}] ${err.message}`);
    });
    return client;
}

function fieldsToObject(fieldArray) {
    const out = {};
    if (!Array.isArray(fieldArray)) return out;
    for (let i = 0; i < fieldArray.length; i += 2) out[fieldArray[i]] = fieldArray[i + 1];
    return out;
}

class StreamConsumer {
    /**
     * @param {object} options
     * @param {string} options.stream stream name
     * @param {string} options.group consumer group name
     * @param {string} [options.consumerName] consumer identity
     * @param {import('ioredis').Redis} [options.redis] non-blocking client
     * @param {import('ioredis').Redis} [options.blockingRedis] blocking client
     * @param {number} [options.blockMs] BLOCK duration of XREADGROUP
     * @param {number} [options.count] entries per XREADGROUP
     * @param {number} [options.maxDeliveryAttempts] before dead-letter
     * @param {number} [options.claimMinIdleMs] idle time before reclaim
     * @param {string} [options.dlqStream]
     * @param {object} [options.logger]
     */
    constructor({
        stream,
        group,
        consumerName,
        redis,
        blockingRedis,
        blockMs = 5000,
        count = 50,
        maxDeliveryAttempts = 3,
        claimMinIdleMs = 60000,
        dlqStream = 'wa:kars:dlq',
        logger = console,
    }) {
        if (!stream || !group) throw new TypeError('StreamConsumer requires stream and group');
        this.stream = stream;
        this.group = group;
        this.consumerName = consumerName || `kars_consumer_${process.pid}`;
        this.ownsClients = !redis;
        this.redis = redis || createRedisClient('kars-commands');
        this.blockingRedis = blockingRedis || createRedisClient('kars-blocking', { blocking: true });
        this.blockMs = blockMs;
        this.count = count;
        this.maxDeliveryAttempts = maxDeliveryAttempts;
        this.claimMinIdleMs = claimMinIdleMs;
        this.claimIntervalMs = 30000;
        this.dlqStream = dlqStream;
        this.logger = logger;
        this._running = false;
        this._loop = null;
        this._lastSweep = Date.now();
        this.stats = { processed: 0, failed: 0, deadLettered: 0, reclaimed: 0 };
    }

    async init() {
        try {
            await this.redis.xgroup('CREATE', this.stream, this.group, '0', 'MKSTREAM');
        } catch (err) {
            if (!String(err.message).includes('BUSYGROUP')) throw err;
        }
        return this;
    }

    /** @param {(payload: object, meta: {entryId: string, raw: string}) => Promise<void>} handler */
    start(handler) {
        if (typeof handler !== 'function') throw new TypeError('start requires a handler');
        if (this._running) return this._loop;
        this._running = true;
        this._loop = this._consume(handler);
        return this._loop;
    }

    async stop() {
        this._running = false;
        if (this.ownsClients) this.blockingRedis.disconnect();
        if (this._loop) {
            try { await this._loop; } catch (_) {}
            this._loop = null;
        }
        if (this.ownsClients) {
            try { await this.redis.quit(); } catch (_) { this.redis.disconnect(); }
        }
    }

    async _consume(handler) {
        try {
            await this.reclaimPending(handler);
        } catch (err) {
            this.logger.error(`[stream:${this.stream}] initial reclaim failed: ${err.message}`);
        }
        this._lastSweep = Date.now();

        while (this._running) {
            let response;
            try {
                response = await this.blockingRedis.xreadgroup(
                    'GROUP', this.group, this.consumerName,
                    'COUNT', this.count, 'BLOCK', this.blockMs,
                    'STREAMS', this.stream, '>'
                );
            } catch (err) {
                if (!this._running) break;
                if (String(err.message).includes('NOGROUP')) {
                    try { await this.init(); } catch (_) {}
                    continue;
                }
                this.logger.error(`[stream:${this.stream}] xreadgroup: ${err.message}`);
                await new Promise((r) => setTimeout(r, 1000));
                continue;
            }

            if (!response || response.length === 0) {
                if (Date.now() - this._lastSweep >= this.claimIntervalMs) {
                    this._lastSweep = Date.now();
                    await this.reclaimPending(handler).catch((err) =>
                        this.logger.error(`[stream:${this.stream}] reclaim: ${err.message}`)
                    );
                }
                continue;
            }

            for (const [, entries] of response) {
                for (const [entryId, fieldArray] of entries) {
                    await this._handle(entryId, fieldArray, handler);
                }
            }
        }
        this.logger.log(`[stream:${this.stream}] consumer stopped`);
    }

    async reclaimPending(handler) {
        let cursor = '0-0';
        let reclaimed = 0;
        for (;;) {
            let result;
            try {
                result = await this.redis.xautoclaim(this.stream, this.group, this.consumerName, this.claimMinIdleMs, cursor, 'COUNT', this.count);
            } catch (err) {
                if (String(err.message).includes('NOGROUP')) return 0;
                throw err;
            }
            const [nextCursor, entries] = result;
            if (Array.isArray(entries)) {
                for (const [entryId, fieldArray] of entries) {
                    if (!fieldArray) {
                        await this.redis.xack(this.stream, this.group, entryId);
                        continue;
                    }
                    reclaimed += 1;
                    await this._handle(entryId, fieldArray, handler);
                }
            }
            if (!nextCursor || nextCursor === '0-0') break;
            cursor = nextCursor;
        }
        if (reclaimed > 0) {
            this.stats.reclaimed += reclaimed;
            this.logger.warn(`[stream:${this.stream}] reclaimed ${reclaimed} pending entr${reclaimed > 1 ? 'ies' : 'y'}`);
        }
        return reclaimed;
    }

    async _handle(entryId, fieldArray, handler) {
        const raw = fieldsToObject(fieldArray)[PAYLOAD_FIELD];
        let payload;
        try {
            payload = JSON.parse(raw);
        } catch (_) {
            await this._deadLetter(entryId, raw, 'malformed-json');
            await this._ack(entryId);
            return;
        }

        try {
            await handler(payload, { entryId, raw });
            this.stats.processed += 1;
        } catch (err) {
            const attempts = await this._bumpAttempts(entryId);
            this.stats.failed += 1;
            this.logger.error(`[stream:${this.stream}] ${entryId} failed (attempt ${attempts}/${this.maxDeliveryAttempts}): ${err.message}`);
            if (attempts >= this.maxDeliveryAttempts) {
                await this._deadLetter(entryId, raw, err.message);
                await this._ack(entryId);
                this.stats.deadLettered += 1;
            }
            return;
        }
        await this._ack(entryId);
    }

    async _ack(entryId) {
        try {
            await this.redis.xack(this.stream, this.group, entryId);
            await this.redis.xdel(this.stream, entryId);
            await this.redis.del(`${this.stream}:retry:${entryId}`);
        } catch (err) {
            this.logger.error(`[stream:${this.stream}] ${entryId} could not be acknowledged: ${err.message}`);
        }
    }

    async _bumpAttempts(entryId) {
        const key = `${this.stream}:retry:${entryId}`;
        const attempts = await this.redis.incr(key);
        if (attempts === 1) await this.redis.expire(key, 3600);
        return attempts;
    }

    async _deadLetter(entryId, raw, reason) {
        await this.redis.xadd(
            this.dlqStream, '*',
            PAYLOAD_FIELD, raw === undefined ? '' : raw,
            'source', this.stream, 'entryId', entryId,
            'reason', String(reason).slice(0, 500),
            'failedAt', new Date().toISOString()
        );
        this.logger.warn(`[stream:${this.stream}] ${entryId} -> ${this.dlqStream} (${reason})`);
    }
}

module.exports = { StreamConsumer, fieldsToObject, createRedisClient, PAYLOAD_FIELD };
