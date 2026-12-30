// A repository is a single point, even when it belongs to many topics.
// Repeatedly pull points toward the centroids of their topics and let nearby
// points repel each other. Sorting and a spiral seed make the layout repeatable.
export function repositoryLayout(repos, width, height) {
  const tagged = [], untagged = [];
  for (const repo of repos) (repo.topics.length ? tagged : untagged).push(repo);
  // Projects without topic data have no meaningful position among the clusters.
  const caption = Math.min(125, width * .29);
  const available = width - caption;
  const maxStrip = tagged.length ? height * .24 : height;
  const pitch = Math.min(26, Math.sqrt(available * maxStrip / Math.max(1, untagged.length)));
  const cols = Math.max(1, Math.floor(available / pitch));
  const rows = Math.ceil(untagged.length / cols);
  const strip = untagged.length ? Math.min(maxStrip, 16 + rows * pitch) : 0;
  const cell = rows ? Math.min(pitch, Math.max(0, strip - 6) / rows) : 0;
  const unplaced = untagged.map((repo, i) => ({
    repo, x: caption + (i % cols + .5) * available / cols,
    y: (tagged.length ? height : height / 2 + strip / 2) - strip / 2 + (Math.floor(i / cols) - (rows - 1) / 2) * cell
  }));
  const mapHeight = height - strip;
  const spacing = Math.min(125, width * .28, mapHeight * .28, Math.sqrt(width * mapHeight / Math.max(1, tagged.length)));
  const topics = new Map();
  const points = tagged.sort((a, b) => a.name.localeCompare(b.name)).map((repo, i) => {
    const angle = i * 2.39996323, radius = Math.sqrt(i) * .48;
    const p = { repo, x: Math.cos(angle) * radius, y: Math.sin(angle) * radius, vx: 0, vy: 0 };
    for (const key of new Set(repo.topics)) {
      if (!topics.has(key)) topics.set(key, []);
      topics.get(key).push(p);
    }
    return p;
  });
  const groups = [...topics.values()].filter(group => group.length > 1);
  // Rotate the sample of repelling pairs on larger profiles.
  const stride = Math.max(1, Math.ceil(points.length / 240));
  for (let iteration = 0; iteration < 160; iteration++) {
    const cool = Math.min(1, (160 - iteration) / 48);
    for (const p of points) {
      p.dx = -.014 * p.x * mapHeight / width;
      p.dy = -.014 * p.y * width / mapHeight;
    }
    for (const group of groups) {
      let x = 0, y = 0;
      for (const p of group) { x += p.x; y += p.y; }
      x /= group.length;
      y /= group.length;
      const k = .21 / Math.sqrt(group.length);
      for (const p of group) {
        p.dx += (x - p.x) * k;
        p.dy += (y - p.y) * k;
      }
    }
    for (let i = 0; i < points.length; i++) {
      const a = points[i];
      for (let j = iteration % stride; j < i; j += stride) {
        const b = points[j], dx = a.x - b.x, dy = a.y - b.y;
        const d2 = dx * dx + dy * dy;
        const force = .028 * stride / (d2 + .012);
        a.dx += dx * force;
        a.dy += dy * force;
        b.dx -= dx * force;
        b.dy -= dy * force;
      }
    }
    for (const p of points) {
      p.vx = (p.vx * .57 + p.dx) * cool;
      p.vy = (p.vy * .57 + p.dy) * cool;
      p.x += p.vx;
      p.y += p.vy;
    }
  }
  if (points.length) {
    // Compress outliers before fitting the map, then keep point centers apart.
    for (const axis of ['x', 'y']) {
      const sd = Math.sqrt(points.reduce((s, p) => s + p[axis] ** 2, 0) / points.length);
      for (const p of points) p[axis] = Math.tanh(p[axis] / (1.85 * sd || 1)) * sd * 1.85;
    }
    const minX = Math.min(...points.map(p => p.x)), maxX = Math.max(...points.map(p => p.x));
    const minY = Math.min(...points.map(p => p.y)), maxY = Math.max(...points.map(p => p.y));
    const pad = Math.min(width * .23, mapHeight * .23, spacing * .81);
    const sx = (width - 2 * pad) / Math.max(.001, maxX - minX);
    const sy = (mapHeight - 2 * pad) / Math.max(.001, maxY - minY);
    for (const p of points) {
      p.x = width / 2 + (p.x - (minX + maxX) / 2) * Math.min(sx, spacing * 2);
      p.y = mapHeight / 2 + (p.y - (minY + maxY) / 2) * Math.min(sy, spacing * 2);
    }
    const distance = spacing * .605;
    for (let k = 0; k < 42; k++) {
      const cells = new Map(), across = Math.ceil(width / distance) + 2;
      for (let i = 0; i < points.length; i++) {
        const p = points[i];
        const index = Math.floor(p.x / distance) + across * Math.floor(p.y / distance);
        for (let row = -1; row <= 1; row++) {
          for (let col = -1; col <= 1; col++) {
            const cell = cells.get(index + row * across + col);
            if (!cell) continue;
            for (const q of cell) {
              let dx = p.x - q.x, dy = p.y - q.y;
              if (!dx && !dy) dx = .001;
              const d2 = dx * dx + dy * dy;
              if (d2 >= distance * distance) continue;
              const shift = (distance / Math.sqrt(d2) - 1) / 2;
              p.x += shift * dx; p.y += shift * dy;
              q.x -= shift * dx; q.y -= shift * dy;
            }
          }
        }
        if (!cells.has(index)) cells.set(index, []);
        cells.get(index).push(p);
        p.x = Math.max(pad, Math.min(width - pad, p.x));
        p.y = Math.max(pad, Math.min(mapHeight - pad, p.y));
      }
    }
  }
  return { width, height, points, topics, spacing, mapHeight, unplaced, cell, strip };
}

