# Reference

Every setting, rule and check in detail. For a quick start see the [README](../README.md). Run the
commands from the repository folder.

Makes many preset variations from existing `.m1p` presets, for Moogy-V8 1.3.

- **`.m1p` out:** the source file with only the paths the plug-in imports changed. Every other
  byte (other synths, sequencer, arpeggiator, effects, unknown lines, `#raw`, line endings) is
  copied as it was.
- **`.polypreset` out:** the full sound, all 792 preset parameters. Layer 1 is exactly what
  the plug-in imports from the `.m1p` variation; everything else (unison, glide, FM, wavetable
  position, saturation, effects, tube, reverb, X/Y pad, layers 2 and 3 when asked) is varied
  around Init.

Nothing here changes the plug-in folder, expected next to this repository as `..\Moogy-V8-1.3`. The validator reads its core
sources in place.

## Requirements

- Node.js 18 or newer (tested with 22). No packages to install.
- For the validator only: CMake 3.22+ and Visual Studio 2022 with C++ (the toolchain
  `Moogy-V8-1.3\Build-Juce.ps1` uses). JUCE is not needed.
- For the page: Chrome or Edge (the File System Access API writes the files).

## Build the validator (once)

From this folder, in PowerShell:

```powershell
.\build_validator.ps1
```

which runs

```powershell
cmake -S validator -B build\validator
cmake --build build\validator --config Release
```

and makes `build\validator\Release\moogy_preset_validator.exe`. The tool finds it there by
itself (or pass `--validator <path>`, or set `MOOGY_VALIDATOR`).

## Command line

```powershell
# 1. Profile a selection (folders and/or files), in batches of 50
node bulk.js scan "D:\Presets\m1p" --recursive --batch 50 --out out

# 2. Make 20 variations of every preset, both formats
node bulk.js make "D:\Presets\m1p" --recursive --count 20 --seed 1 --amount 0.1 --mode mutate --out out --format both --synth 1

# 3. (only for a run written by the page) check it with the C++ validator
node bulk.js validate "out\run-s1-mutate-1a2b3c4d" --sources "D:\Presets\m1p"
```

`make` settings:

| Option | Meaning | Default |
| --- | --- | --- |
| `--count N` | variations per source preset | 20 |
| `--seed S` | any text; the same seed, inputs and settings give the same bytes | 1 |
| `--amount A` | how far a value may move: `0.1` or `10%` of its travel, 0.1% to 50% (the plug-in's randomizer scale) | 0.1 |
| `--mode` | `mutate` (around the source), `blend` (between the source and another selected preset, then mutate), `profile` (fresh values drawn from the scanned distribution) | mutate |
| `--format` | `m1p`, `polypreset` or `both` | both |
| `--synth N` | which of the file's three synths is read (the plug-in's browser uses 1) | 1 |
| `--layers N` | layers switched on in the `.polypreset`: 2 or 3 copy layer 1 and vary each copy | 1 |
| `--locks a,b` | groups left as they are: `oscillators mixer filters envelopes lfos routes voice layers23 effects arp sequencer tube reverb pad`, or `none` | `arp,sequencer` |
| `--weights F` | a JSON file of weights (see below), or `none` for every weight 1 | built-in defaults |
| `--wild` | turn off the plug-in's safe limits (`safeRange` in `uilogic/src/Randomizer.cpp`) | off |
| `--batch N` | files per scan batch | 50 |
| `--recursive` | include sub-folders | off |
| `--run-id`, `--overwrite`, `--no-validator`, `--validator <exe>` | | |

Ctrl+C cancels after the current file.

### Weights

A weight scales `--amount` for one parameter: how far it may move and, for switches, choices
and SVF/LFO words, how likely it is to change. `1` is the amount as set, `0` means it never
changes, `2` lets it move twice as far (never more than its whole travel). In `profile` mode a
weight below 1 keeps the freshly drawn value that much closer to the source. Safe limits and
the validity rules still apply on top.

