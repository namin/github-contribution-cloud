// Only GitHub can supply a repository identity or a cache value.
// A page uses at most 5 + 20 * 2 subrequests, including D1 and fork lookups.
const PAGE_SIZE = 20;
const TTL = 24 * 60 * 60;
const isPublic = repo => repo?.private === false && repo.visibility === 'public';
const segment = encodeURIComponent;

function json(body, status = 200) {
  return Response.json(body, {
    status,
    headers: {
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer'
    }
  });
}

class GitHubError extends Error {
  constructor(status, message, retryAt) {
    super(message);
    this.status = status;
    this.retryAt = retryAt;
  }
}

function githubClient(authorization, signal) {
  return async function get(path, optional = false) {
    const response = await fetch('https://api.github.com' + path, {
      headers: {
        Authorization: authorization,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2026-03-10',
        'User-Agent': 'github-contribution-cloud'
      },
      redirect: 'manual', cache: 'no-store', signal
    });
    const { status, headers } = response;
    if (status === 204) return { value: [], headers };
    if (status === 200) return { value: await response.json(), headers };
    await response.body?.cancel();
    if (optional && (status === 404 || status === 409)) return null;
    if (status === 401) throw new GitHubError(401, 'GitHub rejected the token. Check that it is valid and has not expired.');
    if (status === 403 || status === 429) {
      const wait = Number(headers.get('retry-after'));
      const exhausted = headers.get('x-ratelimit-remaining') === '0';
      const reset = Number(headers.get('x-ratelimit-reset')) * 1000;
      if (exhausted || wait || status === 429) {
        const retryAt = Math.max(exhausted ? reset : 0, Date.now() + (wait || 60) * 1000);
        throw new GitHubError(429, 'GitHub’s request limit was reached. Try again after', retryAt);
      }
      throw new GitHubError(403, 'GitHub denied access. Check the token’s read permissions or wait a minute and retry.');
    }
    throw new GitHubError(502, 'GitHub could not finish this scan. Please try again.');
  };
}

// The database holds a single contributor list per public repository, shared
// across all accounts. Keep the first deploy independent of a migration step.
let initialized = false;
async function initCache(db) {
  if (initialized) return;
  await db.batch([
    db.prepare('CREATE TABLE IF NOT EXISTS contributors (repo_id INTEGER PRIMARY KEY, counts TEXT NOT NULL, expires INTEGER NOT NULL)'),
    db.prepare('CREATE INDEX IF NOT EXISTS by_expiry ON contributors (expires)')
  ]);
  initialized = true;
}

async function readCache(db, repos) {
  await initCache(db);
  const ids = repos.map(repo => repo.id);
  const placeholders = ids.map(() => '?').join(',');
  const rows = await db.prepare(
    'SELECT repo_id, counts FROM contributors WHERE repo_id IN (' + placeholders + ') AND expires > unixepoch()'
  ).bind(...ids).all();
  return new Map(rows.results.map(row => [row.repo_id, JSON.parse(row.counts)]));
}

async function writeCache(db, entries) {
  const save = db.prepare(
    'INSERT INTO contributors (repo_id, counts, expires) VALUES (?, ?, unixepoch() + ?) ' +
    'ON CONFLICT(repo_id) DO UPDATE SET counts = excluded.counts, expires = excluded.expires ' +
    'WHERE contributors.expires <= unixepoch()'
  );
  await db.batch(entries.map(([id, pairs]) => save.bind(id, JSON.stringify(pairs), TTL)));
}

// Cache even empty lists and non-matches. A different person may be in the
// same first 30 contributors. Only numeric ID/count pairs go to D1.
async function contributors(repo, state, get) {
  const saved = state.cached.get(repo.id);
  if (Array.isArray(saved)) {
    state.hits++;
    return saved;
  }
  const path = '/repos/' + segment(repo.owner.login) + '/' + segment(repo.name);
  const result = await get(path + '/contributors?per_page=30', true);
  if (!result) {
    state.skipped++;
    return [];
  }
  const pairs = result.value.slice(0, 30)
    .filter(c => Number.isSafeInteger(c.id) && Number.isSafeInteger(c.contributions))
    .map(c => [c.id, c.contributions]);
  state.fresh.push([repo.id, pairs]);
  return pairs;
}

