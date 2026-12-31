// Build a portable, offline review sheet from the same dictionaries the app loads.
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const fromRoot = path => new URL('../' + path, import.meta.url);
const languages = ['en', 'ar', 'bn', 'es', 'fr', 'ha', 'hi', 'pt', 'sw', 'vi'];
const digest = text => createHash('sha256').update(text).digest('hex');
const tokens = text => (text.match(/\{[^{}]*\}/g) ?? []).sort().join(' ');

function flatten(entries, prefix = '', result = {}) {
  for (const [part, value] of Object.entries(entries)) {
    if (!prefix && part === '_meta') continue;
    const key = prefix + part;
    if (typeof value === 'string' && value.trim()) result[key] = value;
    else if (value && typeof value === 'object' && !Array.isArray(value)) flatten(value, key + '.', result);
    else throw new Error('Empty or invalid translation at ' + key);
  }
  return result;
}

const dictionaries = {};
for (const language of languages) {
  const raw = readFileSync(fromRoot('apps/desktop/src/lib/i18n/' + language + '.json'), 'utf8');
  const source = JSON.parse(raw);
  if (source._meta.code !== language) throw new Error('Unexpected dictionary for ' + language);
  const values = flatten(source);
  dictionaries[language] = { ...source._meta, hash: digest(raw), values };
  const base = dictionaries.en.values;
  for (const key of new Set([...Object.keys(values), ...Object.keys(base)])) {
    if (!Object.hasOwn(base, key) || !Object.hasOwn(values, key) || tokens(base[key]) !== tokens(values[key])) {
      throw new Error('Check key or placeholders at ' + language + ' / ' + key);
    }
  }
}

const template = readFileSync(fromRoot('scripts/locale-review.html'), 'utf8');
const payload = JSON.stringify(dictionaries).replaceAll('<', '\\u003c');
const output = fromRoot('dist/locale-review.html');
mkdirSync(new URL('.', output), { recursive: true });
writeFileSync(output, template.replace('<!--DICTIONARIES-->', () => payload));
console.log(languages.length, 'languages ×', Object.keys(dictionaries.en.values).length,
  'strings with matching placeholders. Review file at', fileURLToPath(output));
