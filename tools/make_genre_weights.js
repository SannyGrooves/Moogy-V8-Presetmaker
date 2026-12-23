// Writes weights/<genre>.json: one starting set of weights per genre. Each file is complete
// ("defaults": false): the built-in defaults with the genre's rules on top.
// The choices are a sound designer's judgement for each style, not measured by ear.
//   node tools/make_genre_weights.js
'use strict';
const fs = require('fs');
const path = require('path');
const G = require('../src/generate.js');

const GENRES = {
  'Drum & Bass': {
    description: 'Liquid to rolling D&B: moving filters and LFOs for reese and pad motion, wide unison, steady tuning.',
    groups: { filters: 1.8, lfos: 1.3, effects: 1.2, reverb: 1.0, routes: 1.0, pad: 1.2 },
    params: { 'l?_*_cutoff': 1.8, 'l?_*_res': 1.2, 'l?_detune': 1.5, 'l?_unison': 0.5, 'l?_sat_*': 1.3, 'l?_osc?_freq': 0.2 },
  },
  'Electro Swing': {
    description: 'Vintage and playful: plucky envelopes, chorus and tube warmth, little filter or pitch drift.',
    groups: { oscillators: 0.6, filters: 1.0, envelopes: 1.3, lfos: 0.6, effects: 0.8, reverb: 1.0, tube: 1.5, voice: 0.3 },
    params: { 'l?_*_cutoff': 1.0, 'l?_*_res': 0.6, 'l?_chorus_*': 1.3, 'l?_sat_*': 0.8, 'l?_osc?_freq': 0.15, 'l?_env?_decay': 1.4 },
  },
  'Hard Dance': {
    description: 'Raw festival leads: saturation, tube and detune move a lot, short reverb, tight envelopes.',
    groups: { filters: 1.5, envelopes: 0.8, lfos: 0.8, mixer: 0.8, effects: 1.2, reverb: 0.6, tube: 1.3 },
    params: { 'l?_*_cutoff': 1.5, 'l?_*_res': 1.2, 'l?_sat_*': 1.6, 'l?_detune': 1.6, 'l?_unison': 0.6, 'l?_env?_release': 0.8 },
  },
  'Hardcore': {
    description: 'Brutal and distorted: saturation, tube and ring modulation lead, reverb and delay stay small.',
    groups: { oscillators: 1.2, filters: 1.3, envelopes: 0.8, lfos: 0.7, effects: 1.2, reverb: 0.4, tube: 1.8 },
    params: { 'l?_*_cutoff': 1.3, 'l?_*_res': 1.2, 'l?_sat_*': 2.0, 'l?_ring_*': 1.3, 'l?_delay_mix': 0.6, 'l?_detune': 1.5 },
  },
  'Hip Hop': {
    description: 'Dusty lo-fi: the effect low-pass, tube and saturation vary; tuning, unison and ring mod barely.',
    groups: { filters: 0.8, envelopes: 1.0, lfos: 0.6, effects: 0.8, reverb: 0.8, tube: 1.5, voice: 0.3 },
    params: { 'l?_*_cutoff': 0.8, 'l?_*_res': 0.6, 'l?_fxlp_cutoff': 1.5, 'l?_sat_*': 1.2, 'l?_chorus_*': 1.2, 'l?_ring_*': 0.3,
              'l?_osc?_freq': 0.15, 'l?_unison': 0.2, 'l?_detune': 0.8 },
  },
  'Jersey Club': {
    description: 'Bouncy and punchy: decay and the pattern filter move, small reverb, some pitch bounce.',
    groups: { filters: 1.2, envelopes: 1.5, lfos: 0.7, effects: 0.8, reverb: 0.5, voice: 0.4 },
    params: { 'l?_*_cutoff': 1.2, 'l?_*_res': 1.0, 'l?_env?_decay': 1.6, 'l?_env?_attack': 0.8, 'l?_pattern_*': 1.3, 'l?_osc?_freq': 0.4 },
  },
  'Melodic Techno': {
    description: 'Cosmic and evolving: filters, LFOs, routes, wavetable position, delay and reverb all move.',
    groups: { filters: 1.8, envelopes: 1.3, lfos: 1.5, routes: 1.2, effects: 1.1, reverb: 1.3, pad: 1.4 },
    params: { 'l?_*_cutoff': 1.8, 'l?_*_res': 1.3, 'l?_osc?_position': 1.5, 'l?_delay_*': 1.4, 'l?_phaser_*': 1.2,
              'l?_sat_*': 0.8, 'l?_osc?_freq': 0.2 },
  },
  'Old-School Rave & Jungle': {
    description: 'Euphoric hoovers and stabs: resonant filters, detune, ring mod and phaser, some pitch movement.',
    groups: { filters: 1.6, envelopes: 1.0, lfos: 1.2, effects: 1.0, reverb: 0.8, voice: 0.6 },
    params: { 'l?_*_cutoff': 1.6, 'l?_*_res': 1.4, 'l?_detune': 1.4, 'l?_ring_*': 1.3, 'l?_phaser_*': 1.3, 'l?_osc?_freq': 0.4 },
  },
  'Psychedelic Rock': {
    description: 'Groovy 60s colour: phaser, flanger/chorus, delay, tube and LFOs lead the variation.',
    groups: { filters: 1.2, envelopes: 0.9, lfos: 1.4, effects: 1.3, reverb: 1.2, tube: 1.6 },
    params: { 'l?_*_cutoff': 1.2, 'l?_*_res': 1.0, 'l?_phaser_*': 1.8, 'l?_chorus_*': 1.6, 'l?_delay_*': 1.5, 'l?_sat_*': 1.4,
              'l?_ring_*': 1.2, 'l?_osc?_freq': 0.25 },
  },
  'Tech House': {
    description: 'Groovy plucks and stabs: filter and decay move most, pattern filter and delay add groove, dry reverb.',
    groups: { filters: 1.6, envelopes: 1.3, lfos: 0.9, effects: 1.0, reverb: 0.7 },
    params: { 'l?_*_cutoff': 1.6, 'l?_*_res': 1.2, 'l?_env?_decay': 1.5, 'l?_pattern_*': 1.3, 'l?_delay_*': 1.2, 'l?_sat_*': 1.1,
              'l?_osc?_freq': 0.2, 'l?_unison': 0.3 },
  },
};

const out = path.join(__dirname, '..', 'weights');
fs.mkdirSync(out, { recursive: true });
const fileName = g => g.toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') + '.json';
for (const [genre, rules] of Object.entries(GENRES)) {
  const w = G.normaliseWeights({ groups: rules.groups, params: rules.params, paths: rules.paths || {} });
  const file = { name: genre, description: rules.description, defaults: false, groups: w.groups, params: w.params, paths: w.paths };
  fs.writeFileSync(path.join(out, fileName(genre)), JSON.stringify(file, null, 2) + '\n');
  console.log(fileName(genre));
}
module.exports = { GENRES, fileName };