function linkPage(links, relation) {
  for (const part of (links || '').split(',')) {
    const match = part.match(/<([^>]+)>;\s*rel="([^"]+)"/);
    if (match?.[2] === relation) {
      const page = Number(new URL(match[1]).searchParams.get('page'));
      if (Number.isSafeInteger(page) && page > 0) return page;
    }
  }
  return null;
}

async function scanPage(page, username, get, db) {
  // The token authorizes GitHub requests. The selected profile determines
  // whose stars, contributor ID and same-name forks belong in the result.
  const profile = username ? await get('/users/' + segment(username), true) : await get('/user');
  if (!profile) throw new GitHubError(404, 'GitHub could not find that user. Check the username and try again.');
  const { login, id, type } = profile.value;
  if (type === 'Organization') throw new GitHubError(422, 'That account is an organization. Enter a personal GitHub username.');
  if (!login || !Number.isSafeInteger(id)) throw new Error('No account');
  const { value, headers } = await get('/users/' + segment(login) + '/starred?per_page=' + PAGE_SIZE + '&page=' + page);
  // Always recheck visibility on GitHub before reading a shared cache entry.
  const starred = value.filter(repo => isPublic(repo) && Number.isSafeInteger(repo.id));
  const state = { cached: new Map(), fresh: [], hits: 0, skipped: 0, cacheError: false };
  if (starred.length) {
    try {
      state.cached = await readCache(db, starred);
    } catch {
      state.cacheError = true;
    }
  }
  const repos = [];
  for (const repo of starred) {
    const pairs = await contributors(repo, state, get);
    const count = pairs.find(([userId]) => userId === id)?.[1];
    if (!count) continue;

    // Mirror gen.py's same-name lookup and singleton rules for this profile.
    let topics = repo.topics || [];
    let source = 'direct';
    if (repo.owner.id !== id) {
      const fork = await get('/repos/' + segment(login) + '/' + segment(repo.name), true);
      if (isPublic(fork?.value)) {
        if (topics.length) source = 'upstream';
        else {
          topics = fork.value.topics || [];
          source = 'fork';
        }
      }
    }
    repos.push({
      id: repo.id, name: repo.full_name, description: repo.description || '',
      language: repo.language || null, stars: repo.stargazers_count,
      contributions: count, topics, source
    });
  }
  if (state.fresh.length && !state.cacheError) {
    try {
      await writeCache(db, state.fresh);
    } catch {
      // Quota or storage failures must not discard GitHub results.
      state.cacheError = true;
    }
  }
  const links = headers.get('link');
  return {
    user: login, repos, checked: starred.length, hits: state.hits, skipped: state.skipped,
    cacheError: state.cacheError, next: linkPage(links, 'next'), last: linkPage(links, 'last')
  };
}

export default {
  async scheduled(_event, env) {
    const db = env.CONTRIBUTORS;
    await initCache(db);
    // Reads already ignore expired entries, even if cleanup runs late.
    await db.prepare('DELETE FROM contributors WHERE repo_id IN (SELECT repo_id FROM contributors WHERE expires <= unixepoch() ORDER BY expires LIMIT 5000)').run();
  },

  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname !== '/api/scan') return json({ error: 'Not found' }, 404);
    if (request.method !== 'POST') return json({ error: 'POST required' }, 405);
    const origin = request.headers.get('Origin');
    if (origin && origin !== url.origin) return json({ error: 'Unexpected origin' }, 403);
    const page = Number(url.searchParams.get('page') || 1);
    if (!Number.isSafeInteger(page) || page < 1) return json({ error: 'Invalid page' }, 400);
    const auth = request.headers.get('Authorization') || '';
    if (!/^Bearer [A-Za-z0-9._-]{1,512}$/.test(auth)) return json({ error: 'Enter a GitHub personal access token.' }, 401);

    const username = request.headers.get('X-Cloud-Username')?.trim() || '';
    if (username && (username.length > 39 || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/i.test(username))) {
      return json({ error: 'Enter a GitHub username without the profile URL.' }, 400);
    }
    try {
      return json(await scanPage(page, username, githubClient(auth, request.signal), env.CONTRIBUTORS));
    } catch (err) {
      if (err instanceof GitHubError) return json({ error: err.message, retryAt: err.retryAt }, err.status);
      return json({ error: 'Could not reach GitHub. Please try again.' }, 502);
    }
  }
};
