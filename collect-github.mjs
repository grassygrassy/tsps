// Collects pull requests, issues, stars, forks and the commit-author -> GitHub login map
// for one repository through the `gh` CLI (GraphQL). Output: data/*.json
//
//   node collect-github.mjs <owner/name> <path-to-local-clone> <ref> [all|bodies]
// Finished files in data/ are kept; delete one to fetch it again.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const [repoArg = 'RSPSApp/tsps', clone = '.', ref = 'origin/main'] = process.argv.slice(2);
const [owner, name] = repoArg.split('/');
const dataDir = join(here, 'data');
mkdirSync(dataDir, { recursive: true });

function gql(query, vars = {}) {
  const args = ['api', 'graphql', '-f', `query=${query}`];
  for (const [k, v] of Object.entries(vars)) if (v != null) args.push('-f', `${k}=${v}`);
  for (let attempt = 1; ; attempt++) {
    try {
      const out = execFileSync('gh', args, { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
      const json = JSON.parse(out);
      if (json.errors) throw new Error(JSON.stringify(json.errors).slice(0, 400));
      return json.data;
    } catch (err) {
      if (attempt >= 6) throw err;
      const wait = 2000 * attempt;
      console.error(`  retry ${attempt} after error: ${String(err.message).slice(0, 160)}`);
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, wait);
    }
  }
}

function paginate(label, query, pick, map) {
  const rows = [];
  let cursor = null;
  for (;;) {
    const conn = pick(gql(query, { cursor }));
    for (const node of conn.nodes ?? conn.edges) rows.push(map(node));
    console.error(`  ${label}: ${rows.length}`);
    if (!conn.pageInfo.hasNextPage) break;
    cursor = conn.pageInfo.endCursor;
  }
  console.error(`${label}: ${rows.length}`);
  return rows;
}

const repoHead = `repository(owner:"${owner}",name:"${name}")`;
const mode = process.argv[5] ?? 'all';
const have = (f) => existsSync(join(dataDir, f));

if (mode === 'bodies') {
  // descriptions for the pull requests listed in data/body-wanted.json
  const wanted = JSON.parse(readFileSync(join(dataDir, 'body-wanted.json'), 'utf8'));
  const bodies = have('bodies.json') ? JSON.parse(readFileSync(join(dataDir, 'bodies.json'), 'utf8')) : {};
  const todo = wanted.filter((n) => !(n in bodies));
  for (let i = 0; i < todo.length; i += 25) {
    const batch = todo.slice(i, i + 25);
    const fields = batch.map((n) => `p${n}: pullRequest(number:${n}){bodyText}`).join('\n');
    const data = gql(`query{${repoHead}{${fields}}}`).repository;
    for (const n of batch) bodies[n] = (data[`p${n}`]?.bodyText || '').replace(/\s+/g, ' ').slice(0, 900);
    writeFileSync(join(dataDir, 'bodies.json'), JSON.stringify(bodies));
    console.error(`  bodies: ${Math.min(i + 25, todo.length)}/${todo.length}`);
  }
  process.exit(0);
}

if (!have('prs.json')) {
  const prs = paginate(
    'pull requests',
    `query($cursor:String){${repoHead}{pullRequests(first:100,after:$cursor,orderBy:{field:CREATED_AT,direction:ASC}){pageInfo{hasNextPage endCursor} nodes{
      number title state createdAt mergedAt closedAt
      author{login avatarUrl __typename} mergeCommit{oid}
      comments{totalCount} reviews{totalCount} reactions{totalCount}
    }}}}`,
    (d) => d.repository.pullRequests,
    (n) => ({
      n: n.number,
      title: n.title,
      state: n.state,
      created: n.createdAt,
      merged: n.mergedAt,
      closed: n.closedAt,
      author: n.author?.login ?? null,
      authorType: n.author?.__typename ?? null,
      avatar: n.author?.avatarUrl ?? null,
      mergeCommit: n.mergeCommit?.oid ?? null,
      comments: n.comments.totalCount,
      reviews: n.reviews.totalCount,
      reactions: n.reactions.totalCount,
    }),
  );
  writeFileSync(join(dataDir, 'prs.json'), JSON.stringify(prs));
}

if (!have('issues.json')) {
const issues = paginate(
  'issues',
  `query($cursor:String){${repoHead}{issues(first:100,after:$cursor,orderBy:{field:CREATED_AT,direction:ASC}){pageInfo{hasNextPage endCursor} nodes{
    number title state stateReason createdAt closedAt author{login} comments{totalCount} labels(first:10){nodes{name}}
  }}}}`,
  (d) => d.repository.issues,
  (n) => ({
    n: n.number,
    title: n.title,
    state: n.state,
    reason: n.stateReason,
    created: n.createdAt,
    closed: n.closedAt,
    author: n.author?.login ?? null,
    comments: n.comments.totalCount,
    labels: n.labels.nodes.map((l) => l.name),
  }),
);
writeFileSync(join(dataDir, 'issues.json'), JSON.stringify(issues));
}

if (!have('community.json')) {
const stars = paginate(
  'stars',
  `query($cursor:String){${repoHead}{stargazers(first:100,after:$cursor,orderBy:{field:STARRED_AT,direction:ASC}){pageInfo{hasNextPage endCursor} edges{starredAt}}}}`,
  (d) => d.repository.stargazers,
  (e) => e.starredAt,
);
const forks = paginate(
  'forks',
  `query($cursor:String){${repoHead}{forks(first:100,after:$cursor,orderBy:{field:CREATED_AT,direction:ASC}){pageInfo{hasNextPage endCursor} nodes{createdAt}}}}`,
  (d) => d.repository.forks,
  (n) => n.createdAt,
);
// GitHub can report a star count without listing who starred or when; keep the count either way
const starCount = gql(`query{${repoHead}{stargazerCount}}`).repository.stargazerCount;
if (starCount && !stars.length) console.error(`stars: ${starCount} counted, but GitHub returned no dates for them`);
writeFileSync(join(dataDir, 'community.json'), JSON.stringify({ stars, starCount, forks }));
}

// One sample commit per author email -> the GitHub account GitHub links that commit to.
const log = execFileSync('git', ['-C', clone, 'log', '--format=%H%x1f%ae', ref], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
const sample = new Map();
for (const line of log.split('\n')) {
  const [sha, email] = line.split('\x1f');
  if (sha && email && !sample.has(email)) sample.set(email, sha);
}
const emails = [...sample.keys()];
const authors = {};
for (let i = 0; i < emails.length; i += 40) {
  const batch = emails.slice(i, i + 40);
  const fields = batch.map((e, j) => `c${j}: object(oid:"${sample.get(e)}"){... on Commit{author{user{login avatarUrl}}}}`).join('\n');
  const data = gql(`query{${repoHead}{${fields}}}`).repository;
  batch.forEach((e, j) => {
    const user = data[`c${j}`]?.author?.user;
    authors[e] = user ? { login: user.login, avatar: user.avatarUrl } : null;
  });
}
writeFileSync(join(dataDir, 'authors.json'), JSON.stringify(authors, null, 1));
console.error(`author emails: ${emails.length}, linked to a GitHub account: ${Object.values(authors).filter(Boolean).length}`);
