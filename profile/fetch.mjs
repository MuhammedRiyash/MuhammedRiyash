// Reads public profile data from the GitHub GraphQL API and saves profile/data/github.json.
// Needs GITHUB_TOKEN. Without one it prints a message and exits cleanly (render.mjs then uses sample data).
import { mkdir, readFile, writeFile } from 'node:fs/promises';

const HERE = new URL('./', import.meta.url);
const config = JSON.parse(await readFile(new URL('config.json', HERE), 'utf8'));
const token = process.env.GITHUB_TOKEN;
if (!token) {
  console.log('GITHUB_TOKEN is not set: skipping fetch. Cards will render with sample data.');
  process.exit(0);
}

async function gql(query, variables) {
  const res = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: { Authorization: `bearer ${token}`, 'Content-Type': 'application/json', 'User-Agent': 'profile-cards' },
    body: JSON.stringify({ query, variables }),
  });
  if (!res.ok) throw new Error(`GitHub API ${res.status}: ${await res.text()}`);
  const body = await res.json();
  if (body.errors) throw new Error(JSON.stringify(body.errors));
  return body.data;
}

const login = config.username;
const LEVELS = { NONE: 0, FIRST_QUARTILE: 1, SECOND_QUARTILE: 2, THIRD_QUARTILE: 3, FOURTH_QUARTILE: 4 };

const { user } = await gql(
  `query($login: String!) {
    user(login: $login) {
      followers { totalCount }
      pullRequests { totalCount }
      issues { totalCount }
      contributionsCollection {
        contributionYears
        contributionCalendar {
          totalContributions
          weeks { contributionDays { date contributionCount contributionLevel } }
        }
      }
    }
  }`,
  { login },
);
const cc = user.contributionsCollection;
const calendar = cc.contributionCalendar.weeks.flatMap((w) =>
  w.contributionDays.map((d) => ({ date: d.date, count: d.contributionCount, level: LEVELS[d.contributionLevel] ?? 0 })),
);

// Every year since the account started: total commits and the daily counts for streaks.
let commits = 0;
const dayCounts = new Map();
for (const year of cc.contributionYears) {
  const { user: y } = await gql(
    `query($login: String!, $from: DateTime!, $to: DateTime!) {
      user(login: $login) {
        contributionsCollection(from: $from, to: $to) {
          totalCommitContributions
          contributionCalendar { weeks { contributionDays { date contributionCount } } }
        }
      }
    }`,
    { login, from: `${year}-01-01T00:00:00Z`, to: `${year}-12-31T23:59:59Z` },
  );
  commits += y.contributionsCollection.totalCommitContributions;
  for (const w of y.contributionsCollection.contributionCalendar.weeks)
    for (const d of w.contributionDays) dayCounts.set(d.date, d.contributionCount);
}
for (const d of calendar) dayCounts.set(d.date, d.count);

// Owned, non-fork repositories: stars, count and language sizes.
let stars = 0, repoCount = 0, after = null;
const langs = new Map();
do {
  const { user: u } = await gql(
    `query($login: String!, $after: String) {
      user(login: $login) {
        repositories(first: 100, after: $after, ownerAffiliations: OWNER, isFork: false) {
          totalCount
          pageInfo { hasNextPage endCursor }
          nodes {
            stargazerCount
            languages(first: 20, orderBy: { field: SIZE, direction: DESC }) { edges { size node { name color } } }
          }
        }
      }
    }`,
    { login, after },
  );
  const r = u.repositories;
  repoCount = r.totalCount;
  for (const repo of r.nodes) {
    stars += repo.stargazerCount;
    for (const e of repo.languages.edges) {
      const cur = langs.get(e.node.name) ?? { name: e.node.name, color: e.node.color, size: 0 };
      cur.size += e.size;
      langs.set(e.node.name, cur);
    }
  }
  after = r.pageInfo.hasNextPage ? r.pageInfo.endCursor : null;
} while (after);

// Streaks over every day with data. A run is consecutive days with at least one contribution.
const days = [...dayCounts.keys()].sort();
const addDay = (date, n) => new Date(Date.parse(`${date}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
let longest = { length: 0, start: null, end: null };
let run = null;
for (const date of days) {
  if (dayCounts.get(date) > 0) {
    run = run && run.end === addDay(date, -1) ? { ...run, end: date, length: run.length + 1 } : { start: date, end: date, length: 1 };
    if (run.length >= longest.length) longest = run; // ties: keep the most recent run
  } else run = null;
}
// Current streak: today counts if it has contributions, otherwise the run may still end yesterday.
const last = calendar.at(-1).date;
let cursor = dayCounts.get(last) > 0 ? last : addDay(last, -1);
const current = { length: 0, start: null, end: dayCounts.get(cursor) > 0 ? cursor : null };
while (dayCounts.get(cursor) > 0) {
  current.length += 1;
  current.start = cursor;
  cursor = addDay(cursor, -1);
}

const data = {
  fetchedAt: new Date().toISOString(),
  login,
  followers: user.followers.totalCount,
  totals: { commits, prs: user.pullRequests.totalCount, issues: user.issues.totalCount, stars, repos: repoCount },
  contributions: { total: cc.contributionCalendar.totalContributions, calendar, current, longest },
  languages: [...langs.values()].sort((a, b) => b.size - a.size),
};
await mkdir(new URL('data/', HERE), { recursive: true });
await writeFile(new URL('data/github.json', HERE), JSON.stringify(data, null, 2));
console.log(
  `Saved profile/data/github.json: ${commits} commits, ${data.totals.prs} PRs, ${repoCount} repos, ` +
    `${data.contributions.total} contributions in the last year, longest streak ${longest.length} days.`,
);
