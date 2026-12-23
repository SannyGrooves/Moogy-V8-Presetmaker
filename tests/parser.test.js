// .m1p reader: the cases of the plug-in's own M01 test (tests/M1pTests.cpp), the limits of
// M1pImport.h, and the byte-identical round trip.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { root, fixtures, ensureFixtures } = require('./helpers.js');
const M = require(path.join(root, 'src', 'm1p.js'));

test('every value type and odd line (M01 of the plug-in)', () => {
  const text =
    '/p/version 14\n' +
    '/a "DARK"\n' +
    '/b true\n' +
    '/c false\r\n' +
    '/d 3\n' +
    '/e -1.5e-3\n' +
    '/f [3, 1]\n' +
    '/g null\n' +
    '/h 0.25 #raw\n' +
    '/i [1, [2, "x, y"], []]\n' +
    '/j 1\n/j 2\n' +
    '\n' +
    '/k "with two  spaces"\n' +
    'no slash 1\n' +
    '/novalue\n' +
    '/l nan\n' +
    '/m 1e999\n' +
    '/n [1, 2\n' +
    '/o "open\n' +
    '/p 1,5\n' +
    '/q [[[[[1]]]]]\n' +
    '/r 12px\n';
  const { error, file } = M.parse(text);
  assert.strictEqual(error, '');
  assert.strictEqual(file.skipped, 9);
  assert.strictEqual(file.repeated, 1);
  assert.strictEqual(file.raw, 1);
  assert.strictEqual(file.lineCount, 23);
  assert.strictEqual(file.values.size, 12);
  const v = k => file.values.get(k);
  assert.strictEqual(v('/a').text, 'DARK');
  assert.strictEqual(v('/b').flag, true);
  assert.strictEqual(v('/c').type, 'boolean'); assert.strictEqual(v('/c').flag, false);
  assert.strictEqual(v('/d').number, 3);
  assert.ok(Math.abs(v('/e').number + 0.0015) < 1e-12);
  assert.strictEqual(v('/f').items.length, 2); assert.strictEqual(v('/f').items[0].number, 3);
  assert.strictEqual(v('/g').type, 'null');
  assert.strictEqual(v('/h').number, 0.25);
  assert.strictEqual(v('/i').items.length, 3); assert.strictEqual(v('/i').items[1].items[1].text, 'x, y');
  assert.strictEqual(v('/j').number, 2);
  assert.strictEqual(v('/k').text, 'with two  spaces');
});

test('refused files', () => {
  assert.notStrictEqual(M.parse('').error, '');
  assert.notStrictEqual(M.parse('/p/clk/rate 1\n').error, '');                        // no version
  assert.notStrictEqual(M.parse('/p/version 14\n\0').error, '');                      // zero byte
  assert.match(M.parse('/p/version 14\n' + '/x 1\n'.repeat(20000)).error, /20,000 lines/);
  assert.match(M.parse('/p/version 14\n/x "' + 'a'.repeat(2 * 1024 * 1024) + '"\n').error, /2 MB/);
});

test('limits that skip a line', () => {
  const long = '/p/x "' + 'a'.repeat(65536) + '"';
  const r = M.parse('/p/version 14\n' + long + '\n/p/y [[[[1]]]]\n/p/z [[[[[1]]]]]\n');
  assert.strictEqual(r.error, '');
  assert.strictEqual(r.file.skipped, 2);                  // the long line and depth 5
  assert.ok(r.file.values.has('/p/y'));                   // depth 4 is allowed
  const exact = '/p/x "' + 'a'.repeat(65536 - 7) + '"';   // exactly 65,536 characters
  assert.strictEqual(exact.length, 65536);
  assert.strictEqual(M.parse('/p/version 14\n' + exact + '\n').file.skipped, 0);
});

