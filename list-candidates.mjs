// Checks the milestone shortlist against the data, numbers its items and prints them for curation.
//
//   node list-candidates.mjs [shortlist.json]
// With a file argument it first copies that shortlist (an array of windows, or an object with a
// `result` array) into milestone-candidates.json. Set FULL=1 to print the summaries too.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const candidatesPath = join(here, 'milestone-candidates.json');

if (process.argv[2]) {
  const output = JSON.parse(readFileSync(process.argv[2], 'utf8'));
  writeFileSync(candidatesPath, JSON.stringify(output.result ?? output, null, 1));
}

const windows = JSON.parse(readFileSync(candidatesPath, 'utf8'));
const site = JSON.parse(readFileSync(join(here, 'data', 'site-data.json'), 'utf8'));
let id = 0;
let bad = 0;
for (const w of windows) {
  console.log(`\n== W${w.window} ${w.from.slice(5)}..${w.to.slice(5)} (${w.count}) ${w.theme}`);
  for (const it of w.items ?? []) {
    it.id = ++id;
    const refs = [...(it.prs ?? []).map(String), ...(it.commits ?? [])];
    const known = refs.filter((r) => site.prIndex[r]);
    const missing = refs.filter((r) => !site.prIndex[r]);
    if (missing.length) bad++;
    const authors = [...new Set(known.map((r) => site.prIndex[r][1]))];
    const lines = known.reduce((s, r) => s + site.prIndex[r][4], 0);
    console.log(
      `${id} | ${it.date.slice(5)} | s${it.significance} | ${it.kind.slice(0, 4)} | ${it.area} | ${it.headline} | ${refs.length} refs ${Math.round(lines / 1000)}K | ${authors.join(',')}${missing.length ? ` | MISSING ${missing.join(',')}` : ''}`,
    );
    if (process.env.FULL) console.log(`      ${it.summary}`);
  }
}
writeFileSync(candidatesPath, JSON.stringify(windows, null, 1));
console.log(`\n${id} items, ${bad} with references that are not in the data`);
