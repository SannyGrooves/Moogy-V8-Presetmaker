# Prompt: Moogy-V8 bulk preset maker (.m1p in, .m1p + .polypreset out)

> Paste everything below the line into a new coding session opened on
> `C:\Users\LLM\Documents\Cline\Projects\VSTProject\moogy-v8`.
> Facts in this prompt were read from the Moogy-V8 1.3 source on 8 December 2026.
> Re-check them against the files named if the plug-in has changed since.

---

## Role and skill

You are building a companion tool for my JUCE synth plug-in **Moogy-V8 1.3**. Load the
`juce-plugin` skill before you start. If it is not installed in this session, read it from
disk: `VSTProject\sound-sample-slicer\.agents\skills\juce-plugin\SKILL.md`, and from its
`references\` folder read `user-presets.md` (versioned format, validate before applying, safe
writes, case-insensitive names) and the "factory preset qualification" part of
`production-plugin-practices.md`. Say in your first reply whether you loaded the skill or read
it from disk.

## Hard rules

1. **Never modify** anything in `moogy-v8\Moogy-V8-1.3\`. Read it only. All new files go in
   `moogy-v8\Moogy-v8-presetmaker\`.
2. **The plug-in's source is the specification.** When this prompt and the source disagree,
   the source wins: stop, tell me, and quote the file and line.
3. Every file the tool writes must load in Moogy-V8 1.3 with **zero** skipped lines, zero
   "limited" values and zero rejected files. Prove it with the validator in step 6.
4. Same seed + same inputs + same settings = byte-identical output.

## What the tool does

1. I **select** existing `.m1p` presets (files or a whole folder, recursive optional).
2. It **scans them in batches** (default 50 files per batch, configurable) and builds a
   statistical profile of which paths and values they use.
3. It **generates N random variations** per selected preset (or per batch), constrained by
   that profile and by the plug-in's real parameter ranges.
4. It **writes valid presets** in bulk, with a report per run.

## What you must know first: .m1p is an import-only format

Read these before writing code:

| File | What it tells you |
| --- | --- |
| `Moogy-V8-1.3\docs\M1P_IMPORT_PLAN.md` | What a .m1p file is, which paths are read, which are guesses |
| `Moogy-V8-1.3\core\src\M1pImport.cpp` | The exact parser and every path-to-parameter rule |
| `Moogy-V8-1.3\core\include\synth\M1pImport.h` | Limits: 2 MB, 20,000 lines, 65,536 chars/line, list depth 4, version 14 |
| `Moogy-V8-1.3\plugin\PresetFiles.h/.cpp` | How the plug-in lists and loads `.polypreset`, `.xml`, `.m1p` |
| `Moogy-V8-1.3\plugin\SessionState.cpp` | How `.polypreset` XML is written and read (`addSoundElements`) |
| `Moogy-V8-1.3\tests\golden\parameters.txt` | All 805 parameters: id, name, mapping, min, max, default, choices, version hint |
| `Moogy-V8-1.3\core\include\synth\Parameters.h` | `isInPreset` (776 preset parameters; output level, clock, tempo and the 26 multiband controls are project-only) |
| `Moogy-V8-1.3\uilogic\src\Randomizer.cpp` | The plug-in's own safe random ranges (`mayChange`, `safeRange`) |

Key facts (verify them):

- `.m1p` is a hardware preset text format. The plug-in **only reads** it, and converts
  **one** of its three synths (`/p/part/t/N/`, N = 1..3; the browser uses N = 1) into
  **layer 1** only. It is never written by the plug-in.
- Only about 60 Moogy-V8 parameters can come from a `.m1p` file (layer 1 oscillators,
  mixer, both filters, three envelopes, four LFO waves and rates, voice mode, and route
  depths). The other ~716 preset parameters (layers 2 and 3, unison, glide, FM, wavetables,
  saturation, effects, arpeggiator, sequencer, tube, reverb, X/Y pad) **cannot be expressed
  in `.m1p`**.
- So "use all parameters of the plug-in" is only possible in the native `.polypreset`
  format. The tool therefore has two outputs:
  - **`.m1p` variations**: the source file with only the mapped paths changed. Loads in the
    plug-in (and keeps every hardware line it does not understand intact).
  - **`.polypreset` variations**: the full 776-parameter sound. Layer 1 is seeded from the
    `.m1p` conversion, everything else is generated from the profile. This is the
    "all parameters" output.
- `OUTPUT_MODE` setting: `m1p`, `polypreset`, or `both` (default `both`).

## .m1p format (from M1pImport.cpp `parse`)

- UTF-8 text. One entry per line: `<path><space><value>`, path starts with `/`. Optional
  trailing ` #raw` marker. LF or CRLF. Empty lines allowed.
