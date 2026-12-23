// One generation run, shared by the CLI and the page: scanning in batches, generating,
// naming and the report. File access is passed in (`io`), so this module has no DOM and no
// Node file API.
//   io.read(entry) -> Promise<Uint8Array>             entry = { name, key, ... }
//   io.write(relPath, bytes) -> Promise<void>          relPath under the run folder
//   io.progress(event)                                 optional
//   io.cancelled() -> bool                             optional
(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports)
    module.exports = factory(require('./presetcore.js'), require('./m1p.js'), require('./profile.js'), require('./generate.js'));
  else root.MoogyRun = factory(root.MoogyCore, root.MoogyM1p, root.MoogyProfile, root.MoogyGenerate);
})(typeof self !== 'undefined' ? self : this, function (Core, M1p, Profile, G) {
  'use strict';

  const encoder = typeof TextEncoder !== 'undefined' ? new TextEncoder() : null;
  const utf8 = s => encoder.encode(s);
  const cancelledError = () => Object.assign(new Error('cancelled'), { cancelled: true });

  // Scans the entries in batches. Returns the profile.
  async function scan(entries, options, io) {
    const batch = Math.max(1, Math.floor(Number(options.batch) || 50));
    const scanner = Profile.createScanner({ synth: options.synth || 1 });
    for (let i = 0; i < entries.length; i += batch) {
      const part = entries.slice(i, i + batch);
      for (const e of part) {
        if (io.cancelled && io.cancelled()) throw cancelledError();
        let bytes;
        try { bytes = await io.read(e); } catch (err) { scanner.addFile(e.key, new Uint8Array(0)); continue; }
        scanner.addFile(e.key, bytes);
      }
      const b = scanner.endBatch();
      if (io.progress) io.progress({ stage: 'scan', batch: b.index, batches: Math.ceil(entries.length / batch), done: Math.min(i + batch, entries.length), total: entries.length, files: b.files, refused: b.refused });
    }
    return scanner.finish();
  }

  // A run id that depends only on the inputs and settings, so a repeat run gives the same folder.
  function runId(entries, settings) {
    const text = JSON.stringify([entries.map(e => e.key), settings]);
    return 'run-s' + settings.seed.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 20) + '-' + settings.mode + '-' + G.hash(text).toString(16).padStart(8, '0');
  }

  // Generates and writes everything. Returns the report object (also written as report.json/.md).
  async function make(entries, options, io) {
    const settings = G.normaliseSettings(options);
    const id = options.runId || runId(entries, settings);
    const profile = options.profile || await scan(entries, { batch: options.batch, synth: settings.synth }, io);
    const report = {
      tool: 'Moogy-V8 bulk preset maker', runId: id, settings, inputs: entries.map(e => e.key),
      refused: profile.refused.slice(), m1pRefused: [], profileSummary: summary(profile), outputs: [], failures: [],
      validator: { js: { m1p: 0, polypreset: 0, failed: 0 }, cpp: null },
    };

    // Read every accepted source once (needed for blend and for the outputs).
    const sources = [];
    const refusedKeys = new Set(profile.refused.map(r => r.file));
    for (const e of entries) {
      if (refusedKeys.has(e.key)) continue;
      if (io.cancelled && io.cancelled()) throw cancelledError();
      const bytes = await io.read(e);
      const src = G.prepareSource(e.name, bytes, settings.synth, e.key);
      if (src.error) { report.refused.push({ file: e.key, reason: src.error }); continue; }
      if (src.m1pRefused && settings.format !== 'polypreset') report.m1pRefused.push({ file: e.key, reason: src.m1pRefused });
      sources.push(src);
    }
    const stems = G.uniqueStems(sources.map(s => s.name));
    const total = sources.length * settings.count;
    const digits = Math.max(3, String(settings.count).length);
    const wantM1p = settings.format !== 'polypreset', wantPoly = settings.format !== 'm1p';
    const ctx = { settings, profile, sources };
    let n = 0;
    for (let si = 0; si < sources.length; ++si) {
      const src = sources[si];
      for (let i = 0; i < settings.count; ++i, ++n) {
        if (io.cancelled && io.cancelled()) throw cancelledError();
        const stem = G.outputStem(stems[si], i, digits);
        const folder = G.folderFor(n, total);
        const out = { source: src.key, index: i + 1, seed: settings.seed, mode: settings.mode, amount: settings.amount };
        // Tries other sub-seeds if a variation would not validate (none were needed in the tests).
        let m1pVar = null, m1pCheck = null;
        for (let attempt = 0; attempt < 5; ++attempt) {
          m1pVar = G.makeM1pVariation(src, attempt ? i + '/retry' + attempt : i, ctx);
          m1pCheck = G.validateM1p(m1pVar.text, src, settings.synth);
          if (m1pCheck.ok || src.m1pRefused) break;
        }
        out.partner = m1pVar.partner;
        out.m1pChanges = m1pVar.changes;
        out.repairs = m1pVar.repairs;
        const varFile = M1p.parse(m1pVar.text).file;
        if (wantM1p && !src.m1pRefused) {
          const rel = 'm1p/' + (folder ? folder + '/' : '') + stem + '.m1p';
          if (m1pCheck.ok) {
            await io.write(rel, M1p.binaryToBytes(m1pVar.text));
            out.m1p = rel;
            ++report.validator.js.m1p;
          } else { report.failures.push({ output: rel, problems: m1pCheck.problems }); ++report.validator.js.failed; }
        }
        if (wantPoly) {
          const poly = G.makePolyVariation(src, varFile, i, ctx);
          const check = G.validatePolypreset(poly.text);
          const rel = 'polypreset/' + (folder ? folder + '/' : '') + stem + '.polypreset';
          out.polyChanges = poly.changes.length;
          out.polyNotes = poly.notes;
          out.polyChangedIds = poly.changes.map(c => c.id);
          const pv = poly.preset.values, tunes = [];
          for (let L = 1; L <= 3; ++L) if (L === 1 || pv['l' + L + '_on'] >= 0.5)
            tunes.push('L' + L + ': ' + [1, 2, 3].map(o => { const t = 12 * (pv['l' + L + '_osc' + o + '_octave'] - 2) + pv['l' + L + '_osc' + o + '_freq']; return (t > 0 ? '+' : '') + t; }).join(' / '));
          out.oscTune = tunes.join('; ');
          if (check.ok) { await io.write(rel, utf8(poly.text)); out.polypreset = rel; ++report.validator.js.polypreset; }
          else { report.failures.push({ output: rel, problems: check.problems }); ++report.validator.js.failed; }
        }
        report.outputs.push(out);
        if (io.progress && (n % 25 === 0 || n === total - 1)) io.progress({ stage: 'make', done: n + 1, total });
      }
    }
    await writeReport(report, io);
    return report;
  }

  // "From weights": presets made with no source files. Each one starts from the built-in Init
  // patch (G.initM1p) and every setting moves away from it by amount x its weight, so the
  // weights alone shape the result. The Init patch is written as source/init.m1p, so the run
  // can be checked again later. Defaults: 50 presets, amount 0.5 (the most the plug-in's
  // randomizer allows), mode mutate (blend and profile need source files).
  const INIT_KEY = 'source/init.m1p';
  function freshEntries(options) {
    const w = options.weights && typeof options.weights === 'object' ? options.weights : {};
    const name = String(options.name || w.name || 'From weights');
    return [{ name, key: INIT_KEY }];
  }
  function freshOptions(options) {
    return Object.assign({}, options, {
      mode: 'mutate', count: options.count === undefined ? 50 : options.count,
      amount: options.amount === undefined ? G.MAX_AMOUNT : options.amount,
    });
  }
  function freshRunId(entries, settings) {
    return runId(entries, settings).replace(/^run-/, 'fresh-');
  }
  async function makeFromWeights(options, io) {
    const entries = freshEntries(options);
    const opts = freshOptions(options);
    const settings = G.normaliseSettings(opts);
    const bytes = M1p.binaryToBytes(G.initM1p());
    const freshIo = Object.assign({}, io, { read: async () => bytes });
    await io.write(INIT_KEY, bytes);
    const report = await make(entries, Object.assign({ runId: options.runId || freshRunId(entries, settings) }, opts), freshIo);
    report.fromWeights = { name: entries[0].name, start: INIT_KEY };
    await writeReport(report, io);
    return report;
  }

  function summary(profile) {
    const prefix = '/p/part/t/' + profile.synth + '/';
    return {
      files: profile.files, refused: profile.refused.length, batches: profile.batches.length,
      paths: Object.keys(profile.paths).length, synthPaths: Object.keys(profile.paths).filter(p => p.startsWith(prefix)).length,
      params: Object.fromEntries(Object.entries(profile.params).map(([id, s]) => [id, { presence: s.presence, min: s.min, max: s.max, mean: s.mean }])),
    };
  }

  async function writeReport(report, io) {
    await io.write('report.json', utf8(JSON.stringify(report, null, 1) + '\n'));
    await io.write('report.md', utf8(reportMarkdown(report)));
  }

  const f = v => (typeof v === 'number' ? String(Number(v.toPrecision(6))) : String(v));
  function reportMarkdown(r) {
    const s = r.settings;
    const L = ['# ' + r.runId, '',
      'Moogy-V8 bulk preset maker. Same inputs, seed and settings give the same files byte for byte.', '',
      ...(r.fromWeights ? ['Made from the weights alone: every preset starts from the built-in Init patch (' + r.fromWeights.start + ') and moves away from it by the amount times each weight.', ''] : []),
      '## Settings', '',
      '| Setting | Value |', '| --- | --- |',
      '| Seed | ' + s.seed + ' |', '| Mode | ' + s.mode + ' |', '| Amount | ' + (100 * s.amount).toFixed(1) + '% |',
      '| Count per source | ' + s.count + ' |', '| Format | ' + s.format + ' |', '| Synth read from .m1p | ' + s.synth + ' |',
      '| Layers on in .polypreset | ' + s.layers + ' |', '| Locked groups | ' + (s.locks.join(', ') || 'none') + ' |',
      '| Safe limits | ' + (s.wild ? 'off (wild)' : 'on') + ' |',
      '| Osc tune | ' + (s.weights.tuning.musical ? 'musical: 0, ±12, ±24 semitones' + (s.weights.tuning.extra ? '; ±6, ±16, ±28 with ' + s.weights.tuning.extra + '% chance' : '') + '. Interval weights: ' + G.TUNE_BASE.concat(G.TUNE_EXTRA).map(c => (c > 0 ? '+' : '') + c + '=' + s.weights.tuning.weights[String(c)]).join(', ') : 'free (weights only)') + ' |', '',
      '### Weights', '', 'A weight scales the amount for a parameter (1 = as set, 0 = never changes). Most specific rule wins: path, then parameter, then group.', '',
      '| Rule | Applies to | Pattern | Weight |', '| --- | --- | --- | --- |',
      ...['paths', 'params', 'groups'].flatMap(k => Object.entries(s.weights[k] || {}).map(([n, w]) => '| ' + k + ' | ' + G.ruleLabel(k, n) + ' | `' + n + '` | ' + w + ' |')), '',
      '## Inputs', '', r.inputs.length + ' file(s) selected, ' + r.profileSummary.files + ' scanned in ' + r.profileSummary.batches + ' batch(es).', ''];
    if (r.refused.length) {
      L.push('### Refused', '', '| File | Why |', '| --- | --- |');
      r.refused.forEach(x => L.push('| ' + x.file + ' | ' + x.reason + ' |'));
      L.push('');
    }
    if (r.m1pRefused.length) {
      L.push('### No .m1p output', '', '| File | Why |', '| --- | --- |');
      r.m1pRefused.forEach(x => L.push('| ' + x.file + ' | ' + x.reason + ' |'));
      L.push('');
    }
    L.push('## Profile summary (plug-in units)', '', '| Parameter | Presence | Min | Max | Mean |', '| --- | --- | --- | --- | --- |');
    Object.entries(r.profileSummary.params).forEach(([id, p]) => L.push('| ' + id + ' | ' + Math.round(100 * p.presence) + '% | ' + f(p.min) + ' | ' + f(p.max) + ' | ' + f(p.mean) + ' |'));
    L.push('', '## Validation', '',
      '- JavaScript checks: ' + r.validator.js.m1p + ' .m1p and ' + r.validator.js.polypreset + ' .polypreset written, ' + r.validator.js.failed + ' failed (failed files are not written).');
    if (r.validator.cpp) {
      const c = r.validator.cpp;
      L.push('- C++ validator (the plug-in\'s own parser and importer): ' + (c.ran ? c.passed + ' passed, ' + c.failed + ' failed of ' + c.checked : 'not run: ' + c.reason));
      (c.problems || []).slice(0, 50).forEach(p => L.push('  - ' + p));
    } else L.push('- C++ validator: not run.');
    if (r.failures.length) { L.push('', '### Failures', ''); r.failures.forEach(x => L.push('- ' + x.output + ': ' + x.problems.join('; '))); }
    L.push('', '## Outputs', '', 'Osc tune: semitones of oscillators 1 / 2 / 3 against 8\', per layer that is on.', '', '| Output | Source | Partner | Osc tune | .m1p changes | .polypreset changes |', '| --- | --- | --- | --- | --- | --- |');
    r.outputs.forEach(o => L.push('| ' + (o.m1p || o.polypreset || '(failed)') + ' | ' + o.source + ' | ' + (o.partner || '') + ' | ' + (o.oscTune || '') + ' | ' +
      o.m1pChanges.map(c => '`' + c.path + '` ' + f(c.from) + ' → ' + f(c.to)).join('<br>') +
      (o.repairs && o.repairs.length ? '<br>repaired: ' + o.repairs.map(c => '`' + c.path + '` ' + f(c.from) + ' → ' + f(c.to)).join(', ') : '') +
      ' | ' + (o.polyChanges === undefined ? '' : o.polyChanges + ' parameters' + (o.polyNotes && o.polyNotes.length ? '; ' + o.polyNotes.join('; ') : '')) + ' |'));
    return L.join('\n') + '\n';
  }

  // Pass rule for one .m1p output, from the C++ validator's lines for the output and its source.
  function judgeCpp(out, src, synth) {
    const problems = [];
    if (!out) return ['no result'];
    if (out.error) return [out.error];
    if (out.parse) return ['refused: ' + out.parse];
    if (out.skipped !== 0) problems.push(out.skipped + ' line(s) skipped');
    out.synths.forEach((c, i) => {
      const b = src && src.synths ? src.synths[i] : null;
      if (c.convert && (!b || c.convert !== b.convert)) problems.push('synth ' + c.synth + ': ' + c.convert);
      if (c.convert) return;
      if (c.synth === synth && c.limited > 0) problems.push('synth ' + c.synth + ': ' + c.limited + ' limited');
      if (b && !b.convert) {
        if (c.synth !== synth && c.limited > b.limited) problems.push('synth ' + c.synth + ': more limited than the source');
        if (c.notImported > b.notImported) problems.push('synth ' + c.synth + ': ' + c.notImported + ' not imported (source ' + b.notImported + ')');
      }
    });
    return problems;
  }

  return { scan, make, runId, writeReport, reportMarkdown, judgeCpp, makeFromWeights, freshEntries, freshOptions, freshRunId, INIT_KEY };
});
