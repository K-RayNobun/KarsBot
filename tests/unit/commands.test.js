const test = require('node:test');
const assert = require('node:assert/strict');
const { parseResearch, HELP } = require('../../src/intel_bot/whatsapp_bot/commands');
const { satisfiesDemand } = require('../../src/intel_bot/services/matching');
const { pacingDelay, MAX_ATTEMPTS } = require('../../src/intel_bot/whatsapp_bot/outbound');

test('parseResearch extracts model, budget and city with or without sections', () => {
    assert.deepEqual(parseResearch('/recherche Toyota Rav4 | 10M | Douala'), { model: 'TOYOTA RAV4', make: 'TOYOTA', budget_max: 10000000, city: 'Douala', title: 'Toyota Rav4' });
    assert.equal(parseResearch('/recherche Toyota Rav4').budget_max, null);
    assert.equal(parseResearch('/recherche   '), null);
    assert.equal(parseResearch('/recherche T'), null);
    assert.equal(parseResearch('/recherche Mercedes | 25000000').budget_max, 25000000);
});

test('help lists every documented command', () => {
    for (const c of ['/stock', '/demandes', '/check', '/alerte', '/recherche', '/promo', '/partage', '/post', '/groupes', '/sold', '/statut', '/details']) {
        assert.ok(HELP.includes(c), c);
    }
});

test('satisfiesDemand applies model, year, budget and city criteria', () => {
    const car = { type: 'VENTE', is_sold: false, brand: 'TOYOTA', model: 'TOYOTA RAV4', year: '2018', price: 10000000, city: 'Douala' };
    assert.equal(satisfiesDemand(car, { model: 'rav4' }), true);
    assert.equal(satisfiesDemand(car, { make: 'TOYOTA', budget_max: 9000000 }), false);
    assert.equal(satisfiesDemand(car, { min_year: 2019 }), false);
    assert.equal(satisfiesDemand(car, { city: 'yaound' }), false);
    assert.equal(satisfiesDemand({ ...car, is_sold: true }, {}), false);
    assert.equal(satisfiesDemand({ ...car, type: 'ACHAT' }, {}), false);
    assert.equal(satisfiesDemand(car, {}), true);
    assert.equal(satisfiesDemand(car, {}, 'PROMOTION'), false);
    assert.equal(satisfiesDemand({ ...car, type: 'ACHAT' }, {}, 'PROMOTION'), true);
});

test('broadcast pacing keeps at least 60s between two group posts', () => {
    assert.equal(pacingDelay(0), 0);
    for (let i = 1; i <= 5; i += 1) {
        assert.ok(pacingDelay(i) >= i * 60000, `index ${i}`);
        assert.ok(pacingDelay(i) <= i * 105000);
    }
    assert.equal(MAX_ATTEMPTS, 5);
});
