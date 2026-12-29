const format = n => n.toLocaleString('en-US');
const compact = n => n < 1000 ? String(n) : (n / 1000).toFixed(1).replace(/\.0$/, '') + 'k';
const icon = name => '<svg aria-hidden="true"><use href="#' + name + '"/></svg>';

// Topics describe the subject of a project. Languages come from the separate
// primary-language field, so a Scheme project can have a Scala topic.
const groups = {
  languages: ['Language tags', '#9585fa', '#c6bcff'],
  ai: ['AI & ML', '#ff855b', '#ffb593'],
  programming: ['Programming', '#4acd9f', '#a0efd1'],
  logic: ['Logic & proofs', '#ffc445', '#ffe79a'],
  other: ['Other', '#65afff', '#addbff']
};
const categories = new Map();
function categorize(group, topics) {
  for (const topic of topics.split(' ')) categories.set(topic, group);
}
categorize('languages', 'bash c c# c++ clojure common-lisp coq dafny dart elixir erlang fortran fsharp go haskell java javascript julia kotlin lisp lua matlab minikanren objective-c ocaml perl php prolog python r racket ruby rust scala scheme shell swift typescript lean lean4 rocq twelf');
categorize('ai', 'deep-learning artificial-intelligence generative-ai gpt openai pytorch tensorflow nlp ai ai-agents llm reasoning meta-reasoning monte-carlo-tree-search machine-learning data-science discovery-system a-star-search chatgpt claude-code debate expert-system fact-checking jax mcp neuro-symbolic ollama');
categorize('logic', 'verification logic-programming binders synthesis meta-theory constraints logic proofsketcher smt truth-maintenance argument-debugger coq-formalization first-order-logic frama-c plt-redex theorem-prover');
categorize('programming', 'web-development react reactjs nodejs frontend backend framework api wasm devtools compilers reflection towers generative-programming metaprogramming collapsing-towers multi-stage-programming oop meta abstract-interpretation compiler compiler-construction differentiable-programming interpreters jit program-transformations unsound x86');

const titles = {
  ai: 'AI', llm: 'LLMs', minikanren: 'miniKanren', 'multi-stage-programming': 'Staging',
  'ncats-translator': 'NCATS', oop: 'OOP',
  'common-lisp': 'Common Lisp', javascript: 'JavaScript', typescript: 'TypeScript',
  lemmascript: 'LemmaScript', 'ai-agents': 'AI agents', chatgpt: 'ChatGPT', 'claude-code': 'Claude Code',
  'frama-c': 'Frama-C', github: 'GitHub', lean4: 'Lean 4', reactjs: 'ReactJS', jupyterhub: 'JupyterHub',
  jupyterlab: 'JupyterLab', jit: 'JIT', smt: 'SMT', cli: 'CLI', mcp: 'MCP', jax: 'JAX', x86: 'x86',
  'plt-redex': 'PLT Redex', 'a-star-search': 'A* search', 'monte-carlo-tree-search': 'Monte Carlo tree search'
};
const languageColors = {
  Scheme: '#bd214b', Python: '#3775a9', Scala: '#da343b', Clojure: '#58ac43', 'Common Lisp': '#3fb68b',
  TypeScript: '#3178c6', JavaScript: '#f1d744', HTML: '#e34c26', C: '#777878', Dafny: '#767aea',
  Racket: '#3175be', 'Rocq Prover': '#b7955c', Coq: '#b7955c', 'Jupyter Notebook': '#ed8b25',
  'Emacs Lisp': '#b060a5', 'C++': '#ef669b', Lean: '#705ecc', Prolog: '#813119', Rust: '#d08558',
  TeX: '#3d7867', Java: '#b07219', 'Standard ML': '#db643b', OCaml: '#eca032'
};
function topicTitle(key) {
  return Object.hasOwn(titles, key) ? titles[key] : key[0].toUpperCase() + key.slice(1).replaceAll('-', ' ');
}
const languageColor = language => languageColors[language] || '#9786fd';
const normalize = s => s.toLowerCase().replaceAll('-', ' ');

