// Writes the SYNTHETIC .m1p fixtures used by the tests. No real exported .m1p file was
// available: every file here is made from docs/M1P_IMPORT_PLAN.md and the shape of the
// plug-in's own test files (tests/M1pTests.cpp). They show the tool follows the plug-in's
// reader, not that it handles real hardware exports.
//   node tests/fixtures/make_fixtures.js
'use strict';
const fs = require('fs');
const path = require('path');

function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const r3 = v => String(Math.round(v * 1000) / 1000);

// One synthetic preset. `variant` changes values; `style` changes the file's forms.
function preset(variant, style) {
  const rnd = rng(1000 + variant);
  const eol = style.crlf ? '\r\n' : '\n';
  const L = [];
  const at = (t, name, value) => L.push('/p/part/t/' + t + '/' + name + ' ' + value);
  L.push('/p/version 14', '/meta/name "SYNTH ' + variant + '"', '/meta/mood "DARK"', '/p/clk/rate 108.0');
  for (let t = 1; t <= 3; ++t) {
    for (let o = 1; o <= 3; ++o) {
      at(t, 'p/o' + o + '/po', r3(rnd() * 4 - 2));
      at(t, 'p/o' + o + '/oct', style.feet ? [32, 16, 8, 4][Math.floor(rnd() * 4)] : String(Math.floor(rnd() * 5) - 2));
      at(t, 'p/o' + o + '/d', r3(rnd()));
      at(t, 'p/p' + o + '/d', r3(0.1 + rnd() * 0.8));
      at(t, 'p/o' + o + '/m', String(Math.floor(rnd() * 4)));      // waveform mode code: never imported
      at(t, 'p/mix/o' + o + '/g', o === 1 ? r3(0.5 + rnd() * 0.5) : r3(rnd()));
      at(t, 'p/mix/o' + o + '/plsbal', r3(rnd()));
      const toA = rnd() < 0.5;
      at(t, 'p/mix/o' + o + '/fa', String(toA));
      at(t, 'p/mix/o' + o + '/fb', String(!toA || rnd() < 0.3));
    }
    at(t, 'p/o2/sync1', String(rnd() < 0.3));
    at(t, 'p/o3/sync1', 'false');
    at(t, 'p/o3/sync2', String(rnd() < 0.2));
    at(t, 'p/mix/n/g', r3(rnd() * 0.3));
    at(t, 'p/mix/n/fa', 'false');
    at(t, 'p/mix/n/fb', 'true');
    at(t, 'p/fa/p', style.intCutoff ? String(40 + Math.floor(rnd() * 80)) : r3(40 + rnd() * 80));
    at(t, 'p/fb/p', r3(60 + rnd() * 60));
    at(t, 'p/fa/r', r3(rnd() * 0.7));
    at(t, 'p/fb/r', r3(rnd() * 0.7));
    at(t, 'p/fa/eg_p', r3(rnd()));
    at(t, 'p/fb/eg_p', r3(rnd() * 0.8));
    at(t, 'p/fa/1', style.svfCode ? '2' : '"' + ['lp', 'hp', 'bp', 'notch'][Math.floor(rnd() * 4)] + '"');
    for (let e = 1; e <= 3; ++e) {
      at(t, 'p/e' + e + '/delay', '0');
      at(t, 'p/e' + e + '/a', r3(0.001 + rnd() * 0.5));
      at(t, 'p/e' + e + '/h', '0');
      at(t, 'p/e' + e + '/d', r3(0.1 + rnd() * 2));
      at(t, 'p/e' + e + '/s', r3(rnd()));
      at(t, 'p/e' + e + '/r', e === 2 ? '1.679418563842773' : r3(0.05 + rnd() * 2));
    }
    for (let l = 1; l <= 4; ++l) {
      at(t, 'p/l' + l + '/f', r3(0.5 + rnd() * 5) + (l === 1 ? ' #raw' : ''));
      at(t, 'p/l' + l + '/fmul', l === 1 ? '0.1' : '1');
      at(t, 'p/l' + l + '/w', l === 4 ? '17' : '"' + ['sine', 'triangle', 'saw', 'square'][Math.floor(rnd() * 4)] + '"');
    }
    at(t, 'p/m/l1_p', variant % 3 === 0 ? '0' : r3(rnd() * 0.2));
    at(t, 'p/m/e3_p', '0');
    at(t, 'p/m/l3_od', r3(rnd() * 0.5));
    at(t, 'p/m/l3_pd', r3(-rnd() * 0.5));
    at(t, 'p/fm/route', '[3, 1]');
    at(t, 'p/modmatrix/matrix_expression_slots',
       '[18, ' + r3(0.1 + rnd() * 0.8) + ', 6, 1.0, 43, 0, 61, 19, ' + r3(-0.1 - rnd() * 0.5) + ', 48, 0, 43, 0, 74, 48, 0, 48, 0, 43, 0, 48, 6, 0.3, 48, 0, 12, 0, 61]');
    at(t, 'a/mono', String(rnd() < 0.3));
    at(t, 'p/seq/p/rate', '4');
    at(t, 'p/arp/p/on', 'true');
    at(t, 'p/fx/1/type', '"DELAY"');
  }
  L.push('/p/cv/list [[1, 2], [3, [4, "a, b"]]]');
  L.push('/p/nothing null');
  if (style.repeat) L.push('/p/part/t/1/p/fa/r 0.25');       // a repeated path: the last counts
  return L.join(eol) + (style.noFinalNewline ? '' : eol);
}

const out = path.join(__dirname, 'synthetic');
fs.mkdirSync(out, { recursive: true });
const styles = [{}, { crlf: true }, { feet: true }, { intCutoff: true }, { svfCode: true }, { repeat: true }, { noFinalNewline: true }, { crlf: true, feet: true }];
let n = 0;
for (let v = 1; v <= 12; ++v) {
  const style = styles[(v - 1) % styles.length];
  fs.writeFileSync(path.join(out, 'Synthetic ' + String(v).padStart(2, '0') + '.m1p'), preset(v, style), 'latin1');
  ++n;
}
fs.mkdirSync(path.join(out, 'sub folder'), { recursive: true });
fs.writeFileSync(path.join(out, 'sub folder', 'Synthetic nested.m1p'), preset(99, {}), 'latin1');
// Files the scanner must refuse or flag, one bad file per reason.
const bad = path.join(__dirname, 'bad');
fs.mkdirSync(bad, { recursive: true });
fs.writeFileSync(path.join(bad, 'no version.m1p'), '/p/part/t/1/p/o1/po 1\n');
fs.writeFileSync(path.join(bad, 'empty.m1p'), '');
fs.writeFileSync(path.join(bad, 'zero byte.m1p'), Buffer.from('/p/version 14\n\0\n'));
fs.writeFileSync(path.join(bad, 'no synth 1.m1p'), '/p/version 14\n/p/part/t/2/p/o1/po 1\n');
fs.writeFileSync(path.join(bad, 'bad lines.m1p'), preset(5, {}) + 'not a line\n/p/x 12px\n');
console.log('wrote ' + (n + 1) + ' synthetic presets in ' + out + ' and 5 bad files in ' + bad);