// Sample a smooth field around member points. Keep a clear patch around
// every non-member, even inside a dense group of related projects.
export function contour(layout, key) {
  const { points, topics, spacing, width, mapHeight } = layout;
  const members = new Set(topics.get(key));
  const step = Math.min(spacing / 7, Math.max(2, spacing / 13));
  const columns = Math.ceil(width / step) + 1, rows = Math.ceil(mapHeight / step) + 1;
  const field = new Float32Array(columns * rows).fill(-4.75);

  for (const p of points) {
    const radius = 1.55 * spacing;
    const member = members.has(p);
    for (let j = Math.max(1, Math.ceil((p.y - radius) / step)); j < Math.min(rows - 1, (p.y + radius) / step); j++) {
      for (let i = Math.max(1, Math.ceil((p.x - radius) / step)); i < Math.min(columns - 1, (p.x + radius) / step); i++) {
        const f = 1 - ((i * step - p.x) ** 2 + (j * step - p.y) ** 2) / (radius * radius);
        const index = j * columns + i;
        if (f <= 0) continue;
        const gain = (f / (1.025 - f)) ** 1.6;
        field[index] += member ? gain : -.52 * gain;
      }
    }
  }
  return {
    path: trace(field, columns, rows, step),
    contains: (x, y) => field[Math.round(y / step) * columns + Math.round(x / step)] > 0
  };
}

// Marching squares. Adjacent cells share the same edge ID, so contours
// stitch into closed loops, including holes and disconnected islands.
function trace(field, columns, rows, step) {
  const vertices = new Map();
  function vertex(start, stride) {
    const id = 2 * start + (stride === 1 ? 0 : 1);
    if (!vertices.has(id)) {
      const t = field[start] / (field[start] - field[start + stride]);
      vertices.set(id, {
        x: (start % columns + (stride === 1 ? t : 0)) * step,
        y: (Math.floor(start / columns) + (stride === 1 ? 0 : t)) * step,
        next: []
      });
    }
    return vertices.get(id);
  }
  for (let y = 0; y < rows - 1; y++) {
    for (let x = 0; x < columns - 1; x++) {
      const i = y * columns + x;
      const a = field[i] > 0, b = field[i + 1] > 0, c = field[i + columns + 1] > 0, d = field[i + columns] > 0;
      if (a === b && b === c && c === d) continue;
      const edges = [];
      if (a !== b) edges.push(vertex(i, 1));
      if (b !== c) edges.push(vertex(i + 1, columns));
      if (c !== d) edges.push(vertex(i + columns, 1));
      if (d !== a) edges.push(vertex(i, columns));
      if (edges.length === 4 && !a) edges.push(edges.shift());
      for (let j = 0; j < edges.length; j += 2) {
        edges[j].next.push(edges[j + 1]);
        edges[j + 1].next.push(edges[j]);
      }
    }
  }
  const xy = (a, b) => ((a.x + b.x) / 2).toFixed(1) + ' ' + ((a.y + b.y) / 2).toFixed(1);
  let path = '';
  for (const first of vertices.values()) {
    if (first.used) continue;
    let p = first, prev = first.next[0];
    path += 'M' + xy(prev, p);
    do {
      p.used = true;
      const next = p.next[0] === prev ? p.next[1] : p.next[0];
      path += 'Q' + xy(p, p) + ' ' + xy(p, next);
      prev = p;
      p = next;
    } while (p !== first);
    path += 'Z';
  }
  return path;
}

