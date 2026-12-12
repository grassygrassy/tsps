// Turns the raw exports in data/ into data/site-data.json (what the page embeds)
// and data/chunks/*.txt (one table of landed changes per time window, for shortlisting milestones).
//
//   node build-data.mjs [--tally]
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const dataDir = join(here, 'data');
const read = (f) => readFileSync(join(dataDir, f), 'utf8');
const tally = process.argv.includes('--tally');

export const START = '2026-08-07'; // the day the public repository was created
const DAY = 86400000;
const dayOf = (iso) => new Date(iso).toISOString().slice(0, 10);
const dayIndex = (day) => Math.round((Date.parse(day) - Date.parse(START)) / DAY);

// ---------------------------------------------------------------- areas
// Stack order is also the colour order: neighbours were checked for colour-blind separation.
export const AREAS = [
  { id: 'combat', name: 'Combat and bosses' },
  { id: 'quests', name: 'Quests' },
  { id: 'skills', name: 'Skills' },
  { id: 'minigames', name: 'Minigames and diaries' },
  { id: 'world', name: 'World, NPCs and items' },
  { id: 'modes', name: 'Leagues and game modes' },
  { id: 'client', name: 'Client and interfaces' },
  { id: 'platform', name: 'Engine, bots and tooling' },
];
const PLUGIN_AREA = {
  quests: 'quests',
  skills: 'skills',
  bosses: 'combat',
  combat: 'combat',
  minigames: 'minigames',
  treasuretrails: 'minigames',
  achievements: 'minigames',
  world: 'world',
  areas: 'world',
  npcs: 'world',
  objects: 'world',
  items: 'world',
  modes: 'modes',
  events: 'modes',
  interface: 'client',
  bots: 'platform',
  agent: 'platform',
  tools: 'platform',
  commands: 'platform',
  persistence: 'platform',
  accounts: 'platform',
};
const CONTENT = 'server/src/main/typescript/elvarg/game/content/';
const CONTENT_AREA = { combat: 'combat', sailing: 'skills', skill: 'skills', wilderness: 'world' };

// Returns an area id, or null when the file should follow the rest of its change
// (tests, data and docs go wherever the code they came with went).
function areaOf(path) {
  if (path.startsWith('server/plugins/')) return PLUGIN_AREA[path.split('/')[2]] ?? 'platform';
  if (path.startsWith(CONTENT)) return CONTENT_AREA[path.slice(CONTENT.length).split('/')[0]] ?? 'platform';
  if (path.startsWith('server/tests/') || path.startsWith('server/data/')) return null;
  if (path.startsWith('docs/quests/')) return 'quests';
  if (path.startsWith('docs/') || path.startsWith('server/docs/')) return null;
  if (path.startsWith('server/')) return 'platform';
  if (path.startsWith('client/') || path.startsWith('runelite-gateway/')) return 'client';
  return 'platform';
}
const FALLBACK = (path) => (path.startsWith('server/data/') ? 'world' : 'platform');

