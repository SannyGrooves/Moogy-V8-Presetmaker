'use strict';
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const fixtures = path.join(__dirname, 'fixtures');

// The synthetic fixtures are made on demand, so the tests never depend on stale files.
function ensureFixtures() {
  if (!fs.existsSync(path.join(fixtures, 'synthetic', 'Synthetic 01.m1p')))
    require('child_process').execFileSync(process.execPath, [path.join(fixtures, 'make_fixtures.js')]);
}

function syntheticEntries() {
  ensureFixtures();
  const bulk = require(path.join(root, 'bulk.js'));
  return bulk.collect([path.join(fixtures, 'synthetic')], true);
}

// An in-memory run folder.
function memoryIo() {
  const files = new Map();
  return {
    files,
    read: async e => new Uint8Array(fs.readFileSync(e.file)),
    write: async (rel, bytes) => { files.set(rel, Buffer.from(bytes)); },
  };
}

function validatorPath() {
  const bulk = require(path.join(root, 'bulk.js'));
  return bulk.findValidator();
}

module.exports = { root, fixtures, ensureFixtures, syntheticEntries, memoryIo, validatorPath };
