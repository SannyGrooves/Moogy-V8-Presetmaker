// Variation generator: .m1p variations (only the mapped paths change, in the file's own
// units and forms) and full .polypreset variations (all 792 preset parameters).
// No DOM and no file API. Same seed + same inputs + same settings = the same bytes.
(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports)
    module.exports = factory(require('./presetcore.js'), require('./m1p.js'));
  else root.MoogyGenerate = factory(root.MoogyCore, root.MoogyM1p);
})(typeof self !== 'undefined' ? self : this, function (Core, M1p) {
  'use strict';

  const P = Core.byId;
  const MIN_AMOUNT = 0.001, MAX_AMOUNT = 0.5, DEFAULT_AMOUNT = 0.1;     // ui/Randomizer.h
  const GROUPS = ['oscillators', 'mixer', 'filters', 'envelopes', 'lfos', 'routes', 'voice',
                  'layers23', 'effects', 'arp', 'sequencer', 'tube', 'reverb', 'pad'];
  const DEFAULT_LOCKS = ['arp', 'sequencer'];
  const MODES = ['mutate', 'blend', 'profile'];
  const FORMATS = ['m1p', 'polypreset', 'both'];

  // ---------------------------------------------------------------- random numbers
  // FNV-1a over the text, then mulberry32. Plain integer arithmetic: the same everywhere.
  function hash(text) {
    let h = 0x811c9dc5;
    for (let i = 0; i < text.length; ++i) { h ^= text.charCodeAt(i) & 0xff; h = Math.imul(h, 0x01000193) >>> 0; }
    return h >>> 0;
  }
  function rngFor(text) {
    let a = hash(text);
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function normaliseSettings(s) {
    s = Object.assign({}, s || {});
    const amount = Number(s.amount);
    s.amount = Number.isFinite(amount) ? Math.min(MAX_AMOUNT, Math.max(MIN_AMOUNT, amount)) : DEFAULT_AMOUNT;
    s.count = Math.max(1, Math.min(100000, Math.floor(Number(s.count) || 1)));
    s.seed = String(s.seed === undefined ? 1 : s.seed);
    s.mode = MODES.includes(s.mode) ? s.mode : 'mutate';
    s.format = FORMATS.includes(s.format) ? s.format : 'both';
    s.synth = [1, 2, 3].includes(Number(s.synth)) ? Number(s.synth) : 1;
    s.layers = [1, 2, 3].includes(Number(s.layers)) ? Number(s.layers) : 1;
    s.wild = !!s.wild;
    const locks = s.locks === undefined ? DEFAULT_LOCKS : s.locks;
    s.locks = [...new Set((Array.isArray(locks) ? locks : String(locks).split(',')).map(x => String(x).trim()).filter(x => GROUPS.includes(x)))].sort();
    s.weights = normaliseWeights(s.weights);
    return s;
  }

  // ---------------------------------------------------------------- weights
  // A weight scales the amount for one parameter: how far it may move and, for switches,
  // choices and words, how likely it is to change. 1 = the amount as set, 0 = never changes,
  // 2 = twice as far (a move is capped at the whole travel). Rules, most specific first:
  //   paths  - .m1p paths under the synth, e.g. "p/o?/po"   (.m1p output only)
  //   params - plug-in parameter ids, e.g. "l?_svf_cutoff"   (both outputs)
  //   groups - the lock groups, e.g. "filters"
  // '*' matches any text and '?' one character. Among matching patterns, an exact name wins,
  // then the longest pattern.
  const DEFAULT_WEIGHTS = {
    groups: { oscillators: 1, mixer: 0.7, filters: 1.5, envelopes: 1.2, lfos: 1, routes: 0.7, voice: 0.5,
              layers23: 1, effects: 1, arp: 1, sequencer: 1, tube: 1, reverb: 0.8, pad: 1 },
    params: { 'l?_osc?_freq': 0.3, 'l?_osc?_octave': 0.3, 'l?_unison': 0.3, 'l?_voice_mode': 0.3,
              'l?_*_cutoff': 1.5, 'l?_*_res': 1.2, 'l?_env?_attack': 1.2, 'l?_env?_release': 1.2,
              'l?_delay*_*cut': 0.5, 'global_reverb_*cut': 0.5 },
    paths: { 'p/o?/po': 0.3, 'p/o?/oct': 0.3, 'a/mono': 0.3, 'p/mix/*/fa': 0.5, 'p/mix/*/fb': 0.5 },
  };
  const MAX_WEIGHT = 10;

  // Musical tuning: each oscillator's pitch (its octave plus its tune, against 8') stays on
  // these intervals in semitones. TUNE_BASE always; TUNE_EXTRA with the chance `extra` (0-100 %).
  const TUNE_BASE = [0, 12, -12, 24, -24];
  const TUNE_EXTRA = [6, -6, 16, -16, 28, -28];
  // How likely each interval is, inside its own set, when a tune moves (0 = never). Keys are
  // the semitones as text. A weights file may give some of them; the rest keep these values.
  const DEFAULT_INTERVAL_WEIGHTS = { '0': 4, '12': 2, '-12': 2, '24': 1, '-24': 1,
                                     '6': 1, '-6': 1, '16': 1, '-16': 1, '28': 1, '-28': 1 };
  const DEFAULT_TUNING = { musical: true, extra: 0, weights: DEFAULT_INTERVAL_WEIGHTS };
  function normaliseTuning(t) {
    if (t === undefined || t === null) return Object.assign({}, DEFAULT_TUNING, { weights: Object.assign({}, DEFAULT_INTERVAL_WEIGHTS) });
    if (typeof t !== 'object' || Array.isArray(t)) throw new Error('weights: "tuning" must be an object such as { "musical": true, "extra": 5 }');
    for (const k of Object.keys(t)) if (!['musical', 'extra', 'weights'].includes(k)) throw new Error('weights: unknown key "tuning.' + k + '"');
    const out = Object.assign({}, DEFAULT_TUNING, { weights: Object.assign({}, DEFAULT_INTERVAL_WEIGHTS) });
    if (t.weights !== undefined) {
      if (typeof t.weights !== 'object' || t.weights === null || Array.isArray(t.weights)) throw new Error('weights: tuning.weights must be an object such as { "0": 4, "12": 2, "-12": 2 }');
      for (const [k, v] of Object.entries(t.weights)) {
        const key = String(Number(String(k).replace(/^\+/, '')));
        if (!(key in DEFAULT_INTERVAL_WEIGHTS)) throw new Error('weights: tuning.weights.' + k + ' is not one of the intervals ' + Object.keys(DEFAULT_INTERVAL_WEIGHTS).join(', '));
        const n = Number(v);
        if (!Number.isFinite(n) || n < 0 || n > MAX_WEIGHT) throw new Error('weights: tuning.weights.' + k + ' must be a number from 0 to ' + MAX_WEIGHT);
        out.weights[key] = n;
      }
    }
    if (t.musical !== undefined) {
      if (typeof t.musical !== 'boolean') throw new Error('weights: tuning.musical must be true or false');
      out.musical = t.musical;
    }
    if (t.extra !== undefined) {
      const n = Number(t.extra);
      if (!Number.isFinite(n) || n < 0 || n > 100) throw new Error('weights: tuning.extra must be a percentage from 0 to 100');
      out.extra = n;
    }
    return out;
  }
  const intervalWeight = (tuning, c) => { const w = tuning.weights || DEFAULT_INTERVAL_WEIGHTS; return String(c) in w ? w[String(c)] : 1; };
  // The intervals a sound may end on: the base set, plus the extra set when its chance is above
  // 0, without those weighted 0. If every one is weighted 0, unison (0) still is.
  // keepOctave: the octave may not change, so only intervals within -7..7 (0, and ±6 as extra).
  const inOctave = list => list.filter(c => Math.abs(c) <= 7);
  function allowedTunes(tuning, keepOctave) {
    let all = (tuning.extra > 0 ? TUNE_BASE.concat(TUNE_EXTRA) : TUNE_BASE).filter(c => intervalWeight(tuning, c) > 0);
    if (keepOctave) all = inOctave(all);
    return all.length ? all : [0];
  }
  // The allowed interval nearest to t (ties: the smaller interval).
  function nearestTune(t, tuning, keepOctave) {
    const allowed = allowedTunes(tuning, keepOctave);
    return allowed.reduce((b, c) => { const d = Math.abs(c - t) - Math.abs(b - t); return d < 0 || (d === 0 && Math.abs(c) < Math.abs(b)) ? c : b; }, allowed[0]);
  }
  // One of `options`, by the interval weights. null if none has a weight.
  function pickWeighted(options, tuning, rnd) {
    const total = options.reduce((a, c) => a + intervalWeight(tuning, c), 0);
    if (!(total > 0)) return null;
    let r = rnd() * total;
    for (const c of options) { r -= intervalWeight(tuning, c); if (r < 0 && intervalWeight(tuning, c) > 0) return c; }
    for (let i = options.length - 1; i >= 0; --i) if (intervalWeight(tuning, options[i]) > 0) return options[i];
    return null;
  }
  // The new pitch of one oscillator: snapped to the allowed intervals; when it moves, a new
  // interval from TUNE_BASE, or from TUNE_EXTRA with the chance tuning.extra.
  // With keepOctave (octave weight 0), t0 and the result are the tune within the oscillator's own octave.
  function musicalTune(t0, move, tuning, rnd, partnerT, keepOctave) {
    const scope = list => (keepOctave ? inOctave(list) : list);
    let t = nearestTune(t0, tuning, keepOctave);
    if (partnerT !== undefined && rnd() < 0.5) t = nearestTune(partnerT, tuning, keepOctave);
    if (move) {
      const useExtra = rnd() * 100 < tuning.extra;
      const pick = pickWeighted(scope(useExtra ? TUNE_EXTRA : TUNE_BASE).filter(c => c !== t), tuning, rnd);
      // A set with no weighted interval left: the other set, or no move.
      const other = pick === null ? pickWeighted(scope(useExtra ? TUNE_BASE : TUNE_EXTRA).filter(c => c !== t), tuning, rnd) : null;
      if (pick !== null) t = pick;
      else if (other !== null && (useExtra || tuning.extra > 0)) t = other;
    }
    return t;
  }
  // Semitones against 8' -> [octave offset -2..2 (+1 = 4'), tune -7..7].
  function splitTune(t) {
    const k = Math.sign(t) * Math.floor(Math.abs(t) / 12);
    return [k, t - 12 * k];
  }

  // undefined -> the defaults; 'none' -> every weight 1; an object -> the defaults with its
  // rules on top (or without the defaults when it says "defaults": false).
  function normaliseWeights(w) {
    if (w && w.normalised) return w;
    let base = DEFAULT_WEIGHTS;
    if (w === 'none' || w === false) { w = {}; base = { groups: {}, params: {}, paths: {} }; }
    if (typeof w === 'string') w = JSON.parse(w);
    w = w || {};
    if (w.defaults === false) base = { groups: {}, params: {}, paths: {} };
    const out = { normalised: true };
    for (const kind of ['groups', 'params', 'paths']) {
      out[kind] = Object.assign({}, base[kind]);
      const extra = w[kind] || {};
      if (typeof extra !== 'object' || Array.isArray(extra)) throw new Error('weights: "' + kind + '" must be an object of name: number');
      for (const [k, v] of Object.entries(extra)) {
        const n = Number(v);
        if (!Number.isFinite(n) || n < 0 || n > MAX_WEIGHT) throw new Error('weights: ' + kind + '.' + k + ' must be a number from 0 to ' + MAX_WEIGHT);
        if (kind === 'groups' && !GROUPS.includes(k)) throw new Error('weights: unknown group "' + k + '" (groups: ' + GROUPS.join(', ') + ')');
        out[kind][k] = n;
      }
    }
    out.tuning = normaliseTuning(w.tuning);
    if (w.sets !== undefined) {
      if (!w.sets || typeof w.sets !== 'object' || Array.isArray(w.sets)) throw new Error('weights: "sets" must be an object of name: weights');
      for (const [n, set] of Object.entries(w.sets)) {
        if (set && set.sets !== undefined) throw new Error('weights: set "' + n + '" may not hold sets of its own');
        try { normaliseWeights(set); } catch (e) { throw new Error('weights: set "' + n + '": ' + e.message.replace(/^weights: /, '')); }
      }
    }
    for (const k of Object.keys(w)) if (!['groups', 'params', 'paths', 'tuning', 'defaults', 'normalised', 'name', 'description', 'sets'].includes(k)) throw new Error('weights: unknown key "' + k + '"');
    return out;
  }

  // A weights file with "sets": the names, and one set as a file of its own (name: the set's
  // name or its file-name form, case ignored). No name or "" -> the file's own top level.
  function setNames(w) { return w && w.sets && typeof w.sets === 'object' ? Object.keys(w.sets) : []; }
  function pickSet(w, name) {
    if (!name) { const top = Object.assign({}, w); delete top.sets; return top; }
    const slug = x => String(x).toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    const found = setNames(w).find(n => slug(n) === slug(name));
    if (!found) throw new Error('weights: no set "' + name + '"' + (setNames(w).length ? ' (sets: ' + setNames(w).join(', ') + ')' : ' (the file has no sets)'));
    return Object.assign({ defaults: w.sets[found].defaults === undefined ? w.defaults : w.sets[found].defaults, name: found }, w.sets[found]);
  }

  const globCache = new Map();
  function globMatch(pattern, name) {
    let re = globCache.get(pattern);
    if (!re) {
      re = new RegExp('^' + pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$');
      globCache.set(pattern, re);
    }
    return re.test(name);
  }
  function ruleFor(rules, name) {
    if (!name) return undefined;
    if (Object.prototype.hasOwnProperty.call(rules, name)) return rules[name];
    let best, len = -1;
    for (const [k, v] of Object.entries(rules)) if (k.length > len && /[*?]/.test(k) && globMatch(k, name)) { best = v; len = k.length; }
    return best;
  }
  // The weight of one parameter: { path, param, group }.
  function weightOf(weights, what) {
    const w = normaliseWeights(weights);
    let r = ruleFor(w.paths, what.path);
    if (r === undefined) r = ruleFor(w.params, what.param);
    if (r === undefined && what.group) r = w.groups[what.group];
    return r === undefined ? 1 : r;
  }

  // ---------------------------------------------------------------- parameter groups
  function groupOf(id) {
    const m = /^(l(\d)|global)_(.*)$/.exec(id);
    if (!m) return null;
    const s = m[3];
    if (/^osc\d_level$|^noise_level$|^mix_drive$/.test(s)) return 'mixer';
    if (/^osc\d_/.test(s)) return 'oscillators';
    if (/^(svf|ladder|filter)_/.test(s)) return 'filters';
    if (/^env\d_|^velocity_sens$/.test(s)) return 'envelopes';
    if (/^lfo\d_/.test(s)) return 'lfos';
    if (/^route\d+_depth$/.test(s)) return 'routes';
    if (/^(voice_mode|unison|detune|glide|bend_range)$/.test(s)) return 'voice';
    if (/^(on|level|pan|mute|solo|key_low|key_high)$/.test(s)) return 'layer';
    if (/^(sat|fxlp|ring|phaser|delay2?|chorus)_/.test(s)) return 'effects';
    if (/^arp_/.test(s)) return 'arp';
    if (/^seq_/.test(s)) return 'sequencer';
    if (/^tube_/.test(s)) return 'tube';
    if (/^reverb_/.test(s)) return 'reverb';
    if (/^xy_/.test(s)) return 'pad';
    return 'other';
  }
  const layerOf = id => { const m = /^l(\d)_/.exec(id); return m ? Number(m[1]) : 0; };

  // Never changed at random: they decide whether a layer is heard at all or need data a
  // preset made here does not have (a drawn or wavetable oscillator without its wave; the IR
  // reverb, which plays impulses from a folder on the user's own computer).
  const NEVER = /^(l\d_(on|mute|solo|key_low|key_high|osc\d_type)|global_bend_range|global_reverb_(engine|ir))$/;
  // Held in safe mode: a layer's level is its loudness, which the plug-in's randomizer also leaves alone.
  const HELD_WHEN_SAFE = /^l\d_level$/;

  // ui/Randomizer.cpp safeRange, ported. `values` are the sound's values, `routes` its routes.
  // Plus one rule of this tool (marked): envelope delay follows the hold limits.
  function safeRange(id, values, routes) {
    const p = P[id];
    let low = p.min, high = p.max;
    const m = /^l(\d)_(.*)$/.exec(id) || /^(global)_(.*)$/.exec(id);
    const s = m ? m[2] : id, L = m && m[1] !== 'global' ? 'l' + m[1] + '_' : '';
    let r;
    if (s === 'ladder_cutoff') low = 200;
    else if (s === 'svf_cutoff') {
      const mode = values[L + 'svf_mode'];
      if (mode === 1) high = 1000; else low = 200;
      if (mode === 2) high = 4000;
    } else if (s === 'fxlp_cutoff') low = 500;
    else if (/^(svf_res|ladder_res|fxlp_res)$/.test(s)) high = 85;
    else if (/^(svf|ladder)_env2$/.test(s)) low = -5;
    else if ((r = /^env(\d)_(hold|attack|delay)$/.exec(s))) high = r[1] === '1' ? 2 : 4;   // delay: this tool's rule
    else if ((r = /^env(\d)_decay$/.exec(s))) { if (r[1] === '1') low = 0.1; }
    else if ((r = /^env(\d)_release$/.exec(s))) high = r[1] === '1' ? 4 : 8;
    else if ((r = /^route(\d+)_depth$/.exec(s))) {
      const route = routes[Number(m[1]) - 1][Number(r[1]) - 1];
      if (route.dest === 'svfcutoff' || route.dest === 'laddercutoff') { low = -60; high = 60; }
    } else if (/^(delay2?|phaser|chorus)_feedback$/.test(s)) { low = Math.max(p.min, -70); high = 70; }
    else if (/^delay2?_mix$/.test(s)) high = 70;
    else if (s === 'ring_mix') high = 75;
    else if (s === 'reverb_decay') high = 8;
    else if (s === 'reverb_mix') high = 60;
    else if (s === 'detune') high = 25;                         // this tool's rule: unison stays in tune
    return [low, high];
  }
  const PITCH_LEVEL_PAN = /^(osc\dpitch|osc\dlevel|noiselevel|amplevel|pan)$/;

  // One move as the plug-in's randomizer makes it: in normalised space, bouncing off the ends.
  function moveNorm(info, before, amount, rnd) {
    const from = Core.toNorm(info, before);
    let to = from + (2 * rnd() - 1) * amount;
    if (to < 0) to = -to;
    if (to > 1) to = 2 - to;
    return Core.fromNorm(info, to);
  }
  // A safe limit never moves a control that is already past it.
  const clampSafe = (next, before, low, high) => Math.min(Math.max(next, Math.min(low, before)), Math.max(high, before));

  // ---------------------------------------------------------------- the .m1p paths
  // Every path the importer reads, with its plug-in parameter and the range a written value
  // must keep so that the plug-in imports it with no "limited" and no new "not imported" entry.
  const lin = (min, max) => ({ map: 'linear', min, max, def: min });
  const ENV_OURS = [2, 1, 3];
  const SPECS = (() => {
    const s = [];
    s.push({ name: 'p/fa/1', kind: 'word', group: 'filters', words: M1p.SVF_WORDS, param: 'l1_svf_mode' });
    for (let n = 1; n <= 4; ++n) s.push({ name: 'p/l' + n + '/w', kind: 'word', group: 'lfos', words: M1p.LFO_WORDS, param: 'l1_lfo' + n + '_wave' });
    for (let n = 1; n <= 3; ++n) {
      const o = 'l1_osc' + n + '_';
      s.push({ name: 'p/o' + n + '/po', kind: 'num', group: 'oscillators', param: o + 'freq', domain: [-7, 7] });
      s.push({ name: 'p/o' + n + '/oct', kind: 'oct', group: 'oscillators', param: o + 'octave' });
      s.push({ name: 'p/mix/o' + n + '/plsbal', kind: 'num', group: 'oscillators', info: lin(0, 1), domain: [0, 1] });
      s.push({ name: 'p/o' + n + '/d', kind: 'num', group: 'oscillators', param: o + 'shape', scale: 100, domain: [0, 1] });
      s.push({ name: 'p/p' + n + '/d', kind: 'num', group: 'oscillators', param: o + 'width', scale: 100, domain: [0.05, 0.95] });
    }
    s.push({ name: 'p/o2/sync1', kind: 'bool', group: 'oscillators' });
    s.push({ name: 'p/o3/sync1', kind: 'bool', group: 'oscillators' });
    s.push({ name: 'p/o3/sync2', kind: 'bool', group: 'oscillators' });
    [['o1', 'l1_osc1_level'], ['o2', 'l1_osc2_level'], ['o3', 'l1_osc3_level'], ['n', 'l1_noise_level']].forEach(([src, id]) => {
      s.push({ name: 'p/mix/' + src + '/g', kind: 'num', group: 'mixer', param: id, scale: 100, domain: [0.001, 1], keepNonZero: true });
      s.push({ name: 'p/mix/' + src + '/fa', kind: 'bool', group: 'mixer', send: src });
      s.push({ name: 'p/mix/' + src + '/fb', kind: 'bool', group: 'mixer', send: src });
    });
    [['fa', 'l1_svf_'], ['fb', 'l1_ladder_']].forEach(([f, id]) => {
      s.push({ name: 'p/' + f + '/p', kind: 'num', group: 'filters', param: id + 'cutoff', cutoff: true, domain: [15.51, 135.07] });
      s.push({ name: 'p/' + f + '/r', kind: 'num', group: 'filters', param: id + 'res', scale: 100, domain: [0, 1] });
      s.push({ name: 'p/' + f + '/eg_p', kind: 'num', group: 'filters', param: id + 'env2', scale: 100, domain: [-1, 1] });
    });
    for (let e = 1; e <= 3; ++e) {
      const id = 'l1_env' + ENV_OURS[e - 1] + '_';
      M1p.ENV_TIMES.forEach(([theirs, mine]) => {
        const zeroOk = theirs === 'delay' || theirs === 'h';
        s.push({ name: 'p/e' + e + '/' + theirs, kind: 'num', group: 'envelopes', param: id + mine, domain: zeroOk ? [0, 20] : [0.001, 20] });
      });
      s.push({ name: 'p/e' + e + '/s', kind: 'num', group: 'envelopes', param: id + 'sustain', scale: 100, domain: [0, 1] });
    }
    for (let n = 1; n <= 4; ++n) s.push({ name: 'p/l' + n + '/f', kind: 'lfo', group: 'lfos', param: 'l1_lfo' + n + '_rate', fmul: 'p/l' + n + '/fmul' });
    M1p.FIXED.forEach(f => s.push({ name: f.name, kind: 'num', group: 'routes', info: lin(-100, 100), scale: 100, domain: [-1, 1],
                                    nonZero: true, pitch: f.dest === 'pitch' }));
    s.push({ name: 'a/mono', kind: 'bool', group: 'voice' });
    return s;
  })();

  // ---------------------------------------------------------------- a start with no source file
  // "From weights": a neutral Init patch in .m1p form, written for all three synths, so the
  // usual pipeline (variation, checks, .polypreset) can start from it. Every value sits inside
  // the range SPECS allows. Levels and modulation amounts that should be able to move are not
  // 0, because a 0 there means "off" and is never changed. The LFO 1 -> pitch and
  // Env 3 -> pitch amounts stay 0, so no preset starts out of tune.
  function initM1p() {
    const L = ['/p/version 14', '/meta/name "INIT"'];
    const lfoWaves = ['"sine"', '"triangle"', '"saw"', '"square"'];
    for (let t = 1; t <= 3; ++t) {
      const at = (name, value) => L.push('/p/part/t/' + t + '/' + name + ' ' + value);
      for (let o = 1; o <= 3; ++o) {
        at('p/o' + o + '/po', '0');
        at('p/o' + o + '/oct', '0');
        at('p/o' + o + '/d', '0.5');
        at('p/p' + o + '/d', '0.5');
        at('p/mix/o' + o + '/plsbal', '0.5');
        at('p/mix/o' + o + '/g', ['0.8', '0.5', '0.3'][o - 1]);
        at('p/mix/o' + o + '/fa', 'true');
        at('p/mix/o' + o + '/fb', 'false');
      }
      at('p/o2/sync1', 'false');
      at('p/o3/sync1', 'false');
      at('p/o3/sync2', 'false');
      at('p/mix/n/g', '0.05');
      at('p/mix/n/fa', 'true');
      at('p/mix/n/fb', 'false');
      at('p/fa/1', '"lp"');
      at('p/fa/p', '90');
      at('p/fa/r', '0.15');
      at('p/fa/eg_p', '0.3');
      at('p/fb/p', '100');
      at('p/fb/r', '0.1');
      at('p/fb/eg_p', '0.2');
      for (let e = 1; e <= 3; ++e) {
        at('p/e' + e + '/delay', '0');
        at('p/e' + e + '/a', '0.005');
        at('p/e' + e + '/h', '0');
        at('p/e' + e + '/d', '0.6');
        at('p/e' + e + '/s', '0.6');
        at('p/e' + e + '/r', '0.4');
      }
      for (let n = 1; n <= 4; ++n) {
        at('p/l' + n + '/f', ['2', '0.5', '4', '1'][n - 1]);
        at('p/l' + n + '/fmul', '1');
        at('p/l' + n + '/w', lfoWaves[n - 1]);
      }
      at('p/m/l1_p', '0');
      at('p/m/e3_p', '0');
      at('p/m/l3_od', '0.2');
      at('p/m/l3_pd', '-0.2');
      at('a/mono', 'false');
    }
    return L.join('\n') + '\n';
  }

  // ---------------------------------------------------------------- sources
  // Reads one source once. Returns { name, key, file, conv, error, m1pRefused, ... }.
  function prepareSource(name, bytes, synth, key) {
    const src = { name, key: key || name, error: '', m1pRefused: '' };
    let parsed;
    try { parsed = M1p.parse(bytes); } catch (e) { parsed = { error: 'reading failed: ' + e.message }; }
    if (parsed.error) { src.error = parsed.error; return src; }
    src.file = parsed.file;
    src.conv = M1p.convert(parsed.file, synth);
    if (src.conv.error) { src.error = src.conv.error; return src; }
    src.counts = [1, 2, 3].map(n => M1p.convert(parsed.file, n));
    src.counts = src.counts.map(c => (c.error ? { error: c.error } : Object.assign({ error: '' }, c.counts)));
    if (parsed.file.skipped > 0)
      src.m1pRefused = parsed.file.skipped + ' line(s) of the source cannot be read by the plug-in, so a copy would not load cleanly';
    return src;
  }

  function token(file, value) {
    const line = file.lines.find(l => l.ok && l.value === value) || null;
    return line ? file.text.slice(line.start + value.at, line.start + value.end) : '';
  }

  // ---------------------------------------------------------------- one .m1p variation
  function plugInfo(spec) { return spec.info || P[spec.param]; }
  const toPlug = (spec, x) => (spec.cutoff ? 440 * Math.pow(2, (x - 69) / 12) : x * (spec.scale || 1));
  const fromPlug = (spec, y) => (spec.cutoff ? 69 + 12 * Math.log2(y / 440) : y / (spec.scale || 1));

  // Spellings that belong together, so "lp" becomes "hp", never "highpass".
  const WORD_FAMILIES = [
    ['lp', 'hp', 'bp', 'notch'], ['lowpass', 'highpass', 'bandpass', 'notch'],
    ['low-pass', 'high-pass', 'band-pass', 'notch'], ['low pass', 'high pass', 'band pass', 'notch'],
    ['sin', 'tri', 'saw', 'ramp', 'sqr', 's&h'], ['sine', 'triangle', 'sawtooth', 'ramp', 'square', 'sample and hold'],
    ['sine', 'triangle', 'saw', 'ramp', 'square', 's&h'],
  ];
  function wordFamily(words, text) {
    const lower = M1p.asciiLower(text), target = words[lower];
    const fam = WORD_FAMILIES.find(f => f.includes(lower) && f.every(w => words[w] !== undefined)) || Object.keys(words);
    const upper = text === text.toUpperCase() && text !== lower;
    const seen = new Set([target]), out = [];
    fam.forEach(w => { if (!seen.has(words[w])) { seen.add(words[w]); out.push(upper ? w.toUpperCase() : w); } });
    return out;
  }

  function makeM1pVariation(src, index, ctx) {
    const s = ctx.settings, file = src.file, prefix = '/p/part/t/' + s.synth + '/';
    const rnd = rngFor(s.seed + '|' + src.key + '|' + index + '|m1p');
    const profile = ctx.profile;
    const weightFor = (spec, name) => weightOf(s.weights, { path: name, param: spec.param, group: spec.group || 'routes' });
    const locked = (g, spec, name) => s.locks.includes(g) || (spec !== undefined && weightFor(spec, name) === 0);
    const amountFor = (spec, name) => Math.min(1, s.amount * weightFor(spec, name));
    const edits = [], changes = [], repairs = [];
    const now = {};                                   // path -> new value (numbers, bools, words)
    const valueOf = name => file.values.get(prefix + name) || null;
    const pathStat = name => (profile && profile.paths ? profile.paths[prefix + name] : null);

    let partner = null;
    if (s.mode === 'blend' && ctx.sources && ctx.sources.length > 1) {
      const others = ctx.sources.filter(o => o !== src && !o.error);
      if (others.length) partner = others[Math.floor(rnd() * others.length)];
    }
    const partnerValue = name => (partner ? partner.file.values.get(prefix + name) || null : null);

    function record(name, before, after, text, leaf, why) {
      edits.push({ path: prefix + name, leaf, text });
      changes.push({ path: name + (leaf !== undefined ? '[' + leaf + ']' : ''), from: before, to: after, why: why || s.mode });
    }

    // The new SVF mode decides the SVF cutoff's safe range, so words go first.
    let svfMode = src.conv.values.l1_svf_mode;

    function numberMove(spec, name, x, tok, extra) {
      const info = plugInfo(spec);
      const before = toPlug(spec, x);
      const amt = amountFor(spec, name), w = weightFor(spec, name);
      let next;
      if (s.mode === 'profile') {
        // Fresh values from the scanned distribution: in plug-in units where the file's own
        // number depends on another path (LFO rate = f x fmul), else in the file's units.
        const pst = spec.profileParam && profile && profile.params ? profile.params[spec.profileParam] : null;
        const st = pst && pst.quantiles ? pst : pathStat(name);
        if (st && st.quantiles) {
          const u = rnd() * (st.quantiles.length - 1), i = Math.floor(u);
          const q = st.quantiles[i] + (st.quantiles[Math.min(i + 1, st.quantiles.length - 1)] - st.quantiles[i]) * (u - i);
          next = st === pst ? q : toPlug(spec, q);
          // A weight below 1 keeps the fresh value that much closer to the source.
          if (w < 1) { const nb = Core.toNorm(info, before); next = Core.fromNorm(info, nb + (Core.toNorm(info, next) - nb) * w); }
        } else next = moveNorm(info, before, amt, rnd);
      } else {
        let start = before;
        if (s.mode === 'blend') {
          const b = extra && extra.partnerX !== undefined ? extra.partnerX : null;
          if (b !== null) {
            const t = rnd(), na = Core.toNorm(info, before), nb = Core.toNorm(info, toPlug(spec, b));
            start = Core.fromNorm(info, na + (nb - na) * t);
          }
        }
        next = moveNorm(info, start, amt, rnd);
      }
      if (!s.wild && spec.param) {
        const vals = Object.assign({}, src.conv.values, { l1_svf_mode: svfMode });
        const [lo, hi] = safeRange(spec.param, vals, src.conv.routes);
        next = clampSafe(next, before, lo, hi);
      }
      return next;
    }

    // Whole numbers stay whole when every scanned file had a whole number there (or, with no
    // profile, when the source's own token is whole).
    function isInteger(name, tok) {
      if (/[.eE]/.test(tok)) return false;
      const st = pathStat(name);
      return st ? st.integer === true : true;
    }

    // Writes x' for a number that starts at `x` (the file's value, after any repair to
    // `start`). Returns true when a change or a repair was queued.
    function finishNumber(spec, name, x, start, tok, y) {
      const dom = spec.domain;
      let nx = Math.min(dom[1], Math.max(dom[0], y === null ? start : fromPlug(spec, y)));
      let text = M1p.formatNumber(nx, isInteger(name, tok), tok.indexOf('.') >= 0);
      let back = M1p.parseNumber(text);
      const bad = back === null || back < dom[0] || back > dom[1] || ((spec.nonZero || spec.keepNonZero) && back === 0);
      if (bad || back === start) {
        if (start === x) return false;
        // only the repair
        text = M1p.formatNumber(start, false, tok.indexOf('.') >= 0);
        back = M1p.parseNumber(text);
        edits.push({ path: prefix + name, text });
        repairs.push({ path: name, from: x, to: back, why: 'outside the plug-in\'s range: it would be limited' });
        now[name] = back;
        return true;
      }
      now[name] = back;
      record(name, x, back, text, undefined, start !== x ? s.mode + ' (and repaired)' : s.mode);
      return true;
    }

    const musical = s.weights.tuning.musical;
    const isTune = spec => spec.kind === 'oct' || /^p\/o\d\/po$/.test(spec.name);
    for (const spec of SPECS) {
      const v = valueOf(spec.name);
      if (!v) continue;
      if (musical && isTune(spec)) continue;              // below, per oscillator
      if (spec.kind === 'word') {
        if (v.type !== 'text' || M1p.namedChoice(v, spec.words) < 0 || locked(spec.group, spec, spec.name)) continue;
        let pick = null;
        if (s.mode === 'profile') {
          const st = pathStat(spec.name), hist = st && st.histogram ? st.histogram : {};
          const options = Object.entries(hist).map(([k, n]) => [k.replace(/^"|"$/g, ''), n])
            .filter(([w]) => M1p.namedChoice({ type: 'text', text: w }, spec.words) >= 0 && w.indexOf('"') < 0);
          const totalN = options.reduce((a, o) => a + o[1], 0);
          let u = rnd() * totalN;
          for (const [w, n] of options) { if ((u -= n) < 0) { pick = w; break; } }
        } else if (s.mode === 'blend' && partnerValue(spec.name) && rnd() < 0.5) {
          const b = partnerValue(spec.name);
          if (b.type === 'text' && M1p.namedChoice(b, spec.words) >= 0) pick = b.text;
        } else if (rnd() < amountFor(spec, spec.name)) {
          const fam = wordFamily(spec.words, v.text);
          if (fam.length) pick = fam[Math.floor(rnd() * fam.length)];
        }
        if (pick !== null && pick !== v.text) {
          now[spec.name] = pick;
          record(spec.name, v.text, pick, '"' + pick + '"');
        }
        if (spec.param === 'l1_svf_mode') svfMode = M1p.namedChoice({ type: 'text', text: now[spec.name] || v.text }, spec.words);
        continue;
      }
      if (spec.kind === 'bool') {
        if (v.type !== 'boolean' || locked(spec.group, spec, spec.name)) continue;
        let flag = v.flag;
        if (s.mode === 'profile') {
          const st = pathStat(spec.name), h = (st && st.histogram) || {};
          const t = h['true'] || 0, f = h['false'] || 0;
          if (t + f > 0) flag = rnd() < t / (t + f);
        } else {
          const b = partnerValue(spec.name);
          if (s.mode === 'blend' && b && b.type === 'boolean' && rnd() < 0.5) flag = b.flag;
          if (rnd() < amountFor(spec, spec.name)) flag = !flag;
        }
        if (flag !== v.flag) { now[spec.name] = flag; record(spec.name, v.flag, flag, String(flag)); }
        continue;
      }
      if (v.type !== 'number') continue;
      const tok = token(file, v);
      if (spec.kind === 'oct') {
        const x = v.number;
        const steps = Number.isInteger(x) && x >= -2 && x <= 2 ? [-2, -1, 0, 1, 2] : [4, 8, 16, 32].includes(x) ? [32, 16, 8, 4] : null;
        if (!steps || locked(spec.group, spec, spec.name)) continue;
        let nx = x;
        if (s.mode === 'profile') {
          const st = pathStat(spec.name);
          if (st && st.quantiles) {
            const q = st.quantiles[Math.floor(rnd() * st.quantiles.length)];
            nx = steps.reduce((best, c) => (Math.abs(c - q) < Math.abs(best - q) ? c : best), steps[0]);
          }
        } else {
          const b = partnerValue(spec.name);
          if (s.mode === 'blend' && b && b.type === 'number' && steps.includes(b.number) && rnd() < 0.5) nx = b.number;
          if (rnd() < amountFor(spec, spec.name)) {
            const others = steps.filter(c => c !== nx && Math.abs(steps.indexOf(c) - steps.indexOf(nx)) === 1);
            nx = others[Math.floor(rnd() * others.length)];
          }
        }
        if (nx !== x) {
          const text = M1p.formatNumber(nx, true, false) + (tok.indexOf('.') >= 0 ? '.0' : '');
          now[spec.name] = nx;
          record(spec.name, x, nx, text);
        }
        continue;
      }
      if (spec.kind === 'lfo') {
        const m = valueOf(spec.fmul);
        const factor = m && m.type === 'number' ? m.number : 1;
        const x = v.number, rate = x * factor;
        if (!(rate > 0) || !Number.isFinite(rate)) continue;          // not imported anyway
        // Work in Hz (f x fmul) and write f. Keep a hair inside 0.01..1000 Hz.
        const hz = [0.0100001, 999.999];
        const fSpec = { param: spec.param, kind: 'num', scale: factor, profileParam: spec.param, group: spec.group, domain: [hz[0] / factor, hz[1] / factor].sort((a, b) => a - b) };
        const start = rate < 0.01 || rate > 1000 ? Math.min(hz[1], Math.max(hz[0], rate)) / factor : x;
        if (locked(spec.group, spec, spec.name)) { finishNumber(fSpec, spec.name, x, start, tok, null); continue; }
        const b = partnerValue(spec.name), bm = partnerValue(spec.fmul);
        const partnerX = b && b.type === 'number' ? b.number * (bm && bm.type === 'number' ? bm.number : 1) / factor : undefined;
        const y = numberMove(fSpec, spec.name, start, tok, { partnerX });
        finishNumber(fSpec, spec.name, x, start, tok, y);
        continue;
      }
      // plain numbers
      const x = v.number, guess = domainGuess(spec);
      if (x < guess[0] || x > guess[1]) continue;                    // not imported anyway: leave it
      if ((spec.nonZero || spec.keepNonZero) && x === 0) continue;   // no route / silent source: leave it
      const start = Math.min(spec.domain[1], Math.max(spec.domain[0], x));
      if (locked(spec.group, spec, spec.name) || (spec.pitch && !s.wild)) {          // the plug-in's randomizer never turns pitch routes
        finishNumber(spec, spec.name, x, start, tok, null);
        continue;
      }
      const b = partnerValue(spec.name);
      const y = numberMove(spec, spec.name, start, tok, { partnerX: b && b.type === 'number' ? b.number : undefined });
      finishNumber(spec, spec.name, x, start, tok, y);
    }

    // Musical tuning: octave and tune of each oscillator together, on the allowed intervals.
    if (musical) for (let n = 1; n <= 3; ++n) {
      const poName = 'p/o' + n + '/po', octName = 'p/o' + n + '/oct';
      const poSpec = SPECS.find(x => x.name === poName), octSpec = SPECS.find(x => x.name === octName);
      const pv = valueOf(poName), ov = valueOf(octName);
      if (!pv || !ov || pv.type !== 'number' || ov.type !== 'number') continue;
      if (locked(poSpec.group, poSpec, poName)) continue;
      const keepOctave = locked(octSpec.group, octSpec, octName);   // the octave stays; the tune still snaps
      const x = ov.number, feetForm = [4, 8, 16, 32].includes(x);
      const FEET = { '-2': 32, '-1': 16, '0': 8, '1': 4, '2': 2 };
      const offset = feetForm ? { 32: -2, 16: -1, 8: 0, 4: 1 }[x] : (Number.isInteger(x) && x >= -2 && x <= 2 ? x : null);
      if (offset === null || !(pv.number >= -7 && pv.number <= 7)) continue;
      const t0 = keepOctave ? pv.number : 12 * offset + pv.number;
      let partnerT;
      const bp = partnerValue(poName), bo = partnerValue(octName);
      if (s.mode === 'blend' && bp && bo && bp.type === 'number' && bo.type === 'number') {
        const bOff = [4, 8, 16, 32].includes(bo.number) ? { 32: -2, 16: -1, 8: 0, 4: 1 }[bo.number] : (Number.isInteger(bo.number) && Math.abs(bo.number) <= 2 ? bo.number : null);
        if (bOff !== null) partnerT = keepOctave ? bp.number : 12 * bOff + bp.number;
      }
      const move = rnd() < amountFor(poSpec, poName);
      const t = musicalTune(t0, move, s.weights.tuning, rnd, partnerT, keepOctave);
      const [k, po] = keepOctave ? [offset, t] : splitTune(t);
      const nx = feetForm ? FEET[String(k)] : k;
      if (nx !== x) {
        const tok = token(file, ov);
        record(octName, x, nx, M1p.formatNumber(nx, true, false) + (tok.indexOf('.') >= 0 ? '.0' : ''), undefined, 'musical tuning');
        now[octName] = nx;
      }
      if (po !== pv.number) {
        const tok = token(file, pv);
        record(poName, pv.number, po, M1p.formatNumber(po, !/[.eE]/.test(tok), tok.indexOf('.') >= 0), undefined, 'musical tuning');
        now[poName] = po;
      }
    }

    // Matrix amounts: only slots the importer understands, never to 0.
    if (!locked('routes')) {
      const keys = [...file.values.keys()].filter(k => k.startsWith(prefix)).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
      const key = keys.find(k => k.endsWith('matrix_expression_slots') && file.values.get(k).type === 'list');
      if (key) {
        const name = key.slice(prefix.length), list = file.values.get(key), flat = M1p.flatten(list);
        const line = file.lines[file.last.get(key)];
        const bList = partnerValue(name), bFlat = bList && bList.type === 'list' ? M1p.flatten(bList) : null;
        if (flat.length && flat.length % 7 === 0) {
          for (let at = 0; at < flat.length; at += 7) {
            const slot = M1p.matrixSlot(flat, at);
            if (slot.kind !== 'route') continue;
            const leaf = flat[at + 1], tok = file.text.slice(line.start + leaf.at, line.start + leaf.end);
            const spec = { info: lin(-100, 100), scale: 100, domain: [-1, 1], nonZero: true, group: 'routes' };
            if (weightFor(spec, name) === 0) continue;
            let partnerX;
            if (bFlat && bFlat.length > at + 6) {
              const bs = M1p.matrixSlot(bFlat, at);
              if (bs.kind === 'route' && bs.dest === slot.dest) partnerX = bs.amount;
            }
            let y = numberMove(spec, name, slot.amount, tok, { partnerX });
            if (s.mode === 'profile') y = moveNorm(spec.info, slot.amount * 100, amountFor(spec, name), rnd);   // no per-slot profile: mutate
            const nx = Math.min(1, Math.max(-1, y / 100));
            const integer = !/[.eE]/.test(tok);
            const text = M1p.formatNumber(nx, integer, tok.indexOf('.') >= 0);
            const back = M1p.parseNumber(text);
            if (back === null || back === 0 || back === slot.amount || back < -1 || back > 1) continue;
            edits.push({ path: key, leaf: at + 1, text });
            changes.push({ path: name + '[' + (at + 1) + ']', from: slot.amount, to: back, why: s.mode });
          }
        }
      }
    }

    // Sanity: an audible source must reach a filter (both sends off silences it).
    for (const src4 of ['o1', 'o2', 'o3', 'n']) {
      const fa = 'p/mix/' + src4 + '/fa', fb = 'p/mix/' + src4 + '/fb';
      const va = valueOf(fa), vb = valueOf(fb), g = valueOf('p/mix/' + src4 + '/g');
      if (!va || !vb || va.type !== 'boolean' || vb.type !== 'boolean') continue;
      const a = fa in now ? now[fa] : va.flag, b = fb in now ? now[fb] : vb.flag;
      const level = 'p/mix/' + src4 + '/g' in now ? now['p/mix/' + src4 + '/g'] : g && g.type === 'number' ? g.number : 0;
      if (level > 0 && !a && !b && (va.flag || vb.flag)) {
        // undo the send changes of this source
        for (const name of [fa, fb]) {
          if (!(name in now)) continue;
          const i = edits.findIndex(e => e.path === prefix + name);
          edits.splice(i, 1);
          changes.splice(changes.findIndex(c => c.path === name), 1);
          delete now[name];
        }
      }
    }
    // Sanity: the loudness envelope (e2 -> Env 1) must not be silent: sustain or decay.
    {
      const sv = valueOf('p/e2/s'), dv = valueOf('p/e2/d');
      if (sv && dv && sv.type === 'number' && dv.type === 'number') {
        const sus = 'p/e2/s' in now ? now['p/e2/s'] : sv.number, dec = 'p/e2/d' in now ? now['p/e2/d'] : dv.number;
        if (sus <= 0 && dec < 0.1 && (sv.number > 0 || dv.number >= 0.1)) {
          for (const name of ['p/e2/s', 'p/e2/d']) {
            if (!(name in now)) continue;
            edits.splice(edits.findIndex(e => e.path === prefix + name), 1);
            changes.splice(changes.findIndex(c => c.path === name), 1);
            delete now[name];
          }
        }
      }
    }

    const text = M1p.applyEdits(file, edits);
    return { text, changes, repairs, partner: partner ? partner.name : null };
  }

  // The range the importer's guess accepts (outside it the value is "not imported").
  function domainGuess(spec) {
    if (spec.cutoff || spec.param && /_freq$|_(attack|decay|release|delay|hold)$/.test(spec.param)) return [-Infinity, Infinity];
    if (spec.scale === 100 && spec.domain[0] < 0) return [-1, 1];
    if (spec.scale === 100 || spec.name && spec.name.indexOf('plsbal') >= 0) return [0, 1];
    return [-Infinity, Infinity];
  }

  // ---------------------------------------------------------------- readable rule names
  // "l?_osc?_freq" -> "Osc Frequency (all 3), all layers"; "p/mix/*/fa" -> "Osc, Noise send to SVF (.m1p)".
  const PATH_NAMES = (() => {
    const n = {}, src = { o1: 'Osc 1', o2: 'Osc 2', o3: 'Osc 3', n: 'Noise' };
    SPECS.forEach(sp => { if (sp.param) n[sp.name] = P[sp.param].name.replace(/^L1 /, ''); });
    for (let o = 1; o <= 3; ++o) n['p/mix/o' + o + '/plsbal'] = 'Osc ' + o + ' Wave balance';
    n['p/o2/sync1'] = 'Osc 2 Sync'; n['p/o3/sync1'] = 'Osc 3 Sync'; n['p/o3/sync2'] = 'Osc 3 Sync';
    Object.entries(src).forEach(([k, v]) => { n['p/mix/' + k + '/fa'] = v + ' send to SVF'; n['p/mix/' + k + '/fb'] = v + ' send to Ladder'; });
    n['p/m/l1_p'] = 'LFO 1 to pitch'; n['p/m/e3_p'] = 'Env 3 to pitch'; n['p/m/l3_od'] = 'LFO 3 to shape'; n['p/m/l3_pd'] = 'LFO 3 to width';
    n['a/mono'] = 'Mono'; n['p/modmatrix/matrix_expression_slots'] = 'Mod matrix amounts';
    return n;
  })();
  function collapse(names) {
    const uniq = [...new Set(names)];
    if (uniq.length === 1) return uniq[0];
    const plain = [...new Set(uniq.map(x => x.replace(/ \d+\b/g, '')))];
    if (plain.length === 1) return plain[0] + ' (all ' + uniq.length + ')';
    const words = plain.map(x => x.split(' '));
    let k = 0;
    while (words.every(w => w.length > k + 1 && w[w.length - 1 - k] === words[0][words[0].length - 1 - k])) ++k;
    if (k > 0) return [...new Set(words.map(w => w.slice(0, w.length - k).join(' ')))].join(', ') + ' ' + words[0].slice(-k).join(' ');
    let f = 0;
    while (words.every(w => w.length > f + 1 && w[f] === words[0][f])) ++f;
    const parts = f > 0 ? [...new Set(words.map(w => w.slice(f).join(' ')))] : plain;
    const list = parts.slice(0, 4).join(', ') + (parts.length > 4 ? ', …' : '');
    return f > 0 ? words[0].slice(0, f).join(' ') + ' (' + list + ')' : list;
  }
  function ruleLabel(kind, pattern) {
    if (kind === 'groups') return pattern;
    if (kind === 'paths') {
      const hits = Object.keys(PATH_NAMES).filter(n => n === pattern || globMatch(pattern, n));
      return hits.length ? collapse(hits.map(h => PATH_NAMES[h])) + ' (.m1p)' : pattern + ' (matches nothing)';
    }
    const hits = Core.PARAMS.filter(p => p.preset && (p.id === pattern || globMatch(pattern, p.id)));
    if (!hits.length) return pattern + ' (matches nothing)';
    const layers = [...new Set(hits.map(p => layerOf(p.id)).filter(Boolean))];
    const label = collapse(hits.map(p => p.name.replace(/^L\d /, '')));
    const where = layers.length === 3 ? ', all layers' : layers.length > 1 ? ', layers ' + layers.join(' and ') : layers.length === 1 ? ', layer ' + layers[0] : '';
    return label + where;
  }

  // ---------------------------------------------------------------- one .polypreset variation
  function makePolyVariation(src, variationFile, index, ctx) {
    const s = ctx.settings;
    const rnd = rngFor(s.seed + '|' + src.key + '|' + index + '|poly');
    const conv = M1p.convert(variationFile, s.synth);
    const preset = Core.newPreset();
    preset.name = src.name;
    Object.assign(preset.values, conv.values);
    preset.routes = conv.routes.map(l => l.map(r => Object.assign({}, r)));
    const fixed = new Set(conv.set);                    // layer 1 from the .m1p variation
    const changes = [], notes = [];
    const v = preset.values;
    const locked = g => s.locks.includes(g);

    // More layers: copies of layer 1 (values and routes), then varied on their own.
    for (let L = 2; L <= s.layers; ++L) {
      if (locked('layers23')) break;
      Core.PARAMS.forEach(p => {
        const m = /^l1_(.*)$/.exec(p.id);
        if (!m || !p.preset) return;
        const id = 'l' + L + '_' + m[1];
        if (!P[id] || NEVER.test(id)) return;
        v[id] = v[p.id];
      });
      preset.routes[L - 1] = preset.routes[0].map(r => Object.assign({}, r));
      v['l' + L + '_on'] = 1;
      notes.push('Layer ' + L + ' is on, made from layer 1 and varied on its own');
    }

    const musical = s.weights.tuning.musical, TUNE_ID = /^l\d_osc\d_(freq|octave)$/;
    Core.PARAMS.forEach(p => {
      if (!p.preset || fixed.has(p.id) || NEVER.test(p.id)) return;
      if (musical && TUNE_ID.test(p.id)) return;          // below, per oscillator
      const g = groupOf(p.id), L = layerOf(p.id);
      if (L > s.layers) return;                          // a layer that stays off keeps Init
      if (L >= 2 && locked('layers23')) return;
      if (g !== 'layer' && locked(g)) return;
      if (!s.wild && HELD_WHEN_SAFE.test(p.id)) return;
      const weight = weightOf(s.weights, { param: p.id, group: g === 'layer' ? null : g });
      if (weight === 0) return;
      const amt = Math.min(1, s.amount * weight);
      const before = v[p.id];
      let next = before;
      if (g === 'routes') {
        const slot = Number(/route(\d+)_depth$/.exec(p.id)[1]) - 1;
        const route = preset.routes[L - 1][slot];
        if (!Core.isRouteUsed(route) || before === 0) return;
        if (!s.wild && PITCH_LEVEL_PAN.test(route.dest)) return;
        next = moveNorm(p, before, amt, rnd);
        if (!s.wild) { const [lo, hi] = safeRange(p.id, v, preset.routes); next = clampSafe(next, before, lo, hi); }
        next = Core.limit(p, next);
        if (next === 0) return;
      } else if (p.map === 'steps') {
        if (rnd() >= amt) return;
        const n = p.max - p.min + 1;
        if (n < 2) return;
        // Choices: any other one. Plain whole numbers: a neighbour, so a count moves gently.
        if (Core.isChoice(p) || n <= 8) {
          let k = Math.floor(rnd() * (n - 1));
          if (p.min + k >= before) ++k;
          next = p.min + k;
        } else next = Math.min(p.max, Math.max(p.min, before + (rnd() < 0.5 ? -1 : 1)));
      } else {
        next = moveNorm(p, before, amt, rnd);
        if (!s.wild) { const [lo, hi] = safeRange(p.id, v, preset.routes); next = clampSafe(next, before, lo, hi); }
        next = Core.limit(p, next);
      }
      if (next !== before) { v[p.id] = next; changes.push({ id: p.id, from: before, to: next }); }
    });

    // Musical tuning: octave and tune of each oscillator together, on the allowed intervals.
    if (musical) for (let L = 1; L <= s.layers; ++L) {
      if (locked('oscillators') || (L >= 2 && locked('layers23'))) break;
      for (let n = 1; n <= 3; ++n) {
        const fid = 'l' + L + '_osc' + n + '_freq', oid = 'l' + L + '_osc' + n + '_octave';
        if (fixed.has(fid) && fixed.has(oid)) continue;  // layer 1 from the .m1p variation: done there
        const weight = weightOf(s.weights, { param: fid, group: 'oscillators' });
        if (weight === 0) continue;
        const keepOctave = weightOf(s.weights, { param: oid, group: 'oscillators' }) === 0;
        const t0 = keepOctave ? v[fid] : 12 * (v[oid] - 2) + v[fid];
        const t = musicalTune(t0, rnd() < Math.min(1, s.amount * weight), s.weights.tuning, rnd, undefined, keepOctave);
        const [k, po] = keepOctave ? [v[oid] - 2, t] : splitTune(t);
        if (v[oid] !== k + 2) { changes.push({ id: oid, from: v[oid], to: k + 2, why: 'musical tuning' }); v[oid] = k + 2; }
        if (v[fid] !== po) { changes.push({ id: fid, from: v[fid], to: po, why: 'musical tuning' }); v[fid] = po; }
      }
    }

    // Sanity rules.
    const fix = (id, value, why) => {
      if (v[id] === value) return;
      changes.push({ id, from: v[id], to: value, why });
      v[id] = value;
    };
    fix('l1_on', 1, 'layer 1 must be on');
    fix('l1_mute', 0, 'layer 1 must not be muted');
    [1, 2, 3].forEach(L => fix('l' + L + '_solo', 0, 'no solo in a preset'));
    for (let L = 1; L <= s.layers; ++L) {
      const l = 'l' + L + '_';
      if (![1, 2, 3].some(o => v[l + 'osc' + o + '_level'] > 0) && !(v[l + 'noise_level'] > 0)) {
        fix(l + 'osc1_level', P[l + 'osc1_level'].def || 70, 'at least one oscillator or the noise must be heard');
        notes.push('Layer ' + L + ' had no oscillator or noise level above 0: Osc 1 Level set to its default');
      }
      if (!(v[l + 'env1_sustain'] > 0) && v[l + 'env1_decay'] < 0.1) fix(l + 'env1_decay', 0.1, 'the loudness envelope must not be silent');
      for (let r = 0; r < 64; ++r) {
        const route = preset.routes[L - 1][r], id = Core.routeDepthId(L - 1, r);
        if (Core.isRouteUsed(route) && v[id] === 0) fix(id, 50, 'a used route needs a depth');
      }
    }
    const text = Core.toXml(preset);
    return { text, preset, changes, notes, conv };
  }

  // ---------------------------------------------------------------- validation (JS)
  // .m1p: what the plug-in will report for the file, compared with its source.
  function validateM1p(bytes, src, synth) {
    const problems = [];
    const parsed = M1p.parse(bytes);
    if (parsed.error) return { ok: false, problems: ['refused: ' + parsed.error] };
    if (parsed.file.skipped !== 0) problems.push(parsed.file.skipped + ' line(s) skipped');
    const per = [1, 2, 3].map(n => {
      const c = M1p.convert(parsed.file, n);
      return c.error ? { error: c.error } : Object.assign({ error: '' }, c.counts);
    });
    per.forEach((c, i) => {
      const before = src.counts[i], n = i + 1;
      if (c.error !== before.error) problems.push('synth ' + n + ': ' + (c.error || 'converts') + ' (source: ' + (before.error || 'converts') + ')');
      if (c.error) return;
      if (n === synth && c.limited > 0) problems.push('synth ' + n + ': ' + c.limited + ' limited value(s)');
      if (n !== synth && c.limited > before.limited) problems.push('synth ' + n + ': more limited values than the source');
      if (c.notImported > before.notImported) problems.push('synth ' + n + ': ' + c.notImported + ' not imported (source ' + before.notImported + ')');
    });
    return { ok: problems.length === 0, problems, counts: per, lines: parsed.file.lineCount };
  }

  // .polypreset: every id known and stored in presets, every value legal, routes legal.
  function validatePolypreset(text) {
    const problems = [];
    let read;
    try { read = Core.fromXml(text); } catch (e) { return { ok: false, problems: ['refused: ' + e.message] }; }
    if (read.warnings.length) problems.push(...read.warnings);
    const ids = [];
    const block = (text.match(/<Parameters>([\s\S]*?)<\/Parameters>/) || [])[1] || '';
    block.replace(/<P id="([^"]*)" value="([^"]*)"\/>/g, (_, id, value) => {
      ids.push(id);
      const p = P[id];
      if (!p) { problems.push('unknown id ' + id); return ''; }
      if (!p.preset) problems.push('project-only id ' + id);
      if (Core.isChoice(p)) { if (!p.choices.some(c => c[0] === value)) problems.push(id + ': "' + value + '" is not a stored choice'); }
      else {
        const num = Number(value);
        if (!/^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(value) || !Number.isFinite(num)) problems.push(id + ': "' + value + '" is not a number');
        else if (Math.abs(Core.limit(p, num) - num) > 1e-5 * (1 + Math.abs(num))) problems.push(id + ': ' + value + ' is outside the range');
      }
      return '';
    });
    const expected = Core.PARAMS.filter(p => p.preset).map(p => p.id);
    if (ids.length !== expected.length || ids.some((id, i) => id !== expected[i])) problems.push('the parameters are not the ' + expected.length + ' preset parameters in order');
    (text.match(/<Route [^>]*\/>/g) || []).forEach(tag => {
      const a = {};
      tag.replace(/(\w+)="([^"]*)"/g, (_, k, val) => { a[k] = val; return ''; });
      const L = Number(a.layer), S = Number(a.slot);
      if (a.source === 'none' || a.dest === 'none') problems.push('a route with source or destination none');
      if (read.preset.values[Core.routeDepthId(L - 1, S - 1)] === 0) problems.push('route ' + L + '/' + S + ' has depth 0');
    });
    return { ok: problems.length === 0, problems };
  }

  // ---------------------------------------------------------------- names
  const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)$/i;
  function cleanStem(name) {
    let n = String(name || '').replace(/\.(m1p|polypreset)$/i, '').replace(/[<>:"/\\|?*\u0000-\u001f]/g, '').trim().replace(/^\.+/, '');
    if (!n || RESERVED.test(n.split('.')[0])) n = 'Preset';
    return n;
  }
  // "<stem> v001": at most 64 characters, no trailing dot or space, unique ignoring case.
  function outputStem(stem, index, digits) {
    const suffix = ' v' + String(index + 1).padStart(digits, '0');
    let base = Array.from(stem).slice(0, 64 - suffix.length).join('').replace(/[. ]+$/, '');
    if (!base) base = 'Preset';
    return base + suffix;
  }
  // Unique stems for the sources, ignoring case: "Bass", "bass (2)", ...
  function uniqueStems(names) {
    const seen = new Map();
    return names.map(n => {
      let stem = cleanStem(n), key = stem.toLowerCase(), k = 1;
      while (seen.has(key)) { ++k; key = (stem + ' (' + k + ')').toLowerCase(); }
      seen.set(key, true);
      return k === 1 ? stem : stem + ' (' + k + ')';
    });
  }
  // Sub-folders of at most 2,000 files (the plug-in lists 2,000 per folder).
  const MAX_PER_FOLDER = 2000;
  const folderFor = (n, total) => (total <= MAX_PER_FOLDER ? '' : 'part ' + String(Math.floor(n / MAX_PER_FOLDER) + 1).padStart(2, '0'));

  return {
    GROUPS, DEFAULT_LOCKS, MODES, FORMATS, MIN_AMOUNT, MAX_AMOUNT, DEFAULT_AMOUNT, SPECS, MAX_PER_FOLDER,
    DEFAULT_WEIGHTS, normaliseWeights, setNames, pickSet, TUNE_BASE, TUNE_EXTRA, DEFAULT_TUNING, DEFAULT_INTERVAL_WEIGHTS, allowedTunes, nearestTune, musicalTune, splitTune, weightOf, globMatch, ruleLabel,
    hash, rngFor, normaliseSettings, groupOf, safeRange, prepareSource, makeM1pVariation, makePolyVariation,
    validateM1p, validatePolypreset, initM1p, cleanStem, outputStem, uniqueStems, folderFor,
  };
});
