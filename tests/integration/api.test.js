/**
 * Integration test of the API against a real PostgreSQL engine (PGlite, the
 * WASM build of Postgres): the exact schema + migrations of main_db.js, the
 * HTTP routes, tenant isolation, the central platform and the WhatsApp link
 * flow (adapter mocked, Redis not involved).
 *
 *   KARS_SKIP_DB_INIT=1 node --test tests/integration/api.test.js
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

process.env.KARS_SKIP_DB_INIT = '1';
process.env.JWT_SECRET = 'integration-test-secret-0123456789abcdef0123456789';
process.env.NODE_ENV = 'test';
process.env.ALLOW_VISITOR_LOGIN = '1';
process.env.BCRYPT_ROUNDS = '4';

const { PGlite } = require('@electric-sql/pglite');

const ADAPTER_PATH = require.resolve('../../src/intel_bot/whatsapp_bot/karnasAdapter');
const EXTRACTOR_PATH = require.resolve('../../src/intel_bot/services/extractor');

// ------------------------------------------------------------------ fixtures
require.cache[ADAPTER_PATH] = {
    id: ADAPTER_PATH, filename: ADAPTER_PATH, loaded: true,
    exports: {
        ADAPTER_URL: 'http://adapter.test',
        errorOf: (err) => err.message,
        isAdapterError: () => true,
        health: async () => { if (adapterDown) throw new Error('down'); return { status: 'OK' }; },
        connectPairing: async (jid, phone) => {
            if (adapterDown) throw new Error('ECONNREFUSED');
            adapterSessions.set(jid, { status: 'QR_CODE', pairingCode: 'ABCD-1234', phone, connected: false });
            return { success: true, userJid: jid, codeSecret: 'ABCD-1234' };
        },
        connectQr: async (jid) => {
            if (adapterDown) throw new Error('ECONNREFUSED');
            adapterSessions.set(jid, { status: 'QR_CODE', qrBase64: 'data:image/png;base64,AAAA', connected: false });
            return { success: true };
        },
        sessionStatus: async (jid) => {
            if (adapterDown) throw new Error('ECONNREFUSED');
            const s = adapterSessions.get(jid);
            if (!s) return { status: 'NOT_FOUND', connected: false };
            return { status: s.status, connected: s.connected, pairingCode: s.pairingCode || null, qrBase64: s.qrBase64 || null, lastSeen: s.lastSeen || null, method: s.method || 'pairing_code' };
        },
        disconnectSession: async (jid) => { adapterSessions.delete(jid); return { success: true }; },
        sessionGroups: async () => [
            { id: '120363001@g.us', subject: 'Voitures Douala', participantsCount: 120 },
            { id: '120363002@g.us', subject: '4x4 Cameroun', participantsCount: 48 },
            { id: '120363003@g.us', subject: 'Pièces & accès', participantsCount: 300 },
        ],
        sendMessage: async (jid, to, text) => ({ success: true, messageId: `${jid}:${to}:${text.length}` }),
    },
};

// The model is stubbed deterministically from the batch it receives, like a
// real extraction would be.
const LINE_FOR = {
    toyota: '[10:00] | [VENTE] | 237690000001 | TOYOTA RAV4 | 2018 | 12 000 000 FCFA | Douala | [Automatique, Essence] | COMM: N/A | [Sources: MSG_%s]',
    mercedes: '[10:05] | [ACHAT] | 237690000002 | MERCEDES ML350 | N/A | 5 000 000 FCFA | Yaoundé | N/A | COMM: N/A | [Sources: MSG_%s]',
    ford: '[10:10] | [VENTE] | 237690000003 | FORD RANGER | 2021 | 28M FCFA | Douala | [Diesel, Manuel] | COMM: 100k | [Sources: MSG_%s]',
};
require.cache[EXTRACTOR_PATH] = {
    id: EXTRACTOR_PATH, filename: EXTRACTOR_PATH, loaded: true,
    exports: {
        extractCarData: async (messages) => {
            const lines = [];
            messages.forEach((m, i) => {
                const lower = String(m.text || '').toLowerCase();
                for (const [key, line] of Object.entries(LINE_FOR)) {
                    if (lower.includes(key)) lines.push(line.replace('MSG_%s', `MSG_${String(i + 1).padStart(3, '0')}`));
                }
            });
            return lines;
        },
        validateAiJson: () => ({ cars: [] }),
    },
};

const adapterSessions = new Map();
let adapterDown = false;
require.cache[ADAPTER_PATH] = {
    id: ADAPTER_PATH, filename: ADAPTER_PATH, loaded: true,
    exports: {
        ADAPTER_URL: 'http://adapter.test',
        errorOf: (err) => err.message,
        isAdapterError: () => true,
        health: async () => { if (adapterDown) throw new Error('down'); return { status: 'OK' }; },
        connectPairing: async (jid, phone) => {
            if (adapterDown) throw new Error('ECONNREFUSED');
            adapterSessions.set(jid, { status: 'QR_CODE', pairingCode: 'ABCD-1234', phone, connected: false });
            return { success: true, userJid: jid, codeSecret: 'ABCD-1234' };
        },
        connectQr: async (jid) => {
            if (adapterDown) throw new Error('ECONNREFUSED');
            adapterSessions.set(jid, { status: 'QR_CODE', qrBase64: 'data:image/png;base64,AAAA', connected: false });
            return { success: true };
        },
        sessionStatus: async (jid) => {
            if (adapterDown) throw new Error('ECONNREFUSED');
            const s = adapterSessions.get(jid);
            if (!s) return { status: 'NOT_FOUND', connected: false };
            return { status: s.status, connected: s.connected, pairingCode: s.pairingCode || null, qrBase64: s.qrBase64 || null, lastSeen: s.lastSeen || null, method: s.method || 'pairing_code' };
        },
        disconnectSession: async (jid) => { adapterSessions.delete(jid); return { success: true }; },
        sessionGroups: async () => [
            { id: '120363001@g.us', subject: 'Voitures Douala', participantsCount: 120 },
            { id: '120363002@g.us', subject: '4x4 Cameroun', participantsCount: 48 },
            { id: '120363003@g.us', subject: 'Pièces & accès', participantsCount: 300 },
        ],
        sendMessage: async (sessionJid, to, text) => {
            const s = adapterSessions.get(sessionJid);
            if (!s || !s.connected) throw new Error('No active session found');
            return { success: true, messageId: `${sessionJid}:${to}:${text.length}` };
        },
    },
};

let db;
let base;
let server;

function wrap(sql, params) {
    // Same split as node-postgres: with parameters the statement is prepared
    // (single statement), without them the simple protocol allows several.
    // exec() answers an array for plain statements and a Results object for
    // SELECT/INSERT/UPDATE: normalise both to the node-postgres shape.
    // exec() answers one Results object per statement: the caller wants the
    // rows of the last one and the number of rows it touched.
    const norm = (r) => {
        if (Array.isArray(r)) {
            const last = r[r.length - 1] || {};
            return { rows: last.rows || [], affected: r.reduce((n, x) => n + (x.affectedRows || 0), 0) };
        }
        return { rows: r?.rows || [], affected: r?.affectedRows ?? (r?.rows || []).length };
    };
    const hasParams = Array.isArray(params) && params.length > 0;
    const run = hasParams ? db.query(sql, params) : db.exec(sql);
    return run.then(
        (r) => { const n = norm(r); return { rows: n.rows, rowCount: n.affected, fields: [], command: '' }; },
        (err) => { throw err; }
    );
}

function patchPool(pool) {
    pool.query = (sql, params) => wrap(sql, params);
    pool.connect = async () => ({ query: wrap, release() {} });
    pool.on = () => pool;
    return pool;
}

async function freshModule(relPath, pool) {
    const resolved = require.resolve(relPath);
    delete require.cache[resolved];
    const mod = require(resolved);
    if (pool && mod.pool && !mod.pool.__patched) {
        patchPool(mod.pool);
        mod.pool.__patched = true;
    }
    return mod;
}

function connectAdapter(jid, status = 'CONNECTED') {
    const s = adapterSessions.get(jid) || {};
    Object.assign(s, { status, connected: status === 'CONNECTED', pairingCode: null, qrBase64: null, lastSeen: new Date().toISOString() });
    adapterSessions.set(jid, s);
}

async function api(method, url, token, body) {
    const res = await fetch(`${base}${url}`, {
        method,
        headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
        body: body === undefined ? undefined : JSON.stringify(body),
    });
    let data = null;
    const text = await res.text();
    try { data = text ? JSON.parse(text) : null; } catch (_) { data = text; }
    return { status: res.status, data, headers: res.headers };
}

const LEGACY_SCHEMA = fs.readFileSync(path.join(__dirname, 'fixtures/legacy-schema.sql'), 'utf8');

test.before(async () => {
    db = new PGlite();
    await db.waitReady;
    // An OLDER deployment: the schema exactly as it was before this change,
    // with data in it.
    await db.exec(LEGACY_SCHEMA);
    await db.query(`INSERT INTO users (id, phone_number, tier) VALUES (1, '237690000099', 'ASSOCIATE')`);
    await db.query(`INSERT INTO cars (type, model, price_text, user_id, sender_jid) VALUES ('VENTE', 'Legacy Car', '1 FCFA', 1, '237600000000')`);
    await db.query(`INSERT INTO raw_messages (whatsapp_msg_id, sender, time, timestamp, text_content) VALUES ('legacy-1', '237600000000', '10:00', 1700000000, 'legacy text')`);
    // A real deployment's sequences follow its rows; the fixture must too.
    for (const table of ['users', 'cars', 'raw_messages']) {
        await db.query(`SELECT setval(pg_get_serial_sequence($1, 'id'), GREATEST((SELECT MAX(id) FROM ${table} WHERE false OR true), 1))`, [table]);
    }

    ({ pool } = await freshModule('../../src/shared/database/main_db.js'));
    patchPool(pool);
    await pool.query(LEGACY_SCHEMA); // idempotent CREATE TABLE IF NOT EXISTS on the old schema
    await require('../../src/shared/database/main_db').initDatabase();
    // Running the whole bootstrap a second time must be a no-op.
    const againModule = await freshModule('../../src/shared/database/main_db.js');
    patchPool(againModule.pool);
    await againModule.initDatabase();
    // Demand latency by tier is exercised by its own test; the rest of the
    // suite must see demands immediately.
    await pool.query(`UPDATE user_tier_limits SET demand_delay_minutes = 0`);
    const { clearTierCache } = require('../../src/intel_bot/services/tierManager');
    clearTierCache();

    const { app } = require('../../src/intel_bot/website/backend/server');
    server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
    base = `http://127.0.0.1:${server.address().port}/api/intel`;
});

test.after(() => { server.close(); db.close().catch(() => {}); });

// ------------------------------------------------------------------ migrations
test('migrations upgrade the legacy schema in place and keep legacy rows', async () => {
    const cols = (await db.query(`SELECT column_name FROM information_schema.columns WHERE table_name = 'raw_messages' ORDER BY column_name`)).rows.map((r) => r.column_name);
    for (const c of ['source_user_id', 'session_jid', 'is_private', 'push_name']) assert.ok(cols.includes(c), c);
    const cars = (await db.query(`SELECT column_name FROM information_schema.columns WHERE table_name = 'cars'`)).rows.map((r) => r.column_name);
    for (const c of ['source_user_id', 'group_id', 'raw_message_ids', 'media_ids', 'brand', 'phone', 'content_hash']) assert.ok(cars.includes(c), c);
    const legacy = (await db.query('SELECT source_user_id FROM raw_messages WHERE whatsapp_msg_id = $1', ['legacy-1'])).rows[0];
    assert.equal(legacy.source_user_id, 0, 'legacy rows get owner 0 (never shown as personal data)');
    const migrations = (await db.query('SELECT COUNT(*)::int AS c FROM schema_migrations')).rows[0].c;
    assert.ok(migrations >= 6);
});

// -------------------------------------------------------------------- auth
test('register, password verification, throttle-free flow and visitor guard', async () => {
    const bad = await api('POST', '/register', null, { identifier: 'a@kars.test', password: '123' });
    assert.equal(bad.status, 400);
    const badId = await api('POST', '/register', null, { identifier: 'not-an-email', password: 'password123' });
    assert.equal(badId.status, 400);

    const a = await api('POST', '/register', null, { identifier: 'alice@kars.test', password: 'password-alice', full_name: 'Alice', language: 'fr' });
    assert.equal(a.status, 201);
    assert.ok(a.data.token);
    assert.equal(a.data.user.full_name, 'Alice');
    const dup = await api('POST', '/register', null, { identifier: 'ALICE@kars.test', password: 'password-alice' });
    assert.equal(dup.status, 409, 'identifier is case-insensitive and unique');

    const wrong = await api('POST', '/login', null, { identifier: 'alice@kars.test', password: 'password-bob' });
    assert.equal(wrong.status, 401);
    const good = await api('POST', '/login', null, { identifier: 'alice@kars.test', password: 'password-alice' });
    assert.equal(good.status, 200);
    globalThis.__alice = good.data.token;

    const b = await api('POST', '/register', null, { identifier: '237690000111', password: 'password-bob ' });
    assert.equal(b.status, 201, 'a phone number is a valid identifier');
    const legacyLogin = await api('POST', '/login', null, { identifier: '237690000099', password: 'anything' });
    assert.equal(legacyLogin.status, 401, 'accounts without a password cannot log in');

    const visitor = await api('POST', '/visitor-login', null);
    assert.equal(visitor.status, 200);
    globalThis.__visitor = visitor.data.token;
    const denied = await api('POST', '/platform/posts', visitor.data.token, { type: 'DEMAND', title: 'Toyota Rav4' });
    assert.equal(denied.status, 403);
    assert.equal(denied.data.error.includes('visiteur'), true);
    const noToken = await api('GET', '/ads');
    assert.equal(noToken.status, 401);
    const fakeToken = await api('GET', '/ads', 'not-a-jwt');
    assert.equal(fakeToken.status, 401);
});

// ----------------------------------------------------------- extraction flow
test('extraction attributes listings to their owner only', async () => {
    const { saveRawMessages } = require('../../src/shared/database/main_db');
    const alice = await db.query(`SELECT id FROM users WHERE identifier = 'alice@kars.test'`);
    const bob = await db.query(`SELECT id FROM users WHERE identifier = '237690000111'`);
    const aliceId = alice.rows[0].id;
    const bobId = bob.rows[0].id;
    const { runAIFlow } = require('../../src/intel_bot/services/aiFlow');

    const aliceMessages = [
        'Toyota Rav4 2018, 12M, Douala', 'Je cherche Mercedes ML350 budget 5M Yaoundé', 'Bonjour la famille', 'Bonjour la famille',
    ].map((text, i) => ({ whatsapp_msg_id: `wa-${i}`, sender: '237690000001', time: '10:00', timestamp: 1700000100 + i, group: '120363001@g.us', text, source_user_id: aliceId, session_jid: '237690000001@s.whatsapp.net' }));
    await saveRawMessages(aliceMessages);
    await saveRawMessages(aliceMessages);
    assert.equal((await db.query('SELECT COUNT(*)::int AS c FROM raw_messages WHERE source_user_id = $1', [aliceId])).rows[0].c, 4, 'same message ids for the same owner are deduplicated');

    const bobMessages = [{ whatsapp_msg_id: 'wa-0', sender: '237690000001', time: '10:00', timestamp: 1700000100, group: '120363001@g.us', text: 'Toyota Rav4 2018, 12M, Douala', timestamp: 1700000500, source_user_id: bobId, session_jid: '237690000111@s.whatsapp.net' }];
    await saveRawMessages(bobMessages);
    assert.equal((await db.query('SELECT COUNT(*)::int AS c FROM raw_messages WHERE whatsapp_msg_id = $1', ['wa-0'])).rows[0].c, 2, 'the same message id belongs to both owners');

    const result = await runAIFlow();
    assert.equal(result.ownerId, aliceId, 'the oldest owner batch goes first');
    assert.equal(result.extractedCount, 2);
    assert.equal(result.droppedDuplicates, 1);
    const cars = (await db.query('SELECT type, model, brand, price, source_user_id, group_id, phone, jsonb_array_length(raw_message_ids)::int AS n FROM cars WHERE source_user_id = $1 ORDER BY id', [aliceId])).rows;
    assert.deepEqual(cars.map((c) => c.type), ['VENTE', 'ACHAT']);
    assert.equal(cars[0].model, 'TOYOTA RAV4');
    assert.equal(cars[0].brand, 'TOYOTA');
    assert.equal(cars[0].price, 12000000);
    assert.equal(cars[0].group_id, '120363001@g.us');
    assert.equal(cars[0].phone, '237690000001');
    assert.equal(cars[0].n, 1);
    assert.equal((await db.query('SELECT COUNT(*)::int AS c FROM cars WHERE source_user_id = $1', [bobId])).rows[0].c, 0, 'bob batch not processed yet (one owner per batch)');

    const second = await runAIFlow();
    assert.equal(second.ownerId, bobId);
    assert.equal(second.extractedCount, 1, 'the same car is listed for bob too');
    const third = await runAIFlow();
    assert.equal(third.processed, 0);
    assert.equal((await db.query('SELECT COUNT(*)::int AS c FROM raw_messages WHERE processed = FALSE AND source_user_id > 0')).rows[0].c, 0);
});

// ------------------------------------------------------------- reads & scope
test('listings are scoped: each account sees only its own data', async () => {
    const alice = globalThis.__alice;
    const ads = await api('GET', '/ads', alice);
    assert.equal(ads.status, 200);
    assert.equal(ads.data.total, 2);
    assert.equal(ads.data.pages, 1);
    assert.deepEqual(ads.data.items.map((c) => c.type).sort(), ['ACHAT', 'VENTE']);

    const onlySales = await api('GET', '/ads?type=VENTE&sort=price_desc', alice);
    assert.deepEqual(onlySales.data.items.map((c) => c.model), ['TOYOTA RAV4']);
    const search = await api('GET', '/ads?q=rav4&minPrice=10000000&maxPrice=15000000&city=douala', alice);
    assert.equal(search.data.total, 1);
    assert.equal(search.data.items[0].model, 'TOYOTA RAV4');
    const yearFilter = await api('GET', '/ads?minYear=2017&maxYear=2019', alice);
    assert.deepEqual(yearFilter.data.items.map((c) => c.model), ['TOYOTA RAV4']);
    const paged = await api('GET', '/ads?limit=1&page=2', alice);
    assert.equal(paged.data.pages, 2);
    assert.equal(paged.data.items.length, 1);
    const facets = await api('GET', '/ads/facets', alice);
    assert.ok(facets.data.brands.some((b) => b.value === 'TOYOTA'));
    assert.ok(facets.data.cities.some((c) => c.value === 'Douala'));

    const bob = await api('POST', '/login', null, { identifier: '237690000111', password: 'password-bob ' });
    globalThis.__bob = bob.data.token;
    const bobAds = await api('GET', '/ads', bob.data.token);
    assert.deepEqual(bobAds.data.items.map((c) => c.model), ['TOYOTA RAV4']);
    const aliceCar = ads.data.items.find((c) => c.type === 'ACHAT');
    const bobSeesAlice = await api('GET', `/ads/${aliceCar.id}`, bob.data.token);
    assert.equal(bobSeesAlice.status, 404, 'another account listing is invisible even by id');
    const visitorAds = await api('GET', '/ads', globalThis.__visitor);
    assert.equal(visitorAds.data.total, 0, 'nothing is shared until a member consents');

    const csv = await fetch(`${base}/ads/export`, { headers: { authorization: `Bearer ${alice}` } });
    assert.equal(csv.status, 200);
    assert.match(csv.headers.get('content-type'), /text\/csv/);
    assert.match(await csv.text(), /TOYOTA RAV4/);
});

test('lead status, sold flag, manual listings and inventories are per account', async () => {
    const alice = globalThis.__alice;
    const bob = globalThis.__bob;
    const list = await api('GET', '/ads?type=VENTE', alice);
    const ford = list.data.items.find((c) => c.model === 'TOYOTA RAV4'); // the car used for inventory
    const rav4 = list.data.items.find((c) => c.model === 'TOYOTA RAV4');

    const detail = await api('GET', `/ads/${rav4.id}`, alice);
    assert.equal(detail.data.contact_visible, true);
    assert.equal(detail.data.phone, '237690000001');
    assert.equal(detail.data.source_messages.length, 1);
    assert.equal(detail.data.lead_status, 'NEW');
    assert.equal(detail.data.is_mine, true);

    const other = (await api('GET', '/ads?type=ACHAT', alice)).data.items[0];
    const status = await api('PATCH', `/ads/${ford.id}/status`, alice, { status: 'CONTACTED', notes: 'appelé' });
    assert.equal(status.status, 200);
    assert.equal((await api('GET', `/ads/${ford.id}`, alice)).data.lead_status, 'CONTACTED');
    const invalid = await api('PATCH', `/ads/${ford.id}/status`, alice, { status: 'WHATEVER' });
    assert.equal(invalid.status, 400);
    const notMine = await api('PATCH', `/ads/${other.id}/status`, bob, { status: 'IGNORED' });
    assert.equal(notMine.status, 404);
    assert.equal((await api('GET', `/ads/${other.id}`, alice)).data.lead_status, 'NEW', 'bob cannot change alice lead status');

    const soldForbidden = await api('POST', `/ads/${rav4.id}/sold`, alice);
    assert.equal(soldForbidden.status, 404, 'a listing scraped from a group is not mine to sell');
    const manual = await api('POST', '/ads/manual', alice, { model: ' Hyundai Tucson ', year: 2019, price: '9.5M', city: 'Douala', fuel: 'Essence' });
    assert.equal(manual.status, 201);
    assert.equal(manual.data.car.price, 9500000);
    assert.equal(manual.data.car.brand, 'HYUNDAI');
    assert.equal(manual.data.car.is_direct, true);
    const twice = await api('POST', '/ads/manual', alice, { model: 'Hyundai Tucson' });
    assert.equal(twice.status, 409);
    assert.equal((await api('POST', `/ads/${manual.data.id}/sold`, alice)).status, 200);
    assert.equal((await api('GET', `/ads/${manual.data.id}`, bob)).status, 404);

    const inv = await api('POST', '/inventories', alice, { name: 'Coups de coeur' });
    assert.equal(inv.status, 201);
    const add = await api('POST', '/inventories/add', alice, { inventory_id: inv.data.id, car_id: ford.id });
    assert.equal(add.status, 201);
    assert.equal((await api('POST', '/inventories/add', bob, { inventory_id: inv.data.id, car_id: rav4.id })).status, 403);
    assert.equal((await api('POST', '/inventories/add', alice, { inventory_id: inv.data.id, car_id: rav4.id })).status, 201, 'adding twice is a no-op');
    assert.equal((await api('GET', `/inventories/${inv.data.id}/items`, alice)).data.items.length, 1);
    assert.equal((await api('GET', `/inventories/${inv.data.id}/items`, bob)).status, 404);
    assert.equal((await api('DELETE', `/inventories/${inv.data.id}/items`, alice, { car_id: ford.id })).status, 200);
    assert.equal((await api('GET', `/inventories/${inv.data.id}/items`, alice)).data.items.length, 0);
});

// ----------------------------------------------------------------- platform
test('the central platform matches demands with the pool and relays interests', async () => {
    const alice = globalThis.__alice;
    const bob = globalThis.__bob;
    await db.query(`UPDATE users SET tier = 'SYNDICATE' WHERE identifier = '237690000111'`);
    require('../../src/intel_bot/services/tierManager').clearTierCache();

    // Alice wants a Mercedes; the platform finds the demand in HER feed for bob? No: a
    // demand is matched with sale listings. Bob (Syndicate) searches a Rav4 and gets
    // Alice's listing as a proposal, with contact (global scope).
    const aliceDemand = await api('POST', '/platform/posts', alice, { type: 'DEMAND', title: 'Mercedes ML350', make: 'MERCEDES', budget_max: 6000000 });
    assert.equal(aliceDemand.status, 201);
    assert.equal(aliceDemand.data.user_id !== undefined, true);

    const bobDemand = await api('POST', '/platform/posts', bob, { type: 'DEMAND', title: 'Toyota Rav4', model: 'RAV4', budget_max: 13000000, city: 'Douala' });
    assert.equal(bobDemand.status, 201);
    const proposals = await api('GET', `/platform/posts/${bobDemand.data.id}/proposals`, bob);
    assert.equal(proposals.data.items.length, 2, 'alice + bob Rav4 listings (bob is not the owner of alice data but the pool is central)');
    const aliceRav4 = proposals.data.items.find((c) => c.source_user_id === undefined && c.phone === '237690000001');
    assert.ok(aliceRav4, 'Syndicate sees the seller phone');
    assert.equal(aliceRav4.contact_visible, true);

    // A member (Associate) answering: his own view of someone's post hides contacts.
    const carol = await api('POST', '/register', null, { identifier: 'carol@kars.test', password: 'password-carol' });
    const feed = await api('GET', '/platform/feed?type=DEMAND', carol.data.token);
    assert.ok(feed.data.length >= 2, 'posts are visible to every member');
    assert.ok(feed.data.some((p) => p.author_name !== null), 'author name shown when provided');
    const carolView = await api('GET', `/platform/posts/${bobDemand.data.id}/proposals`, carol.data.token);
    assert.ok(carolView.data.items.every((c) => c.phone === null && c.contact_visible === false), 'Associate: contact via the platform');

    // Alice answers Bob's demand with her Rav4: Bob is notified and can accept.
    const aliceCars = await api('GET', '/ads?type=VENTE', alice);
    const myRav4 = aliceCars.data.items.find((c) => c.model === 'TOYOTA RAV4');
    const interest = await api('POST', `/platform/posts/${bobDemand.data.id}/interest`, alice, { message: 'J ai un Rav4 2018 dispo', car_id: myRav4.id });
    assert.equal(interest.status, 201);
    const again = await api('POST', `/platform/posts/${bobDemand.data.id}/interest`, alice, { message: 'encore' });
    assert.equal(again.status, 201, 'a repeated answer updates the previous one');
    const bobPost = await api('GET', `/platform/posts/${bobDemand.data.id}`, bob);
    assert.equal(bobPost.data.interests.length, 1);
    assert.equal(bobPost.data.interests[0].phone, null, 'phone hidden until accepted');
    const accept = await api('POST', `/platform/posts/${bobDemand.data.id}/interests/${bobPost.data.interests[0].id}/accept`, bob);
    assert.equal(accept.status, 200);
    const after = await api('GET', `/platform/posts/${bobDemand.data.id}`, bob);
    assert.equal(after.data.interests[0].phone, null, 'alice has not linked a WhatsApp number: no phone to disclose');

    const bobAlerts = await api('GET', '/alerts', bob);
    assert.ok(bobAlerts.data.notifications.some((n) => n.type === 'PLATFORM_INTEREST'));
    const aliceNotifs = await api('GET', '/alerts', alice);
    assert.ok(aliceNotifs.data.notifications.some((n) => n.type === 'INTEREST_ACCEPTED'));
    const unread = await api('GET', '/notifications/unread-count', bob);
    assert.ok(unread.data.count >= 1);
    assert.equal((await api('POST', '/notifications/read', bob)).status, 200);

    const selfInterest = await api('POST', `/platform/posts/${bobDemand.data.id}/interest`, bob, { message: 'moi meme' });
    assert.equal(selfInterest.status, 400);
    assert.equal((await api('POST', '/platform/posts', carol.data.token, { type: 'PROMOTION', title: 'Mon Rav4', car_id: myRav4.id })).status, 403, 'cannot promote someone else listing');
    assert.equal((await api('POST', `/platform/posts`, bob, { type: 'WEIRD', title: 'x' })).status, 400);
    assert.equal((await api('POST', `/platform/posts/${bobDemand.data.id}/close`, bob)).status, 200);
    assert.equal((await api('GET', '/platform/feed', carol.data.token)).data.some((p) => p.id === bobDemand.data.id), false, 'closed posts leave the feed');
});

test('new listings feed active demands and wanted-car alerts of their owner', async () => {
    const { saveRawMessages } = require('../../src/shared/database/main_db');
    const aliceId = (await db.query(`SELECT id FROM users WHERE identifier = 'alice@kars.test'`)).rows[0].id;
    const bobId = (await db.query(`SELECT id FROM users WHERE identifier = '237690000111'`)).rows[0].id;
    const bob = globalThis.__bob;
    const demand = await api('POST', '/platform/posts', bob, { type: 'DEMAND', title: 'Ford Ranger', make: 'FORD', budget_max: 30000000 });
    const wanted = await api('POST', '/wanted-cars', bob, { model: 'Ranger', max_price: 30000000 });
    assert.equal(wanted.status, 201);
    // Slot limits follow the tier: an Associate gets two active alerts.
    const aliceTok = globalThis.__alice;
    await api('POST', '/wanted-cars', aliceTok, { model: 'Premier' });
    await api('POST', '/wanted-cars', aliceTok, { model: 'Deuxieme' });
    const limit = await api('POST', '/wanted-cars', aliceTok, { model: 'Troisieme' });
    assert.equal(limit.status, 403, 'third alert refused for an Associate');
    await db.query("DELETE FROM wanted_cars WHERE user_id = $1 AND model IN ('Premier', 'Deuxieme')", [aliceId]);

    await saveRawMessages([{ whatsapp_msg_id: 'ford-new', sender: '237690000777', time: '11:00', timestamp: 1700001000, group: '120363001@g.us', text: 'Ford Ranger 2021 28M Douala', source_user_id: bobId, session_jid: '237690000111@s.whatsapp.net' }]);
    const result = await require('../../src/intel_bot/services/aiFlow').runAIFlow();
    assert.equal(result.ownerId, bobId);
    const proposals = await api('GET', `/platform/posts/${demand.data.id}/proposals`, bob);
    assert.ok(proposals.data.items.some((c) => c.year === '2021'), 'the new listing became a proposal');
    const alerts = await api('GET', '/alerts', bob);
    assert.ok(alerts.data.alerts.some((a) => a.alert_type === 'WANTED_MATCH'), 'wanted-car alert raised for its own data');
    assert.equal(alerts.data.notifications.some((n) => n.type === 'NEW_PROPOSAL'), false, 'a member is not notified for a match between his own data and his own demand');
});

// ------------------------------------------------------------------ WhatsApp
test('WhatsApp link goes through the adapter and groups are attached to the account', async () => {
    const alice = globalThis.__alice;
    const bad = await api('POST', '/whatsapp/link', alice, { phone: '12' });
    assert.equal(bad.status, 400);
    const link = await api('POST', '/whatsapp/link', alice, { phone: '+237 690 000 001' });
    assert.equal(link.status, 201);
    assert.equal(link.data.pairingCode, 'ABCD-1234');
    assert.equal(link.data.sessionJid, '237690000001@s.whatsapp.net');
    const taken = await api('POST', '/whatsapp/link', globalThis.__bob, { phone: '237690000001' });
    assert.equal(taken.status, 409, 'a WhatsApp number belongs to one account');

    const waiting = await api('GET', '/whatsapp/status', alice);
    assert.equal(waiting.data.status, 'WAITING_FOR_SCAN');
    assert.equal(waiting.data.pairingCode, 'ABCD-1234');
    connectAdapter('237690000001@s.whatsapp.net');
    const connected = await api('GET', '/whatsapp/status', alice);
    assert.equal(connected.data.connected, true);
    assert.equal(connected.data.pairingCode, null);
    assert.equal(connected.headers.get('cache-control'), 'no-store');

    const groups = await api('GET', '/whatsapp/groups', alice);
    assert.equal(groups.data.groups.length, 3);
    assert.equal((await api('GET', '/whatsapp/status', globalThis.__bob)).data.status, 'NOT_LINKED', 'bob has no session');

    const tooMany = await api('PUT', '/whatsapp/groups', alice, { groupIds: groups.data.groups.map((g) => g.id) });
    assert.equal(tooMany.status, 200, 'alice is ASSOCIATE (3 <= 5)');
    const foreign = await api('PUT', '/whatsapp/groups', alice, { groupIds: ['999@g.us'] });
    assert.equal(foreign.status, 403, 'cannot select a group the account is not in');

    const broadcast = await api('POST', '/broadcast', alice, { groupId: '120363001@g.us', message: 'Dispo chez Kars' });
    assert.equal(broadcast.status, 202);
    const queue = await db.query('SELECT status, jid, user_id FROM outbound_queue');
    assert.equal(queue.rows.length, 2);
    assert.ok(queue.rows.some((r) => r.jid === '237690000001@s.whatsapp.net'), 'pairing code pushed to the owner chat');
    assert.ok(queue.rows.some((r) => r.jid === '120363001@g.us' && r.user_id !== null));

    const me = await api('GET', '/me', alice);
    assert.equal(me.data.wa_linked, true);
    const stats = await api('GET', '/me/stats', alice);
    assert.ok(stats.data.cars >= 3);
    assert.equal((await api('POST', '/whatsapp/unlink', alice)).status, 200);
    assert.equal((await api('GET', '/whatsapp/status', alice)).data.status, 'NOT_LINKED');
    assert.equal((await api('POST', '/broadcast', alice, { groupId: '120363001@g.us', message: 'encore' })).status, 409);

    adapterDown = true;
    const down = await api('POST', '/whatsapp/link', alice, { phone: '237690000001' });
    assert.equal(down.status, 502);
    adapterDown = false;
});

test('outbound dispatcher sends due rows and parks the ones that keep failing', async () => {
    const { enqueueOutbound, dispatchDue, MAX_ATTEMPTS } = require('../../src/intel_bot/whatsapp_bot/outbound');
    const aliceId = (await db.query(`SELECT id FROM users WHERE identifier = 'alice@kars.test'`)).rows[0].id;
    await db.query('DELETE FROM outbound_queue');
    connectAdapter('ok@s.whatsapp.net');
    await enqueueOutbound({ userId: aliceId, sessionJid: 'ok@s.whatsapp.net', jid: 'g1@g.us', text: 'hello' });
    await enqueueOutbound({ userId: aliceId, sessionJid: 'nope@s.whatsapp.net', jid: 'g2@g.us', text: 'world' });
    await enqueueOutbound({ userId: aliceId, sessionJid: 'ok@s.whatsapp.net', jid: 'g3@g.us', text: 'later', delayMs: 600000 });
    let results = await dispatchDue();
    assert.equal(results.find((r) => r.status === 'sent' || r.status === 'retrying').status, 'sent');
    for (let i = 0; i < MAX_ATTEMPTS + 1; i += 1) {
        await db.query("UPDATE outbound_queue SET not_before = NOW() WHERE status = 'pending' AND jid <> 'g3@g.us'");
        results = await dispatchDue();
    }
    const rows = (await db.query('SELECT status, attempts, last_error FROM outbound_queue ORDER BY id')).rows;
    assert.equal(rows[0].status, 'sent');
    assert.equal(rows[1].status, 'failed');
    assert.equal(rows[1].attempts, MAX_ATTEMPTS);
    assert.ok(rows[1].last_error.length > 0);
    assert.equal(rows[2].status, 'pending', 'scheduled in the future: never sent');
});

test('feedback, tiers and profile updates', async () => {
    const alice = globalThis.__alice;
    assert.equal((await api('POST', '/feedback', alice, { subject: '', message: 'x' })).status, 400);
    assert.equal((await api('POST', '/feedback', alice, { subject: 'Suggestion', message: 'Super plateforme' })).status, 201);
    const tiers = await api('GET', '/tiers', alice);
    assert.equal(tiers.data.SYNDICATE.maxStock, null);
    assert.equal(tiers.data.OBSERVER.maxStock, 0);
    const patched = await api('PATCH', '/me', alice, { full_name: 'Alice K.', share_consent: true, language: 'en' });
    assert.equal(patched.data.share_consent, true);
    assert.equal(patched.data.language, 'en');
    assert.equal((await api('PATCH', '/me', alice, { language: 'xx' })).status, 400);
    const shared = await api('GET', '/ads', globalThis.__visitor);
    assert.ok(shared.data.total > 0, 'once alice consents, visitors see her relayed data');
    const visitorDetail = await api('GET', `/ads/${shared.data.items[0].id}`, globalThis.__visitor);
    assert.equal(visitorDetail.data.contact_visible, false, 'but never the phone');
});

test('unknown routes and errors do not leak internals', async () => {
    const alice = globalThis.__alice;
    const notFound = await api('GET', '/ads/999999', alice);
    assert.equal(notFound.status, 404);
    assert.equal(notFound.data.error, 'Annonce introuvable');
    const unknown = await fetch(`http://127.0.0.1:${server.address().port}/api/nope`, { headers: { authorization: `Bearer ${alice}` } });
    assert.equal(unknown.status, 404);
    assert.equal(unknown.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(unknown.headers.get('x-powered-by'), null);
    const health = await api('GET', '/health');
    assert.equal(health.status, 200);
});
