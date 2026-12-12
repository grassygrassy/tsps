// Inlines data/site-data.json and milestones.json into src/template.html -> index.html
//
//   node build-html.mjs
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const site = JSON.parse(readFileSync(join(here, 'data', 'site-data.json'), 'utf8'));
const milestonesPath = join(here, 'milestones.json');
const milestones = existsSync(milestonesPath) ? JSON.parse(readFileSync(milestonesPath, 'utf8')) : [];

// the pull request index is only needed while building milestones.json
delete site.prIndex;

const known = new Set(site.contributors.map((p) => p.login));
for (const m of milestones) m.people = (m.people ?? []).filter((login) => known.has(login));
milestones.sort((a, b) => a.date.localeCompare(b.date));

const LINE_SEPARATORS = new RegExp('[' + String.fromCharCode(0x2028, 0x2029) + ']', 'g');
const embed = (value) => JSON.stringify(value).replace(/</g, '\\u003c').replace(LINE_SEPARATORS, '');
const html = readFileSync(join(here, 'src', 'template.html'), 'utf8')
  .replace('/*DATA*/', () => embed(site))
  .replace('/*MILESTONES*/', () => embed(milestones));

writeFileSync(join(here, 'index.html'), html);
console.log(`index.html: ${(html.length / 1024).toFixed(0)} KB, ${milestones.length} milestones`);
