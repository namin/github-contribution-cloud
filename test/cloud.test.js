import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { aggregate, initialMode, intersection, pack } from '../public/cloud.js';

const repo = (topics, stars = 0, contributions = 1) => ({ topics, stars, contributions });
const topics = repos => aggregate(repos, 'topics', null, 'repos');
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const overlap = (a, b) => (a.diameter + b.diameter) / 2 - distance(a, b);

// Test the geometry independently of the layout's candidate generation.
// Each scan line through all disks has a common interval iff their slices do.
function shareRegion(disks) {
  const top = Math.max(...disks.map(d => d.y - d.diameter / 2));
  const bottom = Math.min(...disks.map(d => d.y + d.diameter / 2));
  for (let i = 1; i < 200; i++) {
    const y = top + (bottom - top) * i / 200;
    const spans = disks.map(d => Math.sqrt((d.diameter / 2) ** 2 - (y - d.y) ** 2));
    const left = Math.max(...disks.map((d, j) => d.x - spans[j]));
    const right = Math.min(...disks.map((d, j) => d.x + spans[j]));
    if (left < right) return true;
  }
  return false;
}

test('clouds open in Topics when available and respect links in downloaded HTML', () => {
  const repos = [repo([]), repo(['llm'])];
  assert.equal(initialMode(repos, new URLSearchParams()), 'topics');
  assert.equal(initialMode([repo([])], new URLSearchParams()), 'languages');
  assert.equal(initialMode(repos, new URLSearchParams('map=llm')), 'map');
  assert.equal(initialMode(repos, new URLSearchParams('languages=Python')), 'languages');
});

test('one node per topic, with exact shared projects and totals at any depth', () => {
  const first = repo(['a', 'b', 'c', 'd', 'a'], 5, 7);
  const second = repo(['c', 'a', 'b'], 11, 9);
  const groups = topics([first, second, repo(['a', 'b'], 50), repo(['z'])]);
  assert.equal(groups.length, 5);
  assert.equal(groups[0].value, 3);
  const triple = intersection(groups.slice(0, 3));
  assert.deepEqual(triple.repos, [first, second]);
  assert.equal(triple.stars, 16);
  assert.equal(triple.contributions, 16);
  assert.equal(triple.key, intersection(groups.slice(0, 3).reverse()).key);
  assert.deepEqual(intersection(groups.slice(0, 4)).repos, [first]);
  assert.equal(intersection(groups), null);
});

test('related groups gather and overlap while unrelated groups stay apart', () => {
  const groups = topics([repo(['a', 'b']), repo(['c', 'd']), repo(['b', 'a']), repo(['d', 'c'])]);
  const [a, b, c, d] = pack(groups, 850, 550, 'repos');
  assert.ok(overlap(a, b) > 0 && overlap(c, d) > 0);
  for (const first of [a, b]) {
    for (const second of [c, d]) assert.ok(overlap(first, second) < 0);
  }
});

test('three pairwise connections alone do not produce a false triple intersection', () => {
  const edges = [repo(['a', 'b']), repo(['b', 'c']), repo(['c', 'a'])];
  const disks = pack(topics(edges), 800, 600, 'repos');
  assert.ok(overlap(disks[0], disks[1]) > 0);
  assert.ok(overlap(disks[0], disks[2]) > 0);
  assert.ok(overlap(disks[1], disks[2]) > 0);
  assert.equal(shareRegion(disks), false);
  for (const count of [3, 4, 5]) {
    const group = topics([repo(['a', 'b', 'c', 'd', 'e'].slice(0, count))]);
    assert.ok(shareRegion(pack(group, 800, 600, 'repos')));
  }
});

test('the example cloud preserves its strongest triples and fits on desktop and mobile', () => {
  const { repos } = JSON.parse(readFileSync('public/example.json'));
  const groups = topics(repos);
  for (const [width, height] of [[950, 600], [340, 370]]) {
    const layout = pack(groups, width, height, 'repos');
    assert.deepEqual(pack(groups, width, height, 'repos'), layout);
    for (const keys of [['llm', 'dafny', 'verification'], ['scheme', 'reflection', 'towers']]) {
      const disks = keys.map(key => layout[groups.findIndex(g => g.key === key)]);
      assert.ok(shareRegion(disks), keys.join(' / '));
    }
    for (const [i, disk] of layout.entries()) {
      assert.ok(disk.diameter > 0);
      assert.ok(Math.abs(disk.x) + disk.diameter / 2 <= width / 2 + .001);
      assert.ok(Math.abs(disk.y) + disk.diameter / 2 <= height / 2 + .001);
      for (let j = 0; j < i; j++) {
        const other = layout[j];
        assert.ok(distance(disk, other) > Math.max(disk.diameter, other.diameter) / 2);
        if (overlap(disk, other) > .001) assert.ok(intersection([groups[i], groups[j]]));
      }
    }
  }
});