- Values: `"quoted text"` (no escapes), `true`/`false`, `null`, number (digits, `+ - . e E`
  only, locale-independent), or a list `[a, b, [c]]` nested at most 4 deep.
- Required: a `/p/version` line (14 expected) and at least one `/p/part/t/N/p/` line.
- Refused: > 2 MB, > 20,000 lines, any NUL byte. Lines over 65,536 chars or unparseable are
  skipped. A repeated path keeps its last value.

### Mapped paths (relative to `/p/part/t/N/`) and the value domain the writer must respect

| Path | Plug-in parameter | Allowed value when writing |
| --- | --- | --- |
| `p/o{1,2,3}/po` | `l1_osc{n}_freq` | number, semitones, **-7..7** |
| `p/o{n}/oct` | `l1_osc{n}_octave` | whole -2..2, **or** one of 4/8/16/32: keep the form the source file uses |
| `p/mix/o{n}/plsbal` | `l1_osc{n}_wave` | 0..1 (> 0.5 = Pulse, else Triangle) |
| `p/o{n}/d` | `l1_osc{n}_shape` | 0..1 |
| `p/p{n}/d` | `l1_osc{n}_width` | 0.05..0.95 (plug-in limits to 5..95%) |
| `p/o2/sync1`, `p/o3/sync1`, `p/o3/sync2` | `l1_osc2_sync`, `l1_osc3_sync` | bool |
| `p/mix/{o1,o2,o3,n}/g` | osc 1-3 level, noise level | 0..1 |
| `p/mix/{o1,o2,o3,n}/fa`, `/fb` | `l1_svf_on`, `l1_ladder_on`, `l1_filter_routing` | bool; never set both false on an audible source (that silences it) |
| `p/fa/p`, `p/fb/p` | SVF / ladder cutoff | note number, Hz = 440·2^((p−69)/12); keep 20..20,000 Hz → p ≈ **15.51..135.07** |
| `p/fa/r`, `p/fb/r` | resonance | 0..1 |
| `p/fa/eg_p`, `p/fb/eg_p` | Env 2 amount | -1..1 |
| `p/fa/1` | `l1_svf_mode` | only if the source holds a word (lp/hp/bp/notch...); never replace a number code |
| `p/e{1,2,3}/{delay,a,h,d,r}` | env times (e2→Env 1, e1→Env 2, e3→Env 3) | seconds; a, d, r **0.001..20**; delay, h **0..20** |
| `p/e{n}/s` | env sustain | 0..1 |
| `p/l{1..4}/w` | LFO wave | only if the source holds a word; never replace a number code |
| `p/l{n}/f` × `p/l{n}/fmul` | LFO rate | product **> 0** and within 0.01..1000 Hz |
| `p/m/l1_p`, `p/m/e3_p`, `p/m/l3_od`, `p/m/l3_pd` | fixed routes, 3 slots each | -1..1 |
| `…matrix_expression_slots` | routes | groups of 7: `[source, amount, controller, ctrl amount, transform, transform amount, dest]`. Change **only** `amount` (index 1) of slots the importer understands (source 6/18/19, controller 48/6, transform 43, dest 61/74), within -1..1, never to 0 |
| `a/mono` | `l1_voice_mode` | bool |

