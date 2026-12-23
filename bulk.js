#!/usr/bin/env node
// Moogy-V8 bulk preset maker, command line. See README.md.
//   node bulk.js scan <files|folders> [--batch 50] [--synth 1] [--recursive] [--out out]
//   node bulk.js make <files|folders> --count 20 --seed 1 --amount 0.1 --mode mutate --out out
//                     [--format both] [--synth 1] [--batch 50] [--recursive] [--locks arp,sequencer]
//                     [--layers 1] [--wild] [--weights <file.json>|none] [--set <name>] [--validator <exe>] [--no-validator] [--overwrite]
//   node bulk.js fresh --weights <file.json> [--set <name>] [--count 50] [--amount 0.5] [--name "Tech House"] [--seed 1] [--out out]
//                      [--format both] [--layers 1] [--locks arp,sequencer] [--wild]   presets from the weights alone, no source files
//   node bulk.js weights [--weights <file.json>] [--set <name>] [--out weights.json]   prints or saves the weights a run would use
//   Osc tune, for make, fresh and weights (on top of the weights file):
//     --tune-extra 5                      chance in % that a moving tune takes +-6, +-16 or +-28 (0 = octaves only)
//     --tune-weights "0=4,12=2,-12=2"     weight of single intervals (0 = never); the rest keep theirs
//     --free-tune                         no musical tuning: octave and tune move like any other control
//   node bulk.js validate <run folder> [--synth 1] [--validator <exe>]
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');
const Run = require('./src/run.js');
const Profile = require('./src/profile.js');
const G = require('./src/generate.js');

// ---------------------------------------------------------------- arguments
function parseArgs(argv) {
  const out = { _: [] };
  const flags = new Set(['recursive', 'wild', 'no-validator', 'overwrite', 'help', 'free-tune']);
  for (let i = 0; i < argv.length; ++i) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const k = a.slice(2);
      if (flags.has(k)) out[k] = true;
      else if (i + 1 < argv.length) out[k] = argv[++i];
      else throw new Error('missing value for ' + a);
    } else out._.push(a);
  }
  return out;
}

// "0.1", "10%" -> 0.1
function parseAmount(text) {
  if (text === undefined) return undefined;
  const t = String(text).trim();
  const pct = /%$/.test(t);
  const v = Number(t.replace(/%$/, '').replace(',', '.'));
  if (!Number.isFinite(v)) throw new Error('--amount must be a number such as 0.1 or 10%');
  return pct ? v / 100 : v;
}

// ---------------------------------------------------------------- inputs
// Files and folders -> sorted entries { name, key, file }. key: the path under the input
// folder (with / separators), which also seeds the variations.
function collect(inputs, recursive) {
  const entries = [];
  for (const input of inputs) {
    const abs = path.resolve(input);
    if (!fs.existsSync(abs)) throw new Error('not found: ' + input);
    if (fs.statSync(abs).isDirectory()) {
      const walk = (dir, rel) => {
        for (const d of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
          if (d.name.startsWith('.')) continue;
          const full = path.join(dir, d.name), r = rel ? rel + '/' + d.name : d.name;
          if (d.isDirectory()) { if (recursive) walk(full, r); }
          else if (d.isFile() && /\.m1p$/i.test(d.name)) entries.push({ name: d.name, key: r, file: full });
        }
      };
      walk(abs, '');
    } else entries.push({ name: path.basename(abs), key: path.basename(abs), file: abs });
  }
  const seen = new Set();
  return entries.filter(e => (seen.has(e.key) ? false : (seen.add(e.key), true)))
    .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
}

