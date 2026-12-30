import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { scan, standaloneHtml } from '../public/scan.js';

test('scan across pages before filtering singletons, deduplicate by repo ID and exclude scan metadata', async t => {
  const pages = [
    { next: 2, last: 2, repos: [
      { id: 1, source: 'upstream', topics: ['alpha', 'once'] },
      { id: 2, source: 'direct', topics: ['solo'] }
    ] },
    { next: null, repos: [
      { id: 2, source: 'direct', topics: ['solo'] },
      { id: 3, source: 'fork', topics: ['alpha', 'beta'] }
    ] }
  ];
  let count = 0;
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    assert.equal(url, '/api/scan?page=' + (count + 1));
    assert.equal(opts.headers.Authorization, 'Bearer sample');
    assert.equal(opts.headers['X-Cloud-Username'], undefined);
    assert.equal(opts.headers['X-Cloud-Scan'], count === 0 ? 'start' : 'run-id');
    assert.equal(opts.cache, 'no-store');
    return Response.json({ user: 'me', run: 'run-id', saved: count === 1, hits: 1, checked: 3, skipped: 0, cacheError: false, ...pages[count++] });
  });
  const events = [];
  const result = await scan('sample', new AbortController().signal, info => events.push(info));
  assert.deepEqual(result.data.repos.map(r => r.topics), [['alpha'], ['solo'], ['alpha','beta']]);
  assert.equal(result.hits, 2);
  assert.equal(result.saved, true);
  assert.equal(events.at(-1).found, 3);
  assert.equal(events.at(-1).last, 2);
  assert.doesNotMatch(JSON.stringify(result.data), /source|sample|hits/);
});

test('send the selected username on each page and use GitHub’s spelling in the cloud', async t => {
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    assert.equal(url, '/api/scan?page=' + ++calls);
    assert.equal(opts.headers.Authorization, 'Bearer sample');
    assert.equal(opts.headers['X-Cloud-Username'], 'BrAvO');
    return Response.json({ user: 'bravo', run: 'run-id', hits: 0, checked: 0, skipped: 0, repos: [], next: calls === 1 ? 2 : null });
  });
  const events = [];
  const result = await scan('sample', new AbortController().signal, info => events.push(info.user), '  @BrAvO ');
  assert.deepEqual(events, ['bravo', 'bravo']);
  assert.equal(result.data.user, 'bravo');
});

test('reject invalid usernames locally and refuse a response for a different account', async t => {
  const request = t.mock.method(globalThis, 'fetch', async () => Response.json({ user: 'alfa', repos: [] }));
  const run = username => scan('sample', new AbortController().signal, () => {}, username);
  for (const bad of ['@', '@@bravo', 'https://github.com/bravo', 'a'.repeat(40)]) {
    await assert.rejects(run(bad), /username/);
  }
  assert.equal(request.mock.callCount(), 0);
  await assert.rejects(run('bravo'), /results changed/);
});

test('project text round-trips as data in the downloaded HTML', () => {
  const data = { description: '</script><p>example</p>' };
  const html = standaloneHtml(data, '<main></main>', '', '', '');
  assert.ok(!html.includes(data.description));
  assert.deepEqual(JSON.parse(html.split('id="cloud-data">')[1].split('</script>')[0]), data);
});

test('the shared viewer and its offline export link back to the official generator', () => {
  const asset = name => readFileSync('public/' + name, 'utf8');
  const view = asset('view.html');
  const html = standaloneHtml({ user: 'me', repos: [] }, view, asset('cloud.css'), asset('cloud.js'), asset('map.js'));
  assert.match(html, /function createMap\(/);
  assert.doesNotMatch(html, /^import /m);
  const link = 'href="https://github-contribution-cloud.reflective.ink/"';
  assert.ok(view.includes(link));
  assert.ok(html.includes(link));
  assert.match(html, /Make your own cloud/);
  assert.doesNotMatch(html, /id="token"|Authorization|\/api\/scan/);
});

test('retry only the pending page and keep a downloadable result on a failed final write', async t => {
  const checkpoint = {}, requests = [];
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    requests.push([url, opts.headers['X-Cloud-Scan']]);
    const page = Number(url.at(-1));
    const data = {
      user: 'me', hits: 0, checked: 2, skipped: 0, run: 'existing-run', next: page === 1 ? 2 : null,
      repos: [{ id: page, name: 'me/project' + page, topics: ['test'] }]
    };
    if (requests.length === 2) throw new TypeError('offline');
    if (requests.length === 3) return Response.json({ ...data, saveError: true });
    return Response.json({ ...data, saved: page === 2 });
  });
  const resume = () => scan('token-only-for-this-call', new AbortController().signal, () => {}, '', checkpoint);
  await assert.rejects(resume(), /offline/);
  assert.equal(checkpoint.page, 2);
  assert.doesNotMatch(JSON.stringify(checkpoint), /token-only-for-this-call/);
  const offline = await resume();
  assert.equal(offline.saved, false);
  assert.equal(offline.data.repos.length, 2);
  const success = await resume();
  assert.equal(success.checked, 4);
  assert.equal(success.saved, true);
  assert.deepEqual(offline.data.repos, success.data.repos);
  assert.deepEqual(requests, [
    ['/api/scan?page=1', 'start'],
    ...Array(3).fill(['/api/scan?page=2', 'existing-run'])
  ]);
});
