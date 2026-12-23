# Moogy-V8 preset maker for Moogy-v8 
https://github.com/SannyGrooves/Moogy-V8/tree/main

A bulk preset maker for the Moogy-V8 synthesizer plug-in. Give it `.m1p` presets, or only a set of
weights, and it writes as many new variations as you ask for, as `.m1p` and `.polypreset` files.

- **Repeatable.** The same seed, inputs and settings give byte-identical files.
- **Careful with your files.** An `.m1p` variation is a copy of its source in which only the values
  the plug-in imports have changed. Sources are never modified.
- **Musical by default.** Oscillator tuning stays on octaves, and the plug-in randomizer's safe
  limits apply unless you turn them off.
- **Two ways to use it.** A command line tool, and a page that runs offline in Chrome or Edge.
- **No packages to install.** Plain Node.js.

![The page, showing a preview of one variation as a diff against its source](docs/images/page.png)

## Quick start

You need [Node.js](https://nodejs.org) 18 or newer.

```powershell
git clone https://github.com/SannyGrooves/Moogy-V8-Presetmaker.git
cd Moogy-V8-Presetmaker
```

Make 20 variations of every preset in a folder:

```powershell
node bulk.js make "D:\Presets\m1p" --recursive --count 20 --seed 1 --amount 0.1 --out out
```

Make 50 presets from a genre's weights, without any source files:

```powershell
node bulk.js fresh --weights weights\tech-house.json --count 50 --seed 1 --out out
```

No presets at hand? Try it on the synthetic ones that come with the tests:

```powershell
node bulk.js make tests\fixtures\synthetic --count 2 --out out
```

### What you get

Each run gets its own folder:

```text
out\fresh-s1-mutate-832bff09\
  m1p\         Tech House v001.m1p, ...
  polypreset\  Tech House v001.polypreset, ...
  report.md    settings, checks and every change, for reading
  report.json  the same for scripts
```

To use the presets, copy them into the plug-in's preset folder. On Windows that is
`%APPDATA%\<manufacturer>\PolySynth\Presets`, where `<manufacturer>` is the company name the plug-in
was built with.

### The page

Open `index.html` in Chrome or Edge. Pick files or a folder, scan them, set the weights, preview the
changes and write the result to a folder.

## Commands

| Command | What it does |
| --- | --- |
| `node bulk.js scan <files or folders>` | Profiles which settings and values the presets use |
| `node bulk.js make <files or folders>` | Writes variations of existing presets |
| `node bulk.js fresh --weights <file>` | Writes presets from weights alone |
| `node bulk.js weights` | Prints or saves the weights a run would use |
| `node bulk.js validate <run folder>` | Checks a run with the C++ validator |

The options you will use most, for `make`:

| Option | Meaning | Default |
| --- | --- | --- |
| `--count N` | Variations per source preset | 20 |
| `--seed S` | Any text; repeat it to get the same files again | 1 |
| `--amount A` | How far values may move, `0.1` or `10%` | 0.1 |
| `--mode M` | `mutate`, `blend` or `profile` | mutate |
| `--format F` | `m1p`, `polypreset` or `both` | both |
| `--weights F` | A weights file | built-in |
| `--locks a,b` | Groups to leave alone, or `none` | `arp,sequencer` |

All options, the weights format, the tuning rules and the validity rules are in
[docs/REFERENCE.md](docs/REFERENCE.md).

## Weights

A weight says how much a setting may vary: `0` never changes it, `1` uses the amount as set, `2`
moves it twice as far. `weights/` has ready-made files:

- **Genres:** Drum & Bass, Electro Swing, Hard Dance, Hardcore, Hip Hop, Jersey Club, Melodic Techno,
  Old-School Rave & Jungle, Psychedelic Rock, Tech House
- **House styles:** Deep House, Acid House, Electro House, Chicago House
- **Sound roles:** Pads, Basslines, Arpeggios and Riffs, Leads, Chords and Stabs
- **Based on existing presets:** LN Poly One, Russian Tube
- **`EDM-weights.json`:** the house styles and sound roles in one file; choose one with
  `--set "Acid House"`

To write your own, start from `weights.example.json`.

## Compatibility

The parameter table (`src/params.js`) has 805 parameters, taken from Moogy-V8 1.3 on 8 December
2026. The plug-in has gained parameters since: its source now lists 821. Until the table is
updated, a C++ validator built from the current source rejects the `.polypreset` files. With that
validator present:

- `make` and `fresh` still write the files, but report them as failed and end with exit code 1. Add
  `--no-validator` to run only the built-in checks.
- 4 of the 41 tests fail. See [Tests](#tests).

## Build the validator (optional)

The validator checks generated files with the plug-in's own code. It needs CMake 3.22 or newer, Visual
Studio 2022 with C++, and the Moogy-V8 1.3 source, which is not part of this repository. Put that
source next to this folder as `Moogy-V8-1.3`, then run:

```powershell
.\build_validator.ps1
```

If the source is somewhere else, set its path yourself:

```powershell
cmake -S validator -B build\validator -DMOOGY_PLUGIN_DIR="D:\path\to\Moogy-V8-1.3"
cmake --build build\validator --config Release
```

## Tests

```powershell
npm test
```

There are 41 tests. Without the validator, the tests that depend on it are skipped or run with the
JavaScript checks only, and the rest pass. With a validator built from the current plug-in source, 4
tests fail because of the parameter difference described under [Compatibility](#compatibility).

The presets in `tests/fixtures/` are synthetic, not exported from hardware. No real hardware export
has been tested yet.

## Layout

| Path | Contents |
| --- | --- |
| `bulk.js` | The command line tool |
| `index.html` | The page |
| `src/` | The shared code: parameter table, preset readers and writers, profiler, generator |
| `weights/` | Ready-made weights files |
| `tools/` | Scripts that rebuild the weights files and the parameter table |
| `validator/`, `build_validator.ps1` | The C++ validator and its build script |
| `tests/` | Tests and synthetic fixtures |
| `docs/` | [Reference](docs/REFERENCE.md), [build report](docs/REPORT.md) and the [original specification](docs/BULK_PRESET_MAKER_PROMPT.md) |

## License

No license has been granted. All rights reserved.