test('numbers are read like the plug-in reads them', () => {
  const ok = ['1', '-1', '+1', '1.', '.5', '-.5', '1e5', '1E-5', '1.5e+3', '0.000'];
  const bad = ['1e', 'e5', '.', '1-2', '1.2.3', '--1', '1e999', 'nan', 'inf', '0x10', '1,5', '', '1'.repeat(65)];
  ok.forEach(t => assert.notStrictEqual(M.parseNumber(t), null, t));
  bad.forEach(t => assert.strictEqual(M.parseNumber(t), null, t));
});

test('#raw, CRLF, a missing final newline and repeated paths keep their bytes', () => {
  const text = '/p/version 14\r\n/p/part/t/1/p/l1/f 3.95 #raw\r\n/p/part/t/1/p/fa/r 0.1\r\n/p/part/t/1/p/fa/r 0.25';
  const { file } = M.parse(text);
  assert.strictEqual(file.raw, 1);
  assert.strictEqual(file.values.get('/p/part/t/1/p/fa/r').number, 0.25);
  const out = M.applyEdits(file, [{ path: '/p/part/t/1/p/fa/r', text: '0.5' }, { path: '/p/part/t/1/p/l1/f', text: '4.5' }]);
  assert.strictEqual(out, '/p/version 14\r\n/p/part/t/1/p/l1/f 4.5 #raw\r\n/p/part/t/1/p/fa/r 0.1\r\n/p/part/t/1/p/fa/r 0.5');
});

test('one element of a list changes, nothing else', () => {
  const text = '/p/version 14\n/p/part/t/1/p/modmatrix/matrix_expression_slots [18, 0.5, 6, 1.0, 43, 0, 61,  19, -0.25, [48], 0, 43, 0, 74]\n';
  const { file } = M.parse(text);
  const out = M.applyEdits(file, [{ path: '/p/part/t/1/p/modmatrix/matrix_expression_slots', leaf: 8, text: '-0.3' }]);
  assert.strictEqual(out, text.replace('-0.25', '-0.3'));
});

test('round trip: read and write with no changes gives identical bytes', () => {
  ensureFixtures();
  const dirs = [path.join(fixtures, 'synthetic'), path.join(fixtures, 'synthetic', 'sub folder'), path.join(fixtures, 'bad')];
  let n = 0;
  for (const d of dirs) for (const f of fs.readdirSync(d).filter(x => x.endsWith('.m1p'))) {
    const bytes = fs.readFileSync(path.join(d, f));
    const r = M.parse(bytes);
    if (r.error) continue;
    assert.ok(Buffer.from(M.binaryToBytes(M.applyEdits(r.file, []))).equals(bytes), f);
    ++n;
  }
  assert.ok(n >= 13);
  // Bytes above 127 (UTF-8 text) go through untouched.
  const utf8 = Buffer.from('/p/version 14\n/meta/name "Café ✓"\n/p/part/t/1/p/fa/r 0.2\n', 'utf8');
  const r = M.parse(utf8);
  const out = Buffer.from(M.binaryToBytes(M.applyEdits(r.file, [{ path: '/p/part/t/1/p/fa/r', text: '0.3' }])));
  assert.ok(out.equals(Buffer.from('/p/version 14\n/meta/name "Café ✓"\n/p/part/t/1/p/fa/r 0.3\n', 'utf8')));
});

test('changed numbers: dot decimal, at most 9 significant digits, whole when asked', () => {
  assert.strictEqual(M.formatNumber(0.1 + 0.2, false, true), '0.3');
  assert.strictEqual(M.formatNumber(1 / 3, false, true), '0.333333333');
  assert.strictEqual(M.formatNumber(80, false, true), '80.0');
  assert.strictEqual(M.formatNumber(80, false, false), '80');
  assert.strictEqual(M.formatNumber(79.6, true, false), '80');
  assert.strictEqual(M.formatNumber(-0.0000001, false, false), '-0.0000001');
  assert.strictEqual(M.formatNumber(12345.6789, false, true), '12345.6789');
});
