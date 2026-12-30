'use strict';
// Tiny JSON-on-disk cache so a restart does not have to refetch everything.

const fs = require('fs');
const path = require('path');

const DIR = process.env.GWM_CACHE_DIR || path.join(__dirname, '..', 'cache');

function file(name) {
  return path.join(DIR, name + '.json');
}

function load(name, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file(name), 'utf8'));
  } catch {
    return fallback;
  }
}

function save(name, data) {
  try {
    fs.mkdirSync(DIR, { recursive: true });
    const tmp = file(name) + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(data));
    fs.renameSync(tmp, file(name));
  } catch (e) {
    console.error('cache save failed', name, e.message);
  }
}

module.exports = { load, save, DIR };
