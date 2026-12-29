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

test('project text round-trips as data in the downloaded HTML', () => {
  const data = { description: '</script><p>example</p>' };
  const html = standaloneHtml(data, '<main></main>', '', '');
  assert.ok(!html.includes(data.description));
  assert.deepEqual(JSON.parse(html.split('id="cloud-data">')[1].split('</script>')[0]), data);
});
