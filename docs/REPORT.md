# Report: Moogy-V8 bulk preset maker (8 December 2026)

Built from `BULK_PRESET_MAKER_PROMPT.md`, checked against the Moogy-V8 1.3 source. The
`juce-plugin` skill was not installed in this session; it was read from disk
(`sound-sample-slicer\.agents\skills\juce-plugin\SKILL.md`, `references\user-presets.md`, and the
factory preset qualification part of `references\production-plugin-practices.md`).

Nothing in `Moogy-V8-1.3\` was changed. Everything new is in `Moogy-v8-presetmaker\`.

## What passes

- **32 of 32 tests** (`node --test`), run in a Linux container and in the Linux VM of your
  computer, Node 22, with the validator built.
- **The importer port matches the plug-in.** For all 13 synthetic fixtures and 18 strong
  variations of them, for synth 1, 2 and 3, the JavaScript port and the plug-in's own
  `synth::m1p::parse` + `convert` give the same line, skip, raw and repeat counts, the same 805
  values (within 1e-6), the same routes in the same slots and the same report entries in the
  same order.
- **C++ validator on generated files:** 1,000 random variations (all modes, amounts 1% to 50%,
  synth 1 to 3, safe and wild, 1 to 3 layers): every `.m1p` parses with 0 skipped lines, every
  synth converts, 0 "limited" entries in the chosen synth, and no synth has more "not imported"
  entries than its source; every `.polypreset` has all 776 preset parameters, every value
  legal by the plug-in's table and `params::limit`, every route legal with a depth. 0 failures.
- **Determinism:** two runs with the same seed give byte-identical files; the input order does
  not matter.
- **Round trip:** read and write with no changes gives identical bytes (CRLF, `#raw`, no final
  newline, repeated paths, UTF-8 text).
- **The validator's CMake build** (`validator\CMakeLists.txt`, which pulls in
  `..\..\Moogy-V8-1.3\core` as it is) was built and run with GCC on Linux, without warnings.
- **The page** was loaded in Chrome (headless): scan with progress, profile, preview with diff
  and checks, and writing a run (to the browser's private file system standing in for a
  picked folder) all worked, with no script errors.

## Not tested

