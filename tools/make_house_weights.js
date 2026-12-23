// Writes weights/<name>.json for four house styles and four sound roles. Every plug-in
// parameter has its own rule (177 rules: 'l?_' = all layers, '??' = all routes/steps), every
// group and every .m1p path without a parameter of its own, plus the Osc tune setting.
// Each file sets a handful of "features" (FEATURES below); every rule takes its feature's value.
// The values are a sound designer's judgement, not measured by ear.
//   node tools/make_house_weights.js
'use strict';
const fs = require('fs');
const path = require('path');
const C = require('../src/presetcore.js');
const G = require('../src/generate.js');

// Neutral starting values (0 = never changes, 1 = the amount as set).
const BASE = {
  oscWave: 0.5, oscOct: 0.1, oscTune: 0.3, oscShape: 0.8, oscWidth: 0.8, oscSync: 0.2, oscPos: 0.6, oscFm: 0.3, oscFmFrom: 0.1,
  oscLevel: 0.6, noise: 0.3, drive: 0.5,
  filterOn: 0, svfMode: 0.3, svfCutoff: 1.5, ladderCutoff: 1.5, svfRes: 1.0, ladderRes: 1.0, keytrack: 0.5,
  svfEnv: 1.2, ladderEnv: 1.2, routing: 0.3, filterFm: 0.2,
  ampA: 0.8, ampD: 0.8, ampS: 0.6, ampR: 0.8, fA: 0.8, fD: 1.2, fS: 0.6, fR: 0.8, modEnv: 0.8, envDelayHold: 0.2, velocity: 0.5,
  lfoWave: 0.6, lfoRate: 1.0, lfoSync: 0.3, lfoDiv: 0.6, lfoMisc: 0.3,
  voiceMode: 0, unison: 0.3, detune: 0.6, glide: 0.2, bend: 0,
  routes: 0.7, fixedRoutes: 0.7, layer: 0, layers23: 0,
  sat: 0.5, fxlp: 0.5, ring: 0.1, phaser: 0.5, delay: 0.7, pattern: 0.3, tracker: 0, chorus: 0.7,
  arpOn: 0, arp: 0, tubeType: 0.2, tubeAmt: 0.7, reverbOn: 0.3, reverbType: 0.5, reverbAmt: 0.8, seq: 0, pad: 0,
  tuneExtra: 0,
};

