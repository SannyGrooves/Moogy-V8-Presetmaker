// Batch scanner: builds a statistical profile of .m1p presets, per path in the file's own
// units and per Moogy-V8 parameter in plug-in units. No DOM and no file API: the caller
// hands over each file's bytes. Batches are processed one at a time so a front end can show
// progress and cancel between batches; one bad file never stops a batch.
(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) module.exports = factory(require('./presetcore.js'), require('./m1p.js'));
  else root.MoogyProfile = factory(root.MoogyCore, root.MoogyM1p);
})(typeof self !== 'undefined' ? self : this, function (Core, M1p) {
  'use strict';

  const QUANTILES = 20;            // 21 points: 0%, 5%, ... 100%
  const MAX_HISTOGRAM = 40;        // distinct words / bools / codes kept per path

  function newStat() {
    return { count: 0, types: {}, n: 0, min: Infinity, max: -Infinity, sum: 0, sumSq: 0, integer: true,
             hist: {}, histOverflow: 0, listLengths: null, slotCodes: null, values: null };
  }

  function addToHist(s, key) {
    if (Object.prototype.hasOwnProperty.call(s.hist, key)) ++s.hist[key];
    else if (Object.keys(s.hist).length < MAX_HISTOGRAM) s.hist[key] = 1;
    else ++s.histOverflow;
  }

  function addNumber(s, v, keepValues) {
    ++s.n; s.sum += v; s.sumSq += v * v;
    if (v < s.min) s.min = v;
    if (v > s.max) s.max = v;
    if (v !== Math.floor(v)) s.integer = false;
    if (keepValues) (s.values = s.values || []).push(v);
  }

  function addValue(s, v, keepValues) {
    ++s.count;
    s.types[v.type] = (s.types[v.type] || 0) + 1;
    if (v.type === 'number') addNumber(s, v.number, keepValues);
    else if (v.type === 'boolean') addToHist(s, String(v.flag));
    else if (v.type === 'text') addToHist(s, '"' + v.text + '"');
    else if (v.type === 'null') addToHist(s, 'null');
    else if (v.type === 'list') {
      const flat = M1p.flatten(v);
      s.listLengths = s.listLengths || { min: Infinity, max: -Infinity };
      s.listLengths.min = Math.min(s.listLengths.min, flat.length);
      s.listLengths.max = Math.max(s.listLengths.max, flat.length);
      // Slot codes of a list in groups of seven (the mod matrix): source/controller/transform/dest.
      if (flat.length && flat.length % 7 === 0) {
        s.slotCodes = s.slotCodes || {};
        for (let at = 0; at < flat.length; at += 7) {
          const code = [0, 2, 4, 6].map(k => (flat[at + k].type === 'number' ? flat[at + k].number : flat[at + k].type)).join('/');
          s.slotCodes[code] = (s.slotCodes[code] || 0) + 1;
        }
      }
    }
  }

  function quantiles(values) {
    if (!values || !values.length) return null;
    const v = values.slice().sort((a, b) => a - b), q = [];
    for (let i = 0; i <= QUANTILES; ++i) {
      const pos = (v.length - 1) * i / QUANTILES, lo = Math.floor(pos), hi = Math.ceil(pos);
      q.push(v[lo] + (v[hi] - v[lo]) * (pos - lo));
    }
    return q;
  }

  function finishStat(s, files) {
    const out = { presence: files ? s.count / files : 0, count: s.count, types: s.types };
    if (s.n) {
      const mean = s.sum / s.n;
      out.min = s.min; out.max = s.max; out.mean = mean;
      out.std = Math.sqrt(Math.max(0, s.sumSq / s.n - mean * mean));
      out.integer = s.integer;
      if (s.values) out.quantiles = quantiles(s.values);
    }
    if (Object.keys(s.hist).length) { out.histogram = s.hist; if (s.histOverflow) out.histogramOverflow = s.histOverflow; }
    if (s.listLengths) out.listLength = s.listLengths;
    if (s.slotCodes) out.slotCodes = s.slotCodes;
    return out;
  }

  // ---------------------------------------------------------------- the scanner
  // const scan = createScanner({ synth: 1 });  scan.addFile(name, bytes) ... scan.endBatch()
  // ... scan.finish() -> profile (plain JSON).
  function createScanner(options) {
    options = options || {};
    const synth = options.synth || 1;
    const total = { files: 0, paths: new Map(), params: new Map() };
    let batch = null;
    const batches = [], refused = [], accepted = [];
    const prefix = '/p/part/t/' + synth + '/';

    function startBatch() { batch = { index: batches.length + 1, files: 0, refused: 0, paths: new Map(), params: new Map() }; }

    function statOf(map, key) {
      let s = map.get(key);
      if (!s) { s = newStat(); map.set(key, s); }
      return s;
    }

    function addFile(name, bytes) {
      if (!batch) startBatch();
      let parsed;
      try { parsed = M1p.parse(bytes); } catch (e) { parsed = { error: 'reading failed: ' + e.message }; }
      if (parsed.error) { refused.push({ file: name, reason: parsed.error }); ++batch.refused; return { ok: false, reason: parsed.error }; }
      const file = parsed.file;
      const converted = M1p.convert(file, synth);
      if (converted.error) { refused.push({ file: name, reason: converted.error }); ++batch.refused; return { ok: false, reason: converted.error }; }
      ++total.files; ++batch.files;
      for (const [path, v] of file.values) {
        addValue(statOf(total.paths, path), v, v.type === 'number' && path.startsWith(prefix));
        if (path.startsWith(prefix)) addValue(statOf(batch.paths, path), v, false);
      }
      converted.set.forEach(id => {
        const v = converted.values[id];
        addNumber(statOf(total.params, id), v, true); ++statOf(total.params, id).count;
        addNumber(statOf(batch.params, id), v, false); ++statOf(batch.params, id).count;
      });
      const info = { file: name, lines: file.lineCount, skipped: file.skipped, raw: file.raw, repeated: file.repeated, counts: converted.counts };
      accepted.push(info);
      return { ok: true, info };
    }

    function endBatch() {
      if (!batch) return null;
      const b = { index: batch.index, files: batch.files, refused: batch.refused, paths: {}, params: {} };
      for (const [k, s] of batch.paths) b.paths[k] = finishStat(s, batch.files);
      for (const [k, s] of batch.params) b.params[k] = finishStat(s, batch.files);
      batches.push(b);
      batch = null;
      return b;
    }

    function finish() {
      endBatch();
      const paths = {}, params = {};
      [...total.paths.keys()].sort().forEach(k => { paths[k] = finishStat(total.paths.get(k), total.files); });
      Core.PARAMS.forEach(p => { if (total.params.has(p.id)) params[p.id] = Object.assign({ name: p.name, unit: p.unit }, finishStat(total.params.get(p.id), total.files)); });
      return { tool: 'moogy-v8 bulk preset maker', synth, files: total.files, refused, accepted, batches, paths, params };
    }

    return { addFile, endBatch, finish, get batchFiles() { return batch ? batch.files + batch.refused : 0; } };
  }

  // ---------------------------------------------------------------- readable profile
  const fmt = v => (v === undefined || v === null ? '' : Number.isInteger(v) ? String(v) : String(Number(Number(v).toPrecision(5))));
  function histText(h) {
    if (!h) return '';
    return Object.entries(h).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([k, n]) => k + ' ×' + n).join(', ');
  }
  function toMarkdown(profile, options) {
    options = options || {};
    const prefix = '/p/part/t/' + profile.synth + '/';
    const out = ['# Profile of ' + profile.files + ' .m1p presets (synth ' + profile.synth + ')', ''];
    if (profile.refused.length) {
      out.push('## Refused files', '', '| File | Why |', '| --- | --- |');
      profile.refused.forEach(r => out.push('| ' + r.file + ' | ' + r.reason + ' |'));
      out.push('');
    }
    out.push('## Batches', '', '| Batch | Files | Refused |', '| --- | --- | --- |');
    profile.batches.forEach(b => out.push('| ' + b.index + ' | ' + b.files + ' | ' + b.refused + ' |'));
    out.push('', '## Moogy-V8 parameters after import (plug-in units)', '',
             '| Parameter | Unit | Presence | Min | Max | Mean | Std-dev |', '| --- | --- | --- | --- | --- | --- | --- |');
    Object.entries(profile.params).forEach(([id, s]) => {
      out.push('| ' + s.name + ' | ' + (s.unit || '') + ' | ' + Math.round(100 * s.presence) + '% | ' + fmt(s.min) + ' | ' + fmt(s.max) + ' | ' + fmt(s.mean) + ' | ' + fmt(s.std) + ' |');
    });
    out.push('', '## Paths of synth ' + profile.synth + ' (file units)', '',
             '| Path | Presence | Type | Min | Max | Mean | Std-dev | Whole numbers | Values |', '| --- | --- | --- | --- | --- | --- | --- | --- | --- |');
    Object.entries(profile.paths).forEach(([path, s]) => {
      if (!path.startsWith(prefix) && !options.allPaths) return;
      const types = Object.keys(s.types).join('/');
      const values = s.slotCodes ? 'slots (src/ctrl/transform/dest): ' + histText(s.slotCodes) : histText(s.histogram);
      out.push('| `' + path.slice(prefix.length) + '` | ' + Math.round(100 * s.presence) + '% | ' + types + ' | ' + fmt(s.min) + ' | ' + fmt(s.max) + ' | ' +
               fmt(s.mean) + ' | ' + fmt(s.std) + ' | ' + (s.integer === undefined ? '' : s.integer ? 'yes' : 'no') + ' | ' + values + ' |');
    });
    const others = Object.keys(profile.paths).filter(p => !p.startsWith(prefix)).length;
    if (others && !options.allPaths) out.push('', others + ' paths outside synth ' + profile.synth + ' are in profile.json only.');
    return out.join('\n') + '\n';
  }

  return { createScanner, toMarkdown, quantiles, QUANTILES };
});