```json
{
  "groups": { "filters": 2, "effects": 1.5, "reverb": 0.5 },
  "params": { "l?_svf_cutoff": 2.5, "l?_delay_*": 0, "l?_osc?_freq": 0.1 },
  "paths":  { "p/o?/po": 0.1, "p/e2/a": 0.5 }
}
```

- `paths`: `.m1p` paths under the synth (`.m1p` output only). `params`: plug-in parameter ids
  (both outputs). `groups`: the lock groups.
- `*` matches any text, `?` one character. The most specific rule wins: a path rule, then a
  parameter rule, then the group. Among patterns, an exact name wins, then the longest pattern.
- Your file is laid over the built-in defaults; add `"defaults": false` to start from all 1.
- `node bulk.js weights [--weights F] [--out weights.json]` prints (or saves) the weights a run would use, as a complete file with `"defaults": false`. The run's
  `report.md` lists them too. `weights.example.json` is a starting point.

Built-in defaults (my judgement, not measured by ear): filters 1.5 (cutoff 1.5, resonance
1.2), envelopes 1.2 (attack and release 1.2), effects, oscillators, LFOs, tube, pad and layers
1, reverb 0.8, mixer 0.7, routes 0.7, voice 0.5, and 0.3 for tuning and pitch (oscillator tune
and octave, unison, voice mode, `a/mono`), 0.5 for the mixer's filter sends
and for the low and high cuts of the delays and the reverb.

### Osc tune (musical tuning)

On by default. Each oscillator's pitch (its octave plus its tune, counted from 8') always lands
on 0, ±12 or ±24 semitones; with `extra` above 0 that percentage of tune moves picks ±6, ±16 or
±28 instead. A tune that does not move is snapped to the nearest allowed interval, so a slightly
detuned source comes out in tune. How often a tune moves follows the Osc Frequency weight
(`l?_osc?_freq`, `p/o?/po`); weight 0 or a locked Oscillators group leaves tuning untouched.
In weights.json: `"tuning": { "musical": true, "extra": 5 }`; `"musical": false` gives the old
free movement. The page has a checkbox and a 0-100 % slider for it in the Weights panel.

Interval weights decide which interval a moving tune picks inside its set (0 = never, also never
by snapping). Defaults: 0 = 4, ±12 = 2, ±24 = 1; ±6, ±16, ±28 = 1. In weights.json:
`"tuning": { "extra": 5, "weights": { "12": 3, "-24": 0 } }` (missing intervals keep their
default). The page shows one slider per interval under the Osc tune slider. Command line:
`--tune-extra 5`, `--tune-weights "12=3,-24=0"`, `--free-tune`. report.md lists each output's
oscillator intervals per layer (e.g. `L1: 0 / +12 / -24`).

Staying in tune: unison detune is kept at 25 cents at most, and routes into oscillator pitch
(LFO vibrato, Env 3, the .m1p `p/m/l1_p` and `p/m/e3_p` amounts) are never changed, unless
`--wild` is on.

### Genre weights