// ---------------------------------------------------------------- safe writes
// Temporary file next to the target, flushed, read back and compared, then one rename.
function writeSafely(target, bytes) {
  fs.mkdirSync(path.dirname(target), { recursive: true });
  if (fs.existsSync(target) && !fs.statSync(target).isFile()) throw new Error('something that is not a file has the name ' + target);
  const temp = path.join(path.dirname(target), '.' + path.basename(target) + '.' + crypto.randomBytes(4).toString('hex') + '.tmp');
  const buf = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  try {
    const fd = fs.openSync(temp, 'wx');
    try { fs.writeSync(fd, buf, 0, buf.length); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    if (!fs.readFileSync(temp).equals(buf)) throw new Error('the written file did not read back correctly: ' + target);
    let tries = 0;
    for (;;) {
      try { fs.renameSync(temp, target); break; } catch (e) {
        if (++tries >= 5) throw e;                 // a scanner or indexer can hold the target on Windows
        const until = Date.now() + 100; while (Date.now() < until) { /* wait */ }
      }
    }
  } finally {
    if (fs.existsSync(temp)) fs.unlinkSync(temp);
  }
}

function nodeIo(runDir) {
  let cancelled = false;
  process.once('SIGINT', () => { cancelled = true; console.error('\nCancelling after the current file...'); });
  return {
    read: async e => new Uint8Array(fs.readFileSync(e.file)),
    write: async (rel, bytes) => writeSafely(path.join(runDir, ...rel.split('/')), bytes),
    progress: ev => {
      if (ev.stage === 'scan') console.log('scan: batch ' + ev.batch + '/' + ev.batches + ' (' + ev.done + '/' + ev.total + ' files, ' + ev.refused + ' refused in this batch)');
      else console.log('make: ' + ev.done + '/' + ev.total);
    },
    cancelled: () => cancelled,
  };
}

// ---------------------------------------------------------------- the C++ validator
function findValidator(given) {
  given = given || process.env.MOOGY_VALIDATOR;
  if (given) return fs.existsSync(given) ? path.resolve(given) : null;
  const exe = process.platform === 'win32' ? 'moogy_preset_validator.exe' : 'moogy_preset_validator';
  const candidates = [
    path.join(__dirname, 'build', 'validator', 'Release', exe),
    path.join(__dirname, 'build', 'validator', exe),
    path.join(__dirname, 'build', 'validator', 'Debug', exe),
    path.join(__dirname, 'build', 'validator-linux', exe),
  ];
  return candidates.find(c => fs.existsSync(c)) || null;
}

function runValidator(exe, files) {
  const list = path.join(os.tmpdir(), 'moogy-validate-' + crypto.randomBytes(4).toString('hex') + '.txt');
  fs.writeFileSync(list, files.join('\n') + '\n', 'utf8');
  try {
    const r = spawnSync(exe, ['--list', list], { encoding: 'utf8', maxBuffer: 1 << 30 });
    if (r.error) throw r.error;
    const byFile = new Map();
    r.stdout.split('\n').filter(Boolean).forEach(line => { const j = JSON.parse(line); byFile.set(j.file, j); });
    return byFile;
  } finally { fs.unlinkSync(list); }
}

// Validates a run folder with the C++ validator; adds the result to report.json/.md.
function validateRun(runDir, report, entriesByKey, exe) {
  if (!exe) return { ran: false, reason: 'the validator is not built (see README: "Build the validator")' };
  const outputs = report.outputs;
  const files = [], sources = [];
  outputs.forEach(o => {
    if (o.m1p) files.push(path.join(runDir, ...o.m1p.split('/')));
    if (o.polypreset) files.push(path.join(runDir, ...o.polypreset.split('/')));
  });
  const srcFiles = [...new Set(outputs.filter(o => o.m1p).map(o => entriesByKey.get(o.source)).filter(Boolean))];
  const results = runValidator(exe, files.concat(srcFiles));
  let passed = 0, failed = 0;
  const problems = [];
  outputs.forEach(o => {
    if (o.m1p) {
      const f = path.join(runDir, ...o.m1p.split('/'));
      const p = Run.judgeCpp(results.get(f), results.get(entriesByKey.get(o.source)), report.settings.synth);
      o.cppM1p = p.length ? p : 'pass';
      if (p.length) { ++failed; problems.push(o.m1p + ': ' + p.join('; ')); } else ++passed;
    }
    if (o.polypreset) {
      const r = results.get(path.join(runDir, ...o.polypreset.split('/')));
      const ok = r && r.ok;
      o.cppPolypreset = ok ? 'pass' : (r ? r.problems : ['no result']);
      if (ok) ++passed; else { ++failed; problems.push(o.polypreset + ': ' + (r ? r.problems.join('; ') : 'no result')); }
    }
  });
  return { ran: true, exe, checked: passed + failed, passed, failed, problems };
}

// ---------------------------------------------------------------- commands
// --weights <file.json> | none. Missing: the built-in defaults. With `a`, the Osc tune
// options (--tune-extra, --tune-weights, --free-tune) go on top.
function readWeights(arg, a) {
  let w;
  if (arg === undefined) w = undefined;
  else if (arg === 'none') w = 'none';
  else {
    try { w = JSON.parse(fs.readFileSync(arg, 'utf8')); } catch (e) { throw new Error('cannot read the weights file ' + arg + ': ' + e.message); }
    G.normaliseWeights(w);                    // throws with the reason if a rule is wrong
    // --set <name>: one set of a file that holds "sets" (weights/EDM-weights.json); else its top level.
    w = G.pickSet(w, a && a.set);
  }
  if (a && a.set && (arg === undefined || arg === 'none')) throw new Error('--set needs --weights <file.json>');
  if (a && (a['tune-extra'] !== undefined || a['tune-weights'] !== undefined || a['free-tune'])) {
    w = w === undefined ? {} : w === 'none' ? { defaults: false } : Object.assign({}, w);
    const t = Object.assign({}, w.tuning, { weights: Object.assign({}, w.tuning && w.tuning.weights) });
    if (a['tune-extra'] !== undefined) {
      const n = Number(String(a['tune-extra']).replace('%', '').replace(',', '.').trim());
      if (!Number.isFinite(n)) throw new Error('--tune-extra must be a percentage such as 5');
      t.extra = n;
    }
    if (a['tune-weights'] !== undefined) {
      for (const part of String(a['tune-weights']).split(/[,;]/).map(x => x.trim()).filter(Boolean)) {
        const m = /^([+-]?\d+)\s*[=:]\s*([0-9.]+)$/.exec(part);
        if (!m) throw new Error('--tune-weights: "' + part + '" is not interval=weight, such as 12=2');
        t.weights[String(Number(m[1]))] = Number(m[2]);
      }
    }
    if (a['free-tune']) t.musical = false;
    w.tuning = t;
  }
  if (w !== undefined && w !== 'none') G.normaliseWeights(w);   // throws with the reason if a rule is wrong
  return w;
}

async function cmdScan(a) {
  const entries = collect(a._, !!a.recursive);
  if (!entries.length) throw new Error('no .m1p files found' + (a.recursive ? '' : ' (add --recursive for sub-folders)'));
  const outDir = path.resolve(a.out || 'out');
  const io = nodeIo(outDir);
  const profile = await Run.scan(entries, { batch: a.batch, synth: Number(a.synth) || 1 }, io);
  const enc = s => new TextEncoder().encode(s);
  await io.write('profile.json', enc(JSON.stringify(profile, null, 1) + '\n'));
  await io.write('profile.md', enc(Profile.toMarkdown(profile)));
  console.log('Scanned ' + profile.files + ' file(s), refused ' + profile.refused.length + '. Wrote ' + path.join(outDir, 'profile.json') + ' and profile.md');
}

async function cmdMake(a) {
  const entries = collect(a._, !!a.recursive);
  if (!entries.length) throw new Error('no .m1p files found' + (a.recursive ? '' : ' (add --recursive for sub-folders)'));
  const options = {
    count: a.count || 20, seed: a.seed === undefined ? 1 : a.seed, amount: parseAmount(a.amount), mode: a.mode,
    format: a.format, synth: a.synth, layers: a.layers, wild: !!a.wild, batch: a.batch,
    locks: a.locks === undefined ? undefined : a.locks === 'none' ? [] : a.locks,
    weights: readWeights(a.weights, a),
  };
  const settings = G.normaliseSettings(options);
  const id = a['run-id'] || Run.runId(entries, settings);
  const runDir = path.join(path.resolve(a.out || 'out'), id);
  if (fs.existsSync(runDir) && fs.readdirSync(runDir).length && !a.overwrite)
    throw new Error(runDir + ' already exists. Use another --out or --run-id, or --overwrite to write over its files (nothing is deleted).');
  const io = nodeIo(runDir);
  const report = await Run.make(entries, Object.assign({ runId: id }, options), io);
  const exe = a['no-validator'] ? null : findValidator(a.validator);
  report.validator.cpp = a['no-validator'] ? { ran: false, reason: 'turned off with --no-validator' }
    : validateRun(runDir, report, new Map(entries.map(e => [e.key, e.file])), exe);
  await Run.writeReport(report, io);
  const c = report.validator.cpp;
  console.log('Wrote ' + report.validator.js.m1p + ' .m1p and ' + report.validator.js.polypreset + ' .polypreset to ' + runDir);
  console.log('JavaScript checks: ' + report.validator.js.failed + ' failed. C++ validator: ' + (c.ran ? c.passed + ' passed, ' + c.failed + ' failed' : 'not run (' + c.reason + ')'));
  if (report.refused.length) console.log(report.refused.length + ' file(s) refused: see report.md');
  if (report.validator.js.failed || (c.ran && c.failed)) process.exitCode = 1;
}

async function cmdFresh(a) {
  if (a._.length) throw new Error('fresh takes no input files: it starts from the built-in Init patch. Give --weights <file.json>');
  const options = {
    count: a.count, seed: a.seed === undefined ? 1 : a.seed, amount: parseAmount(a.amount), name: a.name,
    format: a.format, synth: a.synth, layers: a.layers, wild: !!a.wild,
    locks: a.locks === undefined ? undefined : a.locks === 'none' ? [] : a.locks,
    weights: readWeights(a.weights, a),
  };
  const entries = Run.freshEntries(options);
  const settings = G.normaliseSettings(Run.freshOptions(options));
  const id = a['run-id'] || Run.freshRunId(entries, settings);
  const runDir = path.join(path.resolve(a.out || 'out'), id);
  if (fs.existsSync(runDir) && fs.readdirSync(runDir).length && !a.overwrite)
    throw new Error(runDir + ' already exists. Use another --out or --run-id, or --overwrite to write over its files (nothing is deleted).');
  const io = nodeIo(runDir);
  const report = await Run.makeFromWeights(Object.assign({ runId: id }, options), io);
  const exe = a['no-validator'] ? null : findValidator(a.validator);
  report.validator.cpp = a['no-validator'] ? { ran: false, reason: 'turned off with --no-validator' }
    : validateRun(runDir, report, new Map([[Run.INIT_KEY, path.join(runDir, ...Run.INIT_KEY.split('/'))]]), exe);
  await Run.writeReport(report, io);
  const c = report.validator.cpp;
  console.log('Wrote ' + report.validator.js.m1p + ' .m1p and ' + report.validator.js.polypreset + ' .polypreset to ' + runDir);
  console.log('JavaScript checks: ' + report.validator.js.failed + ' failed. C++ validator: ' + (c.ran ? c.passed + ' passed, ' + c.failed + ' failed' : 'not run (' + c.reason + ')'));
  if (report.validator.js.failed || (c.ran && c.failed)) process.exitCode = 1;
}

async function cmdValidate(a) {
  const runDir = path.resolve(a._[0] || '.');
  const report = JSON.parse(fs.readFileSync(path.join(runDir, 'report.json'), 'utf8'));
  const exe = findValidator(a.validator);
  if (!exe) throw new Error('the validator is not built (see README: "Build the validator")');
  const sources = a.sources ? collect([a.sources], true) : [];
  const byKey = new Map(sources.map(e => [e.key, e.file]));
  // A from-weights run carries its own start: source/init.m1p in the run folder.
  if (report.fromWeights && !sources.length) byKey.set(report.fromWeights.start, path.join(runDir, ...report.fromWeights.start.split('/')));
  report.validator.cpp = validateRun(runDir, report, byKey, exe);
  await Run.writeReport(report, nodeIo(runDir));
  const c = report.validator.cpp;
  console.log('C++ validator: ' + c.passed + ' passed, ' + c.failed + ' failed of ' + c.checked + (sources.length || report.fromWeights ? '' : ' (no --sources given: .m1p outputs were compared with nothing, so "not imported" counts were not checked)'));
  c.problems.slice(0, 20).forEach(p => console.log('  ' + p));
  if (c.failed) process.exitCode = 1;
}

const HELP = fs.readFileSync(__filename, 'utf8').split('\n').slice(1, 15).map(l => l.replace(/^\/\/ ?/, '')).join('\n');

if (require.main === module) (async () => {
  const a = parseArgs(process.argv.slice(2));
  const cmd = a._.shift();
  if (!cmd || a.help) { console.log(HELP); return; }
  if (cmd === 'scan') await cmdScan(a);
  else if (cmd === 'make') await cmdMake(a);
  else if (cmd === 'validate') await cmdValidate(a);
  else if (cmd === 'fresh') await cmdFresh(a);
  else if (cmd === 'weights') {
    const w = G.normaliseWeights(readWeights(a.weights, a));
    delete w.normalised;
    const text = JSON.stringify(Object.assign({ defaults: false }, w), null, 2) + '\n';
    if (a.out) { writeSafely(path.resolve(a.out), new TextEncoder().encode(text)); console.log('Wrote ' + path.resolve(a.out)); }
    else process.stdout.write(text);
  }
  else throw new Error('unknown command ' + cmd + '\n' + HELP);
})().catch(e => { console.error(e.cancelled ? 'Cancelled.' : 'Error: ' + e.message); process.exitCode = e.cancelled ? 130 : 2; });

module.exports = { collect, parseAmount, writeSafely, findValidator, runValidator, validateRun };
