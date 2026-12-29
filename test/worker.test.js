import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Miniflare, Response, convertV4MiniflareOptions } from 'miniflare';
import { readFileSync } from 'node:fs';

const config = JSON.parse(readFileSync('wrangler.jsonc'));
const repo = (id, name, extra = {}) => ({
  id, name, full_name: 'org/' + name, visibility: 'public', private: false,
  owner: { id: 99, login: 'org' }, topics: ['test'], language: 'Lean', stargazers_count: 10, ...extra
});

// Exercise the actual Worker and D1 SQL with a simulated GitHub origin.
// Nothing in these tests requires network access or real credentials.
function setup(t, github) {
  const runtime = new Miniflare(convertV4MiniflareOptions({
    cf: false, compatibilityDate: config.compatibility_date,
    modules: [config.main, 'public/snapshot.js'].map(path => ({ type: 'ESModule', path })),
    serviceBindings: {
      ASSETS: request => {
        const path = new URL(request.url).pathname;
        if (!['/index.html', '/example.json'].includes(path)) return new Response(null, { status: 404 });
        return new Response(readFileSync('public' + path));
      }
    },
    d1Databases: [config.d1_databases[0].binding],
    outboundService: async request => {
      const url = new URL(request.url);
      assert.equal(url.origin, 'https://api.github.com');
      assert.equal(request.method, 'GET');
      const auth = request.headers.get('Authorization');
      const id = auth === 'Bearer test_alfa' ? 1 : 2;
      const login = id === 1 ? 'alfa' : 'bravo';
      if (url.pathname === '/user') return Response.json({ login, id, email: 'omit-this' });
      return github(url, login);
    }
  }));
  t.after(() => runtime.dispose());
  const send = (login = 'alfa', page = 1, username = '', run = '') => runtime.dispatchFetch('https://example.com/api/scan?page=' + page, {
    method: 'POST', headers: {
      Authorization: 'Bearer test_' + login, Origin: 'https://example.com',
      ...(username && { 'X-Cloud-Username': username }),
      ...(run && { 'X-Cloud-Scan': run })
    }
  });
  const read = async login => {
    const response = await runtime.dispatchFetch('https://example.com/api/cloud/' + login);
    assert.equal(response.status, 200);
    return response.json();
  };
  return { runtime, send, read };
}

test('two accounts reuse a public list but see different counts, expired rows refresh and cleanup runs', async t => {
  let calls = 0;
  const { runtime, send } = setup(t, (url, login) => {
    if (url.pathname === '/users/' + login + '/starred') return Response.json([repo(42, 'demo')]);
    if (url.pathname === '/repos/org/demo/contributors') {
      calls++;
      assert.equal(url.searchParams.get('per_page'), '30');
      return Response.json([{ id: 1, contributions: 17, login: 'alfa' }, { id: 2, contributions: 5, login: 'bravo' }]);
    }
    return new Response(null, { status: 404 });
  });
  for (const [login, count, hits] of [['alfa', 17, 0], ['bravo', 5, 1]]) {
    const response = await send(login);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
    const body = await response.json();
    assert.equal(body.hits, hits);
    assert.equal(body.repos[0].contributions, count);
    assert.equal(body.cacheError, false);
    assert.doesNotMatch(JSON.stringify(body), /Bearer|test_alfa|test_bravo|omit-this/);
  }
  assert.equal(calls, 1);
  const db = await runtime.getD1Database('CONTRIBUTORS');
  const row = await db.prepare('SELECT * FROM contributors').first();
  assert.deepEqual(row, { repo_id: 42, counts: '[[1,17],[2,5]]', expires: row.expires });
  assert.ok(Math.abs(row.expires - Date.now() / 1000 - 86400) < 10);
  await db.prepare('UPDATE contributors SET expires = 1').run();
  assert.equal((await (await send()).json()).hits, 0);
  assert.equal(calls, 2);
  await db.prepare('UPDATE contributors SET expires = 1').run();
  await (await runtime.getWorker()).scheduled();
  assert.equal(await db.prepare('SELECT COUNT(*) AS n FROM contributors').first('n'), 0);
});