function aggregate(repos, mode, category, metric) {
  const grouped = new Map();
  for (const repo of repos) {
    for (const key of repo[mode]) {
      const group = categories.get(key) || 'other';
      if (category && group !== category) continue;
      if (!grouped.has(key)) {
        const isTopic = mode === 'topics';
        const color = isTopic ? groups[group][1] : languageColor(key);
        grouped.set(key, {
          key, title: isTopic ? topicTitle(key) : key, color,
          fill: isTopic ? color : 'color-mix(in srgb, ' + color + ' 68%, white)',
          light: isTopic ? groups[group][2] : 'color-mix(in srgb, ' + color + ' 32%, white)',
          repos: [], stars: 0, contributions: 0
        });
      }
      const node = grouped.get(key);
      node.repos.push(repo);
      node.stars += repo.stars;
      node.contributions += repo.contributions;
    }
  }
  const items = [...grouped.values()];
  for (const node of items) node.value = metric === 'repos' ? node.repos.length : node[metric];
  return items.sort((a, b) => b.value - a.value || a.key.localeCompare(b.key));
}

// Place each circle tangent to two existing circles. Favor the candidate
// nearest the center in the panel's aspect ratio, then fit the whole cluster.
function pack(items, width, height, metric) {
  const power = { repos: .61, stars: .32, contributions: .34 }[metric];
  const weights = items.map(item => Math.max(1, item.value) ** power);
  const gap = Math.min(10, width / 99, height / 65);
  const unit = Math.sqrt(.63 * width * height / (Math.PI * weights.reduce((sum, r) => sum + r * r, 0)));
  const circles = [];
  for (const weight of weights) {
    const r = Math.max(weight * unit, 7, weights[0] * unit * .08) + gap / 2;
    const first = circles[0];
    if (!first) {
      circles.push({ x: -.46 * r, y: .13 * r, r });
      continue;
    }
    if (circles.length === 1) {
      const angle = width > height ? -.32 : -1.18;
      circles.push({ x: first.x + Math.cos(angle) * (r + first.r), y: first.y + Math.sin(angle) * (r + first.r), r });
      continue;
    }
    let best, score = Infinity;
    for (let i = 0; i < circles.length; i++) {
      const a = circles[i], ra = r + a.r;
      for (let j = 0; j < i; j++) {
        const b = circles[j], rb = r + b.r;
        const dx = b.x - a.x, dy = b.y - a.y, d2 = dx * dx + dy * dy;
        if (d2 > (ra + rb) ** 2) continue;
        const t = (d2 + ra * ra - rb * rb) / (2 * d2);
        const offset = Math.sqrt(Math.max(0, ra * ra / d2 - t * t));
        for (const side of [-offset, offset]) {
          const x = a.x + t * dx - side * dy, y = a.y + t * dy + side * dx;
          const distance = (x / width) ** 2 + (y / height) ** 2;
          if (distance >= score) continue;
          if (circles.some(c => (c.x - x) ** 2 + (c.y - y) ** 2 < (c.r + r) ** 2 - .001)) continue;
          best = { x, y, r };
          score = distance;
        }
      }
    }
    circles.push(best);
  }
  const minX = Math.min(...circles.map(c => c.x - c.r)), maxX = Math.max(...circles.map(c => c.x + c.r));
  const minY = Math.min(...circles.map(c => c.y - c.r)), maxY = Math.max(...circles.map(c => c.y + c.r));
  const scale = Math.min(width / (maxX - minX), height / (maxY - minY), .23 * Math.min(width, height) / circles[0].r);
  return circles.map(c => ({
    x: (c.x - (minX + maxX) / 2) * scale,
    y: (c.y - (minY + maxY) / 2) * scale,
    diameter: (2 * c.r - gap) * scale
  }));
}