function sizePoints(layout, metric) {
  const all = [...layout.points, ...layout.unplaced];
  const max = all.reduce((m, p) => Math.max(m, p.repo[metric] || 0), 1);
  for (const p of all) {
    const base = p.repo.topics.length ? Math.min(7, layout.spacing * .09) : layout.cell * .19;
    p.r = metric === 'repos' ? base : base * (.63 + 1.17 * (p.repo[metric] / max) ** .33);
  }
}

// Search inside each region for a dense area with room between markers.
function labelFor(layout, region, labels, measure) {
  const { width, mapHeight, points, topics, spacing } = layout;
  const { node, shape } = region;
  const members = topics.get(node.key);
  const step = Math.max(3, Math.floor(spacing / 14));
  const target = Math.min(22, Math.max(13, width / 40)) * (1 - Math.min(.25, labels.length * .04));
  const size = Math.max(11, Math.round(target));
  const title = node.key === 'paper-implementations' ? 'Paper impls.' : node.title;
  const count = String(members.length);
  const w = measure(title, size) + measure(count, size * .75) + 10, h = size * 1.15;
  let score = -Infinity, best;
  for (let y = h / 2 + 4; y < mapHeight - h / 2 - 4; y += step) {
    for (let x = w / 2 + 4; x < width - w / 2 - 4; x += step) {
      // On small screens let the text extend past a boundary if part of
      // the name still sits on the island. Favor a centered label.
      const centered = shape.contains(x, y);
      if (!centered && !shape.contains(x - w * .3, y) && !shape.contains(x + w * .2, y)) continue;
      if (labels.some(l => Math.abs(x - l.x) < (w + l.w) / 2 + 8 && Math.abs(y - l.y) < (h + l.h) / 2 + 9)) continue;
      if (points.some(p => Math.abs(p.x - x) < w / 2 + p.r + 3 && Math.abs(p.y - y) < h / 2 + p.r + 3)) continue;
      let density = centered ? 10 : 0;
      for (const p of members) density += 1 / (1 + ((x - p.x) ** 2 + (y - p.y) ** 2) / spacing ** 2);
      for (const l of labels) density -= 4 / (1 + ((x - l.x) ** 2 + (y - l.y) ** 2) / spacing ** 2);
      if (density <= score) continue;
      best = { node, x, y, w, h, size, title, count };
      score = density;
    }
  }
  return best;
}

export function mapLayers(layout, nodes, metric, measure) {
  sizePoints(layout, metric);
  const labels = [];
  const regions = nodes.map(node => ({ node, shape: contour(layout, node.key) }));
  for (const region of regions) {
    const label = labelFor(layout, region, labels, measure);
    if (label) labels.push(label);
  }
  return { regions, labels };
}

function svgElement(name, attrs) {
  const element = document.createElementNS('http://www.w3.org/2000/svg', name);
  for (const [key, value] of Object.entries(attrs)) element.setAttribute(key, value);
  return element;
}

