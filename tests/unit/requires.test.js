const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('child_process');
const path = require('path');

// Every relative require() under src/ must resolve: two controllers shipped
// with paths off by one directory and the whole API failed at import time.
test('all relative require() paths in src/ resolve', () => {
    const script = path.join(__dirname, 'check_requires.py');
    let out = '';
    try {
        out = execFileSync('python3', ['-I', script], { cwd: path.join(__dirname, '../..'), encoding: 'utf8' });
    } catch (err) {
        out = (err.stdout || '') + (err.stderr || '');
    }
    assert.equal(out.trim(), 'ALL_REQUIRES_OK', out);
});