test('one token can scan two profiles with separate stars, counts and forks using the same cache', async t => {
  const shared = repo(10, 'shared', { topics: [] });
  let calls = 0;
  const { send } = setup(t, (url, login) => {
    assert.equal(login, 'alfa');
    switch (url.pathname) {
      case '/users/BrAvO': return Response.json({ login: 'bravo', id: 2, type: 'User' });
      case '/users/alfa/starred': return Response.json([shared]);
      case '/users/bravo/starred': return Response.json([shared, repo(11, 'extra'), repo(12, 'hidden', { private: true })]);
      case '/repos/org/shared/contributors':
        calls++;
        return Response.json([{ id: 1, contributions: 17 }, { id: 2, contributions: 5 }]);
      case '/repos/org/extra/contributors': return Response.json([{ id: 2, contributions: 3 }]);
      case '/repos/alfa/shared': return Response.json(repo(20, 'shared', { topics: ['from-alfa'] }));
      case '/repos/bravo/shared': return Response.json(repo(21, 'shared', { topics: ['from-bravo'] }));
      default: return new Response(null, { status: 404 });
    }
  });
  const own = await (await send('alfa')).json();
  assert.equal(own.user, 'alfa');
  assert.equal(own.repos[0].contributions, 17);
  assert.deepEqual(own.repos[0].topics, ['from-alfa']);
  const other = await (await send('alfa', 1, 'BrAvO')).json();
  assert.equal(other.user, 'bravo');
  assert.equal(other.checked, 2);
  assert.equal(other.hits, 1);
  assert.deepEqual(other.repos.map(r => [r.name, r.contributions, r.topics]), [
    ['org/shared', 5, ['from-bravo']], ['org/extra', 3, ['test']]
  ]);
  assert.equal(calls, 1);
  assert.doesNotMatch(JSON.stringify(other), /alfa|hidden/);
});

test('malformed, unknown and organization logins never fall back to the token owner', async t => {
  const requests = [];
  const { send } = setup(t, url => {
    requests.push(url.pathname);
    if (url.pathname === '/users/org') return Response.json({ login: 'org', id: 99, type: 'Organization' });
    return new Response(null, { status: 404 });
  });
  for (const bad of ['../alfa', 'name?other', 'a'.repeat(40)]) {
    assert.equal((await send('alfa', 1, bad)).status, 400);
  }
  assert.equal((await send('alfa', 1, 'missing')).status, 404);
  assert.equal((await send('alfa', 1, 'org')).status, 422);
  assert.deepEqual(requests, ['/users/missing', '/users/org']);
});

test('keep nonmatches, empty lists and fork handling separate, skip private and unavailable repositories', async t => {
  const requests = [];
  const { runtime, send } = setup(t, (url, login) => {
    requests.push(url.pathname);
    if (url.pathname.endsWith('/starred')) {
      return Response.json([
        repo(1, 'shared', { topics: [] }), repo(2, 'empty'), repo(3, 'removed'),
        repo(4, 'hidden', { private: true }), repo(5, 'internal', { visibility: 'internal' }),
        repo(6, 'closed', { topics: [], private: login === 'bravo' })
      ], { headers: { Link: '<https://api.github.com/user/12/starred?page=2>; rel="next", <https://api.github.com/user/12/starred?page=9>; rel="last"' } });
    }
    if (url.pathname === '/repos/org/shared/contributors') return Response.json([{ id: 2, contributions: 7 }]);
    if (url.pathname === '/repos/bravo/shared') return Response.json(repo(8, 'shared', { topics: ['fork-topic'] }));
    if (url.pathname === '/repos/org/closed/contributors') return Response.json([{ id: 1, contributions: 3 }, { id: 2, contributions: 2 }]);
    if (url.pathname === '/repos/alfa/closed') return Response.json({ private: true, topics: ['secret'] });
    if (url.pathname === '/repos/org/empty/contributors') return new Response(null, { status: 204 });
    return new Response(null, { status: 404 });
  });
  const a = await (await send()).json();
  assert.equal(a.next, 2);
  assert.equal(a.last, 9);
  assert.equal(a.skipped, 1);
  assert.equal(a.checked, 4);
  assert.equal(a.repos.length, 1);
  assert.deepEqual(a.repos[0].topics, []);
  const b = await (await send('bravo')).json();
  assert.equal(b.checked, 3);
  assert.equal(b.hits, 2);
  assert.equal(b.repos.length, 1);
  assert.deepEqual(b.repos[0].topics, ['fork-topic']);
  assert.equal(b.repos[0].source, 'fork');
  assert.ok(!requests.some(path => /hidden|internal/.test(path)));
  const db = await runtime.getD1Database('CONTRIBUTORS');
  assert.equal(await db.prepare('SELECT count(*) AS n FROM contributors').first('n'), 3);
});

