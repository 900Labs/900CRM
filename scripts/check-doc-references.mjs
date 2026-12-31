import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const docs = ['README.md', 'CONTRIBUTING.md', 'ARCHITECTURE.md', 'docs/IMPORT_EXPORT.md', 'docs/LOW_RESOURCE.md'];
const scripts = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')).scripts;
const errors = [];
for (const doc of docs) {
  const content = readFileSync(path.join(root, doc), 'utf8');
  for (const match of content.matchAll(/\]\(([^)]+)\)/g)) {
    const target = match[1];
    const template = target.match(/[?&]template=([^&#]+)/);
    if (template && !existsSync(path.join(root, '.github/ISSUE_TEMPLATE', template[1]))) {
      errors.push(`${doc}: missing issue template ${template[1]}`);
    }
    if (/^(?:[a-z]+:|#|\/\/)/i.test(target)) continue;
    const relative = decodeURIComponent(target.split(/[?#]/)[0]);
    if (relative && !existsSync(path.resolve(root, path.dirname(doc), relative))) {
      errors.push(`${doc}: missing link ${target}`);
    }
  }
  for (const match of content.matchAll(/\bnpm run ([\w:-]+)/g)) {
    if (!Object.hasOwn(scripts, match[1])) errors.push(`${doc}: missing npm script ${match[1]}`);
  }
}
for (const error of errors) console.error(error);
if (errors.length) process.exitCode = 1;
else console.log(`Checked local links, issue templates and npm scripts in ${docs.length} documents.`);
