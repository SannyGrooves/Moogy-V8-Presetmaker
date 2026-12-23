// Moogy-V8 preset core: reads and writes .polypreset text exactly the way the plug-in
// (Moogy-V8 1.3, plugin/PresetFiles.cpp and plugin/SessionState.cpp) does.
// Works in the browser (index.html) and in Node (make_preset.js, tests).
(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) module.exports = factory(require('./params.js'));
  else root.MoogyCore = factory(root.MOOGY_PARAMS);
})(typeof self !== 'undefined' ? self : this, function (PARAMS) {
  'use strict';

  // ---------------------------------------------------------------- constants (core/include/synth)
  const FORMAT = 4, ENGINE = 1;                  // presets::formatNumber, session::engineNumber
  const NUM_LAYERS = 3, NUM_ROUTES = 64, NUM_SNAPSHOTS = 4, NUM_SNAPSHOT_VALUES = 23;
  const EXTENSION = '.polypreset';
  const MAX_NAME = 64;

  // synth/Session.h, in order. Never renamed by the plug-in.
  const SOURCES = [
    ['none', '—'], ['env1', 'Env 1'], ['env2', 'Env 2'], ['env3', 'Env 3'],
    ['lfo1', 'LFO 1'], ['lfo2', 'LFO 2'], ['lfo3', 'LFO 3'], ['lfo4', 'LFO 4'],
    ['velocity', 'Velocity'], ['key', 'Key'], ['modwheel', 'Mod wheel'], ['pitchbend', 'Pitch bend'],
    ['channelpressure', 'Channel pressure'], ['polypressure', 'Poly pressure'], ['xyx', 'Pad X'], ['xyy', 'Pad Y']];
  const DESTS = [
    ['none', '—'], ['osc1pitch', 'Osc 1 pitch'], ['osc2pitch', 'Osc 2 pitch'], ['osc3pitch', 'Osc 3 pitch'],
    ['osc1shape', 'Osc 1 shape'], ['osc2shape', 'Osc 2 shape'], ['osc3shape', 'Osc 3 shape'],
    ['osc1width', 'Osc 1 width'], ['osc2width', 'Osc 2 width'], ['osc3width', 'Osc 3 width'],
    ['osc1level', 'Osc 1 level'], ['osc2level', 'Osc 2 level'], ['osc3level', 'Osc 3 level'],
    ['noiselevel', 'Noise level'], ['mixerdrive', 'Mixer drive'],
    ['svfcutoff', 'SVF cutoff'], ['laddercutoff', 'Ladder cutoff'], ['svfresonance', 'SVF resonance'],
    ['ladderresonance', 'Ladder resonance'], ['amplevel', 'Amp level'], ['pan', 'Pan'],
    ['lfo1rate', 'LFO 1 rate'], ['lfo2rate', 'LFO 2 rate'], ['lfo3rate', 'LFO 3 rate'], ['lfo4rate', 'LFO 4 rate'],
    ['osc1position', 'Osc 1 table position'], ['osc2position', 'Osc 2 table position'], ['osc3position', 'Osc 3 table position'],
    ['osc1fm', 'Osc 1 FM'], ['osc2fm', 'Osc 2 FM'], ['osc3fm', 'Osc 3 FM']];
  const SOURCE_NAMES = SOURCES.map(s => s[0]), DEST_NAMES = DESTS.map(d => d[0]);

  const byId = {};
  PARAMS.forEach((p, i) => { p.index = i; byId[p.id] = p; });
  const isChoice = p => p.choices.length > 0;
  const isSwitch = p => p.choices.length === 2 && p.choices[0][0] === 'off' && p.choices[1][0] === 'on';

  // ---------------------------------------------------------------- values
  // params::limit: non-finite -> default, clamp, round stepped values. Values are floats.
  function limit(p, v) {
    v = Number(v);
    if (Number.isFinite(v)) v = Math.fround(v);           // the plug-in's limit takes a float
    if (!Number.isFinite(v)) return p.def;
    v = Math.min(p.max, Math.max(p.min, v));
    if (p.map === 'steps') v = roundAway(v);
    return Math.fround(v);
  }
  // std::round: halves go away from zero (Math.round sends -2.5 to -2).
  function roundAway(v) { return v < 0 ? -Math.round(-v) : Math.round(v); }

  // params::fromNormalised / toNormalised (for sliders).
  function fromNorm(p, n) {
    n = Math.min(1, Math.max(0, n));
    if (n <= 0) return p.min;
    if (n >= 1) return p.max;
    const lo = p.min, hi = p.max;
    let v;
    switch (p.map) {
      case 'log': v = lo * Math.pow(hi / lo, n); break;
      case 'cubic': v = hi * n * n * n; break;
      case 'steps': v = lo + roundAway(n * (hi - lo)); break;
      default: v = lo + n * (hi - lo);
    }
    if (lo < 0 && hi > 0 && Math.abs(v) < 1e-5 * (hi - lo)) v = 0;
    return limit(p, v);
  }
  function toNorm(p, v) {
    v = limit(p, v);
    const lo = p.min, hi = p.max;
    let n;
    switch (p.map) {
      case 'log': n = Math.log(v / lo) / Math.log(hi / lo); break;
      case 'cubic': n = Math.cbrt(v / hi); break;
      default: n = (v - lo) / (hi - lo);
    }
    return Math.min(1, Math.max(0, n));
  }

  // The plug-in writes numbers with std::ostream precision 9 (like printf %.9g), dot decimal.
  function writeNumber(v) {
    v = Math.fround(v);
    if (v === 0) return '0';
    const exp = Math.floor(Math.log10(Math.abs(v)));
    let s;
    if (exp < -4 || exp >= 9) {
      s = v.toExponential(8).replace(/\.?0+e/, 'e');
      s = s.replace(/e([+-])(\d)$/, 'e$10$2');            // two exponent digits, like C
    } else {
      s = v.toPrecision(9);
      if (s.indexOf('.') >= 0) s = s.replace(/0+$/, '').replace(/\.$/, '');
    }
    return s;
  }

  // ---------------------------------------------------------------- the preset model
  function emptyRoutes() {
    const r = [];
    for (let l = 0; l < NUM_LAYERS; ++l) {
      r.push([]);
      for (let s = 0; s < NUM_ROUTES; ++s) r[l].push({ source: 'none', dest: 'none', via: 'none' });
    }
    return r;
  }
  function newPreset() {
    const values = {};
    PARAMS.forEach(p => { values[p.id] = p.def; });
    return { name: 'Init', values, routes: emptyRoutes(), snapshots: [null, null, null, null], wavesXml: '' };
  }
  function clone(preset) { return JSON.parse(JSON.stringify(preset)); }

  const routeDepthId = (layer, slot) => 'l' + (layer + 1) + '_route' + String(slot + 1).padStart(2, '0') + '_depth';
  const isRouteUsed = r => r.source !== 'none' && r.dest !== 'none';

  // A snapshot holds these 23 values for each layer, in engine units (core/src/Patch.cpp,
  // forEachSnapshotValue). Captured here from the preset's own settings.
  function snapshotLayerFromValues(values, layer) {
    const L = 'l' + (layer + 1) + '_', g = id => values[L + id], pc = id => g(id) / 100;
    const out = [];
    for (let o = 1; o <= 3; ++o)
      out.push(pc('osc' + o + '_shape'), pc('osc' + o + '_width'), pc('osc' + o + '_level'),
               pc('osc' + o + '_position'), pc('osc' + o + '_fm'));
    out.push(pc('noise_level'), pc('mix_drive'), g('svf_cutoff'), pc('svf_res'), g('ladder_cutoff'), pc('ladder_res'),
             g('level'), pc('pan'));
    return out.map(v => Math.fround(v));
  }
  const SNAPSHOT_VALUE_NAMES = (() => {
    const n = [];
    for (let o = 1; o <= 3; ++o) n.push('Osc ' + o + ' shape', 'Osc ' + o + ' width', 'Osc ' + o + ' level', 'Osc ' + o + ' position', 'Osc ' + o + ' FM');
    return n.concat(['Noise', 'Drive', 'SVF cutoff (Hz)', 'SVF res', 'Ladder cutoff (Hz)', 'Ladder res', 'Level (dB)', 'Pan']);
  })();
  function captureSnapshot(preset) {
    const s = [];
    for (let l = 0; l < NUM_LAYERS; ++l) s.push(snapshotLayerFromValues(preset.values, l));
    return s;
  }

  // ---------------------------------------------------------------- writing
  function esc(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
      .replace(/\r/g, '&#13;').replace(/\n/g, '&#10;').replace(/\t/g, '&#9;');
  }
  function storedValue(p, v) {
    v = limit(p, v);
    return isChoice(p) ? p.choices[v][0] : writeNumber(v);
  }

  // Same layout as juce::XmlElement::toString(): declaration, a blank line, 2-space indent.
  function toXml(preset) {
    const out = ['<?xml version="1.0" encoding="UTF-8"?>', '', '<PolySynthPreset format="' + FORMAT + '" engine="' + ENGINE + '">', '  <Parameters>'];
    PARAMS.forEach(p => {
      if (!p.preset) return;                         // project-only: the plug-in never reads them from a preset
      out.push('    <P id="' + esc(p.id) + '" value="' + esc(storedValue(p, preset.values[p.id])) + '"/>');
    });
    out.push('  </Parameters>');
    const routes = [];
    preset.routes.forEach((layer, l) => layer.forEach((r, s) => {
      if (!isRouteUsed(r)) return;
      routes.push('    <Route layer="' + (l + 1) + '" slot="' + (s + 1) + '" source="' + r.source + '" dest="' + r.dest + '" via="' + (r.via || 'none') + '"/>');
    }));
    // JUCE writes an empty element as <Routes/>.
    if (routes.length) out.push('  <Routes>', ...routes, '  </Routes>');
    else out.push('  <Routes/>');
    if (preset.wavesXml) out.push(preset.wavesXml.replace(/^\s*/, '  '));
    const snaps = [];
    preset.snapshots.forEach((s, n) => {
      if (!s) return;
      snaps.push('    <Snapshot slot="' + (n + 1) + '">');
      s.forEach((vals, l) => snaps.push('      <Layer layer="' + (l + 1) + '" values="' +
        vals.map(v => writeNumber(Number.isFinite(v) ? v : 0)).join(' ') + '"/>'));
      snaps.push('    </Snapshot>');
    });
    if (snaps.length) out.push('  <Snapshots>', ...snaps, '  </Snapshots>');
    out.push('</PolySynthPreset>');
    return out.join('\n') + '\n';
  }

  // ---------------------------------------------------------------- reading
  function unesc(s) {
    return s.replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCodePoint(parseInt(h, 16)))
      .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)))
      .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  }
  function attrs(tag) {
    const a = {};
    tag.replace(/([\w:-]+)\s*=\s*("([^"]*)"|'([^']*)')/g, (_, k, __, d, s) => { a[k] = unesc(d !== undefined ? d : s); return ''; });
    return a;
  }
  // The plug-in reads numbers strictly: the whole text must be a finite number.
  function readNumber(text) {
    if (typeof text !== 'string' || !text.length || text.length > 64) return null;
    if (!/^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(text)) return null;
    const v = Number(text);
    return Number.isFinite(v) ? v : null;
  }
  const isWhole = v => v !== null && Math.floor(v) === v;

  // Returns { preset, warnings } or throws an Error with the reason, like presets::read.
  function fromXml(text) {
    if (!text || !text.trim()) throw new Error('the file is empty');
    text = text.replace(/^﻿/, '');
    if (/<!|<\?(?!xml)/.test(text.replace(/^\s*<\?xml[^?]*\?>/, ''))) throw new Error('the file has comments or a document type, which the plug-in does not accept');
    const rootMatch = text.match(/<(PolySynthPreset|PolySynthState)\b([^>]*)>/);
    if (!rootMatch) throw new Error('it is not a preset of this synth');
    const rootAttrs = attrs(rootMatch[2]);
    const warnings = [];
    if (rootMatch[1] === 'PolySynthState') warnings.push('This is a saved project state, not a preset. Its sound was imported; save it as a preset to load it in the plug-in.');
    const format = /^\d+$/.test(rootAttrs.format || '') ? parseInt(rootAttrs.format, 10) : NaN;
    if (!(format >= 1)) throw new Error('the file is damaged or not a preset (no format number)');
    if (format > FORMAT) warnings.push('This file was made by a newer format (' + format + '). It was read as far as possible.');

    const preset = newPreset();
    preset.name = '';
    const seen = {};
    let repaired = 0, unknown = 0, projectOnly = 0;
    const paramsBlock = (text.match(/<Parameters\b[^>]*>([\s\S]*?)<\/Parameters>/) || [])[1] || '';
    paramsBlock.replace(/<P\b([^>]*?)\/?>/g, (_, a) => {
      const at = attrs(a), p = byId[at.id];
      if (!p) { ++unknown; return ''; }
      if (!p.preset && rootMatch[1] === 'PolySynthPreset') { ++projectOnly; return ''; }
      const t = at.value === undefined ? '' : at.value;
      if (isChoice(p)) {
        const i = p.choices.findIndex(c => c[0] === t);
        if (i < 0) { ++repaired; preset.values[p.id] = p.def; }
        else preset.values[p.id] = i;
      } else {
        const v = readNumber(t);
        if (v === null) { ++repaired; preset.values[p.id] = p.def; }
        else {
          const r = limit(p, v);
          if (Math.abs(r - v) > 1e-5 * (1 + Math.abs(v))) ++repaired;
          preset.values[p.id] = r;
        }
      }
      seen[p.id] = true;
      return '';
    });
    if (!Object.keys(seen).length) throw new Error('the file is damaged: it has no settings');

    let skipped = 0;
    (text.match(/<Route\b[^>]*\/?>/g) || []).forEach(tag => {
      const a = attrs(tag), layer = readNumber(a.layer || ''), slot = readNumber(a.slot || '');
      const ok = isWhole(layer) && isWhole(slot) && layer >= 1 && layer <= NUM_LAYERS && slot >= 1 && slot <= NUM_ROUTES
        && SOURCE_NAMES.includes(a.source) && DEST_NAMES.includes(a.dest) && SOURCE_NAMES.includes(a.via)
        && a.source !== 'none' && a.dest !== 'none';
      if (!ok) { ++skipped; return; }
      preset.routes[layer - 1][slot - 1] = { source: a.source, dest: a.dest, via: a.via };
    });

    const waves = text.match(/<Waves\b[\s\S]*?<\/Waves>|<Waves\b[^>]*\/>/);
    if (waves) preset.wavesXml = waves[0];

    (text.match(/<Snapshot\b[^>]*>[\s\S]*?<\/Snapshot>/g) || []).forEach(block => {
      const slot = readNumber(attrs(block.match(/<Snapshot\b([^>]*)>/)[1]).slot || '');
      if (!isWhole(slot) || slot < 1 || slot > NUM_SNAPSHOTS) { ++skipped; return; }
      const layers = [null, null, null];
      (block.match(/<Layer\b[^>]*\/?>/g) || []).forEach(tag => {
        const a = attrs(tag), l = readNumber(a.layer || '');
        if (!isWhole(l) || l < 1 || l > NUM_LAYERS) return;
        const parts = (a.values || '').split(' ').filter(x => x.length);
        if (parts.length !== NUM_SNAPSHOT_VALUES) return;
        const nums = parts.map(readNumber);
        if (nums.some(v => v === null || Math.abs(v) > 1e9)) return;
        layers[l - 1] = nums.map(v => Math.fround(v));
      });
      if (layers.some(x => !x)) { ++skipped; return; }
      preset.snapshots[slot - 1] = layers;
    });

    // Settings a file of this format should have had (the plug-in counts these as repairs).
    PARAMS.forEach(p => { if (p.preset && !seen[p.id] && p.v <= format) ++repaired; });
    if (repaired) warnings.push(repaired + ' value(s) were missing or out of range and were repaired (the plug-in does the same).');
    if (skipped) warnings.push(skipped + ' route(s) or snapshot(s) could not be read and were skipped.');
    if (unknown) warnings.push(unknown + ' unknown setting(s) were ignored.');
    if (projectOnly) warnings.push(projectOnly + ' project-only setting(s) were ignored (presets never store them).');
    return { preset, warnings, format };
  }

  // ---------------------------------------------------------------- names (ui/PresetNames)
  function fileNameFor(name) {
    let n = String(name || '').trim().replace(/[<>:"/\\|?*\u0000-\u001f]/g, '').replace(/[. ]+$/, '');
    if (n.toLowerCase().endsWith(EXTENSION)) n = n.slice(0, -EXTENSION.length).trim();
    n = Array.from(n).slice(0, MAX_NAME).join('');
    if (!n || /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(n)) n = 'Untitled';
    return n + EXTENSION;
  }

  // ---------------------------------------------------------------- randomizer
  function randomizeParams(preset, ids, amount, rnd) {
    rnd = rnd || Math.random;
    ids.forEach(id => {
      const p = byId[id];
      if (!p || !p.preset) return;
      const cur = preset.values[id];
      if (isChoice(p) || p.map === 'steps') {
        if (rnd() < amount) preset.values[id] = limit(p, p.min + Math.floor(rnd() * (p.max - p.min + 1)));
      } else {
        const n0 = toNorm(p, cur), target = rnd();
        preset.values[id] = fromNorm(p, n0 + (target - n0) * amount);
      }
    });
  }

  return {
    PARAMS, byId, SOURCES, DESTS, FORMAT, ENGINE, NUM_LAYERS, NUM_ROUTES, NUM_SNAPSHOTS, EXTENSION, MAX_NAME,
    SNAPSHOT_VALUE_NAMES, isChoice, isSwitch, limit, fromNorm, toNorm, writeNumber, newPreset, clone,
    routeDepthId, isRouteUsed, captureSnapshot, toXml, fromXml, fileNameFor, randomizeParams, storedValue,
  };
});