`weights\` has one complete weights file per genre: Drum & Bass, Electro Swing, Hard Dance,
Hardcore, Hip Hop, Jersey Club, Melodic Techno, Old-School Rave & Jungle, Psychedelic Rock and
Tech House. Each has a `name` and a `description` of what it moves. Use one with
`--weights weights\tech-house.json` or Import weights.json on the page.
`node tools\make_genre_weights.js` writes them again from the table in that script. They are my
judgement, not checked by ear.

### House styles, sound roles and EDM-weights.json

`weights\` has a complete file (all 185 parameter rules, every group, every .m1p path without
a parameter of its own, and Osc tune with interval weights) for each of: Deep House, Acid House,
Electro House, Chicago House, Pads, Basslines, Arpeggios and Riffs, Leads, Chords and Stabs.
`weights\EDM-weights.json` holds all nine as "sets". Used as is, it gives "multi purpose" weights,
which are the average of the nine. Pick one set with `--set "Acid House"` (or `acid-house`) on
`make`, `fresh` and `weights`. On the page, a Set list appears after importing the file.
Arpeggios and Riffs varies the arpeggiator, so unlock the Arpeggiator group (`--locks sequencer`)
for it. `node tools\make_house_weights.js` writes all of these again from the table in that script.
An octave weight of 0 (Basslines) keeps each oscillator's octave; its tune still snaps in tune.

### From the weights alone (no source files)

```
node bulk.js fresh --weights weights\tech-house.json --count 50 --seed 1 --out out
```

Every preset starts from a neutral built-in Init patch (oscillators on triangle or pulse, filter
half open, medium envelopes; LFO and envelope pitch modulation stay off so nothing starts out of
tune) and every setting moves away from it by `--amount` times its weight. The default amount is
0.5, the most the plug-in's randomizer allows, so a weight of 1.5 lets a setting travel 75% of
its range and a weight of 0 keeps it at Init. Mode is always mutate. Files are named after
`--name`, else the weights file's `name` ("Tech House v001"). The run folder starts with
`fresh-` and holds the Init patch as `source\init.m1p`, so `node bulk.js validate <folder>`
needs no `--sources`. The same checks apply as for `make`.

## Output

```
out\run-s1-mutate-1a2b3c4d\
  m1p\<source name> v001.m1p ...
  polypreset\<source name> v001.polypreset ...
  report.md   report.json
