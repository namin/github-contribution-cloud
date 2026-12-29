export function validUsername(name) {
  return typeof name === 'string' && name.length <= 39 && /^[a-z0-9]+(?:-[a-z0-9]+)*$/i.test(name);
}

// Apply the original singleton filter after all star pages have arrived.
export function snapshot(user, projects, skipped = 0, date = new Date().toISOString().slice(0, 10)) {
  projects = [...new Map(projects.map(repo => [repo.id, repo])).values()];
  const counts = new Map();
  for (const repo of projects) {
    for (const tag of repo.topics) counts.set(tag, (counts.get(tag) || 0) + 1);
  }
  const repos = projects.map(({ name, description, language, stars, contributions, topics, source }) => ({
    name, description, language, stars, contributions,
    topics: topics.filter(t => source !== 'upstream' || counts.get(t) > 1).sort()
  }));
  return { user, date, repos, skipped };
}
