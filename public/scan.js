import { snapshot, validUsername } from './snapshot.js';

// A retry in this tab can continue from the first unconfirmed page.
// The checkpoint holds public matches and a Worker-issued run ID, never the token.
export async function scan(token, signal, report, username = '', checkpoint = {}) {
  const handle = username.trim();
  const target = handle.replace(/^@/, '');
  if (handle && !validUsername(target)) throw new Error('Enter a GitHub username like octocat or @octocat.');
  if (!checkpoint.page || checkpoint.target !== target.toLowerCase()) {
    Object.assign(checkpoint, {
      target: target.toLowerCase(), user: null, run: 'start', page: 1, last: null,
      checked: 0, hits: 0, skipped: 0, cacheError: false, projects: new Map()
    });
  }
  const headers = { Authorization: 'Bearer ' + token };
  if (target) headers['X-Cloud-Username'] = target;
  while (true) {
    const { user, page, run, projects } = checkpoint;
    const response = await fetch('/api/scan?page=' + page, {
      method: 'POST', headers: { ...headers, 'X-Cloud-Scan': run },
      credentials: 'omit', redirect: 'error', cache: 'no-store', signal
    });
    if (!response.headers.get('content-type')?.includes('application/json')) {
      throw new Error('The scan service is unavailable. Please try again.');
    }
    const part = await response.json();
    if (!response.ok) {
      if (response.status === 409) checkpoint.page = 0;
      const suffix = part.retryAt ? ' ' + new Date(part.retryAt).toLocaleTimeString() + '.' : '';
      throw new Error((part.error || 'The scan could not finish.') + suffix);
    }
    if (!validUsername(part.user) || (target && part.user.toLowerCase() !== target.toLowerCase()) ||
        (user && part.user !== user) || (part.next && part.next !== page + 1)) {
      checkpoint.page = 0;
      throw new Error('GitHub’s results changed during the scan. Please try again.');
    }
    if (part.next && (!part.run || part.saveError)) {
      throw new Error('Could not save page ' + page + '. Please try again.');
    }
    const checked = checkpoint.checked + part.checked;
    const hits = checkpoint.hits + part.hits;
    const skipped = checkpoint.skipped + part.skipped;
    const cacheError = checkpoint.cacheError || part.cacheError;
    const last = part.last || checkpoint.last;
    if (!part.next) {
      // Keep the checkpoint unchanged if the final write failed, so we can retry it.
      const data = snapshot(part.user, [...projects.values(), ...part.repos], skipped, part.date);
      report({ user: part.user, page, last, checked, hits, found: data.repos.length });
      return { data, checked, hits, cacheError, saved: Boolean(part.saved) };
    }
    for (const repo of part.repos) projects.set(repo.id, repo);
    Object.assign(checkpoint, { user: part.user, run: part.run, page: part.next, last, checked, hits, skipped, cacheError });
    report({ user: part.user, page, last, checked, hits, found: projects.size });
  }
}

export function standaloneHtml(data, view, css, renderer, map) {
  // Only trusted static assets are embedded as markup. GitHub strings are
  // always JSON data, including descriptions containing closing script tags.
  const payload = JSON.stringify(data).replaceAll('<', '\\u003c');
  return [
    '<!doctype html><html lang="en"><head><meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<meta name="referrer" content="no-referrer"><title>Contribution Cloud</title>',
    '<style>', css, '</style></head><body>', view,
    '<script type="application/json" id="cloud-data">', payload, '</script>',
    '<script type="module">', map, renderer,
    "mountCloud(JSON.parse(document.getElementById('cloud-data').textContent), { createMap, standalone: true });",
    '</script></body></html>'
  ].join('\n');
}