const FILES = {
  'Deep House': {
    description: 'Warm pads, smooth bass, jazzy or soulful chords, relaxed groove: soft filter moves, low resonance, slower attacks and releases, chorus, reverb and tube warmth vary most; no harsh saturation or ring mod.',
    f: { svfCutoff: 1.2, ladderCutoff: 1.2, svfRes: 0.5, ladderRes: 0.5, svfEnv: 0.8, ladderEnv: 0.8, ampA: 1.2, ampR: 1.3, fA: 1.0, fR: 1.1,
         chorus: 1.4, reverbAmt: 1.3, reverbType: 0.8, delay: 0.9, tubeAmt: 1.0, sat: 0.2, drive: 0.2, ring: 0, noise: 0.2,
         lfoRate: 0.8, detune: 0.8, oscWave: 0.4, phaser: 0.6, tuneExtra: 5 },
  },
  'Acid House': {
    intervals: { '0': 4, '-12': 2, '12': 1, '24': 0, '-24': 0.5 },
    description: 'Bubbling, squelchy TB-303 style lines: ladder cutoff, resonance and envelope amount, filter decay, glide and accent (velocity) move most; one bright oscillator, mono now and then, saturation and pattern filter for squelch.',
    f: { ladderCutoff: 2.2, ladderRes: 2.0, ladderEnv: 2.2, svfCutoff: 1.2, svfRes: 1.0, svfEnv: 1.2, fD: 1.8, fS: 0.4, fA: 0.3,
         ampA: 0.2, ampD: 1.2, glide: 1.5, voiceMode: 0.3, unison: 0.1, detune: 0.3, velocity: 1.0, keytrack: 0.8,
         sat: 1.2, tubeAmt: 1.0, drive: 1.0, pattern: 1.2, delay: 1.0, chorus: 0.3, reverbAmt: 0.6, lfoRate: 0.8,
         oscWave: 0.3, oscTune: 0.2, oscLevel: 0.4, tuneExtra: 0 },
  },
  'Electro House': {
    description: 'Distorted bass, sharp synths, dramatic builds and drops: saturation, tube and mixer drive, detune and unison, oscillator shape and FM, synced LFO wobble and routes move most; short attacks.',
    f: { sat: 1.8, tubeAmt: 1.6, tubeType: 0.6, drive: 1.6, svfCutoff: 1.6, ladderCutoff: 1.6, svfRes: 1.2, ladderRes: 1.2, svfEnv: 1.5, ladderEnv: 1.5,
         unison: 0.6, detune: 1.4, oscShape: 1.2, oscPos: 1.0, oscFm: 0.8, ring: 0.3, ampA: 0.4, fA: 0.4,
         lfoRate: 1.3, lfoSync: 0.6, lfoDiv: 1.2, routes: 1.2, phaser: 0.8, reverbAmt: 0.8, chorus: 0.5, tuneExtra: 5 },
  },
  'Chicago House': {
    description: 'Classic Chicago house from disco, funk and soul: simple basslines, organ and piano-like stabs, firm four-on-the-floor. Low variation overall, so sounds stay simple; filter, decay and a little chorus and reverb move.',
    f: { oscWave: 0.3, oscShape: 0.5, oscWidth: 0.5, oscPos: 0.3, oscFm: 0.1, oscLevel: 0.4, noise: 0.1, drive: 0.3,
         svfCutoff: 1.0, ladderCutoff: 1.0, svfRes: 0.8, ladderRes: 0.8, svfEnv: 0.9, ladderEnv: 0.9,
         ampA: 0.5, ampD: 1.0, ampR: 0.6, fD: 1.0, modEnv: 0.5, lfoWave: 0.3, lfoRate: 0.5, lfoDiv: 0.4, routes: 0.4, fixedRoutes: 0.4,
         unison: 0.2, detune: 0.4, chorus: 0.6, reverbAmt: 0.6, delay: 0.5, sat: 0.4, tubeAmt: 0.6, phaser: 0.4, ring: 0, pattern: 0.1, tuneExtra: 0 },
  },
  'Pads': {
    intervals: { '0': 3, '12': 2, '-12': 2, '24': 1.5, '-24': 0.5, '16': 1.5, '28': 1 },
    description: 'Sustained chords and atmosphere: slow attacks and long releases, LFO motion and routes, wavetable position, detune, chorus, phaser, delay and reverb move most; sustain and loudness stay steady. Extra intervals (+16, +28) give wider stacks.',
    f: { ampA: 1.6, ampR: 1.6, ampS: 0.3, ampD: 0.6, fA: 1.2, fR: 1.2, svfCutoff: 1.0, ladderCutoff: 1.0, svfRes: 0.5, ladderRes: 0.5, svfEnv: 0.6, ladderEnv: 0.6,
         lfoRate: 1.2, lfoWave: 0.9, lfoMisc: 0.8, routes: 1.2, chorus: 1.5, reverbAmt: 1.6, reverbType: 0.8, delay: 1.0, phaser: 1.0,
         detune: 1.2, unison: 0.8, oscPos: 1.2, oscShape: 1.0, oscTune: 0.5, glide: 0.3, layers23: 1, tuneExtra: 10 },
  },
  'Basslines': {
    intervals: { '0': 4, '-12': 3, '12': 0.5, '24': 0, '-24': 1 },
    description: 'A repeating low-end groove: octave and tuning stay put (unison and octaves only), short attack, filter cutoff, resonance, envelope and decay, glide and saturation move most; little chorus, delay or reverb so the low end stays tight.',
    f: { oscOct: 0, oscTune: 0.15, voiceMode: 0.3, unison: 0.2, detune: 0.4, glide: 1.2, svfCutoff: 1.6, ladderCutoff: 1.6, svfRes: 1.2, ladderRes: 1.2,
         svfEnv: 1.6, ladderEnv: 1.6, fD: 1.5, fA: 0.3, ampA: 0.2, ampD: 1.0, ampR: 0.5, chorus: 0.2, reverbAmt: 0.2, reverbOn: 0, reverbType: 0.2,
         delay: 0.2, phaser: 0.2, sat: 1.2, tubeAmt: 1.2, drive: 1.0, lfoRate: 0.6, noise: 0.1, ring: 0, tuneExtra: 0 },
  },
  'Arpeggios and Riffs': {
    description: 'Short, repeating melodic patterns: the arpeggiator (mode, rate, octaves, gate, steps) varies, plus plucky decay, filter envelope, delay and pattern filter. Unlock the Arpeggiator group for the arp rules to take effect.',
    f: { arpOn: 1.0, arp: 1.3, ampA: 0.3, ampD: 1.5, ampS: 0.8, ampR: 0.8, svfCutoff: 1.6, ladderCutoff: 1.6, svfEnv: 1.5, ladderEnv: 1.5, fD: 1.5,
         delay: 1.5, reverbAmt: 1.0, pattern: 0.8, lfoRate: 1.0, glide: 0.2, tuneExtra: 5 },
  },
  'Leads': {
    intervals: { '0': 4, '12': 3, '-12': 1, '24': 1, '-24': 0 },
    description: 'Lead lines that cut through: oscillator shape, wavetable position and FM, detune and unison, glide, filter envelope, saturation and tube, delay and reverb move most; attacks stay fairly quick.',
    f: { glide: 1.0, voiceMode: 0.3, unison: 0.6, detune: 1.2, svfCutoff: 1.5, ladderCutoff: 1.5, svfRes: 1.0, ladderRes: 1.0, svfEnv: 1.3, ladderEnv: 1.3,
         lfoRate: 1.0, oscShape: 1.2, oscPos: 1.0, oscFm: 0.6, sat: 1.0, tubeAmt: 1.0, delay: 1.4, reverbAmt: 1.0, chorus: 0.8, phaser: 0.6,
         ampA: 0.5, ampR: 1.0, velocity: 0.8, tuneExtra: 5 },
  },
  'Chords and Stabs': {
    intervals: { '0': 4, '12': 2, '-12': 1.5, '24': 0.5, '-24': 0.5, '16': 2, '-16': 0.5 },
    description: 'Harmonic colour from jazzy warmth to punchy accents: decay and filter envelope shape the stab, chorus, delay and reverb the colour; oscillators may stack on extra intervals (+16, +28) for chord-like stabs.',
    f: { ampA: 0.3, ampD: 1.5, ampS: 1.0, ampR: 1.0, svfEnv: 1.5, ladderEnv: 1.5, fD: 1.5, svfCutoff: 1.5, ladderCutoff: 1.5, svfRes: 0.8, ladderRes: 0.8,
         chorus: 1.2, delay: 1.0, reverbAmt: 1.2, phaser: 0.6, sat: 0.6, tubeAmt: 1.0, detune: 1.0, unison: 0.5, oscLevel: 0.8, oscTune: 0.4, tuneExtra: 10 },
  },
};

