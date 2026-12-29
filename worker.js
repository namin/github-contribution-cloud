import { validUsername, snapshot } from './public/snapshot.js';

// Only GitHub can supply a repository identity, cache value or saved project.
// Leave room for identity, stars and D1 in addition to 20 * 2 GitHub requests.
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

// Each scan writes small pages. Only a completed run gets a public URL.
let initialized = false;
async function initDatabase(db) {
  if (initialized) return;
  await db.batch([
    db.prepare('CREATE TABLE IF NOT EXISTS contributors (repo_id INTEGER PRIMARY KEY, counts TEXT NOT NULL, expires INTEGER NOT NULL)'),
    db.prepare('CREATE INDEX IF NOT EXISTS by_expiry ON contributors (expires)'),
    db.prepare(`CREATE TABLE IF NOT EXISTS cloud_pages (
      run TEXT NOT NULL, page INTEGER NOT NULL, account INTEGER NOT NULL, login TEXT NOT NULL,
      next INTEGER, checked INTEGER NOT NULL, skipped INTEGER NOT NULL, repos TEXT NOT NULL,
      created INTEGER NOT NULL DEFAULT (unixepoch()), PRIMARY KEY (run, page)
    )`),
    db.prepare('CREATE INDEX IF NOT EXISTS by_creation ON cloud_pages (created)'),
    db.prepare(`CREATE TABLE IF NOT EXISTS clouds (
      login TEXT PRIMARY KEY COLLATE NOCASE, run TEXT UNIQUE NOT NULL, pages INTEGER NOT NULL, date TEXT NOT NULL
    )`)
  ]);
  initialized = true;
}

