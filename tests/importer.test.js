// The importer port against hand calculations (docs/M1P_IMPORT_PLAN.md section 5, M03) and,
// when the validator is built, against the plug-in's own C++ importer on every fixture.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { root, syntheticEntries, validatorPath } = require('./helpers.js');
const M = require(path.join(root, 'src', 'm1p.js'));
const G = require(path.join(root, 'src', 'generate.js'));

const at = (name, value, t = 1) => '/p/part/t/' + t + '/' + name + ' ' + value + '\n';
const imp = (body, t = 1) => {
  const r = M.parse('/p/version 14\n' + body);
  assert.strictEqual(r.error, '');
  const c = M.convert(r.file, t);
  assert.strictEqual(c.error, '');
  return c;
};
const near = (a, b, tol) => assert.ok(Math.abs(a - b) <= tol, a + ' is not ' + b + ' ± ' + tol);

test('cutoff: note number to Hz (135.076 gives 19,999.7 Hz ± 0.1)', () => {
  const c = imp(at('p/fa/p', '135.076') + at('p/fb/p', '69'));
  near(c.values.l1_svf_cutoff, 19999.7, 0.1);
  near(c.values.l1_ladder_cutoff, 440, 1e-3);
  assert.strictEqual(c.counts.limited, 0);
  const lim = imp(at('p/fa/p', '140'));
  assert.strictEqual(lim.values.l1_svf_cutoff, 20000);
  assert.strictEqual(lim.counts.limited, 1);
});

test('oscillators: tune, octave forms, wave, shape, width limits, sync', () => {
  const c = imp(at('p/o1/po', '-0.17') + at('p/o1/oct', '-1') + at('p/o2/oct', '16') + at('p/o3/oct', '3') +
    at('p/mix/o1/plsbal', '0.7') + at('p/mix/o2/plsbal', '0.5') + at('p/o1/d', '0.25') + at('p/p1/d', '0.01') + at('p/p2/d', '0.5') +
    at('p/o2/sync1', 'true') + at('p/o3/sync1', 'false') + at('p/o3/sync2', 'true'));
  near(c.values.l1_osc1_freq, -0.17, 1e-6);
  assert.strictEqual(c.values.l1_osc1_octave, 1);           // 16' (one step down from 8')
  assert.strictEqual(c.values.l1_osc2_octave, 1);           // 16 feet
  assert.strictEqual(c.values.l1_osc3_octave, 2);           // 3 fits neither form: Init
  assert.strictEqual(c.values.l1_osc1_wave, 2);             // pulse
  assert.strictEqual(c.values.l1_osc2_wave, 0);             // 0.5 is not above 0.5: triangle
  near(c.values.l1_osc1_shape, 25, 1e-5);
  assert.strictEqual(c.values.l1_osc1_width, 5);            // 1% limited to 5%
  assert.ok(c.report.some(e => e.note === 'limited' && /Pulse Width/.test(e.text)));
  assert.strictEqual(c.values.l1_osc2_sync, 1);
  assert.strictEqual(c.values.l1_osc3_sync, 1);
});

test('mixer: filter sends decide the filter switches; a source sent nowhere is silenced', () => {
  const sends = (o, a, b) => at('p/mix/' + o + '/g', '0.5') + at('p/mix/' + o + '/fa', a) + at('p/mix/' + o + '/fb', b);
  let c = imp(sends('o1', 'false', 'true') + sends('o2', 'false', 'true') + sends('o3', 'false', 'true') + sends('n', 'false', 'false'));
  assert.strictEqual(c.values.l1_svf_on, 0);
  assert.strictEqual(c.values.l1_ladder_on, 1);
  assert.strictEqual(c.values.l1_noise_level, 0);
  c = imp(sends('o1', 'true', 'false') + sends('o2', 'false', 'true') + sends('o3', 'true', 'true') + sends('n', 'true', 'false'));
  assert.strictEqual(c.values.l1_svf_on, 1);
  assert.strictEqual(c.values.l1_ladder_on, 1);
  assert.strictEqual(c.values.l1_filter_routing, 1);
});

test('envelopes: e2 to Env 1, e1 to Env 2, e3 to Env 3; sustain 0..1 to %', () => {
  const c = imp(at('p/e1/a', '0.5') + at('p/e2/a', '0.01') + at('p/e3/r', '1.679418563842773') + at('p/e2/s', '0.53') + at('p/e2/delay', '0.2'));
  near(c.values.l1_env2_attack, 0.5, 1e-6);
  near(c.values.l1_env1_attack, 0.01, 1e-6);
  near(c.values.l1_env3_release, 1.679418563842773, 1e-6);
  near(c.values.l1_env1_sustain, 53, 1e-5);
  near(c.values.l1_env1_delay, 0.2, 1e-6);
});

test('LFOs: rate is f times fmul; only words name a wave', () => {
  const c = imp(at('p/l1/f', '3.95 #raw') + at('p/l1/fmul', '0.1') + at('p/l1/w', '17') + at('p/l2/w', '"Square"') + at('p/l2/f', '2000'));
  near(c.values.l1_lfo1_rate, 0.395, 1e-6);
  assert.strictEqual(c.values.l1_lfo1_wave, 0);              // a code: Init
  assert.strictEqual(c.values.l1_lfo2_wave, 4);
  assert.strictEqual(c.values.l1_lfo2_rate, 1000);           // limited
  assert.strictEqual(c.counts.limited, 1);
});