const textMeasure = document.createElement('canvas').getContext('2d');
textMeasure.font = 'bold 100px ' + getComputedStyle(document.body).fontFamily;
// Preserve the full name in the tooltip, accessible name and list.
const shortNames = {
  'paper-implementations': ['Paper impls.'], 'logic-programming': ['Logic prog.'],
  'generative-programming': ['Generative prog.', 'Gen. prog.'],
  'monte-carlo-tree-search': ['MCTS'], metaprogramming: ['Meta- programming', 'Meta- prog.'],
  verification: ['Verif.'], minikanren: ['mini Kanren'], reflection: ['Refl.'],
  'machine-learning': ['ML'], 'data-science': ['Data sci.'], 'Jupyter Notebook': ['Jupyter'],
  'Rocq Prover': ['Rocq'], JavaScript: ['JS'], TypeScript: ['TS'], lemmascript: ['Lemma Script']
};
function labelBubble(item, diameter) {
  const button = item.button;
  function fit(text) {
    const lines = text.split(' ');
    const longest = Math.max(...lines.map(line => textMeasure.measureText(line).width / 100 - .025 * line.length));
    const size = Math.min(46, Math.max(11, diameter * .201), diameter * .8 / longest, diameter * .56 / lines.length);
    return { size, text: lines.join('\n') };
  }
  let label = fit(item.title);
  if (Object.hasOwn(shortNames, item.key)) {
    for (const text of shortNames[item.key]) {
      if (label.size >= 10.5) break;
      label = fit(text);
    }
  }
  const { size, text } = label;
  const showName = size >= 10 && diameter >= 39;
  button.firstChild.textContent = showName ? text : '';
  button.style.fontSize = size + 'px';
  const count = button.lastChild;
  count.textContent = showName && diameter >= 54 ? compact(item.value) : '';
  count.style.fontSize = Math.max(11, Math.min(20, diameter * .114)) + 'px';
  count.hidden = !count.textContent;
  button.classList.toggle('subtle', !showName);
}


