const test = require('node:test');
const assert = require('node:assert/strict');
const { parseCarLine, parsePrice, normalizeIdentifier, normalizeJid, normalizePhone, generateTextHash, placeholders } = require('../../src/shared/database/main_db');
const { validateAiJson } = require('../../src/shared/utils/gemini');

const LINE = '[14:30] | [VENTE] | +2376XXXXXXXX | TOYOTA COROLLA | 2012 | 4 500 000 FCFA | Yaoundé | [Automatique, Essence] | COMM: 100k | [Sources: MSG_001, MSG_002]';

test('parseCarLine splits the pipe format and resolves sources', () => {
    const car = parseCarLine(LINE);
    assert.equal(car.type, 'VENTE');
    assert.equal(car.phone, '+2376XXXXXXXX');
    assert.equal(car.model, 'TOYOTA COROLLA');
    assert.equal(car.brand, 'TOYOTA');
    assert.equal(car.year, '2012');
    assert.equal(car.price_text, '4 500 000 FCFA');
    assert.equal(car.city, 'Yaoundé');
    assert.equal(car.commission, '100k');
    assert.deepEqual(car.sources, ['001', '002']);
});

test('parseCarLine rejects short, unknown-type and non VENTE lines', () => {
    assert.equal(parseCarLine('a | b'), null);
    assert.equal(parseCarLine('[t] | [LUISSE] | p | m | y | pr | c | ch | COMM: n | [Sources: MSG_001]'), null);
    assert.equal(parseCarLine(null), null);
    const lower = parseCarLine('[14:30] | [vente] | p | Toyota Corolla | y | pr | c | ch | COMM: n | [Sources: MSG_001]');
    assert.equal(lower.type, 'VENTE', 'type is case-insensitive');
});

test('parsePrice handles spaced thousands, M notation and garbage', () => {
    assert.equal(parsePrice('4 500 000 FCFA'), 4500000);
    assert.equal(parsePrice('12.5M FCFA'), 12500000);
    assert.equal(parsePrice('12,5M'), 12500000);
    assert.equal(parsePrice('N/A'), null);
    assert.equal(parsePrice(null), null);
    assert.equal(parsePrice('3 000 000'), 3000000);
});

test('normalizers', () => {
    assert.equal(normalizeIdentifier(' John@Mail.COM '), 'john@mail.com');
    assert.equal(normalizeIdentifier('+237 690-000-000'), '237690000000');
    assert.equal(normalizeJid('+237 690 00 00 00'), '237690000000@s.whatsapp.net');
    assert.equal(normalizeJid('12'), null);
    assert.equal(normalizePhone('237690000000'), '237690000000');
    assert.equal(generateTextHash(' Toyota   Rav4 '), generateTextHash('toyota rav4'));
    assert.equal(placeholders(3, 2), '$3, $4, $5');
});

test('validateAiJson accepts fenced JSON and rejects non-object output', () => {
    const { cars } = validateAiJson('```json\n{"extracted_cars":["a | b"], "start_time":"10:00"}\n```');
    assert.deepEqual(cars, ['a | b']);
    assert.throws(() => validateAiJson('[]'));
    assert.throws(() => validateAiJson('{"extracted_cars": "nope"}'));
    assert.throws(() => validateAiJson('not json at all'));
    assert.deepEqual(validateAiJson('{"irrelevant_conversations":[]}').cars, []);
});
