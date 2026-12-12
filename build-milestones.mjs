// Combines the shortlist (milestone-candidates.json) with the curation in
// milestone-picks.json and writes milestones.json. Dates and people come from the data,
// not from the shortlist.
//
//   node build-milestones.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const json = (...p) => JSON.parse(readFileSync(join(here, ...p), 'utf8'));
const site = json('data', 'site-data.json');
const picks = json('milestone-picks.json');
const byId = new Map();
for (const w of json('milestone-candidates.json')) for (const it of w.items ?? []) byId.set(it.id, it);

const out = [];
for (const pick of picks) {
  const it = byId.get(pick.id);
  if (!it) throw new Error(`no candidate ${pick.id}`);
  const prs = (it.prs ?? []).filter((n) => site.prIndex[n]);
  const commits = (it.commits ?? []).filter((c) => site.prIndex[c]);
  const refs = [...prs, ...commits];
  if (!refs.length) throw new Error(`candidate ${pick.id} has no references in the data`);
  // credit by lines written across the item's changes
  const credit = new Map();
  for (const r of refs) {
    const [, author, , , written] = site.prIndex[r];
    if (author) credit.set(author, (credit.get(author) ?? 0) + written + 1);
  }
  const days = refs.map((r) => site.prIndex[r][0]).sort();
  const date = pick.date ?? (days.includes(it.date) ? it.date : days[0]);
  const m = {
    date,
    headline: pick.headline ?? it.headline,
    summary: pick.summary ?? it.summary,
    area: pick.area ?? it.area,
    kind: it.significance >= 8 ? 'milestone' : 'contribution',
    prs,
    commits,
    people: [...credit.entries()].sort((a, b) => b[1] - a[1]).map(([login]) => login).slice(0, 3),
  };
  for (const field of ['headline', 'summary']) {
    if (/[—]| - /.test(m[field])) throw new Error(`dash in ${field} of ${pick.id}`);
  }
  if (m.headline.length > 60) console.warn(`long headline (${m.headline.length}): ${m.headline}`);
  if (m.summary.length > 180) console.warn(`long summary (${m.summary.length}) for ${pick.id}`);
  out.push(m);
}
out.sort((a, b) => a.date.localeCompare(b.date));
writeFileSync(join(here, 'milestones.json'), JSON.stringify(out, null, 1));
const perMonth = {};
for (const m of out) perMonth[m.date.slice(0, 7)] = (perMonth[m.date.slice(0, 7)] ?? 0) + 1;
console.log(`milestones.json: ${out.length} items`, perMonth, `people credited: ${new Set(out.flatMap((m) => m.people)).size}`);