// Which feature each parameter rule takes.
function featureOf(key) {
  const k = key.replace(/^l\?_|^global_/, '');
  const table = [
    [/^osc\d_wave$/, 'oscWave'], [/^osc\d_octave$/, 'oscOct'], [/^osc\d_freq$/, 'oscTune'], [/^osc\d_shape$/, 'oscShape'],
    [/^osc\d_width$/, 'oscWidth'], [/^osc\d_sync$/, 'oscSync'], [/^osc\d_type$/, 'layer'], [/^osc\d_position$/, 'oscPos'],
    [/^osc\d_fm_from$/, 'oscFmFrom'], [/^osc\d_fm$/, 'oscFm'], [/^osc\d_level$/, 'oscLevel'], [/^noise_level$/, 'noise'], [/^mix_drive$/, 'drive'],
    [/^(svf|ladder)_on$/, 'filterOn'], [/^svf_mode$/, 'svfMode'], [/^svf_cutoff$/, 'svfCutoff'], [/^ladder_cutoff$/, 'ladderCutoff'],
    [/^svf_res$/, 'svfRes'], [/^ladder_res$/, 'ladderRes'], [/_keytrack$/, 'keytrack'], [/^svf_env2$/, 'svfEnv'], [/^ladder_env2$/, 'ladderEnv'],
    [/^filter_routing$/, 'routing'], [/^(filter_fm_from|svf_fm|ladder_fm)$/, 'filterFm'],
    [/^env\d_(delay|hold)$/, 'envDelayHold'], [/^env1_attack$/, 'ampA'], [/^env1_decay$/, 'ampD'], [/^env1_sustain$/, 'ampS'], [/^env1_release$/, 'ampR'],
    [/^env2_attack$/, 'fA'], [/^env2_decay$/, 'fD'], [/^env2_sustain$/, 'fS'], [/^env2_release$/, 'fR'], [/^env3_/, 'modEnv'], [/^velocity_sens$/, 'velocity'],
    [/^lfo\d_wave$/, 'lfoWave'], [/^lfo\d_rate$/, 'lfoRate'], [/^lfo\d_sync$/, 'lfoSync'], [/^lfo\d_division$/, 'lfoDiv'], [/^lfo\d_/, 'lfoMisc'],
    [/^voice_mode$/, 'voiceMode'], [/^unison$/, 'unison'], [/^detune$/, 'detune'], [/^glide$/, 'glide'], [/^bend_range$/, 'bend'],
    [/^route\?\?_depth$/, 'routes'], [/^(on|level|pan|mute|solo|key_low|key_high)$/, 'layer'],
    [/^sat_/, 'sat'], [/^fxlp_/, 'fxlp'], [/^ring_/, 'ring'], [/^phaser_/, 'phaser'], [/^delay_/, 'delay'], [/^pattern_/, 'pattern'],
    [/^tracker_/, 'tracker'], [/^chorus_/, 'chorus'], [/^arp_on$/, 'arpOn'], [/^arp_/, 'arp'],
    [/^reverb_on$/, 'reverbOn'], [/^reverb_type$/, 'reverbType'], [/^reverb_/, 'reverbAmt'], [/^seq_/, 'seq'], [/^xy_/, 'pad'],
    [/^tube_type$/, 'tubeType'], [/^tube_/, 'tubeAmt'],
  ];
  const hit = table.find(([re]) => re.test(k));
  if (!hit) throw new Error('no feature for ' + key);
  return hit[1];
}