Everything else in the file (other synths, `seq/`, `arp/`, `fx/`, unknown paths) is copied
**byte for byte**. Do not reorder lines, change line endings, drop `#raw`, or reformat
numbers you did not change. A changed number is written with `.` decimal, no thousands
separator, at most 9 significant digits, and stays an integer if every scanned file had an
integer there.

## .polypreset format (from PresetFiles.cpp `toXmlText` and SessionState.cpp)

```xml
<?xml version="1.0" encoding="UTF-8"?>

<PolySynthPreset format="4" engine="1">
  <Parameters>
    <P id="l1_osc1_wave" value="pulse"/>      <!-- choices: the STORED name -->
    <P id="l1_osc1_freq" value="5.74845839"/> <!-- numbers: %.9g, '.' decimal -->
    ...
  </Parameters>
  <Routes>
    <Route layer="1" slot="1" source="lfo1" dest="osc1pitch" via="none"/>
  </Routes>
</PolySynthPreset>
```

- Write all 776 `isInPreset` parameters, in `parameters.txt` order. Never write
  `global_output_level`, `global_clock_source`, `global_tempo` or any `global_mb_*`.
- Choice and switch values are written as the stored name (`off`/`on`, `lowpass`, `8bar`,
  `32` for 32' ...), never as an index.
- Routes: only used slots; layer 1..3, slot 1..64; source, dest and via names from
  `synth/Session.h` (`modSourceNames`, `modDestNames`). A route's depth is the parameter
  `l{L}_route{SS}_depth`. A used route with depth 0 is pointless: give it a depth.
- Waves and Snapshots are optional; omit them unless a source preset has them.
- File name: valid on Windows and macOS, ≤ 64 chars, unique ignoring case, extension
  `.polypreset`. Write via temp file + verify + rename (see the skill's `user-presets.md`).
- The plug-in lists at most 2,000 presets per folder (`ui::maxPresetsListed`): split large
  runs into sub-folders of ≤ 2,000.

**Reuse before you write:** `C:\…\VSTProject` project files already contain
`moogy-presetmaker\params.js` (all 805 parameters generated from `parameters.txt` by
`tools\build_params.py`) and `presetcore.js` (reads/writes `.polypreset` exactly like the
plug-in). Copy them into `Moogy-v8-presetmaker\` if they are there; otherwise regenerate the
parameter table from `parameters.txt` with a script. Never hand-type the 805 parameters.

## Build steps

Stack: a Node.js CLI plus a single offline `index.html` (Chrome/Edge, File System Access
API) sharing one JS core. No network, no install beyond Node. Keep the core free of DOM and
file APIs so both front ends and the tests use it.

1. **Parameter table.** Load all 805 entries: id, name, mapping (`linear|log|cubic|steps`),
   min, max, default, stored choices, version hint, layer, `isInPreset`. Port
   `params::limit`, `fromNormalised`, `toNormalised` exactly (log, cubic, steps).
2. **.m1p reader/writer.** Port `parse` from `M1pImport.cpp` exactly, but keep each line's
   raw text, line ending and position, so unchanged lines are written back untouched.
   Round-trip test: read + write with no changes = identical bytes.
3. **Importer port.** Port `convert` (all of oscillators, mixerAndRouting, filters,
   envelopes, lfos, fixedModulation, matrix, voice) so the tool knows what the plug-in will
   do with a file. Test it against hand calculations from `M1P_IMPORT_PLAN.md` section 5
   (e.g. cutoff 135.076 → 19,999.7 Hz ± 0.1).
4. **Batch scanner.** Streams selected files in batches (default 50). Per file: parse,
   refuse/skip with a reason, record per-path type and value. Per batch and in total, per
   path: presence %, type, min, max, mean, std-dev, integer-only flag, value histogram
   (bools, words, choices), and for list values the slot codes found. Also store each file's
   converted Moogy-V8 parameters, so the profile exists in **plug-in units** too (Hz,
   seconds, %). Show progress; can be cancelled; one bad file never stops a batch.
   Output: `profile.json` and a readable `profile.md`.
5. **Variation generator.** Settings: count per source, seed, `amount` (0.1–50 % of each
   parameter's travel, default 10 %, same meaning as the plug-in's randomizer),
   `mode` = `mutate` (move each value around its own source) | `blend` (interpolate between
   two sources from the selection, then mutate) | `profile` (sample fresh values from the
   batch distribution), and per-group locks (oscillators, mixer, filters, envelopes, LFOs,
   routes, voice, layers 2/3, effects, arp, sequencer, tube, reverb, pad).
   - Move continuous values in **normalised** space (`toNormalised` → move → `fromNormalised`
     → `limit`), so log and cubic controls move musically.
   - Stepped/choice values change with probability `amount`, picking from values seen in
     the profile (fallback: any legal step).
   - Apply the plug-in's `safeRange` limits from `Randomizer.cpp` (e.g. resonance ≤ 85,
     feedback ±70, delay mix ≤ 70, reverb mix ≤ 60, reverb decay ≤ 8 s, amp attack ≤ 2 s,
     ladder cutoff ≥ 200 Hz) unless I turn "wild" on.
   - Sanity rules: at least one oscillator or noise audible; at least one filter path
     carries the audible sources; amp envelope sustain or decay non-silent; layer 1 on and
     not muted; no route whose source or dest is `none`.
   - For `.m1p` output, change only the mapped paths in the table above, in the source
     file's own units and forms. For `.polypreset`, generate every preset parameter.
   - Each output carries its lineage: source file(s), seed, mode, amount (in the report;
     in `.polypreset` add nothing the plug-in does not read).
   - **Oscillator pitch is never random.** Pitch is handled only by the "Osc tune" rule in
     the next section. Never move `l?_osc?_freq`, `l?_osc?_octave`, `p/o?/po` or
     `p/o?/oct` with the normal amount or weights.

### Osc tune slider (musical tuning, replaces random pitch)

Problem to fix: random pitch makes presets out of tune and unmusical. Every oscillator's
pitch must land on a fixed set of musical intervals, picked with a weight slider.

**Pitch offset** of an oscillator = (octave steps from 8') × 12 + frequency, in whole
semitones. Octave choices `32' 16' 8' 4' 2'` (index 0..4) are -2..+2 steps (index − 2).
Frequency is always a **whole number** (never a fraction of a semitone).

**Two interval tiers:**

| Tier | Offsets (semitones) | Stored as octave step + frequency |
| --- | --- | --- |
| Base (0 %) | 0, -12, +12, -24, +24 | 0+0, -1+0, +1+0, -2+0, +2+0 |
| Extra (5 %) | +6, -6, -16, +16, +28, -28 | 0+6, 0-6, -1-4, +1+4, +2+4, -2-4 |

All fit the plug-in: frequency stays inside -7..+7, octave inside -2..+2.

**Slider "Osc tune" (0–100 %, default 0 %):** the chance per oscillator that its
offset is drawn from the Extra tier instead of the Base tier.
- 0 % = octaves and unison only (0, ±12, ±24). Nothing else can ever appear.
- 5 % = on average 1 in 20 oscillators gets +6, -6, ±16 or ±28; the rest stay on octaves.
- Higher values = more Extra intervals.
- Inside each tier, each offset has its own weight (default: Base 0 = 4, ±12 = 2 each,
  ±24 = 1 each; Extra all 1). Show the weights as small sliders under the main slider
  (index.html), accept `--tune-spread 0.05` and `--tune-weights` on the CLI, and a
  `"tuning"` key in the weights JSON files (`{ "spread": 0.05, "base": {"0":4,"12":2,...},
  "extra": {"6":1,...} }`; a missing key uses the defaults).

**Rules:**
- Applies to all three oscillators of every layer written (`.polypreset` layers 1-3; `.m1p`
  synth N).
- In `mutate` and `blend` modes an oscillator keeps its source offset if that offset is in
  an allowed tier, unless it is chosen to change (probability = amount). An off-grid source
  offset is always snapped: rounded to the nearest allowed offset.
- `.m1p` output: write `po` as the whole-number frequency, `oct` in the form the source file
  uses (whole steps -2..2, or feet: 8 = 0, 4 = +1, 2 = +2, 16 = -1, 32 = -2).
- Unison detune `l?_detune` is cents, not tuning: keep it at its source value, or at most 25
  unless "wild" is on.
- Pitch modulation: routes into `osc?pitch` from Env 3, Key or any static source are left
  unchanged; LFO → pitch depth is limited to ±5 % unless "wild" is on. In `.m1p`, keep
  `p/m/e3_p` and `p/m/l1_p` at their source values.
- The report lists each oscillator's offset per output (e.g. `L1: 0 / +12 / -24`).
6. **Validator (required).** A small C++ console program in
   `Moogy-v8-presetmaker\validator\` with its own `CMakeLists.txt` that compiles the
   plug-in's `core` sources **read-only from `..\Moogy-V8-1.3\core`** (no copies, no edits)
   and calls `synth::m1p::parse` + `convert` on every generated `.m1p` (synth 1, 2 and 3).
   Pass: parse returns "", `skipped == 0`, `convert` returns "", and the report has **no
   `limited` entries** and no more `notImported` entries than the source file had. For
   `.polypreset`, validate in JS against the parameter table (every id known, every value
   inside range after `limit`, every choice a stored name, routes legal); if building
   against JUCE is practical, also call `presets::read` and require `repaired == 0`.
   Build with the existing toolchain (see `Moogy-V8-1.3\Build-Juce.ps1`,
   `docs\BUILD_AND_TEST.md`) into a build folder inside `Moogy-v8-presetmaker\`.
7. **Front ends.**
   - CLI: `node bulk.js scan <files|folder> [--batch 50]`,
     `node bulk.js make <files|folder> --count 20 --seed 1 --amount 0.1 --mode mutate --out <dir> --format both --synth 1`.
   - `index.html`: pick files/folder → scan with progress per batch → profile view
     (per path: presence, range, histogram) → generation settings with locks → preview the
     first few variations as a diff against the source → write to a chosen folder.
8. **Output layout.** `<out>\<run-id>\m1p\`, `<out>\<run-id>\polypreset\` (sub-folders of
   ≤ 2,000), `<out>\<run-id>\report.md` + `report.json`: inputs, refused files and why,
   profile summary, settings, seed, per output the changed parameters, validator result.
   Names: `<source name> v001.m1p` etc.
9. **Tests** (in `Moogy-v8-presetmaker\tests\`, run with `node --test`): parser cases
   (every value type, `#raw`, CRLF, repeats, bad lines, limits); byte-identical round trip;
   importer port vs. hand values; every generated file passes the validator; determinism
   (two runs, same seed → identical bytes); 1,000 random variations with zero failures;
   `.polypreset` writer output re-read by `presetcore.js` matches the values written;
   tuning: at 0 % every oscillator offset in 10,000 outputs is in {0, ±12, ±24}; at 5 %
   every offset is in the two tiers and the Extra share is 5 % ± 1 %; every frequency is a
   whole number.
   I have no `.m1p` files in the workspace: build fixtures from `M1P_IMPORT_PLAN.md`, label
   them as synthetic, and say clearly which checks still need a real exported file.

## If the tool already exists

`Moogy-v8-presetmaker\` may already contain this tool (`generate.js`, `bulk.js`,
`index.html`, `weights\*.json`). Then do not rebuild it: apply the "Osc tune" section as
a change. Remove the pitch entries from `DEFAULT_WEIGHTS` in `generate.js`
(`l?_osc?_freq`, `l?_osc?_octave`, `p/o?/po`, `p/o?/oct`) and ignore them in the weights
files (warn once). Keep every existing test green and add the tuning tests.

## Deliver

- The tool, tests and validator in `moogy-v8\Moogy-v8-presetmaker\`, and a `README.md`
  with the exact commands.
- A short report: what passes, what was not tested, and every place where you guessed.
- Ask me before: changing the plug-in, writing outside `Moogy-v8-presetmaker\`, or
  deleting anything.