const CODE_EXT = new Set(['ts', 'tsx', 'js', 'jsx', 'cjs', 'mjs', 'kt', 'java', 'glsl', 'wgsl', 'css', 'html', 'sh', 'py', 'ps1', 'vue']);
const DOC_EXT = new Set(['md', 'mdx']);
const GENERATED_LINES = 15000; // one file gaining this many lines in one change is generated or imported, not written
function kindOf(path, added) {
  const ext = path.includes('.') ? path.slice(path.lastIndexOf('.') + 1).toLowerCase() : '';
  if (DOC_EXT.has(ext)) return 'docs';
  if (!CODE_EXT.has(ext)) return 'data';
  if (added >= GENERATED_LINES || /(^|\/)(gameval|generated|vendor|dist)\//.test(path) || /Identifiers\.ts$/.test(path)) return 'data';
  if (path.startsWith('server/tests/') || /(^|\/)(tests?|__tests__)\//.test(path) || /\.(test|spec)\.[a-z]+$/.test(path)) return 'tests';
  return 'code';
}
const KINDS = ['code', 'tests', 'data', 'docs'];
// vendor agent accounts are tools, not people
const AGENT_ACCOUNTS = new Set(['claude', 'codex', 'cursoragent', 'copilot', 'devin-ai-integration', 'github-actions', 'dependabot']);

function resolveRename(path) {
  if (!path.includes(' => ')) return path;
  if (path.includes('{')) return path.replace(/\{[^}]* => ([^}]*)\}/g, '$1').replace(/\/\//g, '/');
  return path.split(' => ')[1];
}

// ---------------------------------------------------------------- mainline
const mainline = [];
{
  let cur = null;
  for (const line of read('raw-mainline.txt').split('\n')) {
    if (line.startsWith('@@')) {
      const [sha, cdate, adate, email, name, ...rest] = line.slice(2).split('\x1f');
      cur = { sha, day: dayOf(cdate), ts: Date.parse(cdate), email, name, subject: rest.join(' '), files: [] };
      mainline.push(cur);
    } else if (line && cur) {
      const [a, d, ...p] = line.split('\t');
      if (a === '-') continue; // binary
      cur.files.push({ path: resolveRename(p.join('\t')), add: +a, del: +d });
    }
  }
}
mainline.reverse(); // oldest first

for (const c of mainline) {
  const m = /^Merge pull request #(\d+)/.exec(c.subject) ?? /\(#(\d+)\)\s*$/.exec(c.subject);
  c.pr = m ? +m[1] : null;
  c.kind = Object.fromEntries(KINDS.map((k) => [k, { add: 0, del: 0 }]));
  const direct = {};
  const follow = {};
  for (const f of c.files) {
    const kind = kindOf(f.path, f.add);
    c.kind[kind].add += f.add;
    c.kind[kind].del += f.del;
    if (kind === 'data') continue; // data volume says nothing about where the work went
    const weight = f.add + f.del * 0.25 + 1;
    const area = areaOf(f.path);
    if (area) direct[area] = (direct[area] ?? 0) + weight;
    else follow[FALLBACK(f.path)] = (follow[FALLBACK(f.path)] ?? 0) + weight;
  }
  const base = Object.keys(direct).length ? direct : follow;
  let total = Object.values(base).reduce((s, v) => s + v, 0);
  if (!total) {
    // data-only change: place it by its paths
    for (const f of c.files) {
      const area = areaOf(f.path) ?? FALLBACK(f.path);
      base[area] = (base[area] ?? 0) + 1;
    }
    total = Object.values(base).reduce((s, v) => s + v, 0);
  }
  c.areas = {};
  for (const [k, v] of Object.entries(base)) c.areas[k] = v / (total || 1);
  c.written = c.kind.code.add + c.kind.tests.add; // lines of code and tests added
}

// ---------------------------------------------------------------- GitHub data
const readJson = (f, fallback) => (existsSync(join(dataDir, f)) ? JSON.parse(read(f)) : fallback);
const prs = readJson('prs.json', []);
const issues = readJson('issues.json', []);
const community = readJson('community.json', { stars: [], forks: [] });
const authorMap = readJson('authors.json', {});
const refSha = read('ref.txt').trim();

const byPr = new Map();
const bySha = new Map();
for (const c of mainline) {
  if (c.pr && c.day >= START) byPr.set(c.pr, c); // earlier numbers belong to a previous home of the code
  bySha.set(c.sha, c);
}
for (const p of prs) {
  p.commit = (p.mergeCommit && bySha.get(p.mergeCommit)) || byPr.get(p.n) || null;
  p.mergedDay = p.merged ? dayOf(p.merged) : null;
  p.isBot = p.authorType === 'Bot' || /\[bot\]$/.test(p.author ?? '') || AGENT_ACCOUNTS.has((p.author ?? '').toLowerCase());
}
const merged = prs.filter((p) => p.merged);

const lastDay = [dayOf(new Date(Math.max(...mainline.map((c) => c.ts))).toISOString()), ...merged.map((p) => p.mergedDay)].sort().at(-1);
const N = dayIndex(lastDay) + 1;
const days = Array.from({ length: N }, (_, i) => new Date(Date.parse(START) + i * DAY).toISOString().slice(0, 10));
const zeros = () => new Array(N).fill(0);
const idx = (day) => {
  const i = dayIndex(day);
  return i < 0 ? -1 : Math.min(i, N - 1);
};

// ---------------------------------------------------------------- series
const base = { code: 0, tests: 0, data: 0, docs: 0, commits: 0 };
const net = Object.fromEntries(KINDS.map((k) => [k, zeros()]));
const areaLines = Object.fromEntries(AREAS.map((a) => [a.id, zeros()]));
const areaLand = Object.fromEntries(AREAS.map((a) => [a.id, zeros()]));
const IMPORT_LINES = 60000;
const imports = [];
for (const c of mainline) {
  const i = idx(c.day);
  for (const k of KINDS) {
    const delta = c.kind[k].add - c.kind[k].del;
    if (i < 0) base[k] += delta;
    else net[k][i] += delta;
  }
  if (i < 0) continue;
  c.sync = /^Merge (remote-tracking )?branch /.test(c.subject); // pulling main into itself, not a landing
  c.import = !c.pr && c.written >= IMPORT_LINES;
  if (c.import) imports.push({ day: c.day, lines: c.written, subject: c.subject.slice(0, 100) });
  for (const [a, w] of Object.entries(c.areas)) {
    if (!c.import) areaLines[a][i] += w * c.written;
    if (!c.sync) areaLand[a][i] += w;
  }
}
const cumulative = (arr, start = 0) => {
  let s = start;
  return arr.map((v) => (s += v));
};
const loc = Object.fromEntries(KINDS.map((k) => [k, cumulative(net[k], base[k])]));

// all commits (merges excluded), by the day they were authored
const commits = zeros();
const commitRows = read('raw-commits.txt')
  .split('\n')
  .filter(Boolean)
  .map((l) => {
    const [sha, cdate, adate, email, name, parents] = l.split('\x1f');
    return { sha, cday: dayOf(cdate), aday: dayOf(adate), email, name, merge: (parents ?? '').includes(' ') };
  });
for (const c of commitRows) {
  if (c.merge) continue;
  const i = idx(c.aday);
  if (i < 0) base.commits++;
  else commits[i]++;
}

const count = (items, pick) => {
  const out = zeros();
  for (const it of items) {
    const d = pick(it);
    if (!d) continue;
    const i = idx(dayOf(d));
    if (i >= 0) out[i]++;
  }
  return out;
};
const prOpened = count(prs, (p) => p.created);
const prMerged = count(prs, (p) => p.merged);
const prClosed = count(prs, (p) => (!p.merged && p.state === 'CLOSED' ? p.closed : null));
const issuesOpened = count(issues, (p) => p.created);
const issuesClosed = count(issues, (p) => p.closed);
const stars = count(community.stars, (d) => d);
const forks = count(community.forks, (d) => d);

// ---------------------------------------------------------------- contributors (GitHub accounts only)
const people = new Map();
const person = (login, avatar) => {
  let p = people.get(login);
  if (!p) people.set(login, (p = { login, avatar: avatar ?? null, first: null, prs: 0, opened: 0, commits: 0, written: 0, areas: {} }));
  if (avatar && !p.avatar) p.avatar = avatar;
  return p;
};
const seen = (p, day) => {
  if (!p.first || day < p.first) p.first = day;
};
for (const p of prs) {
  if (!p.author || p.isBot) continue;
  const who = person(p.author, p.avatar);
  who.opened++;
  if (!p.merged) continue;
  who.prs++;
  seen(who, p.mergedDay);
  if (p.commit) {
    who.written += p.commit.written;
    for (const [a, w] of Object.entries(p.commit.areas)) who.areas[a] = (who.areas[a] ?? 0) + w;
  }
}
const firstCommit = new Map();
for (const c of commitRows) {
  if (c.merge) continue;
  const linked = authorMap[c.email];
  if (!linked || /\[bot\]$/.test(linked.login) || AGENT_ACCOUNTS.has(linked.login.toLowerCase())) continue;
  const who = person(linked.login, linked.avatar);
  who.commits++;
  if (!firstCommit.has(linked.login) || c.aday < firstCommit.get(linked.login)) firstCommit.set(linked.login, c.aday);
}
for (const [login, day] of firstCommit) {
  const who = people.get(login);
  if (!who.first) who.first = day; // never opened a merged pull request: dated by their first commit
}
// direct pushes to the mainline before someone's first pull request
for (const c of mainline) {
  if (c.pr || /^Merge /.test(c.subject)) continue;
  const linked = authorMap[c.email];
  if (linked && people.has(linked.login)) seen(people.get(linked.login), c.day);
}
const contributors = [...people.values()].filter((p) => p.first && (p.prs || p.commits));
contributors.sort((a, b) => a.first.localeCompare(b.first) || b.prs - a.prs);
base.contributors = contributors.filter((p) => p.first < START).length;
const contribNew = count(contributors.filter((p) => p.first >= START), (p) => p.first);

const active7 = zeros();
{
  const byDay = Array.from({ length: N }, () => new Set());
  for (const p of merged) {
    const i = idx(p.mergedDay);
    if (i >= 0 && p.author && !p.isBot) byDay[i].add(p.author);
  }
  for (let i = 0; i < N; i++) {
    const s = new Set();
    for (let j = Math.max(0, i - 6); j <= i; j++) for (const l of byDay[j]) s.add(l);
    active7[i] = s.size;
  }
}

// ---------------------------------------------------------------- pull request scores
const score = (p) => {
  const w = p.commit?.written ?? 0;
  const files = p.commit?.files.length ?? 0;
  return Math.log2(1 + w) * 2 + Math.log2(1 + files) + Math.log2(1 + p.comments + p.reviews) * 1.5 + Math.log2(1 + p.reactions) * 2;
};
for (const p of merged) p.score = score(p);
const primaryArea = (p) => Object.entries(p.commit?.areas ?? {}).sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'platform';
// changes pushed straight to main (most of the first two weeks), shaped like pull requests
const direct = mainline
  .filter((c) => c.day >= START && !c.pr && !c.sync)
  .map((c) => ({
    n: null,
    sha: c.sha.slice(0, 10),
    title: c.subject,
    author: authorMap[c.email]?.login ?? null,
    merged: new Date(c.ts).toISOString(),
    mergedDay: c.day,
    commit: c,
    comments: 0,
    reviews: 0,
    reactions: 0,
    isBot: false,
  }));
for (const p of direct) p.score = score(p);
const landings = [...merged.filter((p) => idx(p.mergedDay) >= 0 && !p.isBot), ...direct];

// three most substantial merges per day, for the stream's hover
const dayTop = days.map(() => []);
for (const p of [...landings].sort((a, b) => b.score - a.score)) {
  const i = idx(p.mergedDay);
  if (i >= 0 && dayTop[i].length < 3) dayTop[i].push({ n: p.n, t: p.title.slice(0, 90), a: p.author });
}

// ---------------------------------------------------------------- insights
const weekOf = (i) => Math.floor(i / 7);
const W = weekOf(N - 1) + 1;
const mergeHours = Array.from({ length: W }, () => []);
const punch = Array.from({ length: 7 }, () => new Array(24).fill(0));
for (const p of merged) {
  const i = idx(p.mergedDay);
  if (i < 0) continue;
  mergeHours[weekOf(i)].push((Date.parse(p.merged) - Date.parse(p.created)) / 3600000);
  const d = new Date(p.merged);
  punch[(d.getUTCDay() + 6) % 7][d.getUTCHours()]++;
}
const quantile = (arr, q) => {
  if (!arr.length) return null;
  const s = [...arr].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(q * s.length))];
};
const mergeTime = mergeHours.map((h, w) => ({
  week: days[w * 7],
  n: h.length,
  p50: quantile(h, 0.5),
  p90: quantile(h, 0.9),
}));

