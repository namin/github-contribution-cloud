const format = n => n.toLocaleString('en-US');
const compact = n => n < 1000 ? String(n) : (n / 1000).toFixed(1).replace(/\.0$/, '') + 'k';
const icon = name => '<svg aria-hidden="true"><use href="#' + name + '"/></svg>';

// Topics describe the subject of a project. Languages come from the separate
// primary-language field, so a Scheme project can have a Scala topic.
const groups = {
  languages: ['Language tags', '#9585fa', '#c6bcff', '#bb62dc'],
  ai: ['AI & ML', '#ff855b', '#ffb593', '#ffa13c'],
  programming: ['Programming', '#4acd9f', '#a0efd1', '#249c97'],
  logic: ['Logic & proofs', '#ffc445', '#ffe79a', '#ec9740'],
  other: ['Other', '#65afff', '#addbff', '#45c5ea']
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

export function aggregate(repos, mode, category, metric) {
  const grouped = new Map();
  for (const repo of repos) {
    for (const key of new Set(repo[mode])) {
      const group = categories.get(key) || 'other';
      if (category && group !== category) continue;
      if (!grouped.has(key)) {
        const isTopic = mode === 'topics';
        const color = isTopic ? groups[group][1] : languageColor(key);
        grouped.set(key, {
          key, title: isTopic ? topicTitle(key) : key, color, alternate: groups[group][3],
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

// A topic gets one circle. Strong links pull it close to already placed
// neighbors. The shared fraction controls how far their rims may overlap.
function connect(circles) {
  let strongest = 0;
  for (let i = 0; i < circles.length; i++) {
    const a = circles[i];
    for (let j = 0; j < i; j++) {
      const b = circles[j];
      let shared = 0;
      for (const repo of a.repos) if (b.repos.has(repo)) shared++;
      if (!shared) continue;
      // Regularize cosine similarity so a single shared project has less
      // influence than a relationship observed across many repositories.
      const similarity = shared / (1 + Math.sqrt(a.repos.size * b.repos.size));
      const weight = shared ** 1.4 * (.12 + similarity);
      const depth = Math.min(.67, .82 * Math.sqrt(similarity)) * Math.min(a.r, b.r);
      const link = { weight, depth };
      a.links.set(b, link);
      b.links.set(a, link);
      strongest = Math.max(strongest, weight);
    }
  }
  return strongest;
}

// Intersections of two circumferences, also used to find candidate centers
// at the preferred distances from two previously placed topics.
function crossings(a, ra, b, rb) {
  const dx = b.x - a.x, dy = b.y - a.y, d2 = dx * dx + dy * dy;
  if (!d2 || d2 > (ra + rb) ** 2 || d2 < (ra - rb) ** 2) return [];
  const t = (d2 + ra * ra - rb * rb) / (2 * d2);
  const v = Math.sqrt(Math.max(0, ra * ra / d2 - t * t));
  const x = a.x + t * dx, y = a.y + t * dy;
  return [{ x: x - v * dy, y: y + v * dx }, { x: x + v * dy, y: y - v * dx }];
}

const distance2 = (a, b) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2;

// Pairwise links alone don't imply a common repository. No disk can contain
// another, so every new shared region has a vertex at a boundary crossing.
function supported(circle, neighbors) {
  if (neighbors.length < 2) return true;
  const disks = [circle, ...neighbors];
  for (let i = 1; i < disks.length; i++) {
    const a = disks[i];
    for (let j = 0; j < i; j++) {
      const b = disks[j];
      for (const point of crossings(a, a.r, b, b.r)) {
        if (distance2(point, circle) > circle.r ** 2 + .001) continue;
        const covers = neighbors.filter(c => distance2(point, c) <= c.r ** 2 + .001);
        if (covers.length < 2) continue;
        let found = false;
        for (const repo of circle.repos) {
          if (covers.every(c => c.repos.has(repo))) { found = true; break; }
        }
        if (!found) return false;
      }
    }
  }
  return true;
}

// A search can isolate a tightly shared set. Put the common region in the
// middle when the disks fit around it without covering each other's centers.
function commonCenter(circles) {
  if (circles.length < 4 || circles.length > 5) return false;
  const largest = Math.max(...circles.map(c => c.repos.size));
  const shared = [...circles[0].repos].filter(repo => circles.every(c => c.repos.has(repo)));
  if (shared.length < largest / 2) return false;
  const step = 2 * Math.PI / circles.length;
  if (2 * .91 * Math.sin(step / 2) * Math.min(...circles.map(c => c.r)) <= circles[0].r) return false;
  circles.forEach((c, i) => {
    c.x = .91 * c.r * Math.cos(i * step);
    c.y = .91 * c.r * Math.sin(i * step);
  });
  return true;
}

export function pack(items, width, height, metric) {
  if (!items.length) return [];
  const power = { repos: .57, stars: .32, contributions: .34 }[metric];
  const weights = items.map(item => Math.max(1, item.value) ** power);
  const unit = Math.sqrt(.60 * width * height / (Math.PI * weights.reduce((sum, r) => sum + r * r, 0)));
  const gap = Math.min(9, width / 108, height / 66);
  const circles = items.map((item, i) => ({
    r: Math.max(weights[i], weights[0] * .115) * unit, priority: weights[i] / weights[0],
    repos: new Set(item.repos), links: new Map()
  }));
  const strongest = connect(circles);
  const maxR = circles[0].r;
  const placed = [], remaining = new Set(circles);
  if (commonCenter(circles)) remaining.clear();
  while (remaining.size) {
    let next;
    for (const c of remaining) if (!next || c.priority > next.priority) next = c;
    remaining.delete(next);
    for (const [neighbor, link] of next.links) neighbor.priority += .88 * link.weight / strongest;

    const anchors = placed.map(c => {
      const link = next.links.get(c);
      const reach = c.r + next.r;
      return { c, reach, target: reach + (link ? -link.depth : gap), weight: link?.weight || 0 };
    });
    let score = Infinity;
    function consider(point) {
      const { x, y } = point;
      let cost = (x / width) ** 2 + (y / height) ** 2;
      const neighbors = [];
      for (const { c, target, weight, reach } of anchors) {
        const d2 = distance2(point, c);
        if (d2 < target ** 2 - .001) return;
        if (weight) cost += .04 * weight * ((Math.sqrt(d2) - target) / maxR) ** 2;
        if (cost >= score) return;
        if (d2 < reach ** 2) neighbors.push(c);
      }
      if (!supported({ ...point, r: next.r, repos: next.repos }, neighbors)) return;
      score = cost;
      Object.assign(next, point);
    }

    if (!placed.length) {
      next.x = -.95 * maxR;
      next.y = .28 * maxR;
    } else if (placed.length === 1) {
      const { c, target } = anchors[0];
      // Start a cluster across the short axis, leaving space for its neighbors.
      const clustered = strongest > 0 && circles.length > 2;
      const angle = (width > height) === clustered ? -1.12 : -.24;
      next.x = c.x + Math.cos(angle) * target;
      next.y = c.y + Math.sin(angle) * target;
    } else {
      // If all candidates would imply a spurious intersection, back off
      // toward tangency. Unrelated topics always keep their gap.
      for (const factor of [1, .25, 0]) {
        const radii = anchors.map(a => a.weight ? a.reach + factor * (a.target - a.reach) : a.target);
        for (let i = 1; i < placed.length; i++) {
          for (let j = 0; j < i; j++) {
            for (const point of crossings(placed[i], radii[i], placed[j], radii[j])) consider(point);
          }
        }
        if (score < Infinity) break;
      }
      if (score === Infinity) {
        next.x = Math.max(...placed.map(c => c.x + c.r)) + next.r + gap;
        next.y = 0;
      }
    }
    placed.push(next);
  }

  const minX = Math.min(...circles.map(c => c.x - c.r)), maxX = Math.max(...circles.map(c => c.x + c.r));
  const minY = Math.min(...circles.map(c => c.y - c.r)), maxY = Math.max(...circles.map(c => c.y + c.r));
  const scale = Math.min(width / (maxX - minX), height / (maxY - minY), .25 * Math.min(width, height) / maxR);
  return circles.map(c => {
    // Nudge the label into the unshared part of its disk.
    let dx = 0, dy = 0;
    for (const neighbor of c.links.keys()) {
      const d = Math.sqrt(distance2(c, neighbor));
      const overlap = Math.max(0, c.r + neighbor.r - d);
      dx += (c.x - neighbor.x) * overlap / d;
      dy += (c.y - neighbor.y) * overlap / d;
    }
    const shift = Math.min(.25, .18 * c.r / Math.hypot(dx, dy)) * scale;
    return {
      x: (c.x - (minX + maxX) / 2) * scale,
      y: (c.y - (minY + maxY) / 2) * scale,
      diameter: 2 * c.r * scale,
      labelX: dx * shift, labelY: dy * shift
    };
  });
}

let textMeasure;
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
  if (!textMeasure) {
    textMeasure = document.createElement('canvas').getContext('2d');
    textMeasure.font = 'bold 100px ' + getComputedStyle(document.body).fontFamily;
  }
  const button = item.button;
  function fit(text) {
    const lines = text.split(' ');
    const longest = Math.max(...lines.map(line => textMeasure.measureText(line).width / 100 - .025 * line.length));
    const size = Math.min(46, Math.max(11, diameter * (item.disk ? .17 : .201)),
      diameter * (item.disk ? .70 : .8) / longest, diameter * .56 / lines.length);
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

function setupBubble(container, node, mode) {
  const { button } = node;
  button.className = 'bubble';
  button.innerHTML = '<span></span><span class="value"></span>';
  if (mode === 'topics') {
    // Blend only the fills. Keep outlines, labels and hit targets above them.
    const disk = document.createElement('span');
    disk.className = 'disk';
    disk.setAttribute('aria-hidden', 'true');
    container.append(disk);
    node.disk = disk;
    button.classList.add('topic');
  }
  const fill = node.disk || button;
  fill.style.setProperty('--color', node.fill);
  fill.style.setProperty('--light', node.light);
}

function placeBubble(node, { x, y, diameter, labelX, labelY }, width, height, zoom = 1) {
  const bounds = {
    left: width / 2 + x * zoom + 'px', top: height / 2 + y * zoom + 'px', width: diameter * zoom + 'px'
  };
  Object.assign(node.button.style, bounds);
  if (node.disk) {
    Object.assign(node.disk.style, bounds);
    node.button.style.setProperty('--shift', 'translate(' + labelX * zoom + 'px,' + labelY * zoom + 'px)');
  }
  labelBubble(node, diameter * zoom);
}

// This works for any number of topics, including combinations that don't
// fit into a common region in the two-dimensional layout.
export function intersection(parts) {
  if (parts.length < 2) return parts[0] || null;
  const repos = parts[0].repos.filter(repo => parts.every(part => repo.topics.includes(part.key)));
  if (!repos.length) return null;
  return {
    parts, repos, key: parts.map(p => p.key).sort().join('∩'), title: parts.map(p => p.title).join(' ∩ '),
    color: parts[0].color,
    stars: repos.reduce((sum, repo) => sum + repo.stars, 0),
    contributions: repos.reduce((sum, repo) => sum + repo.contributions, 0)
  };
}

const modes = ['topics', 'map', 'languages'];

export function initialMode(repos, link) {
  return modes.find(id => link.has(id)) || (repos.some(r => r.topics.length) ? 'topics' : 'languages');
}

export function mountCloud(snapshot, { createMap, standalone = false }) {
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
  const link = new URLSearchParams(standalone ? location.hash.slice(1) : '');
  let mode = initialMode(data.repos, link);
  let category = null, selected = null, picked = null, listView = false;
  let nodes = [], matches = [], ranked = [], layout, pinned, map;
  let pointMetric = 'contributions', groupMetric = 'repos';
  const mapping = () => mode === 'map' && !listView;
  const grouping = () => mode === 'map' ? 'topics' : mode;
  function rankGroups(key) {
    ranked = aggregate(matches, grouping(), category, mapping() ? 'repos' : metric.value);
    const keys = key ? key.split('∩') : [];
    const parts = ranked.filter(node => keys.includes(node.key));
    selected = parts.length === keys.length ? intersection(parts) : null;
    nodes = listView || mapping() ? ranked : ranked.slice(0, 125);
    // Preserve a selection from the full index even if it falls below the cut.
    pinned = selected && parts.some(p => !nodes.includes(p));
    if (pinned) {
      const keep = new Set(parts);
      for (const node of nodes) if (keep.size < 125) keep.add(node);
      nodes = ranked.filter(n => keep.has(n));
    }
    layout = null;
    $('show-all').hidden = listView || mapping() || ranked.length <= 125;
    $('show-all').textContent = (pinned ? 'Showing 125' : 'Top 125') + ' · See all';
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
    if (listView || (!map && !nodes.length) || !field.clientWidth || !field.clientHeight) return;
    hideTip();
    const w = field.clientWidth, h = field.clientHeight;
    const width = Math.max(1, w - Math.min(60, w * .08)), height = Math.max(1, h - 32);
    if (map) {
      const shown = map.draw(width, height, zoom);
      $('show-all').hidden = ranked.length <= shown;
      $('show-all').textContent = 'All ' + ranked.length + ' topics';
    } else {
      if (!layout || layout.w !== w || layout.h !== h) {
        layout = { w, h, positions: pack(nodes, width, height, metric.value) };
      }
      nodes.forEach((item, i) => placeBubble(item, layout.positions[i], w, h, zoom));
    }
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
    hideTip();
    panX = drag.panX + dx;
    panY = drag.panY + dy;
    position();
  };
  field.onpointerup = field.onpointercancel = () => {
    drag = null;
    field.classList.remove('dragging');
  };
  function members(group) {
    return group?.parts || (group ? [group] : []);
  }
  // Hit-test the rendered disks so zoom, panning and animated resizes agree
  // with the visible shared regions, regardless of the stacking order.
  function region(event, node) {
    if (mode !== 'topics' || listView) return node;
    const stack = document.elementsFromPoint(event.clientX, event.clientY);
    return intersection(nodes.filter(n => stack.includes(n.button))) || node;
  }

  let hovered;
  function hideTip() {
    tip.hidden = true;
    for (const part of members(hovered)) {
      part.button.classList.remove('hovered');
      part.disk?.classList.remove('hovered');
    }
    hovered = null;
  }
  function placeTip(item, middle, top, bottom) {
    tip.textContent = item.title || item.name;
    const stats = document.createElement('p');
    const count = item.repos ? item.repos.length + (item.parts ? ' shared' : '') +
      (item.repos.length === 1 ? ' repo' : ' repos') + '  ·  ' : '';
    stats.textContent = count + format(item.contributions) + ' contributions  ·  ' + format(item.stars) + ' stars';
    tip.append(stats);
    if (item.topics?.length) {
      const tags = document.createElement('p');
      tags.textContent = item.topics.map(topicTitle).join(' · ');
      tip.append(tags);
    }
    tip.hidden = false;
    const box = field.getBoundingClientRect();
    const left = middle - box.x - tip.offsetWidth / 2;
    const above = top - box.top - tip.offsetHeight - 10;
    const below = bottom - box.top + 10;
    tip.style.left = Math.max(6, Math.min(field.clientWidth - tip.offsetWidth - 6, left)) + 'px';
    tip.style.top = Math.max(6, Math.min(field.clientHeight - tip.offsetHeight - 6, above > 6 ? above : below)) + 'px';
  }
  function showTip(node) {
    if (drag || listView || (!tip.hidden && hovered?.key === node.key)) return;
    hideTip();
    hovered = node;
    for (const part of members(node)) {
      part.button.classList.add('hovered');
      part.disk?.classList.add('hovered');
    }
    const rects = members(node).map(part => part.button.getBoundingClientRect());
    const middle = (Math.max(...rects.map(r => r.left)) + Math.min(...rects.map(r => r.right))) / 2;
    placeTip(node, middle, Math.min(...rects.map(r => r.top)), Math.max(...rects.map(r => r.bottom)));
  }
  function mapTip(repo, node, element, event) {
    if (drag) return;
    if (event.type === 'focus') {
      if (!element.matches(':focus-visible')) return;
      let r = element.getBoundingClientRect();
      const box = field.getBoundingClientRect();
      if (r.left < box.left || r.right > box.right || r.top < box.top || r.bottom > box.bottom) {
        setZoom(1);
        r = element.getBoundingClientRect();
      }
      placeTip(repo || node, (r.left + r.right) / 2, r.top, r.bottom);
    } else placeTip(repo || node, event.clientX, event.clientY - 6, event.clientY + 6);
  }

  function highlight(repo) {
    if (map) return map.highlight(repo, selected, picked);
    const group = grouping();
    const keys = repo ? repo[group] : selected?.repos.flatMap(r => r[group]);
    const related = new Set(keys);
    const dim = nodes.some(node => related.has(node.key));
    const active = members(selected);
    for (const node of nodes) {
      const faded = dim && !related.has(node.key);
      node.button.classList.toggle('dim', faded);
      node.disk?.classList.toggle('dim', faded);
      node.button.setAttribute('aria-pressed', active.includes(node));
    }
  }

  function updateLink() {
    if (!standalone) return;
    const fragment = selected ? '#' + mode + '=' + encodeURIComponent(selected.key) : '';
    if (fragment !== location.hash) history.replaceState(null, '', location.href.split('#')[0] + fragment);
  }
  function pickRepo(repo) {
    picked = picked === repo ? null : repo;
    selected = null;
    hideTip();
    highlight();
    renderRepos();
    updateLink();
  }
  function choose(node) {
    picked = null;
    const active = members(selected);
    if (!node || node.key === selected?.key) selected = null;
    else if (!selected || node.parts || mode === 'languages') selected = node;
    else if (active.includes(node)) selected = intersection(active.filter(n => n !== node));
    else selected = intersection([...active, node]) || node;
    hideTip();
    if (pinned) {
      rankGroups(selected?.key);
      renderChart();
    } else highlight();
    renderRepos();
    updateLink();
  }
  $('selection').onclick = () => choose(null);

  function makeButton(node) {
    const button = document.createElement('button');
    node.button = button;
    button.setAttribute('aria-label', node.title + ', ' + format(node.value) + ' ' + metric.selectedOptions[0].text.toLowerCase());
    button.onclick = event => choose(event.detail ? region(event, node) : node);
    if (listView) {
      button.className = 'index-row row';
      button.style.setProperty('--color', node.color);
      button.innerHTML = '<i class="dot"></i><span></span><span></span>';
      button.children[1].textContent = node.title;
      button.lastChild.textContent = format(node.value);
    } else {
      setupBubble(bubbles, node, mode);
      button.onpointerenter = button.onpointermove = event => {
        if (event.pointerType === 'mouse' && !drag) showTip(region(event, node));
      };
      button.onfocus = () => {
        if (!button.matches(':focus-visible')) return;
        const rect = button.getBoundingClientRect(), box = field.getBoundingClientRect();
        if (rect.left < box.left || rect.right > box.right || rect.top < box.top || rect.bottom > box.bottom) setZoom(1);
        showTip(node);
      };
      button.onpointerleave = button.onblur = hideTip;
    }
    return button;
  }
  function renderChart() {
    hideTip();
    const empty = mapping() ? !matches.length : !nodes.length;
    field.hidden = empty || listView;
    $('index').hidden = empty || !listView;
    $('empty-chart').hidden = !empty;
    $('empty-chart').textContent = mapping() ? 'No matching repositories' : matches.length && !category ?
      'No ' + grouping() + ' reported for these projects. Try another view.' : 'No matching ' + grouping();
    document.querySelector('.zoom').hidden = empty || listView;
    document.querySelector('.size > span').textContent = listView ? 'Rank by' : mapping() ? 'Point size' : 'Size by';
    metric.setAttribute('aria-label', listView ? 'Rank groups by' : mapping() ? 'Size points by' : 'Size bubbles by');
    metric.options[0].textContent = mapping() ? 'Uniform' : 'Repositories';
    $('metric-label').textContent = metric.selectedOptions[0].text;
    $('view').setAttribute('aria-pressed', listView);
    $('view').title = listView ? (mode === 'map' ? 'Show map' : 'Show cloud') : 'Show list';
    $('view').innerHTML = icon(listView ? (mode === 'map' ? 'map-icon' : 'cloud-icon') : 'list-icon');
    bubbles.replaceChildren();
    $('index').replaceChildren();
    map = null;
    if (mapping() && !empty) {
      map = createMap(bubbles, matches, ranked, metric.value, { pick: pickRepo, choose, tip: mapTip, hide: hideTip });
    } else {
      const target = listView ? $('index') : bubbles;
      target.append(...nodes.map(makeButton));
      target.scrollTop = 0;
    }
    highlight();
    setZoom(1);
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
    const results = picked ? [picked] : selected ? [...selected.repos] : [...matches];
    results.sort((a, b) => (sort.value === 'name' ? 0 : b[sort.value] - a[sort.value]) || a.name.localeCompare(b.name));
    $('repo-count').textContent = format(results.length);
    $('selection').hidden = !selected && !picked;
    const hint = $('topic-hint');
    hint.hidden = Boolean(selected || picked) || !matches.length || mode === 'languages';
    hint.textContent = mapping() ? 'Each point is a repository. Select one to see its tags, or combine topic labels to find shared projects.' :
      listView ? 'Select topics to find shared projects.' : 'Choose an overlap or select related topics to see their shared projects.';
    if (selected || picked) {
      const title = picked ? picked.name : selected.title;
      $('selection').style.setProperty('--color', picked ? 'var(--ink)' : selected.color);
      $('selection').querySelector('span').textContent = title;
      $('selection').setAttribute('aria-label', 'Clear ' + title + ' filter');
    }
    const panel = $('repos');
    panel.replaceChildren(...results.map(repoLink));
    if (picked) {
      const tags = document.createElement('div');
      tags.className = 'repo-tags';
      for (const node of ranked) {
        if (!picked.topics.includes(node.key)) continue;
        const button = document.createElement('button');
        button.className = 'row';
        button.style.setProperty('--color', node.color);
        button.innerHTML = '<i class="dot"></i>';
        button.append(node.title);
        button.onclick = () => choose(node);
        tags.append(button);
      }
      if (!tags.childElementCount) tags.textContent = 'No topics';
      panel.append(tags);
    }
    if (!results.length) {
      panel.innerHTML = '<div class="no-results">No matching repositories<br><button>Clear filters</button></div>';
      panel.querySelector('button').onclick = clearAll;
    }
    panel.scrollTop = 0;
  }

  function render(key) {
    picked = null;
    metric.value = mapping() ? pointMetric : groupMetric;
    const terms = normalize(query.value.trim()).split(/\s+/);
    matches = data.repos.filter(repo => terms.every(term => repo.search.includes(term)));
    rankGroups(key);
    if (category) matches = [...new Set(ranked.flatMap(node => node.repos))];
    for (const id of modes) {
      $(id).setAttribute('aria-pressed', id === mode);
      $(id).querySelector('span').textContent = id === 'map' ? matches.length :
        id === grouping() ? ranked.length : new Set(matches.flatMap(r => r[id])).size;
    }
    renderLegend();
    renderChart();
    renderRepos();
  }
  function resetSelection() {
    render();
    updateLink();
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
  for (const id of modes) {
    $(id).onclick = () => {
      if (listView && mode === id) return $('view').click();
      // Compare the same set of projects from either side of the topic map.
      const keepTopics = mode !== id && mode !== 'languages' && id !== 'languages';
      mode = id;
      listView = false;
      if (!keepTopics) category = null;
      render(keepTopics ? selected?.key : null);
      updateLink();
    };
  }
  metric.onchange = () => {
    if (mapping()) pointMetric = metric.value;
    else groupMetric = metric.value;
    // Follow the same topics as they change size and rank.
    const animate = !listView && !mapping() && !matchMedia('(prefers-reduced-motion: reduce)').matches;
    const previous = animate && new Map(nodes.map(n => [n.key, n.button.getBoundingClientRect()]));
    const key = selected?.key;
    rankGroups(key);
    renderChart();
    if (picked || (key && !selected)) renderRepos();
    if (!animate) return;
    for (const node of nodes) {
      if (!previous.has(node.key)) continue;
      const from = previous.get(node.key), to = node.button.getBoundingClientRect();
      const x = from.x - to.x + (from.width - to.width) / 2;
      const y = from.y - to.y + (from.height - to.height) / 2;
      const start = 'translate(' + x + 'px,' + y + 'px) scale(' + from.width / to.width + ')';
      for (const el of [node.button, node.disk]) {
        el?.animate([
          { transform: 'translate(-50%, -50%) ' + start },
          { transform: 'translate(-50%, -50%)' }
        ], { duration: 360, easing: 'cubic-bezier(.22,.72,.24,1)' });
      }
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
      if (selected || picked) choose(null);
      else clearAll();
    }
  }
  document.addEventListener('keydown', keyboard);
  render(link.get(mode));
  return () => {
    observer.disconnect();
    document.removeEventListener('keydown', keyboard);
  };
}

// The whole preview is a link, so its topic labels are non-interactive.
export function preview(field, data) {
  const nodes = aggregate(data.repos, 'topics', null, 'repos').slice(0, 38);
  for (const node of nodes) {
    node.button = document.createElement('span');
    setupBubble(field, node, 'topics');
    field.append(node.button);
  }
  new ResizeObserver(() => {
    const w = field.clientWidth, h = field.clientHeight;
    if (w <= 12 || h <= 12) return;
    const layout = pack(nodes, w - 12, h - 12, 'repos');
    nodes.forEach((node, i) => placeBubble(node, layout[i], w, h));
  }).observe(field);
}