test('fixed modulation and the mod matrix become routes in the lowest free slots', () => {
  const c = imp(at('p/m/l1_p', '0.1') + at('p/m/e3_p', '0') + at('p/m/l3_od', '-0.5') +
    at('p/modmatrix/matrix_expression_slots', '[18, 0.5, 6, 1.0, 43, 0, 61, 19, -0.25, 48, 0, 43, 0, 74, 48, 0, 48, 0, 43, 0, 48, 6, 0.3, 48, 0, 12, 0, 61]') +
    at('a/mono', 'true'));
  const used = c.routes[0].filter(r => r.source !== 'none');
  assert.strictEqual(used.length, 3 + 3 + 2);                // l1_p x3, l3_od x3, two matrix routes (e3_p is 0)
  assert.deepStrictEqual(c.routes[0][0], { source: 'lfo1', dest: 'osc1pitch', via: 'none' });
  assert.deepStrictEqual(c.routes[0][3], { source: 'lfo3', dest: 'osc1shape', via: 'none' });
  assert.deepStrictEqual(c.routes[0][6], { source: 'lfo1', dest: 'osc1shape', via: 'modwheel' });
  assert.deepStrictEqual(c.routes[0][7], { source: 'lfo2', dest: 'osc2width', via: 'none' });
  near(c.values.l1_route01_depth, 10, 1e-5);
  near(c.values.l1_route04_depth, -50, 1e-5);
  near(c.values.l1_route08_depth, -25, 1e-5);
  assert.ok(c.report.some(e => /1 routes use a code/.test(e.text)));
  assert.ok(c.report.some(e => /1 slots are empty/.test(e.text)));
  assert.strictEqual(c.values.l1_voice_mode, 1);
});

test('synth 2 and 3 read their own lines; a missing synth is refused', () => {
  const c = imp(at('p/o1/po', '1', 1) + at('p/o1/po', '2', 2), 2);
  near(c.values.l1_osc1_freq, 2, 1e-6);
  const r = M.parse('/p/version 14\n' + at('p/o1/po', '1', 1));
  assert.match(M.convert(r.file, 3).error, /no settings for synth 3/);
});

// The port against the plug-in's C++ importer: every value, route and count, for every
// fixture and for variations of them.
test('the JavaScript importer matches the plug-in\'s C++ importer', { skip: !validatorPath() && 'validator not built' }, () => {
  const exe = validatorPath();
  const entries = syntheticEntries();
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'moogy-port-'));
  const files = entries.map(e => e.file);
  const settings = G.normaliseSettings({ seed: 'port', amount: 0.5, wild: true, locks: [] });
  entries.slice(0, 6).forEach((e, k) => {
    const src = G.prepareSource(e.name, fs.readFileSync(e.file), 1, e.key);
    for (let i = 0; i < 3; ++i) {
      const f = path.join(tmp, k + '-' + i + '.m1p');
      fs.writeFileSync(f, Buffer.from(M.binaryToBytes(G.makeM1pVariation(src, i, { settings }).text)));
      files.push(f);
    }
  });
  for (const synth of [1, 2, 3]) {
    const list = path.join(tmp, 'list.txt');
    fs.writeFileSync(list, files.join('\n'));
    const out = require('child_process').spawnSync(exe, ['--values', String(synth), '--list', list], { encoding: 'utf8', maxBuffer: 1 << 30 });
    const lines = out.stdout.split('\n').filter(Boolean).map(l => JSON.parse(l));
    assert.strictEqual(lines.length, files.length);
    for (const cpp of lines) {
      const js = M.parse(fs.readFileSync(cpp.file));
      assert.strictEqual(cpp.parse, js.error, cpp.file);
      assert.strictEqual(cpp.skipped, js.file.skipped);
      assert.strictEqual(cpp.lines, js.file.lineCount);
      assert.strictEqual(cpp.raw, js.file.raw);
      assert.strictEqual(cpp.repeated, js.file.repeated);
      const s = cpp.synths[synth - 1];
      const c = M.convert(js.file, synth);
      assert.strictEqual(s.convert, c.error);
      if (s.convert) continue;
      for (const k of ['imported', 'guessed', 'limited', 'notImported']) assert.strictEqual(s[k], c.counts[k], cpp.file + ' ' + k);
      for (const [id, v] of Object.entries(s.values)) assert.ok(Math.abs(v - c.values[id]) <= 1e-6 * Math.max(1, Math.abs(v)), cpp.file + ' ' + id + ': C++ ' + v + ', JS ' + c.values[id]);
      const jsRoutes = [];
      c.routes[0].forEach((r, i) => { if (r.source !== 'none' && r.dest !== 'none') jsRoutes.push([i + 1, r.source, r.dest, r.via]); });
      assert.deepStrictEqual(jsRoutes, s.routes);
      assert.deepStrictEqual(c.report.map(e => e.note), s.report.map(e => e[0]));
    }
  }
});