// ---------------------------------------------------------------- tally (tuning aid)
if (tally) {
  const sum = (a) => a.reduce((s, v) => s + v, 0);
  console.log('ref', refSha, 'days', N, days[0], '..', days.at(-1));
  console.log('mainline commits', mainline.length, 'with PR', mainline.filter((c) => c.pr).length);
  console.log('merged PRs', merged.length, 'joined to a mainline commit', merged.filter((p) => p.commit).length);
  console.log('baseline', base);
  console.log('final LOC', Object.fromEntries(KINDS.map((k) => [k, loc[k].at(-1)])));
  console.log('area share: PRs / lines written');
  const tp = sum(AREAS.map((a) => sum(areaLand[a.id])));
  const tl = sum(AREAS.map((a) => sum(areaLines[a.id])));
  for (const a of AREAS) console.log(`  ${a.id.padEnd(10)} ${((sum(areaLand[a.id]) / tp) * 100).toFixed(1).padStart(5)}%  ${((sum(areaLines[a.id]) / tl) * 100).toFixed(1).padStart(5)}%`);
  console.log('contributors', contributors.length, 'before start', base.contributors, 'bots skipped', prs.filter((p) => p.isBot).length);
  console.log('unlinked author emails', Object.values(authorMap).filter((v) => !v).length, 'of', Object.keys(authorMap).length);
  console.log('biggest written changes:');
  for (const c of [...mainline].sort((a, b) => b.written - a.written).slice(0, 12)) console.log(`  ${c.day} +${c.written} #${c.pr ?? '-'} ${c.subject.slice(0, 70)}`);
  console.log('biggest single code files:');
  const big = [];
  for (const c of mainline) for (const f of c.files) if (kindOf(f.path, f.add) !== 'data' && f.add > 6000) big.push(`${c.day} +${f.add} ${f.path}`);
  console.log(big.slice(-25).join('\n'));
  console.log('per-week merged PRs:', mergeTime.map((m) => m.n).join(' '));
  console.log('median hours to merge per week:', mergeTime.map((m) => (m.p50 == null ? '-' : m.p50.toFixed(1))).join(' '));
}

