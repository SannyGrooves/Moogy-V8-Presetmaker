// The generator: every output validates, only mapped paths change, determinism, 1,000
// random variations, and .polypreset text read back by presetcore.js.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { root, syntheticEntries, memoryIo } = require('./helpers.js');
const Core = require(path.join(root, 'src', 'presetcore.js'));
const M = require(path.join(root, 'src', 'm1p.js'));
const G = require(path.join(root, 'src', 'generate.js'));
const Run = require(path.join(root, 'src', 'run.js'));
const Profile = require(path.join(root, 'src', 'profile.js'));

const entries = syntheticEntries();
const sources = entries.map(e => G.prepareSource(e.name, fs.readFileSync(e.file), 1, e.key));
const scanner = Profile.createScanner({ synth: 1 });
entries.forEach(e => scanner.addFile(e.key, fs.readFileSync(e.file)));
const profile = scanner.finish();
const MAPPED = new Set(G.SPECS.flatMap(s => [s.name]).concat(['p/modmatrix/matrix_expression_slots']));

function changedLines(a, b) {
  const la = a.split('\n'), lb = b.split('\n');
  assert.strictEqual(la.length, lb.length, 'the line count changed');
  const out = [];
  la.forEach((l, i) => { if (l !== lb[i]) out.push([l, lb[i]]); });
  return out;
}

test('fixtures load cleanly in all three synths', () => {
  assert.strictEqual(sources.length, 13);
  sources.forEach(s => {
    assert.strictEqual(s.error, '');
    s.counts.forEach(c => { assert.strictEqual(c.error, ''); assert.strictEqual(c.limited, 0); });
  });
});