test('invalid requests and GitHub errors fail without caching or returning upstream details', async t => {
  let code = 401;
  const { runtime, send } = setup(t, () =>
    new Response('private upstream message', { status: code, headers: { 'retry-after': '60' } }));
  const path = 'https://example.com/api/scan';
  assert.equal((await runtime.dispatchFetch(path, { method: 'POST' })).status, 401);
  assert.equal((await runtime.dispatchFetch(path)).status, 405);
  assert.equal((await send('alfa', -1)).status, 400);
  assert.equal((await runtime.dispatchFetch(path, { method: 'POST', headers: { Origin: 'https://other.example' } })).status, 403);
  for (const status of [401, 429, 503]) {
    code = status;
    const res = await send();
    assert.equal(res.status, status === 503 ? 502 : status);
    const body = await res.json();
    assert.doesNotMatch(body.error, /private upstream message/);
    if (status === 429) assert.ok(body.retryAt > Date.now());
  }
});

test('profile links serve the app and distinguish an absent cloud from the bundled example', async t => {
  const { runtime, read } = setup(t, () => assert.fail('A public read must not contact GitHub'));
  for (const path of ['/', '/Test-User', '/bravo/']) {
    const response = await runtime.dispatchFetch('https://example.com' + path);
    assert.equal(response.status, 200);
    assert.match(await response.text(), /id="generate"/);
  }
  assert.deepEqual(await read('bravo'), { data: null });
  const demo = await read('Namin');
  assert.equal(demo.data.user, 'namin');
  assert.ok(demo.example && demo.data.repos.length);
  for (const path of ['/api/unknown', '/api/cloud/a/b', '/invalid.name', '/api/cloud/a%2Fb']) {
    assert.equal((await runtime.dispatchFetch('https://example.com' + path)).status, 404);
  }
  assert.equal((await runtime.dispatchFetch('https://example.com/api/cloud/alfa', { method: 'POST' })).status, 405);
});