// ---------------------------------------------------------------- one table per time window, for shortlisting milestones
const MAX_PRS = 380;
const MAX_DAYS = 14;
const chunks = [];
{
  const ordered = [...landings].sort((a, b) => a.merged.localeCompare(b.merged));
  let cur = [];
  for (const p of ordered) {
    const startsNewDay = cur.length && p.mergedDay !== cur.at(-1).mergedDay;
    const span = cur.length ? dayIndex(p.mergedDay) - dayIndex(cur[0].mergedDay) : 0;
    if (startsNewDay && (cur.length >= MAX_PRS || span >= MAX_DAYS)) {
      chunks.push(cur);
      cur = [];
    }
    cur.push(p);
  }
  if (cur.length) chunks.push(cur);
}
rmSync(join(dataDir, 'chunks'), { recursive: true, force: true });
mkdirSync(join(dataDir, 'chunks'), { recursive: true });
const bodies = existsSync(join(dataDir, 'bodies.json')) ? JSON.parse(read('bodies.json')) : {};
const bodyWanted = [];
const chunkIndex = chunks.map((list, i) => {
  const ranked = [...list].sort((a, b) => b.score - a.score);
  const detailed = new Set(ranked.slice(0, 60).map((p) => p.n).filter(Boolean));
  bodyWanted.push(...detailed);
  const file = join(dataDir, 'chunks', `chunk-${String(i + 1).padStart(2, '0')}.txt`);
  const ref = (p) => (p.n ? `#${p.n}` : `commit ${p.sha}`);
  const rows = list.map((p) =>
    [ref(p), p.mergedDay.slice(5), p.author ?? 'unknown', primaryArea(p), `${p.commit?.written ?? '?'} lines`, `${p.commit?.files.length ?? '?'} files`, `${p.comments + p.reviews} comments`, p.title.replace(/\s+/g, ' ').slice(0, 140)].join(' | '),
  );
  const descriptions = ranked
    .filter((p) => p.n && detailed.has(p.n) && bodies[p.n])
    .map((p) => `${ref(p)}: ${bodies[p.n].slice(0, 500)}`);
  writeFileSync(
    file,
    [
      `Changes landed on the main branch of RSPSApp/tsps from ${list[0].mergedDay} to ${list.at(-1).mergedDay}: ${list.length} in total.`,
      `Area ids: ${AREAS.map((a) => `${a.id} = ${a.name}`).join('; ')}.`,
      '',
      'reference | merged (month-day) | author | area | lines of code and tests added | files | discussion | title',
      ...rows,
      '',
      'Description excerpts for the most substantial pull requests in this window:',
      ...descriptions,
      '',
    ].join('\n'),
  );
  return { file, from: list[0].mergedDay, to: list.at(-1).mergedDay, count: list.length };
});
writeFileSync(join(dataDir, 'chunks', 'index.json'), JSON.stringify(chunkIndex, null, 1));
writeFileSync(join(dataDir, 'body-wanted.json'), JSON.stringify(bodyWanted));
if (tally) console.log('chunks:', chunkIndex.map((c) => `${c.from.slice(5)}..${c.to.slice(5)}(${c.count})`).join(' '));