test('1,000 random variations: every .m1p and .polypreset passes, only mapped paths change', () => {
  let n = 0, failures = [];
  const modes = ['mutate', 'blend', 'profile'];
  for (let k = 0; n < 1000; ++k) {
    const settings = G.normaliseSettings({
      seed: 'many' + k, amount: [0.001, 0.05, 0.1, 0.25, 0.5][k % 5], mode: modes[k % 3], synth: 1 + (k % 3),
      wild: k % 4 === 0, layers: 1 + (k % 3), locks: k % 7 === 0 ? ['filters', 'routes'] : [],
    });
    const local = entries.map(e => G.prepareSource(e.name, fs.readFileSync(e.file), settings.synth, e.key));
    const ctx = { settings, profile, sources: local };
    for (const src of local) {
      const v = G.makeM1pVariation(src, k, ctx);
      const check = G.validateM1p(v.text, src, settings.synth);
      if (!check.ok) failures.push(src.key + ' ' + k + ': ' + check.problems.join('; '));
      const prefix = '/p/part/t/' + settings.synth + '/';
      for (const [before, after] of changedLines(src.file.text, v.text)) {
        const p = after.slice(0, after.indexOf(' '));
        assert.strictEqual(p, before.slice(0, before.indexOf(' ')));
        assert.ok(p.startsWith(prefix) && MAPPED.has(p.slice(prefix.length)), 'changed an unmapped path: ' + p);
        assert.strictEqual(/ #raw\r?$/.test(before), / #raw\r?$/.test(after), '#raw lost');
        assert.strictEqual(/\r$/.test(before), /\r$/.test(after), 'line ending changed');
      }
      const poly = G.makePolyVariation(src, M.parse(v.text).file, k, ctx);
      const pc = G.validatePolypreset(poly.text);
      if (!pc.ok) failures.push(src.key + ' ' + k + ' polypreset: ' + pc.problems.join('; '));
      ++n;
    }
  }
  assert.deepStrictEqual(failures.slice(0, 10), []);
});

test('variations do change something, and stay within the amount in normalised space', () => {
  const settings = G.normaliseSettings({ seed: 3, amount: 0.05, locks: [], weights: { defaults: false, tuning: { musical: false } } });
  let changes = 0;
  for (const src of sources) for (let i = 0; i < 5; ++i) {
    const v = G.makeM1pVariation(src, i, { settings, profile });
    changes += v.changes.length;
    const after = M.convert(M.parse(v.text).file, 1).values;
    for (const id of src.conv.set) {
      const p = Core.byId[id];
      if (p.map === 'steps' || /route\d+_depth/.test(id)) continue;
      const d = Math.abs(Core.toNorm(p, after[id]) - Core.toNorm(p, src.conv.values[id]));
      assert.ok(d <= 0.05 + 1e-6, id + ' moved ' + d);
    }
  }
  assert.ok(changes > 100);
});

test('safe limits: resonance at most 85%, ladder cutoff at least 200 Hz, unless already past', () => {
  const settings = G.normaliseSettings({ seed: 9, amount: 0.5, mode: 'mutate', locks: [] });
  for (const src of sources) for (let i = 0; i < 20; ++i) {
    const v = G.makeM1pVariation(src, i, { settings, profile });
    const after = M.convert(M.parse(v.text).file, 1).values, before = src.conv.values;
    assert.ok(after.l1_svf_res <= Math.max(85, before.l1_svf_res) + 1e-4);
    assert.ok(after.l1_ladder_res <= Math.max(85, before.l1_ladder_res) + 1e-4);
    assert.ok(after.l1_ladder_cutoff >= Math.min(200, before.l1_ladder_cutoff) - 0.01);
    assert.ok(after.l1_env1_attack <= Math.max(2, before.l1_env1_attack) + 1e-6);
    const poly = G.makePolyVariation(src, M.parse(v.text).file, i, { settings });
    const p = poly.preset.values;
    assert.ok(p.l1_delay_mix <= 70 || p.l1_delay_mix === Core.byId.l1_delay_mix.def);
    assert.ok(p.global_reverb_mix <= 60 && p.global_reverb_decay <= 8);
  }
});

test('.polypreset: 792 parameters in order, read back by presetcore.js with the values written', () => {
  const settings = G.normaliseSettings({ seed: 5, amount: 0.3, layers: 3, locks: [] });
  for (const src of sources) {
    const poly = G.makePolyVariation(src, src.file, 0, { settings });
    const ids = [...poly.text.matchAll(/<P id="([^"]+)"/g)].map(m => m[1]);
    assert.strictEqual(ids.length, 792);
    assert.ok(!ids.some(id => /^global_(output_level|clock_source|tempo|mb_)/.test(id)));
    const back = Core.fromXml(poly.text);
    assert.deepStrictEqual(back.warnings, []);
    Core.PARAMS.filter(p => p.preset).forEach(p => assert.strictEqual(back.preset.values[p.id], Core.limit(p, poly.preset.values[p.id]), p.id));
    assert.deepStrictEqual(back.preset.routes, poly.preset.routes);
    assert.strictEqual(back.preset.values.l1_on, 1);
    assert.strictEqual(back.preset.values.l3_on, 1);
    // choices are stored names, never indexes
    assert.match(poly.text, /<P id="l1_osc1_wave" value="(triangle|saw|pulse)"\/>/);
  }
});

test('delay 2 keeps the safe limits; the IR reverb, which needs files on the user\'s computer, is never chosen', () => {
  const settings = G.normaliseSettings({ seed: 21, amount: 0.5, layers: 3, locks: [], weights: { groups: { effects: 5, reverb: 5 } } });
  let on = 0, moved = 0;
  for (const src of sources) for (let i = 0; i < 10; ++i) {
    const v = G.makePolyVariation(src, src.file, i, { settings }).preset.values;
    for (let L = 1; L <= 3; ++L) {
      const l = 'l' + L + '_delay2_';
      on += v[l + 'on'];
      if (v[l + 'time'] !== Core.byId[l + 'time'].def) ++moved;
      assert.ok(v[l + 'feedback'] <= 70 && v[l + 'mix'] <= 70, 'delay 2 past its safe limits');
    }
    assert.strictEqual(v.global_reverb_engine, 0);
    assert.strictEqual(v.global_reverb_ir, 1);
  }
  assert.ok(on > 0 && moved > 0, 'delay 2 is varied');
});

test('layer 1 of the .polypreset is the .m1p variation as the plug-in imports it', () => {
  const settings = G.normaliseSettings({ seed: 11, amount: 0.2, locks: [] });
  for (const src of sources.slice(0, 4)) {
    const v = G.makeM1pVariation(src, 0, { settings, profile });
    const file = M.parse(v.text).file;
    const conv = M.convert(file, 1);
    const poly = G.makePolyVariation(src, file, 0, { settings });
    for (const id of conv.set) if (!/^l1_(on|mute|solo)$/.test(id)) assert.strictEqual(poly.preset.values[id], conv.values[id], id);
  }
});

test('determinism: two runs with the same seed give identical bytes; another seed differs', async () => {
  const opts = { count: 4, seed: 42, amount: 0.15, mode: 'blend', format: 'both', batch: 5, layers: 2 };
  const a = memoryIo(), b = memoryIo(), c = memoryIo();
  const ra = await Run.make(entries, opts, a);
  await Run.make(entries.slice().reverse().sort((x, y) => (x.key < y.key ? -1 : 1)), opts, b);
  await Run.make(entries, Object.assign({}, opts, { seed: 43 }), c);
  assert.strictEqual(a.files.size, 13 * 4 * 2 + 2);
  for (const [k, v] of a.files) assert.ok(v.equals(b.files.get(k)), k);
  let differ = 0;
  for (const [k, v] of a.files) if (c.files.has(k) && !v.equals(c.files.get(k))) ++differ;
  assert.ok(differ > 50);
  assert.strictEqual(ra.validator.js.failed, 0);
});

test('batches: the profile does not depend on the batch size', async () => {
  const io = memoryIo();
  const p1 = await Run.scan(entries, { batch: 1 }, io), p50 = await Run.scan(entries, { batch: 50 }, io);
  assert.strictEqual(p1.batches.length, 13);
  assert.strictEqual(p50.batches.length, 1);
  assert.deepStrictEqual(p1.paths, p50.paths);
  assert.deepStrictEqual(p1.params, p50.params);
});

test('bad files are refused with a reason and never stop a batch', async () => {
  const bulk = require(path.join(root, 'bulk.js'));
  const bad = bulk.collect([path.join(__dirname, 'fixtures', 'bad')], false);
  const io = memoryIo();
  const report = await Run.make(bad.concat(entries.slice(0, 2)), { count: 1, seed: 1 }, io);
  const reasons = Object.fromEntries(report.refused.map(r => [r.file, r.reason]));
  assert.match(reasons['no version.m1p'], /no \/p\/version/);
  assert.match(reasons['empty.m1p'], /empty/);
  assert.match(reasons['zero byte.m1p'], /not a text file/);
  assert.match(reasons['no synth 1.m1p'], /no settings for synth 1/);
  assert.strictEqual(report.m1pRefused.length, 1);                 // bad lines: no .m1p copy
  assert.ok(report.outputs.some(o => o.source === 'bad lines.m1p' && o.polypreset && !o.m1p));
  assert.strictEqual(report.outputs.filter(o => o.m1p).length, 2);
});

test('names: at most 64 characters, legal on Windows and macOS, unique ignoring case, 2,000 per folder', () => {
  const stems = G.uniqueStems(['Bass.m1p', 'bass.M1P', 'CON.m1p', 'a<b>:c?.m1p', 'x'.repeat(100) + '.m1p', '.hidden.m1p', 'end. .m1p']);
  assert.deepStrictEqual(stems.slice(0, 4), ['Bass', 'bass (2)', 'Preset', 'abc']);
  stems.forEach(s => {
    const name = G.outputStem(s, 999, 4);
    assert.ok(Array.from(name).length <= 64, name);
    assert.ok(!/[<>:"/\\|?*]/.test(name) && !/[. ]$/.test(name) && !name.startsWith('.'));
  });
  assert.strictEqual(G.folderFor(1999, 2000), '');
  assert.strictEqual(G.folderFor(1999, 2001), 'part 01');
  assert.strictEqual(G.folderFor(2000, 2001), 'part 02');
});

// The same 1,000 kind of variations, checked by the plug-in's own parser and importer.
test('1,000 random variations pass the C++ validator', { skip: !require('./helpers.js').validatorPath() && 'validator not built' }, () => {
  const os = require('os');
  const bulk = require(path.join(root, 'bulk.js'));
  const exe = require('./helpers.js').validatorPath();
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'moogy-1000-'));
  const jobs = [];
  let n = 0;
  for (let k = 0; n < 1000; ++k) {
    const settings = G.normaliseSettings({ seed: 'cpp' + k, amount: [0.01, 0.1, 0.3, 0.5][k % 4], mode: ['mutate', 'blend', 'profile'][k % 3],
                                           synth: 1 + (k % 3), wild: k % 2 === 1, layers: 1 + (k % 3), locks: [] });
    const local = entries.map(e => G.prepareSource(e.name, fs.readFileSync(e.file), settings.synth, e.key));
    for (const src of local) {
      const v = G.makeM1pVariation(src, k, { settings, profile, sources: local });
      const m = path.join(tmp, n + '.m1p'), p = path.join(tmp, n + '.polypreset');
      fs.writeFileSync(m, Buffer.from(M.binaryToBytes(v.text)));
      fs.writeFileSync(p, G.makePolyVariation(src, M.parse(v.text).file, k, { settings }).text);
      jobs.push({ m, p, source: entries.find(e => e.key === src.key).file, synth: settings.synth });
      ++n;
    }
  }
  const results = bulk.runValidator(exe, jobs.flatMap(j => [j.m, j.p]).concat(entries.map(e => e.file)));
  const failures = [];
  for (const j of jobs) {
    const problems = Run.judgeCpp(results.get(j.m), results.get(j.source), j.synth);
    if (problems.length) failures.push(j.m + ': ' + problems.join('; '));
    const r = results.get(j.p);
    if (!r || !r.ok) failures.push(j.p + ': ' + (r ? r.problems.join('; ') : 'no result'));
  }
  assert.deepStrictEqual(failures.slice(0, 10), []);
  assert.ok(jobs.length >= 1000);
});

test('weights: defaults, rules and errors', () => {
  const w = G.normaliseSettings({}).weights;
  assert.strictEqual(G.weightOf(w, { path: 'p/o2/po', param: 'l1_osc2_freq', group: 'oscillators' }), 0.3);   // path rule
  assert.strictEqual(G.weightOf(w, { param: 'l3_ladder_cutoff', group: 'filters' }), 1.5);                    // param rule
  assert.strictEqual(G.weightOf(w, { param: 'l1_env2_decay', group: 'envelopes' }), 1.2);                     // group
  assert.strictEqual(G.weightOf(w, { param: 'l1_xx' }), 1);
  const mine = G.normaliseWeights({ params: { 'l1_svf_cutoff': 0.1, 'l1_*': 2 }, groups: { reverb: 0 } });
  assert.strictEqual(G.weightOf(mine, { param: 'l1_svf_cutoff', group: 'filters' }), 0.1);                    // exact beats glob
  assert.strictEqual(G.weightOf(mine, { param: 'l1_ladder_cutoff', group: 'filters' }), 1.5);                 // longer glob wins
  assert.strictEqual(G.weightOf(mine, { param: 'l1_env1_decay', group: 'envelopes' }), 2);
  assert.strictEqual(G.weightOf(G.normaliseWeights({ defaults: false }), { param: 'l1_svf_cutoff', group: 'filters' }), 1);
  assert.throws(() => G.normaliseWeights({ groups: { filter: 1 } }), /unknown group/);
  assert.throws(() => G.normaliseWeights({ params: { x: -1 } }), /0 to 10/);
  assert.throws(() => G.normaliseWeights({ param: {} }), /unknown key/);
});

test('weights: 0 never changes a parameter; a larger weight moves it further', () => {
  const frozen = G.normaliseSettings({ seed: 4, amount: 0.5, locks: [], weights: { params: { 'l?_svf_cutoff': 0, 'l?_delay_mix': 0 }, paths: { 'p/fa/p': 0, 'p/mix/*/fa': 0 } } });
  for (const src of sources) for (let i = 0; i < 10; ++i) {
    const v = G.makeM1pVariation(src, i, { settings: frozen, profile });
    assert.ok(!v.changes.some(c => c.path === 'p/fa/p' || /^p\/mix\/.*\/fa$/.test(c.path)), 'a weight-0 path changed');
    const poly = G.makePolyVariation(src, M.parse(v.text).file, i, { settings: frozen });
    assert.ok(!poly.changes.some(c => c.id === 'l1_delay_mix'));
  }
  const spread = w => {
    const settings = G.normaliseSettings({ seed: 6, amount: 0.1, locks: [], weights: { defaults: false, groups: { filters: w } } });
    let sum = 0, n = 0;
    for (const src of sources) for (let i = 0; i < 10; ++i) {
      const after = M.convert(M.parse(G.makeM1pVariation(src, i, { settings, profile }).text).file, 1).values;
      const p = Core.byId.l1_ladder_res;
      sum += Math.abs(Core.toNorm(p, after.l1_ladder_res) - Core.toNorm(p, src.conv.values.l1_ladder_res)); ++n;
    }
    return sum / n;
  };
  const low = spread(0.2), high = spread(3);
  assert.ok(high > 3 * low, 'weight 3 moved ' + high + ', weight 0.2 moved ' + low);
});

test('musical tuning: every oscillator lands on the allowed intervals', () => {
  const G2 = require('../src/generate.js'), C2 = require('../src/presetcore.js'), M2 = require('../src/m1p.js');
  assert.throws(() => G2.normaliseWeights({ tuning: { extra: 101 } }), /tuning.extra/);
  assert.throws(() => G2.normaliseWeights({ tuning: { musical: 'yes' } }), /tuning.musical/);
  assert.deepStrictEqual(G2.normaliseWeights().tuning, { musical: true, extra: 0, weights: G2.DEFAULT_INTERVAL_WEIGHTS });
  const base = new Set(G2.TUNE_BASE), all = new Set(G2.TUNE_BASE.concat(G2.TUNE_EXTRA));
  const src = G2.prepareSource('Init', M2.binaryToBytes(G2.initM1p()), 1, 'init');
  for (const [extra, allowed] of [[0, base], [40, all]]) {
    const settings = G2.normaliseSettings({ seed: 'tune', amount: 0.5, layers: 3, weights: { tuning: { extra }, params: { 'l?_osc?_freq': 3 }, paths: { 'p/o?/po': 3 } } });
    const seen = new Set();
    for (let i = 0; i < 60; ++i) {
      const m = G2.makeM1pVariation(src, i, { settings });
      const v = G2.makePolyVariation(src, M2.parse(m.text).file, i, { settings }).preset.values;
      for (let L = 1; L <= 3; ++L) for (let n = 1; n <= 3; ++n) {
        const t = 12 * (v['l' + L + '_osc' + n + '_octave'] - 2) + v['l' + L + '_osc' + n + '_freq'];
        assert.ok(allowed.has(t), 'extra ' + extra + ': ' + t);
        seen.add(t);
      }
    }
    if (extra) assert.ok([...seen].some(t => !base.has(t)), 'the extra intervals are used');
    void C2;
  }
});

test('musical tuning: whole-number tune, 0 % = octaves only, extra share follows the slider', () => {
  const G2 = require('../src/generate.js'), M2 = require('../src/m1p.js');
  const src = G2.prepareSource('Init', M2.binaryToBytes(G2.initM1p()), 1, 'init');
  const base = new Set(G2.TUNE_BASE), extra = new Set(G2.TUNE_EXTRA);
  // Whole numbers and octaves only at 0 %, over many outputs and all three layers.
  const settings = G2.normaliseSettings({ seed: 'oct', amount: 0.5, layers: 3, weights: { params: { 'l?_osc?_freq': 3 }, paths: { 'p/o?/po': 3 } } });
  for (let i = 0; i < 200; ++i) {
    const m = G2.makeM1pVariation(src, i, { settings });
    const v = G2.makePolyVariation(src, M2.parse(m.text).file, i, { settings }).preset.values;
    for (let L = 1; L <= 3; ++L) for (let n = 1; n <= 3; ++n) {
      const fq = v['l' + L + '_osc' + n + '_freq'];
      assert.ok(Number.isInteger(fq), 'tune ' + fq + ' is a whole number');
      assert.ok(base.has(12 * (v['l' + L + '_osc' + n + '_octave'] - 2) + fq));
    }
  }
  // The extra share of moves is the slider's percentage (5 % +- 1 %), over 20,000 moves.
  for (const pct of [0, 5, 50]) {
    const tuning = G2.normaliseWeights({ tuning: { extra: pct } }).tuning;
    const rnd = (() => { let a = 12345; return () => { a = (Math.imul(a, 1103515245) + 12345) >>> 0; return a / 4294967296; }; })();
    let ex = 0; const N = 20000;
    for (let i = 0; i < N; ++i) { const t = G2.musicalTune(0, true, tuning, rnd); assert.ok(base.has(t) || extra.has(t)); if (extra.has(t)) ++ex; }
    assert.ok(Math.abs(ex / N * 100 - pct) <= 1, pct + ' %: extra share was ' + (ex / N * 100).toFixed(2) + ' %');
  }
});

test('musical tuning: interval weights', () => {
  const G2 = require('../src/generate.js');
  assert.throws(() => G2.normaliseWeights({ tuning: { weights: { 7: 1 } } }), /not one of the intervals/);
  assert.throws(() => G2.normaliseWeights({ tuning: { weights: { 12: -1 } } }), /tuning.weights/);
  assert.strictEqual(G2.normaliseWeights({ tuning: { weights: { '+12': 3 } } }).tuning.weights['12'], 3);
  const rnd = (() => { let a = 7; return () => { a = (Math.imul(a, 1103515245) + 12345) >>> 0; return a / 4294967296; }; })();
  // Weight 0 never appears, not even by snapping; the others in proportion.
  const t1 = G2.normaliseWeights({ tuning: { extra: 50, weights: { 24: 0, '-24': 0, 28: 0, '-28': 0 } } }).tuning;
  const count = {};
  for (let i = 0; i < 20000; ++i) { const t = G2.musicalTune(0, true, t1, rnd); count[t] = (count[t] || 0) + 1; }
  for (const c of [24, -24, 28, -28]) assert.ok(!count[c], c + ' has weight 0 but appeared');
  assert.strictEqual(G2.nearestTune(23, t1), 16);
  const r = count[12] / count[-12];
  assert.ok(r > 0.85 && r < 1.15, '12 and -12 have equal weights');
  // Only one weighted interval in the base set: moves go there.
  const t2 = G2.normaliseWeights({ tuning: { weights: { 0: 0, '-12': 0, 24: 0, '-24': 0 } } }).tuning;
  for (let i = 0; i < 50; ++i) assert.strictEqual(G2.musicalTune(0, true, t2, rnd), 12);
});

test('unison detune stays at most 25 cents unless wild', () => {
  const G2 = require('../src/generate.js'), M2 = require('../src/m1p.js');
  const src = G2.prepareSource('Init', M2.binaryToBytes(G2.initM1p()), 1, 'init');
  const settings = G2.normaliseSettings({ seed: 'det', amount: 0.5, layers: 3, locks: [], weights: { params: { 'l?_detune': 10 } } });
  let max = 0;
  for (let i = 0; i < 100; ++i) {
    const m = G2.makeM1pVariation(src, i, { settings });
    const v = G2.makePolyVariation(src, M2.parse(m.text).file, i, { settings }).preset.values;
    for (let L = 1; L <= 3; ++L) max = Math.max(max, v['l' + L + '_detune']);
  }
  assert.ok(max <= 25, 'detune reached ' + max);
});

test('weights sets: EDM-weights.json holds every set; one can be picked by name', () => {
  const w = JSON.parse(fs.readFileSync(path.join(root, 'weights', 'EDM-weights.json'), 'utf8'));
  assert.strictEqual(G.setNames(w).length, 9);
  const House = require(path.join(root, 'tools', 'make_house_weights.js'));
  for (const n of G.setNames(w)) {
    const set = G.normaliseWeights(G.pickSet(w, n));
    assert.strictEqual(Object.keys(set.params).length, 185, n);
    const own = JSON.parse(fs.readFileSync(path.join(root, 'weights', House.fileName(n)), 'utf8'));
    assert.deepStrictEqual(set.params, own.params, n + ' matches its own file');
  }
  assert.strictEqual(G.pickSet(w, 'acid-house').name, 'Acid House');
  assert.throws(() => G.pickSet(w, 'trance'), /no set "trance"/);
  assert.throws(() => G.normaliseWeights({ sets: { x: { groups: { nope: 1 } } } }), /set "x"/);
});

test('octave weight 0: the octave stays and the tune still lands in tune', () => {
  const G2 = require('../src/generate.js'), M2 = require('../src/m1p.js');
  const src = G2.prepareSource('Init', M2.binaryToBytes(G2.initM1p()), 1, 'init');
  const settings = G2.normaliseSettings({ seed: 'keep', amount: 0.5, layers: 2,
    weights: { tuning: { extra: 50 }, params: { 'l?_osc?_freq': 3, 'l?_osc?_octave': 0 }, paths: { 'p/o?/po': 3, 'p/o?/oct': 0 } } });
  for (let i = 0; i < 40; ++i) {
    const m = G2.makeM1pVariation(src, i, { settings });
    const v = G2.makePolyVariation(src, M2.parse(m.text).file, i, { settings }).preset.values;
    for (let L = 1; L <= 2; ++L) for (let n = 1; n <= 3; ++n) {
      assert.strictEqual(v['l' + L + '_osc' + n + '_octave'], 2, 'octave stays at 8\'');
      assert.ok([0, 6, -6].includes(v['l' + L + '_osc' + n + '_freq']));
    }
  }
});
