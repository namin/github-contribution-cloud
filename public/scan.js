// Apply the original singleton filter after all star pages have arrived.
export function snapshot(user, projects, skipped = 0) {
  const counts = new Map();
  for (const repo of projects) {
    for (const tag of repo.topics) counts.set(tag, (counts.get(tag) || 0) + 1);
  }
  const repos = projects.map(({ name, description, language, stars, contributions, topics, source }) => ({
    name, description, language, stars, contributions,
    topics: topics.filter(t => source !== 'upstream' || counts.get(t) > 1).sort()
  }));
  return { user, date: new Date().toISOString().slice(0, 10), repos, skipped };
}

export async function scan(token, signal, report, username = '') {
  const handle = username.trim();
  const target = handle.replace(/^@/, '');
  const headers = { Authorization: 'Bearer ' + token };
  if (handle) {
    if (target.length > 39 || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/i.test(target)) {
      throw new Error('Enter a GitHub username like octocat or @octocat.');
    }
    headers['X-Cloud-Username'] = target;
  }
  const projects = new Map();
  let user, last, page = 1, checked = 0, hits = 0, skipped = 0, cacheError = false;
  while (page) {
    const response = await fetch('/api/scan?page=' + page, {
      method: 'POST',
      headers,
      credentials: 'omit', redirect: 'error', cache: 'no-store', signal
    });
    if (!response.headers.get('content-type')?.includes('application/json')) {
      throw new Error('The scan service is unavailable. Please try again.');
    }
    const part = await response.json();
    if (!response.ok) {
      const suffix = part.retryAt ? ' ' + new Date(part.retryAt).toLocaleTimeString() + '.' : '';
      throw new Error((part.error || 'The scan could not finish.') + suffix);
    }
    if ((target && part.user.toLowerCase() !== target.toLowerCase()) ||
        (user && part.user !== user) || (part.next && part.next !== page + 1)) {
      throw new Error('GitHub’s results changed during the scan. Please try again.');
    }
    user = part.user;
    last = part.last || last;
    checked += part.checked;
    hits += part.hits;
    skipped += part.skipped;
    cacheError ||= part.cacheError;
    for (const repo of part.repos) projects.set(repo.id, repo);
    report({ user, page, last, checked, hits, found: projects.size });
    page = part.next;
  }
  return { data: snapshot(user, [...projects.values()], skipped), checked, hits, cacheError };
}

export function standaloneHtml(data, view, css, renderer) {
  // Only trusted static assets are embedded as markup. GitHub strings are
  // always JSON data, including descriptions containing closing script tags.
  const payload = JSON.stringify(data).replaceAll('<', '\\u003c');
  return [
    '<!doctype html><html lang="en"><head><meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<meta name="referrer" content="no-referrer"><title>Contribution Cloud</title>',
    '<style>', css, '</style></head><body>', view,
    '<script type="application/json" id="cloud-data">', payload, '</script>',
    '<script type="module">', renderer,
    "mountCloud(JSON.parse(document.getElementById('cloud-data').textContent), true);",
    '</script></body></html>'
  ].join('\n');
}
