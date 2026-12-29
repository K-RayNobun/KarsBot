/** In-memory stand-in for the handful of Redis commands the consumer uses. */
function createFakeRedis() {
    const store = new Map(); // stream -> [[id, [field, value, ...]]]
    const groups = new Map(); // stream -> group
    const pel = new Map(); // stream:group:entryId -> true
    const kv = new Map();
    let idCounter = 0;
    const logs = [];
    let readWaiters = [];

    const redis = {
        calls: logs,
        xgroup(cmd, stream, group, start, ...flags) {
            logs.push(['xgroup', stream, group, start, flags]);
            if (groups.has(stream)) return Promise.reject(new Error('BUSYGROUP Consumer Group name already exists'));
            if (!store.has(stream)) store.set(stream, []);
            groups.set(stream, group);
            return Promise.resolve('OK');
        },
        xadd(stream, id, ...fields) {
            if (!store.has(stream)) store.set(stream, []);
            idCounter += 1;
            const entryId = `${1000 + idCounter}-0`;
            store.get(stream).push([entryId, fields]);
            return Promise.resolve(entryId);
        },
        xreadgroup(groupCmd, group, consumer, countCmd, count, blockCmd, blockMs, streamsCmd, stream, marker) {
            logs.push(['xreadgroup', stream, group, consumer, marker]);
            if (marker !== '>') return Promise.resolve(null);
            const g = groups.get(stream);
            if (!g) return Promise.reject(new Error('NOGROUP No such key'));
            const entries = (store.get(stream) || []).filter(([id]) => !pel.has(`${stream}:${group}:${id}`)).slice(0, count);
            if (entries.length === 0) {
                return new Promise((resolve) => {
                    readWaiters.push(resolve);
                    setTimeout(() => {
                        if (readWaiters.includes(resolve)) {
                            readWaiters = readWaiters.filter((r) => r !== resolve);
                            resolve(null);
                        }
                    }, 20);
                });
            }
            for (const [id] of entries) pel.set(`${stream}:${group}:${id}`, true);
            return Promise.resolve([[stream, entries]]);
        },
        xack(stream, group, ...ids) {
            let n = 0;
            for (const id of ids) {
                const k = `${stream}:${group}:${id}`;
                if (pel.has(k)) { pel.delete(k); n += 1; }
            }
            return Promise.resolve(n);
        },
        xdel(stream, id) {
            const list = store.get(stream) || [];
            store.set(stream, list.filter(([eid]) => eid !== id));
            return Promise.resolve(list.length - store.get(stream).length);
        },
        xautoclaim(stream, group, consumer, minIdle, cursor, countCmd, count) {
            logs.push(['xautoclaim', stream, group, consumer, cursor]);
            const pending = [...pel.keys()].filter((k) => k.startsWith(`${stream}:${group}:`)).map((k) => k.slice(`${stream}:${group}:`.length)).slice(0, count);
            const entries = pending.map((id) => {
                const found = (store.get(stream) || []).find(([eid]) => eid === id);
                return [id, found ? found[1] : null];
            });
            return Promise.resolve(['0-0', entries]);
        },
        incr(key) {
            const v = (kv.get(key) || 0) + 1;
            kv.set(key, v);
            return Promise.resolve(v);
        },
        expire(key, ttl) { logs.push(['expire', key, ttl]); return Promise.resolve(1); },
        del(...keys) { let n = 0; for (const k of keys) { if (kv.delete(k)) n += 1; } return Promise.resolve(n); },
        disconnect() { readWaiters.forEach((r) => r(null)); readWaiters = []; },
        quit() { return Promise.resolve('OK'); },
        _store: store, _kv: kv, _pel: pel,
    };
    return redis;
}
module.exports = { createFakeRedis };