async function readCache(db, repos) {
  await initDatabase(db);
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

// A client may ask us to continue a run, never supply the rows to publish.
// A lost response can be retried without calling GitHub for that page twice.
async function continuation(db, run, page, id, login) {
  const { results: [prev, saved] } = await db.prepare(`
    SELECT p.page, p.next, p.checked, p.skipped, p.repos, c.date
    FROM cloud_pages p LEFT JOIN clouds c ON c.run = p.run
    WHERE p.run = ? AND p.account = ? AND p.login = ? AND p.page IN (?, ?)
      AND p.created > unixepoch() - ?
    ORDER BY p.page
  `).bind(run, id, login, page - 1, page, TTL).all();
  if (prev?.page !== page - 1 || prev.next !== page) {
    throw new GitHubError(409, 'This scan has expired or the GitHub account changed. Start a new scan.');
  }
  if (saved) return {
    user: login, run, checked: saved.checked, skipped: saved.skipped, repos: JSON.parse(saved.repos),
    next: saved.next, hits: 0, cacheError: false, saved: Boolean(saved.date), date: saved.date
  };
}

async function savePage(db, run, page, id, part) {
  const { user, next, checked, skipped, repos } = part;
  const writes = [
    db.prepare(`INSERT INTO cloud_pages (run, page, account, login, next, checked, skipped, repos)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
      .bind(run, page, id, user, next, checked, skipped, JSON.stringify(repos))
  ];
  // Commit the last page and switch the public pointer in one transaction.
  // Keep any previous snapshot if no public repository could be checked.
  if (!next) writes.push(db.prepare(`
    INSERT INTO clouds (login, run, pages, date)
    SELECT ?1, ?2, COUNT(*), date('now') FROM cloud_pages
    WHERE run = ?2 AND login = ?1 AND account = ?3
    HAVING COUNT(*) = ?4 AND SUM(checked) > SUM(skipped)
    ON CONFLICT(login) DO UPDATE SET
      login = excluded.login, run = excluded.run, pages = excluded.pages, date = excluded.date
    RETURNING date
  `).bind(user, run, id, page));
  const [, published] = await db.batch(writes);
  const date = published?.results[0]?.date;
  return { ...part, run, saved: Boolean(date), date };
}

async function readCloud(db, login) {
  await initDatabase(db);
  const { results } = await db.prepare(`
    SELECT c.login, c.date, c.pages, p.checked, p.skipped, p.repos
    FROM clouds c JOIN cloud_pages p ON p.run = c.run
    WHERE c.login = ? ORDER BY p.page
  `).bind(login).all();
  if (!results.length) return null;
  const first = results[0];
  if (first.pages !== results.length) throw new Error('Incomplete snapshot');
  let checked = 0, skipped = 0;
  const projects = [];
  for (const row of results) {
    checked += row.checked;
    skipped += row.skipped;
    projects.push(...JSON.parse(row.repos));
  }
  return { data: snapshot(first.login, projects, skipped, first.date), checked };
}

async function scanPage(page, username, get, db, run) {
  // The token authorizes GitHub requests. The selected profile determines
  // whose stars, contributor ID and same-name forks belong in the result.
  const profile = username ? await get('/users/' + segment(username), true) : await get('/user');
  if (!profile) throw new GitHubError(404, 'GitHub could not find that user. Check the username and try again.');
  const { login, id, type } = profile.value;
  if (type === 'Organization') throw new GitHubError(422, 'That account is an organization. Enter a personal GitHub username.');
  if (!validUsername(login) || !Number.isSafeInteger(id) ||
      (username && login.toLowerCase() !== username.toLowerCase())) throw new Error('Invalid account');
  if (run) {
    try {
      await initDatabase(db);
      if (page > 1) {
        const saved = await continuation(db, run, page, id, login);
        if (saved) return saved;
      }
    } catch (err) {
      if (err instanceof GitHubError) throw err;
      throw new GitHubError(503, 'Cloud storage is unavailable. Please retry in a moment.');
    }
  }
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
  const part = {
    user: login, repos, checked: starred.length, hits: state.hits, skipped: state.skipped,
    cacheError: state.cacheError, next: linkPage(links, 'next'), last: linkPage(links, 'last')
  };
  if (part.next && part.next !== page + 1) throw new GitHubError(502, 'GitHub returned an unexpected page.');
  if (!run) return part;
  try {
    return await savePage(db, run, page, id, part);
  } catch {
    // Preserve the last page for an offline download even on a storage failure.
    return { ...part, saveError: true };
  }
}

export default {
  async scheduled(_event, env) {
    const db = env.CONTRIBUTORS;
    await initDatabase(db);
    // Reads already ignore expired entries, even if cleanup runs late.
    await db.prepare('DELETE FROM contributors WHERE repo_id IN (SELECT repo_id FROM contributors WHERE expires <= unixepoch() ORDER BY expires LIMIT 5000)').run();
    await db.prepare(`DELETE FROM cloud_pages WHERE rowid IN (
      SELECT rowid FROM cloud_pages WHERE created <= unixepoch() - ?
        AND run NOT IN (SELECT run FROM clouds) ORDER BY created LIMIT 5000
    )`).bind(TTL).run();
  },

  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;
    const profile = path.match(/^\/([^/]+)\/?$/)?.[1];
    if ((path === '/' || validUsername(profile)) && ['GET', 'HEAD'].includes(request.method)) {
      return env.ASSETS.fetch(new URL('/index.html', url), { method: request.method });
    }
    const login = path.match(/^\/api\/cloud\/([^/]+)$/)?.[1];
    if (validUsername(login)) {
      if (request.method !== 'GET') return json({ error: 'GET required' }, 405);
      try {
        const result = await readCloud(env.CONTRIBUTORS, login);
        if (result) return json(result);
        if (login.toLowerCase() === 'namin') {
          const demo = await env.ASSETS.fetch(new URL('/example.json', url));
          if (demo.ok) return json({ data: await demo.json(), example: true });
        }
        return json({ data: null });
      } catch {
        return json({ error: 'Could not read this cloud. Please reload to try again.' }, 503);
      }
    }
    if (url.pathname !== '/api/scan') return json({ error: 'Not found' }, 404);
    if (request.method !== 'POST') return json({ error: 'POST required' }, 405);
    const origin = request.headers.get('Origin');
    if (origin && origin !== url.origin) return json({ error: 'Unexpected origin' }, 403);
    const page = Number(url.searchParams.get('page') || 1);
    if (!Number.isSafeInteger(page) || page < 1) return json({ error: 'Invalid page' }, 400);
    const auth = request.headers.get('Authorization') || '';
    if (!/^Bearer [A-Za-z0-9._-]{1,512}$/.test(auth)) return json({ error: 'Enter a GitHub personal access token.' }, 401);

    const username = request.headers.get('X-Cloud-Username')?.trim() || '';
    if (username && !validUsername(username)) {
      return json({ error: 'Enter a GitHub username without the profile URL.' }, 400);
    }
    // Older tabs promised an ephemeral scan. Only the new form opts into publishing.
    let run = request.headers.get('X-Cloud-Scan');
    if (run === 'start' && page === 1) run = crypto.randomUUID();
    else if (run && (page === 1 || !/^[0-9a-f-]{36}$/.test(run))) return json({ error: 'Invalid scan' }, 400);
    try {
      return json(await scanPage(page, username, githubClient(auth, request.signal), env.CONTRIBUTORS, run));
    } catch (err) {
      if (err instanceof GitHubError) return json({ error: err.message, retryAt: err.retryAt }, err.status);
      return json({ error: 'Could not reach GitHub. Please try again.' }, 502);
    }
  }
};