// ---------------------------------------------------------------- output
const round = (arr, digits = 2) => arr.map((v) => +v.toFixed(digits));
const site = {
  repo: 'RSPSApp/tsps',
  ref: refSha.slice(0, 10),
  start: START,
  days,
  base,
  loc,
  commits,
  prOpened,
  prMerged,
  prClosed,
  issuesOpened,
  issuesClosed,
  contribNew,
  active7,
  stars,
  starCount: community.starCount ?? community.stars.length,
  starsDated: community.stars.length > 0, // false when GitHub gives a count but no dates
  forks,
  areas: AREAS,
  areaLand: Object.fromEntries(AREAS.map((a) => [a.id, round(areaLand[a.id])])),
  imports,
  areaLines: Object.fromEntries(AREAS.map((a) => [a.id, round(areaLines[a.id], 0)])),
  dayTop,
  mergeTime,
  mergeOverall: { p50: quantile(mergeHours.flat(), 0.5), p90: quantile(mergeHours.flat(), 0.9) },
  punch,
  totals: {
    prs: prs.length,
    merged: merged.length,
    issues: issues.length,
    commits: commitRows.filter((c) => !c.merge).length,
    contributors: contributors.length,
  },
  contributors: contributors.map((p) => ({
    login: p.login,
    avatar: p.avatar,
    first: p.first,
    prs: p.prs,
    commits: p.commits,
    top: Object.entries(p.areas)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 2)
      .map(([a]) => a),
  })),
  prIndex: Object.fromEntries(landings.map((p) => [p.n ?? p.sha, [p.mergedDay, p.author, p.title.slice(0, 110), primaryArea(p), p.commit?.written ?? 0]])),
};
writeFileSync(join(dataDir, 'site-data.json'), JSON.stringify(site));
console.log(`site-data.json written: ${days.length} days, ${contributors.length} contributors, ${chunkIndex.length} chunks`);
