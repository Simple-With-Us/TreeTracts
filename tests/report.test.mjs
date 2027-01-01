import assert from 'node:assert/strict';
import test from 'node:test';
import { dotSize, parseMarks, parseReport, squares } from '../viewer/report.mjs';

const report = () => ({
  note: 'Made-up estimates.', caption: 'Example trees',
  places: [
    { id: 'all', title: 'All Tracts', figures: [{ label: 'Live Pines', value: '~90', range: '80–100' }], rows: [['Acres','12.5']] },
    { id: 'tract-1', title: 'Tract 1', ring: 0, text: ['No estimate.'] },
    { id: 'tract-2', title: 'Tract 2', ring: 1 },
  ],
  layers: [{ id: 'dead', name: 'dead pines', one: 'dead pine', note: 'Seen from above.', color: '#d33b2f', shape: 'dot', on: true },
    { id: 'groups', name: 'groups', note: 'By eye.', color: '#ffcc00', shape: 'area', fade: 20, below: true }],
  links: [{ label: 'Full Report', href: '/meadow/report/?a=1#b' }],
});

test('a report keeps what the host supplied', () => {
  assert.deepEqual(parseReport(report()),report());
  const { places } = report();
  assert.deepEqual(parseReport({ note: 'n', caption: 'c', places: [places[0]] }),{ note: 'n', caption: 'c', places: [places[0]], layers: [], links: [] });
});

test('a report with a gap is refused as a whole', () => {
  const broken = [
    r => { delete r.note; }, r => { r.caption = ' '; }, r => { r.places = []; }, r => { r.places[0].ring = 0; },
    r => { delete r.places[1].ring; }, r => { r.places[2].ring = 0; }, r => { r.places[2].id = 'all'; }, r => { r.places[1].ring = -1; },
    r => { r.places[0].figures[0].value = 90; }, r => { r.places[0].rows = [['Acres']]; }, r => { r.places[1].text = [1]; },
    r => { r.layers[0].id = '../dead'; }, r => { r.layers[1].id = 'dead'; }, r => { r.layers[0].color = 'red'; },
    r => { r.layers[0].shape = 'star'; }, r => { r.layers[0].fade = 101; }, r => { r.layers[0].on = 'yes'; }, r => { delete r.layers[0].note; },
    r => { r.links[0].href = 'https://elsewhere.invalid/'; }, r => { r.links[0].href = '//elsewhere.invalid/'; },
    r => { r.links[0].href = '/\\elsewhere.invalid/'; }, r => { r.links[0].href = 'javascript:alert(1)'; },
    // Something the page doesn't know.
    r => { r.more = 1; }, r => { r.places[0].more = 1; }, r => { r.places[0].figures[0].more = 1; }, r => { r.layers[0].more = 1; }, r => { r.links[0].more = 1; },
  ];
  for (const change of broken) {
    const r = report();
    change(r);
    assert.throws(() => parseReport(r),TypeError,String(change));
  }
  for (const body of [null,[],'text',{}]) assert.throws(() => parseReport(body),TypeError);
});

test('marks are positions with an optional figure, or outlines with a note', () => {
  assert.deepEqual(parseMarks({ points: [1,2,3,4], values: [50,null], about: 'height', unit: 'ft' },'dot'),
    { points: [1,2,3,4], values: [50,null], about: 'height', unit: 'ft' });
  for (const body of [{},{ points: [1] },{ points: [1,'2'] },{ points: [1,2], values: [1,2], about: 'a', unit: 'b' },{ points: [1,2], values: [3] },
    { points: [1,2], more: 1 },{ points: [1,2], about: 5 },{ points: [1,2], unit: ' ' }]) {
    assert.throws(() => parseMarks(body,'dot'),TypeError);
  }
  const areas = [{ note: 'Group 1', ring: [[0,0],[5,0],[5,5]] }];
  assert.equal(parseMarks({ areas },'area'),areas);
  for (const ring of [[[0,0],[5,0]],[[0,0],[5,0],[5]],undefined]) assert.throws(() => parseMarks({ areas: [{ note: 'a', ring }] },'area'),TypeError);
  for (const body of [{ areas, more: 1 },{ areas: [{ ...areas[0], more: 1 }] }]) assert.throws(() => parseMarks(body,'area'),TypeError);
});

test('a view looks at the dots near it and misses none', () => {
  const points = [];
  for (let i = 0; i < 4000; i++) points.push(Math.sin(i*7.1)*900,Math.cos(i*3.3)*900);
  const near = squares(points);
  for (const [l, t, r, b] of [[-20,-20,20,20],[-950,-950,950,950],[300,-800,420,-500],[2000,2000,2100,2100]]) {
    const found = near([l,t,r,b]).flat(), all = [];
    for (let i = 0; i < points.length; i += 2) if (points[i] >= l && points[i] <= r && points[i+1] >= t && points[i+1] <= b) all.push(i);
    assert.equal(new Set(found).size,found.length);
    for (const i of all) assert.ok(found.includes(i));
    if (r-l < 200) assert.ok(found.length < points.length/8);
  }
});

test('dots grow with the map and then stay small', () => {
  const sizes = [.05,.3,1,3,24].map(scale => dotSize(scale,false));
  assert.deepEqual(sizes,[...sizes].sort((a,b) => a-b));
  assert.equal(sizes[0],.9);
  assert.equal(sizes[4],8);
  assert.equal(dotSize(24,true),5);
});