```

The run folder's name comes from the seed, mode and a hash of inputs and settings, so a repeat
run lands in the same folder (and is refused unless `--overwrite`; nothing is ever deleted).
Above 2,000 files per format, files go into `part 01`, `part 02`... because the plug-in lists
at most 2,000 presets per folder. Copy the files into the plug-in's preset folder
(`%APPDATA%\<manufacturer>\PolySynth\Presets` on Windows) or a sub-folder of it.

`report.md` lists the settings, refused files and why, a profile summary in plug-in units, both
validators' results, and for every output the source, the blend partner, each changed `.m1p`
path (old → new), any repair, and how many `.polypreset` parameters were varied.
`report.json` has the same, plus the full list of changed `.polypreset` parameter ids.

Every file is written to a hidden temporary file next to it, flushed, read back and compared,
then renamed over the target in one step. A file that fails the JavaScript check is not
written and is listed under "Failures".

## Page

Open `index.html` in Chrome or Edge (double-click; it works offline). Pick files or a folder →
Scan (progress per batch, Cancel) → Profile and Plug-in units tabs → settings and locks →
Weights (a slider per group and per parameter or path rule, a number box for exact values up to 10, Add for a new rule, Import weights.json and Export weights.json) →
Preview (the first variations as a line diff against their source, with their checks) →
Write to a folder. The page cannot run the C++ validator: run `node bulk.js validate` on the
folder it wrote.

Section 4, Generate from weights…, needs no files: it does what `bulk.js fresh` does with the
weights, seed, output, layers and locks set above, plus its own name, count and spread (default 50%).

## What keeps the files valid

For `.m1p` (checked by the plug-in's own `parse` and `convert` in the validator):

- Only these paths of the chosen synth change: oscillator tune, octave (in the file's own
  form: steps -2..2 or feet 4/8/16/32), wave balance, shape, pulse width, sync; mixer levels and
  filter sends; both filters' cutoff, resonance and Env 2 amount; SVF mode and LFO waves (only
  where the file holds a word, swapped for another spelling of the same family); envelope
  times and sustain; LFO rate (`f`, with `fmul` kept); the four fixed modulation amounts; the
  amounts of mod-matrix slots the importer understands; `a/mono`.
- Every new value stays inside the range the plug-in imports without limiting (pulse width
  0.05..0.95, cutoff note 15.51..135.07, tune -7..7, envelope times 0.001..20 s, LFO rate
  0.01..1000 Hz, amounts -1..1). Numbers keep a `.` if the source had one, have at most 9
  significant digits, and stay whole where every scanned file had a whole number.
- A mapped value that the plug-in would have to limit in the source is moved inside the range
  and reported as a repair, so no output has a "limited" entry.
- A source whose own lines the plug-in cannot read gets no `.m1p` copy (its `.polypreset` is
  still made), because the copy would not load cleanly.
- Levels and route amounts never go to or from 0 (that would add or remove a sound or a
  route). An audible mixer source always keeps at least one filter send. The loudness
  envelope keeps a sustain or a decay of 0.1 s or more.
- Safe mode (default) applies the plug-in randomizer's limits, for example resonance ≤ 85%,
  ladder cutoff ≥ 200 Hz, SVF cutoff by mode, Env 1 attack and hold ≤ 2 s, Env 1 decay ≥ 0.1 s,
  Env 1 release ≤ 4 s, filter Env 2 amount ≥ -5%, routes to cutoff ±60, feedback ±70, delay
  and delay 2 mix ≤ 70%, ring mix ≤ 75%, reverb decay ≤ 8 s, reverb mix ≤ 60%. A limit never moves a
  value that is already past it. Pitch routes are not varied (the plug-in's randomizer leaves
  them alone too).

For `.polypreset` (checked in JavaScript against the parameter table, and by the validator with
the plug-in's own table, `params::limit` and route names):

- All 792 preset parameters, in `parameters.txt` order; choices as their stored names; numbers
  as the plug-in writes them (`%.9g`, `.` decimal). Never the output level, clock, tempo or
  multiband controls.
- Layer 1 on and not muted, no solo, at least one oscillator or the noise audible, a non-silent
  loudness envelope, no route with depth 0 and no route to or from `none`.
- Never varied at random: layer on/mute/solo, key range, oscillator type (a drawn or
  wavetable oscillator needs wave data a made-up preset does not have), pitch-bend range, the reverb engine and its impulse
  (the IR engine plays files from a folder on your own computer, so presets stay on the algorithmic reverb); in
  safe mode also the layer level.

## Tests

```powershell
node --test
```

42 tests in `tests\`: the reader (every value type, `#raw`, CRLF, repeats, bad lines, limits),
the byte-identical round trip, the importer against hand values (M03 of the
plug-in's `docs\M1P_IMPORT_PLAN.md`), the importer port against the plug-in's C++ importer on every
fixture and variation (value by value, route by route), 1,000 random variations through the
JavaScript checks and 1,000 through the C++ validator, determinism, safe limits, `.polypreset`
re-read by `presetcore.js`, weights, names, batches and the command line end to end. The tests that
need the validator are skipped (and say so) until it is built.

The fixtures in `tests\fixtures\synthetic\` are **synthetic**: written from the import plan
and the plug-in's own test files, not exported from hardware. `node tests\fixtures\make_fixtures.js`
rebuilds them.

## Files

| File | What |
| --- | --- |
| `src\params.js` | the 821 parameters, generated from `parameters.txt` by `tools\build_params.py` |
| `src\presetcore.js` | `.polypreset` reading and writing, `limit`, `fromNormalised`, `toNormalised` |
| `src\m1p.js` | `.m1p` reader/writer and the port of the plug-in's importer |
| `src\profile.js` | the batch scanner and profile |
| `src\generate.js` | the variation generator, safe ranges, checks and names |
| `src\run.js` | one run (scan, generate, write, report), shared by the CLI and the page |
| `bulk.js` | the command line |
| `index.html` | the page (weight sliders, import and export of weights.json) |
| `weights.example.json` | an example weights file |
| `validator\` | the C++ validator (`main.cpp`, `CMakeLists.txt`) |
