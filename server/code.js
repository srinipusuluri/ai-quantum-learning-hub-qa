'use strict';
/*
 * Code samples for practice mode.
 * content/code/<bank file>.json: { lang, samples: { "<exact question text>": { lang, code } } }
 * Keyed by question text so samples stay attached when a bank is reordered.
 */
const fs = require('fs');
const path = require('path');

const DIR = path.join(__dirname, '..', 'content', 'code');
const CACHE = new Map();
function samplesFor(filePath) {
  if (!filePath) return null;
  const name = path.basename(filePath).replace(/\.txt$/i, '.json');
  if (CACHE.has(name)) return CACHE.get(name);
  let s = null;
  try { s = JSON.parse(fs.readFileSync(path.join(DIR, name), 'utf8')).samples || null; } catch (e) { s = null; }
  CACHE.set(name, s);
  return s;
}
function attach(item, samples) {
  const c = samples && samples[item.q];
  if (c && c.code) { item.code = c.code; item.code_lang = c.lang || ''; }
  return item;
}
const hasCode = filePath => { const s = samplesFor(filePath); return !!(s && Object.keys(s).length); };
module.exports = { samplesFor, attach, hasCode };
