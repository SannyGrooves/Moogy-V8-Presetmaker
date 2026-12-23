// The command line, end to end: scan, make twice (identical bytes), and the C++ validator
// on every file written (when it is built).
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { root, fixtures, ensureFixtures, validatorPath } = require('./helpers.js');

const bulk = path.join(root, 'bulk.js');
const run = args => spawnSync(process.execPath, [bulk, ...args], { encoding: 'utf8' });

function listFiles(dir) {
  const out = [];
  const walk = d => fs.readdirSync(d, { withFileTypes: true }).forEach(e => { const f = path.join(d, e.name); e.isDirectory() ? walk(f) : out.push(f); });
  walk(dir);
  return out.sort();
}

test('scan writes profile.json and profile.md', () => {
  ensureFixtures();
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'moogy-scan-'));
  const r = run(['scan', path.join(fixtures, 'synthetic'), '--recursive', '--batch', '4', '--out', out]);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(r.stdout, /batch 4\/4/);
  const profile = JSON.parse(fs.readFileSync(path.join(out, 'profile.json'), 'utf8'));
  assert.strictEqual(profile.files, 13);
  assert.match(fs.readFileSync(path.join(out, 'profile.md'), 'utf8'), /p\/fa\/p/);
});

test('make: same seed twice gives identical files; every file passes the validators', () => {
  ensureFixtures();
  const outs = [0, 1].map(() => fs.mkdtempSync(path.join(os.tmpdir(), 'moogy-make-')));
  const exe = validatorPath();
  for (const out of outs) {
    const r = run(['make', path.join(fixtures, 'synthetic'), '--recursive', '--count', '5', '--seed', '7', '--amount', '20%',
                   '--mode', 'profile', '--format', 'both', '--out', out].concat(exe ? [] : ['--no-validator']));
    assert.strictEqual(r.status, 0, r.stdout + r.stderr);
  }
  const a = listFiles(outs[0]).map(f => path.relative(outs[0], f)), b = listFiles(outs[1]).map(f => path.relative(outs[1], f));
  assert.deepStrictEqual(a, b);
  assert.strictEqual(a.filter(f => f.endsWith('.m1p')).length, 65);
  assert.strictEqual(a.filter(f => f.endsWith('.polypreset')).length, 65);
  for (const f of a) assert.ok(fs.readFileSync(path.join(outs[0], f)).equals(fs.readFileSync(path.join(outs[1], f))), f);
  const report = JSON.parse(fs.readFileSync(path.join(outs[0], a.find(f => f.endsWith('report.json'))), 'utf8'));
  assert.strictEqual(report.validator.js.failed, 0);
  if (exe) {
    assert.strictEqual(report.validator.cpp.ran, true);
    assert.strictEqual(report.validator.cpp.failed, 0, report.validator.cpp.problems.join('\n'));
    assert.strictEqual(report.validator.cpp.passed, 130);
  }
  // no temporary file is left behind
  assert.ok(!a.some(f => /(^|[\\/])\./.test(f)));
});

test('make refuses to write into a run folder that exists', () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'moogy-again-'));
  const args = ['make', path.join(fixtures, 'synthetic', 'Synthetic 01.m1p'), '--count', '1', '--out', out, '--no-validator'];
  assert.strictEqual(run(args).status, 0);
  const again = run(args);
  assert.notStrictEqual(again.status, 0);
  assert.match(again.stderr, /already exists/);
});

test('fresh: presets from the weights alone, same seed twice gives identical files, all pass', () => {
  const outs = [0, 1].map(() => fs.mkdtempSync(path.join(os.tmpdir(), 'moogy-fresh-')));
  const exe = validatorPath();
  for (const out of outs) {
    const r = run(['fresh', '--weights', path.join(root, 'weights', 'tech-house.json'), '--count', '30', '--seed', '3',
                   '--layers', '2', '--out', out].concat(exe ? [] : ['--no-validator']));
    assert.strictEqual(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /Wrote 30 \.m1p and 30 \.polypreset/);
    if (exe) assert.match(r.stdout, /C\+\+ validator: 60 passed, 0 failed/);
  }
  const [a, b] = outs.map(o => path.join(o, fs.readdirSync(o)[0]));
  assert.ok(path.basename(a).startsWith('fresh-'));
  const fa = listFiles(a).filter(f => !/report\./.test(f)), fb = listFiles(b).filter(f => !/report\./.test(f));
  assert.deepStrictEqual(fa.map(f => path.relative(a, f)), fb.map(f => path.relative(b, f)));
  fa.forEach((f, i) => assert.ok(fs.readFileSync(f).equals(fs.readFileSync(fb[i])), f));
  assert.ok(fs.existsSync(path.join(a, 'polypreset', 'Tech House v001.polypreset')));
});

test('fresh: every genre weights file gives presets that pass the checks', () => {
  for (const f of fs.readdirSync(path.join(root, 'weights')).filter(n => n.endsWith('.json'))) {
    const out = fs.mkdtempSync(path.join(os.tmpdir(), 'moogy-genre-'));
    const r = run(['fresh', '--weights', path.join(root, 'weights', f), '--count', '10', '--no-validator', '--out', out]);
    assert.strictEqual(r.status, 0, f + ': ' + r.stdout + r.stderr);
    assert.match(r.stdout, /Wrote 10 \.m1p and 10 \.polypreset.*\n.*0 failed/, f);
  }
});

test('Osc tune options: --tune-extra, --tune-weights, --free-tune, and the report column', () => {
  ensureFixtures();
  const w = run(['weights', '--tune-extra', '5%', '--tune-weights', '12=3, -24=0']);
  assert.strictEqual(w.status, 0, w.stderr);
  const t = JSON.parse(w.stdout).tuning;
  assert.strictEqual(t.extra, 5);
  assert.strictEqual(t.weights['12'], 3);
  assert.strictEqual(t.weights['-24'], 0);
  assert.strictEqual(t.weights['0'], 4);
  assert.strictEqual(JSON.parse(run(['weights', '--free-tune']).stdout).tuning.musical, false);
  assert.notStrictEqual(run(['weights', '--tune-weights', '7=1']).status, 0);
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'moogy-tune-'));
  const r = run(['make', path.join(fixtures, 'synthetic'), '--recursive', '--count', '2', '--seed', '3', '--tune-extra', '5',
                 '--format', 'both', '--out', out, '--run-id', 'tune', '--no-validator']);
  assert.strictEqual(r.status, 0, r.stderr);
  const report = fs.readFileSync(path.join(out, 'tune', 'report.md'), 'utf8');
  assert.match(report, /\| Osc tune \|/);
  assert.match(report, /L1: [+-]?\d+ \/ [+-]?\d+ \/ [+-]?\d+/);
  assert.match(report, /with 5% chance/);
});
