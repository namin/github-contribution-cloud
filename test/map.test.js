import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { aggregate } from '../public/cloud.js';
import { repositoryLayout, contour, mapLayers } from '../public/map.js';

const { repos } = JSON.parse(readFileSync('public/example.json'));
const topics = repos => aggregate(repos, 'topics', null, 'repos');
const measure = (text, size) => text.length * size * .55;
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

// Sample the quadratic segments of the *rendered* SVG and ray-cast using
// its even-odd fill rule. This is independent of the underlying field.
function insidePath(path) {
  const segments = [];
  for (const loop of path.split('Z').filter(Boolean)) {
    const [start, ...curves] = loop.slice(1).split('Q');
    let [x, y] = start.split(' ').map(Number);
    for (const curve of curves) {
      const [cx, cy, ex, ey] = curve.split(' ').map(Number);
      const x0 = x, y0 = y;
      for (let t = .25; t <= 1; t += .25) {
        const u = 1 - t;
        const nx = x0 * u * u + 2 * cx * u * t + ex * t * t;
        const ny = y0 * u * u + 2 * cy * u * t + ey * t * t;
        segments.push({ x, y, nx, ny });
        x = nx;
        y = ny;
      }
    }
    assert.equal(x + ' ' + y, start.split(' ').map(Number).join(' '));
  }
  return point => {
    let inside = false;
    for (const { x, y, nx, ny } of segments) {
      if ((y > point.y) !== (ny > point.y) && point.x < x + (point.y - y) * (nx - x) / (ny - y)) inside = !inside;
    }
    return inside;
  };
}

test('similar projects cluster deterministically, independent of input order', () => {
  const projects = Array.from({ length: 8 }, (_, i) => ({ name: 'r' + i, topics: [i < 4 ? 'a' : 'b', 'all'] }));
  const first = repositoryLayout(projects, 840, 540);
  assert.deepEqual(first.points, repositoryLayout(projects.toReversed(), 840, 540).points);
  const same = [], different = [];
  for (const a of first.points) {
    for (const b of first.points) {
      if (a !== b) (a.repo.topics[0] === b.repo.topics[0] ? same : different).push(distance(a, b));
    }
  }
  const mean = arr => arr.reduce((sum, x) => sum + x, 0) / arr.length;
  assert.ok(mean(same) < mean(different) * .6);
});

test('every outline encloses exactly the tagged projects on desktop and mobile', () => {
  for (const [width, height] of [[950, 600], [335, 315]]) {
    const layout = repositoryLayout(repos, width, height);
    const all = [...layout.points, ...layout.unplaced];
    assert.deepEqual(new Set(all.map(p => p.repo)), new Set(repos));
    assert.equal(all.length, repos.length);
    for (const p of all) {
      assert.ok(p.x > 0 && p.x < width && p.y > 0 && p.y < height);
      assert.equal(p.y < layout.mapHeight, p.repo.topics.length > 0);
    }
    const triple = [];
    for (const key of layout.topics.keys()) {
      const shape = contour(layout, key);
      const inside = insidePath(shape.path);
      if (['llm', 'dafny', 'verification'].includes(key)) triple.push(inside);
      for (const point of all) {
        const member = point.repo.topics.includes(key);
        assert.equal(inside(point), member, point.repo.name + ' / ' + key);
        assert.equal(shape.contains(point.x, point.y), member);
      }
    }
    assert.equal(all.filter(p => triple.every(inside => inside(p))).length, 7);
  }
});

test('size changes leave locations and outlines fixed, with room for labels and markers', () => {
  const layout = repositoryLayout(repos, 960, 610);
  const top = topics(repos).slice(0, 8);
  const coords = layout.points.map(p => [p.x, p.y]);
  const uniform = mapLayers(layout, top, 'repos', measure);
  assert.equal(new Set(layout.points.map(p => p.r)).size, 1);
  const { regions, labels } = mapLayers(layout, top, 'contributions', measure);
  assert.ok(new Set(layout.points.map(p => p.r)).size > 1);
  assert.deepEqual(layout.points.map(p => [p.x, p.y]), coords);
  assert.deepEqual(regions.map(r => r.shape.path), uniform.regions.map(r => r.shape.path));
  assert.ok(labels.length >= 7);
  for (const label of labels) {
    const { x, y, w, h } = label;
    assert.ok(x >= w / 2 && y >= h / 2 && x + w / 2 <= layout.width && y + h / 2 <= layout.mapHeight);
    for (const p of layout.points) {
      assert.ok(Math.abs(x - p.x) >= w / 2 + p.r || Math.abs(y - p.y) >= h / 2 + p.r);
    }
    for (const other of labels) {
      if (label === other) continue;
      assert.ok(Math.abs(x - other.x) >= (w + other.w) / 2 || Math.abs(y - other.y) >= (h + other.h) / 2);
    }
  }
});

test('empty searches, untagged repositories and a lone multi-topic project', () => {
  const lone = { name: 'one', stars: 0, contributions: 1, topics: ['a', 'b', 'a'] };
  const none = { ...lone, name: 'none', topics: [] };
  for (const projects of [[], [none], [lone], [lone, none]]) {
    const layout = repositoryLayout(projects, 320, 280);
    const { regions } = mapLayers(layout, topics(projects), 'stars', measure);
    assert.equal(regions.length, projects.includes(lone) ? 2 : 0);
    assert.ok(Number.isFinite(layout.cell));
    for (const p of [...layout.points, ...layout.unplaced]) {
      assert.ok(p.r > 0);
      for (const { shape } of regions) assert.equal(insidePath(shape.path)(p), p.repo === lone);
    }
  }
});