// Every preset parameter, as one rule per kind of parameter.
const KEYS = [...new Set(C.PARAMS.filter(p => p.preset).map(p => p.id.replace(/^l[123]_/, 'l?_')
  .replace(/route\d\d_depth/, 'route??_depth').replace(/arp_step\d\d/, 'arp_step??').replace(/seq_step\d\d_/, 'seq_step??_')))];
// .m1p paths with no plug-in parameter of their own (the others follow their parameter's rule).
const PATHS = { 'p/o?/po': 'oscTune', 'p/o?/oct': 'oscOct', 'p/mix/o?/plsbal': 'oscWave', 'p/o?/sync?': 'oscSync',
  'p/mix/*/fa': 'routing', 'p/mix/*/fb': 'routing', 'p/m/*': 'fixedRoutes', 'a/mono': 'voiceMode' };
const GROUP_FEATURE = { oscillators: 'oscShape', mixer: 'oscLevel', filters: 'svfCutoff', envelopes: 'ampD', lfos: 'lfoRate', routes: 'routes',
  voice: 'detune', layers23: 'layers23', effects: 'delay', arp: 'arp', sequencer: 'seq', tube: 'tubeAmt', reverb: 'reverbAmt', pad: 'pad' };

const fileName = n => n.toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') + '.json';
function build(name, spec) {
  const f = Object.assign({}, BASE, spec.f);
  const r = v => Math.round(v * 100) / 100;
  const out = { name, description: spec.description, defaults: false,
    tuning: Object.assign({ musical: true, extra: f.tuneExtra }, spec.intervals ? { weights: spec.intervals } : {}), groups: {}, params: {}, paths: {} };
  for (const g of G.GROUPS) out.groups[g] = r(f[GROUP_FEATURE[g]]);
  for (const k of KEYS) out.params[k] = r(f[featureOf(k)]);
  for (const [p, feat] of Object.entries(PATHS)) out.paths[p] = r(f[feat]);
  G.normaliseWeights(out);                         // throws if a rule is wrong
  return out;
}

// One file with every set: its own top level is "Multi purpose", the average of all sets, so
// it works as a normal weights file; pick one set with --set "<name>" or the Set list on the page.
function bundle(sets) {
  const names = Object.keys(sets), r = v => Math.round(v * 100) / 100;
  const avg = kind => Object.fromEntries(Object.keys(sets[names[0]][kind]).map(k => [k, r(names.reduce((a, n) => a + sets[n][kind][k], 0) / names.length)]));
  const out = { name: 'EDM', description: 'Multi purpose: the average of every set below. Pick one set with --set "<name>" on the command line or the Set list on the page: ' + names.join(', ') + '.',
    defaults: false, tuning: { musical: true, extra: Math.round(names.reduce((a, n) => a + sets[n].tuning.extra, 0) / names.length) },
    groups: avg('groups'), params: avg('params'), paths: avg('paths'), sets: {} };
  for (const n of names) { const w = Object.assign({}, sets[n]); delete w.defaults; out.sets[n] = w; }
  G.normaliseWeights(out);
  return out;
}

if (require.main === module) {
  const dir = path.join(__dirname, '..', 'weights');
  fs.mkdirSync(dir, { recursive: true });
  const sets = {};
  for (const [name, spec] of Object.entries(FILES)) {
    const w = sets[name] = build(name, spec);
    fs.writeFileSync(path.join(dir, fileName(name)), JSON.stringify(w, null, 2) + '\n');
    console.log(fileName(name), Object.keys(w.params).length, 'parameter rules');
  }
  fs.writeFileSync(path.join(dir, 'EDM-weights.json'), JSON.stringify(bundle(sets), null, 2) + '\n');
  console.log('EDM-weights.json', Object.keys(sets).length, 'sets');
}
module.exports = { FILES, BASE, KEYS, featureOf, build, bundle, fileName };