test('authenticated pages publish one complete public snapshot, never a partial refresh', async t => {
  let pages = 0, generation = 1;
  const { runtime, send, read } = setup(t, url => {
    if (url.pathname === '/users/bravo') return Response.json({ id: 2, login: 'Bravo', type: 'User' });
    if (url.pathname === '/users/Bravo/starred') {
      pages++;
      const number = Number(url.searchParams.get('page'));
      const project = repo(number, 'project-' + number, {
        topics: ['both', 'once-' + number], description: 'version ' + generation
      });
      const headers = number === 1 ? { Link: '<https://api.github.com/starred?page=2>; rel="next"' } : {};
      return Response.json([project, repo(80, 'secret', { private: true })], { headers });
    }
    if (url.pathname.endsWith('/contributors')) return Response.json([{ id: 2, contributions: 7 }]);
    if (url.pathname.startsWith('/repos/Bravo/')) return Response.json(repo(12, 'fork'));
    return new Response(null, { status: 404 });
  });
  const first = await (await send('alfa', 1, 'bravo', 'start')).json();
  assert.equal(first.saved, false);
  assert.equal(first.next, 2);
  assert.ok(first.run);
  assert.equal((await read('bravo')).data, null);
  assert.equal((await send('alfa', 3, 'bravo', first.run)).status, 409);
  assert.equal((await send('alfa', 2, '', first.run)).status, 409);
  assert.equal((await send('alfa', 2, 'bravo', 'start')).status, 400);
  const last = await (await send('alfa', 2, 'bravo', first.run)).json();
  assert.equal(last.saved, true);
  const retry = await (await send('alfa', 2, 'bravo', first.run)).json();
  assert.deepEqual(retry.repos, last.repos);
  assert.equal(retry.saved, true);
  const published = await read('BRAVO');
  assert.equal(pages, 2);
  assert.equal(published.checked, 2);
  assert.equal(published.data.date, last.date);
  assert.equal(published.data.user, 'Bravo');
  assert.deepEqual(published.data.repos.map(r => [r.name, r.topics]), [
    ['org/project-1', ['both']], ['org/project-2', ['both']]
  ]);
  assert.doesNotMatch(JSON.stringify(published), /secret|test_alfa|run|account|source|Bearer/);
  generation++;
  const refresh = await (await send('alfa', 1, 'bravo', 'start')).json();
  assert.notEqual(refresh.run, first.run);
  assert.deepEqual(await read('bravo'), published);
  const db = await runtime.getD1Database('CONTRIBUTORS');
  const rows = await db.prepare('SELECT * FROM cloud_pages').all();
  assert.doesNotMatch(JSON.stringify(rows.results), /secret|test_alfa|Bearer|omit-this/);
  await db.prepare('UPDATE cloud_pages SET created = 0').run();
  await (await runtime.getWorker()).scheduled();
  assert.equal(await db.prepare('SELECT count(*) AS n FROM cloud_pages').first('n'), 2);
  assert.deepEqual(await read('bravo'), published);
  assert.equal((await send('alfa', 2, 'bravo', refresh.run)).status, 409);
  const next = await (await send('alfa', 1, 'bravo', 'start')).json();
  await send('alfa', 2, 'bravo', next.run);
  assert.deepEqual((await read('bravo')).data.repos.map(r => r.description), ['version 2', 'version 2']);
});

test('a failed publish rolls back the last page and the client can retry it', async t => {
  const { runtime, send, read } = setup(t, url => {
    if (url.pathname.endsWith('/starred')) {
      if (url.searchParams.get('page') === '1') {
        return Response.json([repo(1, 'first')], { headers: { Link: '<https://api.github.com/starred?page=2>; rel="next"' } });
      }
      return Response.json([repo(2, 'second')]);
    }
    if (url.pathname.endsWith('/contributors')) return Response.json([{ id: 1, contributions: 9 }]);
    return new Response(null, { status: 404 });
  });
  const first = await (await send('alfa', 1, '', 'start')).json();
  const db = await runtime.getD1Database('CONTRIBUTORS');
  await db.prepare("CREATE TRIGGER fail_publish BEFORE INSERT ON clouds BEGIN SELECT RAISE(ABORT, 'unavailable'); END").run();
  const failed = await (await send('alfa', 2, '', first.run)).json();
  assert.equal(failed.saveError, true);
  assert.equal(failed.repos[0].name, 'org/second');
  assert.equal((await read('alfa')).data, null);
  assert.equal(await db.prepare('SELECT count(*) AS n FROM cloud_pages').first('n'), 1);
  await db.prepare('DROP TRIGGER fail_publish').run();
  assert.ok((await (await send('alfa', 2, '', first.run)).json()).saved);
  assert.equal((await read('alfa')).data.repos.length, 2);
});

test('save a completed scan with zero matches, ignore legacy requests and unavailable stars', async t => {
  let visible = true;
  const { send, read } = setup(t, url => {
    if (url.pathname.endsWith('/starred')) return Response.json(visible ? [repo(1, 'public')] : []);
    return Response.json([{ id: 2, contributions: 7 }]);
  });
  await send('alfa');
  assert.equal((await read('alfa')).data, null);
  const finished = await (await send('alfa', 1, '', 'start')).json();
  assert.equal(finished.saved, true);
  const empty = await read('alfa');
  assert.equal(empty.checked, 1);
  assert.deepEqual(empty.data.repos, []);
  visible = false;
  assert.equal((await (await send('alfa', 1, '', 'start')).json()).saved, false);
  assert.deepEqual(await read('alfa'), empty);
});
