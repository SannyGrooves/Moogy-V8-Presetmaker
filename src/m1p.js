// Moogy-V8 .m1p reader, writer and importer port.
//
// The reader is a port of synth::m1p::parse (Moogy-V8-1.3/core/src/M1pImport.cpp) that also
// keeps every line's raw bytes, so a file read and written with no changes is identical.
// The importer is a port of synth::m1p::convert from the same file: it tells the tool what
// the plug-in will do with a file. The C++ validator (validator/) checks it against the real
// code. No DOM and no file API here: the CLI, the page and the tests all use this module.
//
// Text is handled as a "binary string": one character per byte (0..255). That keeps byte
// offsets, line lengths and the 2 MB limit exactly as the C++ code counts them, and lets
// unchanged bytes (including any UTF-8 text) go back out untouched.
(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) module.exports = factory(require('./presetcore.js'));
  else root.MoogyM1p = factory(root.MoogyCore);
})(typeof self !== 'undefined' ? self : this, function (Core) {
  'use strict';

  // ---------------------------------------------------------------- limits (M1pImport.h)
  const MAX_BYTES = 2 * 1024 * 1024, MAX_LINES = 20000, MAX_LINE_LENGTH = 65536, MAX_LIST_DEPTH = 4;
  const EXPECTED_VERSION = 14;

  // ---------------------------------------------------------------- bytes <-> binary string
  function bytesToBinary(bytes) {
    if (typeof bytes === 'string') return bytes;
    const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    let s = '';
    for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
    return s;
  }
  function binaryToBytes(s) {
    const u8 = new Uint8Array(s.length);
    for (let i = 0; i < s.length; ++i) u8[i] = s.charCodeAt(i) & 0xff;
    return u8;
  }

  // ---------------------------------------------------------------- values
  // parseNumber: only digits + - . e E, at most 64 characters, the whole text one finite
  // decimal (std::istringstream >> double in the classic locale).
  const NUMBER = /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/;
  function parseNumber(s) {
    if (!s.length || s.length > 64) return null;
    if (!/^[0-9+\-.eE]+$/.test(s) || !NUMBER.test(s)) return null;
    const v = Number(s);
    return Number.isFinite(v) ? v : null;
  }

  function trimSpaces(s) {
    let a = 0, b = s.length;
    while (a < b && s.charCodeAt(a) === 32) ++a;
    while (b > a && s.charCodeAt(b - 1) === 32) --b;
    return { text: s.slice(a, b), lead: a };
  }

  // Value: { type: 'text'|'boolean'|'number'|'list'|'null', text, flag, number, items,
  //          at, end }  -- at/end: offsets of the value's own text inside the line.
  function parseValue(s, depth, at) {
    if (!s.length) return null;
    const v = { type: 'null', at, end: at + s.length };
    if (s[0] === '"') {
      if (s.length < 2 || s[s.length - 1] !== '"') return null;
      v.type = 'text'; v.text = s.slice(1, -1);
      return v;
    }
    if (s === 'true' || s === 'false') { v.type = 'boolean'; v.flag = s === 'true'; return v; }
    if (s === 'null') return v;
    if (s[0] === '[') {
      if (s[s.length - 1] !== ']' || depth >= MAX_LIST_DEPTH) return null;
      v.type = 'list'; v.items = [];
      const inside = s.slice(1, -1);
      if (!trimSpaces(inside).text.length) return v;
      let nested = 0, quoted = false, start = 0;
      for (let i = 0; i <= inside.length; ++i) {
        if (i < inside.length) {
          const c = inside[i];
          if (c === '"') quoted = !quoted;
          else if (!quoted && c === '[') ++nested;
          else if (!quoted && c === ']') --nested;
          if (nested < 0) return null;
          if (c !== ',' || quoted || nested !== 0) continue;
        } else if (quoted || nested !== 0) return null;
        const t = trimSpaces(inside.slice(start, i));
        const item = parseValue(t.text, depth + 1, at + 1 + start + t.lead);
        if (!item) return null;
        v.items.push(item);
        start = i + 1;
      }
      return v;
    }
    const n = parseNumber(s);
    if (n === null) return null;
    v.type = 'number'; v.number = n;
    return v;
  }

  // Leaves of a list in text order (the importer's `flatten`).
  function flatten(v, out) {
    out = out || [];
    if (v.type !== 'list') out.push(v);
    else v.items.forEach(item => flatten(item, out));
    return out;
  }

  // ---------------------------------------------------------------- parse
  // Returns { error, file } where file = { text, lines: [...], values: Map(path -> value),
  // last: Map(path -> line index), lineCount, skipped, raw, repeated }.
  // Each line: { start, end (content end, before \r\n), eol ('\n', '\r\n' or ''), path,
  //              value, valueAt (offset of the value inside the line), raw, ok, why }.
  function parse(input) {
    const text = bytesToBinary(input);
    const file = { text, lines: [], values: new Map(), last: new Map(), lineCount: 0, skipped: 0, raw: 0, repeated: 0 };
    const size = text.length;
    if (!size) return { error: 'the file is empty', file };
    if (size > MAX_BYTES) return { error: 'the file is larger than 2 MB', file };
    if (text.indexOf('\0') >= 0) return { error: 'it is not a text file', file };

    let start = 0;
    while (start < size) {
      const nl = text.indexOf('\n', start);
      const end = nl < 0 ? size : nl;
      let length = end - start;
      let eol = nl < 0 ? '' : '\n';
      if (length > 0 && text.charCodeAt(start + length - 1) === 13) { --length; eol = nl < 0 ? '\r' : '\r\n'; }
      const from = start;
      start = end + 1;
      if (++file.lineCount > MAX_LINES) return { error: 'the file has more than 20,000 lines', file };
      const line = { start: from, end: from + length, eol, ok: false };
      file.lines.push(line);
      if (length === 0) { line.why = 'empty'; continue; }
      if (length > MAX_LINE_LENGTH) { ++file.skipped; line.why = 'longer than 65,536 characters'; continue; }
      const content = text.slice(from, from + length);
      const space = content.indexOf(' ');
      if (content[0] !== '/' || space < 0) { ++file.skipped; line.why = 'not a path and a value'; continue; }
      const t = trimSpaces(content.slice(space + 1));
      let rest = t.text, restAt = space + 1 + t.lead, raw = false;
      if (rest.length > 5 && rest.slice(-5) === ' #raw') {
        raw = true;
        rest = trimSpaces(rest.slice(0, -5)).text;        // leading spaces were already gone
      }
      const value = parseValue(rest, 0, restAt);
      if (!value) { ++file.skipped; line.why = 'the value cannot be read'; continue; }
      if (raw) ++file.raw;
      const path = content.slice(0, space);
      if (file.values.has(path)) ++file.repeated;
      file.values.set(path, value);
      file.last.set(path, file.lines.length - 1);
      line.ok = true; line.path = path; line.value = value; line.raw = raw;
    }
    if (!file.values.has('/p/version')) return { error: 'it has no /p/version line, so it is not a .m1p preset', file };
    return { error: '', file };
  }

  // ---------------------------------------------------------------- write
  // Formats a changed number: '.' decimal, at most 9 significant digits, no thousands
  // separator. `integer`: write a whole number. `keepPoint`: the original had a '.', so a
  // whole result is written as "80.0", not "80".
  function formatNumber(v, integer, keepPoint) {
    if (integer) {
      const r = Math.round(v);
      return String(r === 0 ? 0 : r);
    }
    let s = String(Number(v.toPrecision(9)));
    if (s === '-0') s = '0';
    if (/e/.test(s)) {                                   // tiny or huge: plain digits instead
      s = Number(v.toPrecision(9)).toFixed(20).replace(/0+$/, '').replace(/\.$/, '');
    }
    if (keepPoint && s.indexOf('.') < 0 && s.indexOf('e') < 0) s += '.0';
    return s;
  }

  // edits: [{ path, leaf (index into the flattened list, or undefined), text }]. Only the
  // value text of the line that counts (the last one with that path) changes; every other
  // byte is copied. Returns the new binary string.
  function applyEdits(file, edits) {
    const byLine = new Map();
    for (const e of edits) {
      const li = file.last.get(e.path);
      if (li === undefined) throw new Error('no line for ' + e.path);
      const line = file.lines[li];
      let target = line.value;
      if (e.leaf !== undefined) target = flatten(line.value)[e.leaf];
      if (!target || target.type === 'list') throw new Error('cannot edit ' + e.path);
      if (!byLine.has(li)) byLine.set(li, []);
      byLine.get(li).push({ at: target.at, end: target.end, text: e.text });
    }
    const t = file.text;
    let out = '', pos = 0;
    [...byLine.keys()].sort((a, b) => a - b).forEach(li => {
      const line = file.lines[li];
      const spans = byLine.get(li).sort((a, b) => a.at - b.at);
      for (const s of spans) {
        out += t.slice(pos, line.start + s.at) + s.text;
        pos = line.start + s.end;
      }
    });
    return out + t.slice(pos);
  }

  // ---------------------------------------------------------------- importer port (convert)
  const P = Core.byId;
  const NOTE = { imported: 'imported', guessed: 'guessed', limited: 'limited', notImported: 'notImported' };
  const show = v => String(Number(Number(v).toPrecision(5)));

  function bytewiseKeys(map) {
    // std::map<std::string> order: byte by byte. One character per byte here, so the
    // UTF-16 comparison of JavaScript gives the same order.
    return [...map.keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  }

  // Returns { error, values: {id: value}, routes: [[{source,dest,via}...64]...3], report,
  //           set: Set(ids set by the import), counts }.
  function convert(file, synthNumber) {
    const result = { error: '', values: {}, routes: null, report: [], set: new Set(), counts: null };
    Core.PARAMS.forEach(p => { result.values[p.id] = p.def; });
    result.routes = [0, 1, 2].map(() => Array.from({ length: 64 }, () => ({ source: 'none', dest: 'none', via: 'none' })));
    if (!(synthNumber >= 1 && synthNumber <= 3)) { result.error = 'choose synth 1, 2 or 3'; return finish(result); }
    const prefix = '/p/part/t/' + synthNumber + '/';
    const keys = bytewiseKeys(file.values);
    const layer = prefix + 'p/';
    if (!keys.some(k => k.startsWith(layer))) {
      result.error = 'the file has no settings for synth ' + synthNumber;
      return finish(result);
    }
    const read = new Set();
    const find = name => file.values.get(prefix + name) || null;
    const note = (kind, text) => result.report.push({ note: kind, text });
    const used = name => read.add(prefix + name);
    const missing = (what, why) => note(NOTE.notImported, what + ': ' + why + '. Left at Init');
    const number = (name, what) => {
      const v = find(name);
      if (!v) { missing(what, 'not found (' + name + ')'); return null; }
      used(name);
      if (v.type !== 'number') { missing(what, 'not a number (' + name + ')'); return null; }
      return v.number;
    };
    const boolean = name => {
      const v = find(name);
      if (!v || v.type !== 'boolean') return null;
      used(name);
      return v.flag;
    };
    const set = (id, value, kind, from) => {
      const info = P[id];
      const clipped = Math.min(info.max, Math.max(info.min, value));
      const stored = Core.limit(info, Math.fround(clipped));
      result.values[id] = stored;
      result.set.add(id);
      const shown = Core.isChoice(info) ? info.choices[stored][1] : show(stored);
      note(kind, info.name + ' = ' + shown + ' (from ' + from + ')');
      if (Math.abs(clipped - value) > 1e-6 * Math.max(1, Math.abs(value)))
        note(NOTE.limited, info.name + ': ' + show(value) + ' is outside ' + show(info.min) + ' to ' + show(info.max));
    };
    const scaled = (name, id, low, high, factor) => {
      const info = P[id];
      const v = number(name, info.name);
      if (v === null) return false;
      if (v < low || v > high) {
        missing(info.name, name + ' is ' + show(v) + ', outside the guessed ' + show(low) + ' to ' + show(high));
        return false;
      }
      set(id, v * factor, NOTE.guessed, name);
      return true;
    };
    const route = (source, dest, via, depthPercent, from) => {
      if (depthPercent === 0) return;
      const l = result.routes[0];
      let slot = 0;
      while (slot < 64 && Core.isRouteUsed(l[slot])) ++slot;
      if (slot === 64) { note(NOTE.notImported, 'A route from ' + from + ': all 64 route slots are used'); return; }
      l[slot] = { source, dest, via };
      set(Core.routeDepthId(0, slot), depthPercent, NOTE.guessed,
          from + ', route ' + source + ' to ' + dest + (via === 'none' ? '' : ' through ' + via));
    };

    const version = file.values.get('/p/version');
    if (!version || version.type !== 'number' || version.number !== EXPECTED_VERSION)
      note(NOTE.notImported, 'Warning: the file\'s version is not 14, the only one described so far');

    // oscillators
    const oscNames = ['o1', 'o2', 'o3'];
    for (let o = 0; o < 3; ++o) {
      const n = String(o + 1), base = 'p/' + oscNames[o] + '/', id = 'l1_osc' + n + '_';
      let v = number(base + 'po', 'L1 Osc ' + n + ' Frequency');
      if (v !== null) set(id + 'freq', v, NOTE.imported, base + 'po');
      v = number(base + 'oct', 'L1 Osc ' + n + ' Octave');
      if (v !== null) {
        const whole = v === Math.floor(v);
        let choice = -1;
        if (whole && v >= -2 && v <= 2) choice = 2 + v;
        else if (v === 4) choice = 3;
        else if (v === 8) choice = 2;
        else if (v === 16) choice = 1;
        else if (v === 32) choice = 0;
        if (choice >= 0) set(id + 'octave', choice, NOTE.guessed, base + 'oct');
        else missing('L1 Osc ' + n + ' Octave', 'the value ' + show(v) + ' does not fit the guess');
      }
      const balance = 'p/mix/' + oscNames[o] + '/plsbal';
      v = number(balance, 'L1 Osc ' + n + ' Wave');
      if (v !== null) {
        if (v >= 0 && v <= 1) set(id + 'wave', v > 0.5 ? 2 : 0, NOTE.guessed, balance);
        else missing('L1 Osc ' + n + ' Wave', 'the balance ' + show(v) + ' is outside the guessed 0 to 1');
      }
      scaled(base + 'd', id + 'shape', 0, 1, 100);
      scaled('p/p' + n + '/d', id + 'width', 0, 1, 100);
      if (o > 0) {
        const first = boolean(base + 'sync1');
        const second = o === 2 ? boolean(base + 'sync2') : null;
        if (first !== null || second !== null) set(id + 'sync', first || second ? 1 : 0, NOTE.guessed, base + 'sync1 and sync2');
        else missing('L1 Osc ' + n + ' Sync', 'no sync switch found');
      }
    }

    // mixer and routing
    {
      const source = ['o1', 'o2', 'o3', 'n'];
      const levelId = ['l1_osc1_level', 'l1_osc2_level', 'l1_osc3_level', 'l1_noise_level'];
      let complete = true, anySvf = false, anyLadder = false;
      for (let s = 0; s < 4; ++s) {
        const base = 'p/mix/' + source[s] + '/';
        const hasLevel = scaled(base + 'g', levelId[s], 0, 1, 100);
        const toSvf = boolean(base + 'fa'), toLadder = boolean(base + 'fb');
        const silent = hasLevel && result.values[levelId[s]] === 0;
        if (toSvf === null || toLadder === null) { if (!silent) complete = false; continue; }
        if (!toSvf && !toLadder) { set(levelId[s], 0, NOTE.imported, base + 'fa and fb, both off'); continue; }
        if (!silent) { anySvf = anySvf || toSvf; anyLadder = anyLadder || toLadder; }
      }
      if (!complete) missing('Filter switches', 'the filter sends are incomplete');
      else if (anySvf || anyLadder) {
        set('l1_svf_on', anySvf ? 1 : 0, NOTE.imported, 'the mixer\'s filter sends');
        set('l1_ladder_on', anyLadder ? 1 : 0, NOTE.imported, 'the mixer\'s filter sends');
        if (anySvf && anyLadder) set('l1_filter_routing', 1, NOTE.imported, 'both filters in use: parallel');
      }
    }

    // filters
    {
      const path = ['p/fa/', 'p/fb/'], id = ['l1_svf_', 'l1_ladder_'], name = ['SVF', 'Ladder'];
      for (let f = 0; f < 2; ++f) {
        const v = number(path[f] + 'p', 'L1 ' + name[f] + ' Cutoff');
        if (v !== null) set(id[f] + 'cutoff', 440 * Math.pow(2, (Math.min(Math.max(v, -200), 300) - 69) / 12), NOTE.imported, path[f] + 'p');
        scaled(path[f] + 'r', id[f] + 'res', 0, 1, 100);
        scaled(path[f] + 'eg_p', id[f] + 'env2', -1, 1, 100);
      }
      const mode = find('p/fa/1');
      if (mode) {
        used('p/fa/1');
        const choice = namedChoice(mode, SVF_WORDS);
        if (choice >= 0) set('l1_svf_mode', choice, NOTE.guessed, 'p/fa/1');
        else missing('L1 SVF Mode', 'p/fa/1 is a code with no known meaning');
      } else missing('L1 SVF Mode', 'not found (p/fa/1)');
    }

    // envelopes: e1 -> Env 2, e2 -> Env 1, e3 -> Env 3
    {
      const ours = [2, 1, 3];
      for (let e = 0; e < 3; ++e) {
        const base = 'p/e' + (e + 1) + '/', id = 'l1_env' + ours[e] + '_', label = 'L1 Env ' + ours[e] + ' ';
        for (const [theirs, mine] of ENV_TIMES) {
          const v = number(base + theirs, label + mine);
          if (v !== null) set(id + mine, v, theirs === 'delay' ? NOTE.guessed : NOTE.imported, base + theirs);
        }
        scaled(base + 's', id + 'sustain', 0, 1, 100);
      }
    }

    // LFOs
    for (let l = 0; l < 4; ++l) {
      const base = 'p/l' + (l + 1) + '/', id = 'l1_lfo' + (l + 1) + '_', label = 'L1 LFO ' + (l + 1) + ' ';
      const w = find(base + 'w');
      if (w) {
        used(base + 'w');
        const choice = namedChoice(w, LFO_WORDS);
        if (choice >= 0) set(id + 'wave', choice, NOTE.guessed, base + 'w');
        else missing(label + 'Wave', base + 'w is a code with no known meaning');
      } else missing(label + 'Wave', 'not found (' + base + 'w)');
      const rate = number(base + 'f', label + 'Rate');
      if (rate !== null) {
        let factor = 1;
        const m = find(base + 'fmul');
        if (m && m.type === 'number') { used(base + 'fmul'); factor = m.number; }
        const product = rate * factor;
        if (product > 0 && Number.isFinite(product))
          set(id + 'rate', product, NOTE.guessed, factor === 1 ? base + 'f' : base + 'f times fmul; f alone would be ' + show(rate) + ' Hz');
        else missing(label + 'Rate', 'the speed is not above zero');
      }
    }

    // fixed modulation
    for (const f of FIXED) {
      const v = find(f.name);
      if (!v) { missing('Fixed modulation ' + f.name, 'not found'); continue; }
      used(f.name);
      if (v.type !== 'number' || v.number < -1 || v.number > 1) {
        missing('Fixed modulation ' + f.name, 'not a number from -1 to 1, as guessed');
        continue;
      }
      for (let o = 0; o < 3; ++o) route(f.source, 'osc' + (o + 1) + f.dest, 'none', v.number * 100, f.name);
    }

    // matrix
    {
      let list = null, name = '';
      for (const k of keys) {
        if (k < prefix) continue;
        if (!k.startsWith(prefix)) break;
        if (k.endsWith('matrix_expression_slots') && file.values.get(k).type === 'list') {
          list = file.values.get(k); name = k.slice(prefix.length); break;
        }
      }
      if (!list) missing('Mod matrix', 'no matrix_expression_slots list found');
      else {
        used(name);
        const flat = flatten(list);
        if (!flat.length || flat.length % 7 !== 0) missing('Mod matrix', 'the list is not in groups of seven');
        else {
          let unknown = 0, unused = 0;
          for (let at = 0; at < flat.length; at += 7) {
            const slot = matrixSlot(flat, at);
            if (slot.kind === 'unknown') ++unknown;
            else if (slot.kind === 'unused') ++unused;
            else route(slot.source, slot.dest, slot.via, slot.amount * 100, 'the mod matrix');
          }
          if (unknown > 0) note(NOTE.notImported, 'Mod matrix: ' + unknown + ' routes use a code, destination or amount with no known meaning');
          if (unused > 0) note(NOTE.notImported, 'Mod matrix: ' + unused + ' slots are empty or have no amount');
        }
      }
    }

    // voice
    {
      const mono = boolean('a/mono');
      if (mono !== null) set('l1_voice_mode', mono ? 1 : 0, NOTE.guessed, 'a/mono');
      else missing('L1 Voice Mode', 'no a/mono switch found');
    }

    // leftovers
    {
      const groups = [['p/seq/', 'sequencer'], ['p/arp/', 'arpeggiator'], ['p/fx/', 'effects'],
                      ['p/modmatrix/', 'other mod matrix entries'], ['', 'other settings of this synth']].map(g => ({ start: g[0], name: g[1], count: 0 }));
      for (const k of keys) {
        if (k < prefix) continue;
        if (!k.startsWith(prefix)) break;
        if (read.has(k)) continue;
        const n = k.slice(prefix.length);
        for (const g of groups) if (n.startsWith(g.start)) { ++g.count; break; }
      }
      groups.forEach(g => { if (g.count > 0) note(NOTE.notImported, g.count + ' lines: ' + g.name + ', not read'); });
    }
    if (file.skipped > 0) note(NOTE.notImported, file.skipped + ' lines of the file could not be read');
    return finish(result);
  }

  function finish(result) {
    const c = { imported: 0, guessed: 0, limited: 0, notImported: 0 };
    result.report.forEach(e => { ++c[e.note]; });
    result.counts = c;
    return result;
  }

  const ENV_TIMES = [['delay', 'delay'], ['a', 'attack'], ['h', 'hold'], ['d', 'decay'], ['r', 'release']];
  const FIXED = [{ name: 'p/m/l1_p', source: 'lfo1', dest: 'pitch' }, { name: 'p/m/e3_p', source: 'env3', dest: 'pitch' },
                 { name: 'p/m/l3_od', source: 'lfo3', dest: 'shape' }, { name: 'p/m/l3_pd', source: 'lfo3', dest: 'width' }];
  const SVF_WORDS = { lp: 0, lowpass: 0, 'low-pass': 0, 'low pass': 0, hp: 1, highpass: 1, 'high-pass': 1, 'high pass': 1,
                      bp: 2, bandpass: 2, 'band-pass': 2, 'band pass': 2, notch: 3 };
  const LFO_WORDS = { sine: 0, sin: 0, triangle: 1, tri: 1, saw: 2, sawtooth: 2, ramp: 3, square: 4, sqr: 4, 's&h': 5, 'sample and hold': 5 };

  // std::tolower in the "C" locale: ASCII letters only.
  const asciiLower = s => s.replace(/[A-Z]/g, c => c.toLowerCase());
  function namedChoice(v, words) {
    if (v.type !== 'text') return -1;
    const s = asciiLower(v.text);
    return Object.prototype.hasOwnProperty.call(words, s) ? words[s] : -1;
  }

  // One group of seven: source, source amount, controller, controller amount, transform,
  // transform amount, destination.
  function matrixSlot(flat, at) {
    for (let k = 0; k < 7; ++k) if (flat[at + k].type !== 'number') return { kind: 'unknown' };
    const sourceCode = flat[at].number, amount = flat[at + 1].number, viaCode = flat[at + 2].number;
    const transform = flat[at + 4].number, destCode = flat[at + 6].number;
    if (sourceCode === 48 || amount === 0) return { kind: 'unused' };
    const dest = destCode === 61 ? 'osc1shape' : destCode === 74 ? 'osc2width' : 'none';
    const source = sourceCode === 6 ? 'modwheel' : sourceCode === 18 ? 'lfo1' : sourceCode === 19 ? 'lfo2' : 'none';
    const viaKnown = viaCode === 48 || viaCode === 6;
    if (source === 'none' || dest === 'none' || !viaKnown || transform !== 43 || amount < -1 || amount > 1) return { kind: 'unknown' };
    return { kind: 'route', source, dest, via: viaCode === 6 ? 'modwheel' : 'none', amount };
  }

  return {
    MAX_BYTES, MAX_LINES, MAX_LINE_LENGTH, MAX_LIST_DEPTH, EXPECTED_VERSION, NOTE,
    SVF_WORDS, LFO_WORDS, ENV_TIMES, FIXED,
    bytesToBinary, binaryToBytes, parseNumber, parseValue, parse, flatten, formatNumber, applyEdits,
    convert, namedChoice, matrixSlot, asciiLower,
  };
});