// The preview and explorer use the same SVG. Scale the view as a unit when
// zooming so the repository locations and the boundaries stay registered.
export function createMap(container, repos, topics, metric, events) {
  const svg = svgElement('svg', { class: 'repo-map', stroke: 'none' });
  const outlines = svgElement('g', {});
  const measure = document.createElement('canvas').getContext('2d');
  const family = getComputedStyle(document.body).fontFamily;
  const textWidth = (text, size) => {
    measure.font = 'bold ' + size + 'px ' + family;
    return Math.ceil(measure.measureText(text).width);
  };
  container.append(svg);
  // Keep a topic's tint stable when selected contours replace lower-ranked ones.
  const colors = new Map(), used = new Map();
  for (const node of topics) {
    const index = used.get(node.color) || 0;
    used.set(node.color, index + 1);
    colors.set(node, index % 2 === 0 ? node.color : node.alternate);
  }
  let layout, limit, selected, picked, shapes, markers, visible;
  const active = () => selected?.parts || (selected ? [selected] : []);

  function emphasize(repo, topic) {
    const chosen = active();
    const focus = repo || (!topic && picked);
    const matches = topic?.repos || selected?.repos;
    for (const [node, elements] of shapes) {
      const related = focus ? node.repos.includes(focus) : topic ? node === topic : chosen.includes(node);
      for (const element of elements) {
        element.classList.toggle('emphasis', related);
        element.classList.toggle('muted', !related && Boolean(focus || topic || selected));
        element.setAttribute('aria-pressed', chosen.includes(node));
      }
    }
    for (const [project, element] of markers) {
      const match = focus ? project === focus : !matches || matches.includes(project);
      element.classList.toggle('muted', !match);
      element.classList.toggle('emphasis', project === focus);
      element.setAttribute('aria-pressed', project === picked);
    }
  }

  function bind(element, node, repo, tabStop = true) {
    if (!events) return;
    element.setAttribute('role', 'button');
    element.setAttribute('aria-label', repo ? repo.name : node.title + ', ' + node.repos.length +
      (node.repos.length === 1 ? ' repository' : ' repositories'));
    if (tabStop) element.setAttribute('tabindex', '0');
    const choose = () => repo ? events.pick(repo) : events.choose(node);
    element.onclick = choose;
    element.onkeydown = event => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        choose();
      }
    };
    const enter = event => {
      emphasize(repo, node);
      events.tip(repo, node, element, event);
    };
    element.onfocus = enter;
    element.onpointerenter = event => { if (event.pointerType === 'mouse') enter(event); };
    element.onblur = element.onpointerleave = () => {
      emphasize();
      events.hide();
    };
  }

  // Keep the point elements in place (including keyboard focus) when a
  // selected project or a choice from the full index reveals rarer topics.
  function paintOutlines() {
    const chosen = active();
    const priority = picked ? topics.filter(node => picked.topics.includes(node.key)) : chosen;
    const next = [...new Set([...priority, ...topics.slice(0, limit)])].slice(0, Math.max(limit, chosen.length));
    if (visible?.length === next.length && next.every(node => visible.includes(node))) return;
    visible = next;
    outlines.replaceChildren();
    shapes = new Map();
    const { regions, labels } = mapLayers(layout, visible, metric, textWidth);
    for (const { node, shape } of regions) {
      const color = colors.get(node);
      const path = svgElement('path', {
        d: shape.path, class: 'contour', fill: color, stroke: color, 'fill-rule': 'evenodd'
      });
      shapes.set(node, [path]);
      bind(path, node, null);
      outlines.append(path);
    }
    for (const { node, x, y, size, title, count } of labels) {
      const label = svgElement('text', {
        x, y: y + size * .34, class: 'map-label', 'font-size': size, 'text-anchor': 'middle'
      });
      label.style.setProperty('--tint', colors.get(node));
      label.textContent = title;
      const total = svgElement('tspan', { dx: 5, 'font-size': '.75em' });
      total.textContent = count;
      label.append(total);
      shapes.get(node).push(label);
      bind(label, node, null, false);
      outlines.append(label);
    }
  }

  function paintPoints() {
    const { width, height, points, unplaced, mapHeight, strip } = layout;
    markers = new Map();
    if (unplaced.length) {
      const caption = svgElement('text', { x: 4, y: (points.length ? mapHeight + strip / 2 : height / 2) + 4, class: 'map-caption' });
      caption.textContent = 'No topics · ' + unplaced.length;
      if (points.length) svg.append(svgElement('line', { x1: 0, y1: mapHeight, x2: width, y2: mapHeight, class: 'map-divider' }));
      svg.append(caption);
    }
    for (const p of [...points, ...unplaced]) {
      const target = svgElement('g', { class: 'map-point' + (p.repo.topics.length ? '' : ' untagged'), transform: 'translate(' + p.x + ' ' + p.y + ')' });
      const pitch = p.repo.topics.length ? layout.spacing * .6 : layout.cell;
      target.append(svgElement('circle', { r: Math.max(p.r, Math.min(13, pitch / 2)), fill: 'transparent' }));
      target.append(svgElement('circle', { r: p.r, class: 'map-dot', 'stroke-width': Math.min(1.8, p.r * .4) }));
      markers.set(p.repo, target);
      bind(target, null, p.repo);
      svg.append(target);
    }
  }

  return {
    draw(width, height, zoom = 1) {
      if (width <= 0 || height <= 0) return;
      if (!layout || layout.width !== width || layout.height !== height) {
        layout = repositoryLayout(repos, width, height);
        limit = Math.max(5, Math.min(10, Math.round(Math.sqrt(width * height) / 100)));
        svg.setAttribute('viewBox', '0 0 ' + width + ' ' + height);
        svg.replaceChildren(outlines);
        visible = null;
        paintOutlines();
        paintPoints();
        emphasize();
      }
      svg.style.width = width * zoom + 'px';
      svg.style.height = height * zoom + 'px';
      return visible.length;
    },
    highlight(repo, selection, project) {
      selected = selection;
      picked = project;
      if (!layout) return;
      paintOutlines();
      emphasize(repo);
    }
  };
}