- **No real `.m1p` file.** Every fixture is synthetic, made from `docs\M1P_IMPORT_PLAN.md` and
  the shapes in `tests\M1pTests.cpp`. The checks that still need a real exported file: that the
  scanner reads it with 0 skipped lines, that the profile is sensible, and above all that a
  changed `.m1p` still loads on the hardware (the plug-in's reader accepting it says nothing
  about the hardware's).
- **Windows build of the validator** (MSVC through `build_validator.ps1`): not built here. The
  same CMake files built cleanly with GCC.
- **Loading in the plug-in itself.** `presets::read` needs JUCE, so it was not called. The
  validator checks `.polypreset` files with the plug-in's parameter table, `params::limit`, the
  stored choice names and the route names, using the plug-in's number reader; the XML itself
  is read by the validator's own small reader of the layout this tool writes, not by JUCE.
- **Listening.** No variation has been auditioned (the skill's factory preset qualification
  asks for a render and an audition before a bank counts as approved).
- **The page in Edge, and writing to a real folder picked in the dialog** (the dialog cannot be
  driven headless).

## Where I guessed or chose

- **What "the profile" means for `.polypreset` beyond layer 1.** A `.m1p` file only describes
  about 60 parameters, so the profile has nothing to say about the other 716. They start at
  Init (as the plug-in's importer does) and are varied around it by the same amount, with the
  plug-in's safe limits. Switches and choices change with probability `amount`.
- **Default locks:** the arpeggiator and the sequencer are locked by default, because turning
  them on changes how notes play rather than the sound. `--locks none` unlocks them.
- **Never varied:** layer on/mute/solo, key range, oscillator type (a drawn or wavetable
  oscillator without wave data plays a sine) and pitch-bend range; in safe mode also the layer
  level. Layers 2 and 3 stay off unless `--layers 2` or `3`, which copies layer 1 into them.
- **Pitch routes** (`m/l1_p`, `m/e3_p`) are not varied in safe mode, following the plug-in's
  randomizer, which never turns routes to pitch, level or pan.
- **Mixer levels are varied** (the plug-in's randomizer does not turn them), but never to or
  from 0, so no source appears or disappears.
- **Envelope delay** follows the plug-in's hold limits in safe mode (≤ 2 s on Env 1, ≤ 4 s
  otherwise). That limit is mine; the plug-in's randomizer never turns the delay.
- **Repairs:** a mapped source value that the plug-in would limit (for example a pulse width of
  0.01) is moved inside the range in every variation and listed as a repair, so that no output
  has a "limited" entry. The alternative was to refuse such a source.
- **Sources with lines the plug-in cannot read** get no `.m1p` output, only `.polypreset`,
  because the prompt requires zero skipped lines.
- **Words:** SVF mode and LFO waves are only swapped when the file holds a word, for another
  spelling of the same family (`lp` → `hp`, `triangle` → `square`), keeping capitals.
- **Number form:** a changed number keeps a `.` if the original had one (`81.0` can become `81.5` or `80.0`,
  never `80`), which the prompt does not ask for; it seemed the safest for the hardware.
- **Blend** picks the partner from the selection with the seed and interpolates in the
  plug-in's normalised space; switches and words take the partner's value half the time.
- **Profile mode** draws numbers from the scanned distribution (20 quantiles per path; LFO
  rates in Hz, because `f` depends on `fmul`), bools by their share, words by their counts.
  Mod-matrix amounts have no per-slot profile and are mutated instead.
- **`.polypreset` layout:** LF line ends and one attribute list per line. The plug-in's JUCE
  writer may use CRLF and wrap long attribute lists; its reader accepts both, so this does not
  change what loads.
- **`presetcore.js`:** I changed one thing in the copy: stepped values now round halves away
  from zero like `std::round` (`Math.round` rounds -2.5 to -2), and `limit` first rounds the
  input to a float as the plug-in's `limit (const Info&, float)` does.

## Prompt versus source

I found no disagreement that changes the tool. Two small notes: 20 Hz is cutoff note 15.487,
so the prompt's 15.51 lower bound is a little inside the real limit (kept, it is safe); and the
prompt's safe-limit list is a subset of `safeRange`, all of which was ported.

## Update 9 December 2026: parameter weights

A weight per group, per plug-in parameter and per `.m1p` path scales the amount: how far a value
moves and how likely a switch, choice or word changes (README, "Weights"). `--weights <file>`
on the command line, a JSON box in the page, and the weights used are listed in `report.md`.
Two new tests: rule precedence and errors, and that weight 0 never changes a value while a
higher weight moves it further (weight 3 against 0.2 on the filters). All 32 tests pass, and the
C++ validator still finds 0 failures in 1,000 variations. **Guess:** the default weights are my
judgement of what varies musically (filters and envelopes more; tuning, voice and routing less),
not measured; `--weights none` gives the earlier behaviour's flat weighting.

## Update 23 December 2026: 821 parameters

The table now matches the current Moogy-V8 1.3 source: 821 parameters, 792 of them stored in
presets. The pattern filter and tracking oscillator are gone (30 parameters), as in the plug-in.
New are Delay 2, low and high cuts on both delays and the reverb, and the reverb engine and
impulse choice (46 parameters). The counts earlier in this report describe the first version.

- Delay 2 follows the plug-in randomizer's limits (feedback and mix at most 70%).
- The IR reverb is never chosen: its impulses come from a folder on the user's own computer.
- The weights files were rebuilt. A rule such as `l?_delay_*` covers only the first delay;
  `l?_delay*_*` covers both. Rules for the removed effects are accepted and do nothing.
- 42 of 42 tests pass on Windows with the validator built by MSVC, including the 1,000 random
  variations and the comparison with the plug-in's own importer.