export function mountCloud(snapshot, standalone = false) {
  const data = structuredClone(snapshot);
  const $ = id => document.getElementById(id);
  const profile = $('profile');
  profile.href = 'https://github.com/' + encodeURIComponent(data.user);
  profile.querySelector('span').textContent = '@' + data.user;
  document.title = 'Contribution Cloud · @' + data.user;

  for (const repo of data.repos) {
    repo.languages = repo.language ? [repo.language] : [];
    repo.search = normalize([repo.name, repo.description, repo.language, ...repo.topics, ...repo.topics.map(topicTitle)].join(' '));
  }
  $('skip').onclick = () => $('repo-heading').focus();
  $('scope').textContent = 'This snapshot covers ' + data.repos.length + ' public repositories starred by @' +
    data.user + ' where GitHub lists them among the first 30 contributors.';
  $('coverage').textContent = data.repos.filter(r => r.topics.length).length + ' have topics in the cloud, including tags from personal forks when the upstream has none. Colors group topics by subject. Languages use GitHub’s primary language for each repository.';
  $('snapshot').textContent = 'GitHub snapshot · ' + new Date(data.date + 'T00:00:00Z').toLocaleDateString('en-US', {
    month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC'
  });
  if (data.skipped) $('snapshot').textContent += ' · ' + data.skipped + ' unavailable repositories skipped';
  $('about').onclick = () => $('info').showModal();
  $('close').onclick = () => $('info').close();
  $('theme').onclick = () => {
    const dark = document.documentElement.classList.toggle('dark');
    $('theme').setAttribute('aria-pressed', dark);
    $('theme').innerHTML = icon(dark ? 'sun' : 'moon');
  };

  if (document.documentElement.classList.contains('dark')) {
    $('theme').setAttribute('aria-pressed', 'true');
    $('theme').innerHTML = icon('sun');
  }
  let mode = data.repos.some(r => r.topics.length) ? 'topics' : 'languages', category = null, selected = null, listView = false;
  let nodes = [], matches = [], ranked = [];
  function rankGroups() {
    ranked = aggregate(matches, mode, category, metric.value);
    nodes = listView ? ranked : ranked.slice(0, 125);
    $('show-all').hidden = listView || ranked.length <= 125;
  }
  $('show-all').onclick = () => $('view').click();
  const field = $('field'), bubbles = $('bubbles'), tip = $('tip');
  const metric = $('metric'), sort = $('sort'), query = $('query');

  let zoom = 1, panX = 0, panY = 0;
  function position() {
    const w = field.clientWidth, h = field.clientHeight;
    panX = Math.max(-w * (zoom - 1) / 2, Math.min(w * (zoom - 1) / 2, panX));
    panY = Math.max(-h * (zoom - 1) / 2, Math.min(h * (zoom - 1) / 2, panY));
    bubbles.style.transform = 'translate(' + panX + 'px,' + panY + 'px)';
  }
  function draw() {
    if (listView || !nodes.length || !field.clientWidth) return;
    tip.hidden = true;
    const w = field.clientWidth, h = field.clientHeight;
    const layout = pack(nodes, Math.max(1, w - Math.min(60, w * .08)), Math.max(1, h - 32), metric.value);
    nodes.forEach((item, i) => {
      const { x, y, diameter } = layout[i];
      Object.assign(item.button.style, {
        left: w / 2 + x * zoom + 'px', top: h / 2 + y * zoom + 'px', width: diameter * zoom + 'px'
      });
      labelBubble(item, diameter * zoom);
    });
    field.classList.toggle('zoomed', zoom > 1);
    $('out').disabled = zoom <= 1;
    $('in').disabled = zoom >= 5;
    position();
  }
  const observer = new ResizeObserver(draw);
  observer.observe(field);
  function setZoom(value) {
    const next = Math.max(1, Math.min(5, value));
    panX *= next / zoom;
    panY *= next / zoom;
    zoom = next;
    draw();
  }
  $('in').onclick = () => setZoom(zoom * 1.5);
  $('out').onclick = () => setZoom(zoom / 1.5);
  $('fit').onclick = () => setZoom(1);

  let drag = null;
  field.onpointerdown = e => {
    if (zoom > 1 && e.button === 0) drag = { x: e.clientX, y: e.clientY, panX, panY };
  };
  field.onpointermove = e => {
    if (!drag) return;
    if (!e.buttons) { drag = null; return; }
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (!field.hasPointerCapture(e.pointerId) && Math.hypot(dx, dy) < 4) return;
    field.setPointerCapture(e.pointerId);
    field.classList.add('dragging');
    tip.hidden = true;
    panX = drag.panX + dx;
    panY = drag.panY + dy;
    position();
  };
  field.onpointerup = field.onpointercancel = () => {
    drag = null;
    field.classList.remove('dragging');
  };
  function showTip(node) {
    if (drag || listView) return;
    tip.textContent = node.title;
    const stats = document.createElement('p');
    stats.textContent = node.repos.length + (node.repos.length === 1 ? ' repo' : ' repos') + '  ·  ' +
      format(node.contributions) + ' contributions  ·  ' + format(node.stars) + ' stars';
    tip.append(stats);
    tip.hidden = false;
    const rect = node.button.getBoundingClientRect(), box = field.getBoundingClientRect();
    const left = rect.x - box.x + (rect.width - tip.offsetWidth) / 2;
    const above = rect.top - box.top - tip.offsetHeight - 10;
    tip.style.left = Math.max(6, Math.min(field.clientWidth - tip.offsetWidth - 6, left)) + 'px';
    tip.style.top = Math.max(6, Math.min(field.clientHeight - tip.offsetHeight - 6, above > 6 ? above : rect.bottom - box.top + 10)) + 'px';
  }

  function highlight(repo) {
    const keys = repo ? repo[mode] : selected?.repos.flatMap(r => r[mode]);
    const related = new Set(keys);
    const dim = nodes.some(node => related.has(node.key));
    for (const node of nodes) {
      node.button.classList.toggle('dim', dim && !related.has(node.key));
      node.button.setAttribute('aria-pressed', node === selected);
    }
  }

  function choose(node) {
    selected = node === selected ? null : node;
    tip.hidden = true;
    highlight();
    renderRepos();
    const fragment = selected ? '#' + mode + '=' + encodeURIComponent(selected.key) : '';
    if (standalone) history.replaceState(null, '', location.href.split('#')[0] + fragment);
  }
  $('selection').onclick = () => choose(null);

  function makeButton(node) {
    const button = document.createElement('button');
    node.button = button;
    button.className = listView ? 'index-row row' : 'bubble';
    button.style.setProperty('--color', listView ? node.color : node.fill);
    button.style.setProperty('--light', node.light);
    button.setAttribute('aria-label', node.title + ', ' + format(node.value) + ' ' + metric.selectedOptions[0].text.toLowerCase());
    button.onclick = () => choose(node);
    if (listView) {
      button.innerHTML = '<i class="dot"></i><span></span><span></span>';
      button.children[1].textContent = node.title;
      button.lastChild.textContent = format(node.value);
    } else {
      button.innerHTML = '<span></span><span class="value"></span>';
      button.onpointerenter = event => { if (event.pointerType === 'mouse') showTip(node); };
      button.onfocus = () => {
        if (!button.matches(':focus-visible')) return;
        const rect = button.getBoundingClientRect(), box = field.getBoundingClientRect();
        if (rect.left < box.left || rect.right > box.right || rect.top < box.top || rect.bottom > box.bottom) setZoom(1);
        showTip(node);
      };
      button.onpointerleave = button.onblur = () => { tip.hidden = true; };
    }
    return button;
  }
  function renderChart() {
    const empty = !nodes.length;
    field.hidden = empty || listView;
    $('index').hidden = empty || !listView;
    $('empty-chart').hidden = !empty;
    $('empty-chart').textContent = matches.length && !category ?
      'No ' + mode + ' reported for these projects. Try the other view.' : 'No matching ' + mode;
    document.querySelector('.zoom').hidden = empty || listView;
    document.querySelector('.size > span').textContent = listView ? 'Rank by' : 'Size by';
    metric.setAttribute('aria-label', listView ? 'Rank groups by' : 'Size bubbles by');
    $('metric-label').textContent = metric.selectedOptions[0].text;
    $('view').setAttribute('aria-pressed', listView);
    $('view').title = listView ? 'Show cloud' : 'Show list';
    $('view').innerHTML = icon(listView ? 'cloud-icon' : 'list-icon');
    bubbles.replaceChildren();
    $('index').replaceChildren();
    const target = listView ? $('index') : bubbles;
    target.append(...nodes.map(makeButton));
    target.scrollTop = 0;
    setZoom(1);
    highlight();
  }

  function renderLegend() {
    const legend = $('legend');
    legend.replaceChildren();
    if (mode === 'languages') {
      const known = matches.filter(repo => repo.language).length;
      legend.textContent = known === matches.length ? 'Primary language on GitHub' :
        'Primary language reported for ' + known + ' of ' + matches.length + ' repositories';
      return;
    }
    for (const [id, [label, color]] of Object.entries(groups)) {
      const button = document.createElement('button');
      button.className = 'row';
      button.style.setProperty('--color', color);
      button.innerHTML = '<i class="dot"></i>' + label;
      button.setAttribute('aria-pressed', category === id);
      if (category === id) button.innerHTML += icon('cross');
      button.onclick = () => {
        category = category === id ? null : id;
        resetSelection();
      };
      legend.append(button);
    }
  }

  function repoLink(repo) {
    const a = document.createElement('a');
    a.className = 'repo';
    a.href = 'https://github.com/' + repo.name.split('/').map(encodeURIComponent).join('/');
    a.target = '_blank';
    a.rel = 'noopener';
    a.innerHTML = '<div class="row between repo-head"><div><span class="owner"></span><span class="name"></span></div>' +
      icon('arrow') + '</div><p></p><div class="row meta"></div>';
    const [owner, name] = repo.name.split('/');
    a.querySelector('.owner').textContent = owner + ' / ';
    a.querySelector('.name').textContent = name;
    if (repo.description) {
      a.querySelector('p').textContent = repo.description;
      a.querySelector('p').title = repo.description;
    } else a.querySelector('p').remove();
    const meta = a.lastChild;
    function detail(mark, text, description) {
      const span = document.createElement('span');
      span.className = 'row';
      span.innerHTML = mark;
      span.append(text);
      span.title = description;
      span.setAttribute('aria-label', description);
      meta.append(span);
    }
    if (repo.language) {
      meta.style.setProperty('--color', languageColor(repo.language));
      detail('<i class="dot"></i>', repo.language, repo.language);
    }
    detail(icon('star'), format(repo.stars), format(repo.stars) + ' stars');
    detail(icon('commit'), format(repo.contributions), format(repo.contributions) + ' contributions by @' + data.user);
    a.onmouseenter = a.onfocus = () => highlight(repo);
    a.onmouseleave = a.onblur = () => highlight();
    return a;
  }
  function renderRepos() {
    $('sort-label').textContent = sort.selectedOptions[0].text;
    const results = selected ? [...selected.repos] : [...matches];
    results.sort((a, b) => (sort.value === 'name' ? 0 : b[sort.value] - a[sort.value]) || a.name.localeCompare(b.name));
    $('repo-count').textContent = format(results.length);
    $('selection').hidden = !selected;
    if (selected) {
      $('selection').style.setProperty('--color', selected.color);
      $('selection').querySelector('span').textContent = selected.title;
      $('selection').setAttribute('aria-label', 'Clear ' + selected.title + ' filter');
    }
    const panel = $('repos');
    panel.replaceChildren(...results.map(repoLink));
    if (!results.length) {
      panel.innerHTML = '<div class="no-results">No matching repositories<br><button>Clear filters</button></div>';
      panel.querySelector('button').onclick = clearAll;
    }
    panel.scrollTop = 0;
  }

  function render(key) {
    const terms = normalize(query.value.trim()).split(/\s+/);
    matches = data.repos.filter(repo => terms.every(term => repo.search.includes(term)));
    rankGroups();
    for (const id of ['topics', 'languages']) {
      $(id).setAttribute('aria-pressed', id === mode);
      $(id).querySelector('span').textContent = id === mode ? ranked.length : new Set(matches.flatMap(r => r[id])).size;
    }
    if (category) matches = [...new Set(ranked.flatMap(node => node.repos))];
    selected = nodes.find(node => node.key === key) || null;
    renderLegend();
    renderChart();
    renderRepos();
  }
  function resetSelection() {
    if (standalone && location.hash) history.replaceState(null, '', location.href.split('#')[0]);
    render();
  }
  function closeSearch() {
    document.querySelector('header').classList.remove('searching');
    query.value = '';
    query.blur();
  }
  function clearAll() {
    category = null;
    closeSearch();
    resetSelection();
  }
  function openSearch() {
    document.querySelector('header').classList.add('searching');
    query.focus();
    query.select();
  }
  for (const id of ['topics', 'languages']) {
    $(id).onclick = () => {
      mode = id;
      category = null;
      resetSelection();
    };
  }
  metric.onchange = () => {
    // Follow the same topics as they change size and rank.
    const animate = !listView && !matchMedia('(prefers-reduced-motion: reduce)').matches;
    const previous = animate && new Map(nodes.map(n => [n.key, n.button.getBoundingClientRect()]));
    const key = selected?.key;
    rankGroups();
    selected = nodes.find(n => n.key === key) || null;
    renderChart();
    if (key && !selected) renderRepos();
    if (!animate) return;
    for (const node of nodes) {
      if (!previous.has(node.key)) continue;
      const from = previous.get(node.key), to = node.button.getBoundingClientRect();
      const x = from.x - to.x + (from.width - to.width) / 2;
      const y = from.y - to.y + (from.height - to.height) / 2;
      const start = 'translate(' + x + 'px,' + y + 'px) scale(' + from.width / to.width + ')';
      node.button.animate([
        { transform: 'translate(-50%, -50%) ' + start },
        { transform: 'translate(-50%, -50%)' }
      ], { duration: 360, easing: 'cubic-bezier(.22,.72,.24,1)' });
    }
  };
  sort.onchange = renderRepos;
  $('view').onclick = () => { listView = !listView; render(selected?.key); };
  $('open-search').onclick = openSearch;
  $('clear-query').onclick = () => { closeSearch(); resetSelection(); };
  query.oninput = resetSelection;
  function keyboard(e) {
    if ($('info').open || e.altKey || e.metaKey || e.ctrlKey) return;
    if (e.key === '/' && e.target !== query) {
      e.preventDefault();
      openSearch();
    }
    if (e.key === 'Escape') {
      if (selected) choose(null);
      else clearAll();
    }
  }
  document.addEventListener('keydown', keyboard);
  const link = new URLSearchParams(standalone ? location.hash.slice(1) : '');
  if (link.has('languages')) mode = 'languages';
  render(link.get(mode));
  return () => {
    observer.disconnect();
    document.removeEventListener('keydown', keyboard);
  };
}

// The landing page previews the example using the same geometry as the explorer.
export function preview(field, data) {
  const nodes = aggregate(data.repos, 'topics', null, 'repos').slice(0, 38);
  for (const node of nodes) {
    const el = document.createElement('span');
    el.className = 'bubble';
    el.style.setProperty('--color', node.fill);
    el.style.setProperty('--light', node.light);
    el.innerHTML = '<span></span><span class="value"></span>';
    node.button = el;
    field.append(el);
  }
  new ResizeObserver(() => {
    const w = field.clientWidth, h = field.clientHeight;
    if (!w || !h) return;
    const layout = pack(nodes, w - 12, h - 12, 'repos');
    nodes.forEach((node, i) => {
      const { x, y, diameter } = layout[i];
      Object.assign(node.button.style, {
        left: w / 2 + x + 'px', top: h / 2 + y + 'px', width: diameter + 'px'
      });
      labelBubble(node, diameter);
    });
  }).observe(field);
}
