import test from 'node:test';
import assert from 'node:assert/strict';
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
    assert.equal(opts.cache, 'no-store');
    return Response.json({ user: 'me', hits: 1, checked: 3, skipped: 0, cacheError: false, ...pages[count++] });
  });
  const events = [];
  const result = await scan('sample', new AbortController().signal, info => events.push(info));
  assert.deepEqual(result.data.repos.map(r => r.topics), [['alpha'], ['solo'], ['alpha','beta']]);
  assert.equal(result.hits, 2);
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
    return Response.json({ user: 'bravo', hits: 0, checked: 0, skipped: 0, repos: [], next: calls === 1 ? 2 : null });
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
  const html = standaloneHtml(data, '<main></main>', '', '');
  assert.ok(!html.includes(data.description));
  assert.deepEqual(JSON.parse(html.split('id="cloud-data">')[1].split('</script>')[0]), data);
});
