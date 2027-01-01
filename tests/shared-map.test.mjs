import test from 'node:test';
import assert from 'node:assert/strict';
import { pondLayer } from '../viewer/ponds.mjs';
import {
  fitView, keepOn, leastScale, mapSelection, moveView, parseResponse, resolveEntrance, resolveView, toGround, toScreen,
} from '../viewer/shared-map.mjs';

const rectangle = (x, y, w, h) => [[x,y], [x+w,y], [x+w,y+h], [x,y+h], [x,y]];
const outlines = new Map([
  ['meadow-bend', [rectangle(40, 100, 800, 200), rectangle(40, 450, 700, 100)]],
  ['stone-creek', [rectangle(-1800, 40, 250, 400)]],
  ['east', [rectangle(890, -100, 400, 180)]],
]);

function near(a, b) {
  assert.ok(Math.abs(a - b) < 1e-8, String(a) + ' differs from ' + b);
}

test('response validation normalizes absent layers and rejects malformed geometry or reports', () => {
  const parcel = { title: 'Meadow', color: '#117733', rings: [rectangle(-10, -5, 50, 20)] };
  const input = {
    properties: { meadow: parcel }, reportOwner: 'meadow', credits: 'Example', sources: 'Example',
    aerialLabel: 'Photo', terrainLabel: 'Terrain', waterLabel: 'Water',
  };
  const read = overrides => parseResponse('map.json', { ...input, ...overrides });
  const data = read();
  for (const key of ['ponds','features','rasters']) assert.deepEqual(data[key], []);
  for (const key of ['contours','flow','lows','outside','estimates','uncertain']) {
    assert.deepEqual(data.properties.meadow[key], []);
    assert.throws(() => read({ properties: { meadow: { ...parcel, [key]: [{}] } } }));
  }
  const grid = {width:8,height:4,matrix:[1,0,0,1,-1,0],spans:[[3,1,8]]};
  const rasters = [['tile.webp',null,grid]];
  assert.deepEqual(read({rasters}).rasters, rasters);
  assert.deepEqual(read({ covered: [-100,-100,300,200] }).covered, [-100,-100,300,200]);
  for (const invalid of [
    { reportOwner: 'constructor' }, { properties: {} }, { flowLabel: 4 },
    { properties: { meadow: { ...parcel, rings: [[[0,0],[1,1],[0,Infinity]]] } } },
    { rasters: [['../tile.png',[0,0,1,1]]] }, { rasters: [['tile.png',[0,0,0,1]]] },
    { rasters: [['tile.webp',null,{...grid,spans:[[4,0,8]]}]] },
    { rasters: [['terrain.png',null,grid]] },
    { features: [{kind:'portal',ring:[],note:'Note'}] }, { ponds: [{}] },
    // Covered ground has a size, reaches under every property and fills a screen.
    { covered: [-100,-100,300] }, { covered: [0,-100,300,200] }, { covered: [-100,-100,300,100] }, { covered: [-100,-100,300,'200'] },
  ]) assert.throws(() => read(invalid));
  assert.throws(() => parseResponse('report', { text: [] }));
  assert.throws(() => parseResponse('unknown', input));
  assert.deepEqual(parseResponse('report', { text: 'Example', other: 1 }), { text: 'Example' });
});

test('public entrances open a property, a named tract or everything, and nothing else', () => {
  const parcel = { title: 'Meadow', color: '#117733', rings: [rectangle(0, 0, 50, 20), rectangle(60, 0, 50, 20)] };
  const input = {
    properties: { meadow: parcel, creek: { ...parcel, title: 'Creek' } }, reportOwner: 'meadow', credits: 'Example',
    sources: 'Example', aerialLabel: 'Photo', terrainLabel: 'Terrain', waterLabel: 'Water',
  };
  const read = overrides => parseResponse('map.json', { ...input, ...overrides });
  const whole = { path: 'Orchard', property: 'meadow' }, west = { path: 'West', property: 'meadow', ring: 1, title: 'Tract 2' };
  assert.deepEqual(read().entrances, []);
  const { entrances } = read({ entrances: [whole, west] });
  for (const path of ['/West', '/wEST', '/west/']) assert.equal(resolveEntrance(path, entrances), entrances[1]);
  assert.equal(resolveEntrance('/orchard', entrances), entrances[0]);
  assert.equal(resolveEntrance('/', entrances), null);
  for (const path of ['', '//', '/meadow', '/west/report', '/west%2F', '/constructor', undefined]) {
    assert.throws(() => resolveEntrance(path, entrances));
  }
  for (const bad of [
    { path: 'a/b' }, { path: '' }, { path: 'ORCHARD' }, { path: 'Orchards/' }, { property: 'hill' }, { property: 'constructor' },
    { ring: 2 }, { ring: -1 }, { ring: .5 }, { ring: null }, { title: ' ' }, { title: undefined }, { ring: undefined },
  ]) assert.throws(() => read({ entrances: [whole, { ...west, ...bad }] }), undefined, JSON.stringify(bad));
  const parcels = { label: 'ExampleCAD', caption: 'ExampleCAD 2026, not a survey', source: 'Fictional lines', rings: [rectangle(0, 0, 9, 9)] };
  assert.deepEqual(read({ parcels }).parcels, parcels);
  assert.deepEqual(read({ parcels: { ...parcels, area: rectangle(0, 0, 5, 5) } }).parcels.area, rectangle(0, 0, 5, 5));
  for (const bad of [{ label: '' }, { caption: undefined }, { source: undefined }, { rings: [] }, { rings: [[[0,0],[1,1]]] }, { area: [[0,0],[1,1]] }]) {
    assert.throws(() => read({ parcels: { ...parcels, ...bad } }), undefined, JSON.stringify(bad));
  }
});

test('entry paths preserve the original URL and only select catalogued properties', () => {
  for (const slug of outlines.keys()) {
    for (const tail of ['', '/']) {
      const url = new URL('https://map.invalid/' + slug.toUpperCase() + tail + '?photo=Old%2FKey#Tab3');
      assert.equal(resolveView(url.pathname, outlines), slug);
      assert.equal(url.search + url.hash, '?photo=Old%2FKey#Tab3');
    }
  }
  assert.equal(resolveView('/sToNe-Creek/', outlines), 'stone-creek');
  assert.equal(resolveView('/', outlines, 'meadow-bend'), 'meadow-bend');
  for (const path of ['/', '/east//', '//east', '/east/../east', '/east/export', '/east%2F',
                      '/east#x', '/east?report', '/east\\', '/unknown', '/constructor', null]) {
    assert.throws(() => resolveView(path, outlines));
  }
});

test('each fit includes all applicable rings and honors asymmetric panel insets and turn', () => {
  for (const target of [...outlines.keys(), null]) {
    const rings = target === null ? [...outlines.values()].flat() : outlines.get(target);
    for (const [width, height] of [[320,325], [390,517], [557,248], [1030,900], [128,166]]) {
      for (const angle of [0, Math.PI / 3]) {
        const view = fitView(outlines, target, { left: 80, top: 50, width, height }, angle);
        const points = rings.flat().map(p => toScreen(view, p));
        const xs = points.map(p => p[0]), ys = points.map(p => p[1]);
        near(Math.min(...xs) + Math.max(...xs), 160 + width);
        near(Math.min(...ys) + Math.max(...ys), 100 + height);
        assert.ok(Math.min(...xs) >= 104 - 1e-8 && Math.max(...xs) <= 80 + width - 24 + 1e-8);
        assert.ok(Math.min(...ys) >= 74 - 1e-8 && Math.max(...ys) <= 50 + height - 24 + 1e-8);
      }
    }
  }
});

test('small positive viewports fit with bounded padding, including turned views', () => {
  for (const [width, height] of [[1,1], [30,30], [48,48], [1,30], [30,1]]) {
    const padding = Math.min(24, Math.min(width, height) / 4);
    for (const angle of [0, Math.PI / 3]) {
      const view = fitView(outlines, 'meadow-bend', { width, height }, angle);
      const points = outlines.get('meadow-bend').flat().map(p => toScreen(view, p));
      const xs = points.map(p => p[0]), ys = points.map(p => p[1]);
      assert.ok(Math.min(...xs) >= padding - 1e-8);
      assert.ok(Math.max(...xs) <= width - padding + 1e-8);
      assert.ok(Math.min(...ys) >= padding - 1e-8);
      assert.ok(Math.max(...ys) <= height - padding + 1e-8);
    }
  }
});

test('drag, pinch, wheel and turn retain the ground anchor even at zoom limits', () => {
  const size = { width: 128, height: 166 };
  const min = fitView(outlines, null, size).scale;
  assert.ok(min < 0.05);
  let view = fitView(outlines, 'meadow-bend', size);
  const position = [-1620, 87];
  for (const [to, factor, turn] of [[[50,50],1,0], [[47,70],1.3,0.7], [[47,70],1e6,0], [[100,80],1e-6,-1]]) {
    view = moveView(view, toScreen(view, position), to, min, { factor, turn });
    const [x,y] = toGround(view, to);
    near(x, position[0]);
    near(y, position[1]);
    assert.ok(view.scale >= min && view.scale <= 24);
  }
  near(view.scale, min);
});

test('a screen can ask for a closer limit, and the ground stays under the pointer there', () => {
  const size = { width: 128, height: 166 }, min = fitView(outlines, null, size).scale, position = [-1620, 87];
  const start = fitView(outlines, 'meadow-bend', size), at = toScreen(start, position);
  for (const most of [24, 32, 48]) {
    const view = moveView(start, at, [50,60], min, { factor: 1e6, turn: .4, most });
    assert.equal(view.scale, most);
    const [x,y] = toGround(view, [50,60]);
    near(x, position[0]);
    near(y, position[1]);
  }
  assert.equal(moveView(start, at, at, min, { factor: 1e6 }).scale, 24);
  for (const most of [NaN, 0, min/2]) assert.throws(() => moveView(start, at, at, min, { most }));
});

test('no part of the screen leaves the covered ground, turned or not', () => {
  const covered = [-500,-400,2000,1500];
  for (const size of [{ width: 390, height: 780 },{ width: 1280, height: 800 }]) for (const angle of [0,.4,-1.2,Math.PI/2,3]) {
    const least = leastScale(size,angle,covered);
    for (const scale of [least/3,least,least*1.5,20]) for (const at of [[0,0],[-9000,40],[700,9000],[1499,-399]]) {
      const [x, y] = toScreen({ ox: 0, oy: 0, angle, scale },at);
      const view = keepOn({ angle, scale, ox: size.width/2-x, oy: size.height/2-y },size,covered);
      assert(view.scale >= least - 1e-9 && view.scale >= scale);
      for (const corner of [[0,0],[size.width,0],[size.width,size.height],[0,size.height]]) {
        const [gx, gy] = toGround(view,corner);
        assert(gx >= -500.001 && gx <= 1500.001 && gy >= -400.001 && gy <= 1100.001, `${corner} shows ${gx},${gy}`);
      }
    }
  }
  // A view that is inside already stays exactly as it is.
  const size = { width: 300, height: 200 }, inside = { angle: .3, scale: 2, ox: -300, oy: -500 }, same = keepOn(inside,size,covered);
  for (const key of ['angle','scale','ox','oy']) assert(Math.abs(same[key]-inside[key]) < 1e-9, key);
});

test('invalid inputs never silently fit a different property', () => {
  const size = { width: 320, height: 320 };
  assert.throws(() => fitView(outlines, 'unknown', size));
  for (const [width, height] of [[0, 320], [320, 0], [-1, 320], [320, -1]]) {
    assert.throws(() => fitView(outlines, null, { width, height }));
  }
  assert.throws(() => fitView(new Map(), null, size));
  assert.throws(() => fitView(new Map([['bad', [rectangle(NaN,0,20,20)]]]), null, size));
  assert.throws(() => moveView(fitView(outlines, null, size), [0,0], [1,1], .1, { factor: 0 }));
});

test('no report loads on entry, Show All, or a request from a neighbor', async () => {
  const events = [];
  const state = mapSelection(outlines, 'meadow-bend', {
    load: async () => { events.push('load'); return 'example'; },
    display: value => events.push(value),
    clear: () => events.push('clear'),
  });
  for (const slug of [...outlines.keys(), null]) {
    state.select(slug);
    assert.equal(state.target, slug);
    if (slug !== 'meadow-bend') assert.equal(await state.openReport(), false);
  }
  state.select('meadow-bend');
  assert.deepEqual(events, []);
  assert.equal(await state.openReport(), true);
  state.select(null);
  assert.deepEqual(events, ['load', 'example', 'clear']);
  state.select('meadow-bend');
  assert.throws(() => state.select('unknown'));
  assert.equal(await state.openReport(), false);
  state.enter('/Meadow-Bend');
  assert.equal(await state.openReport(), true);
  assert.throws(() => state.enter('/Meadow-Bend/download'));
  assert.equal(state.target, null);
  assert.equal(events.at(-1), 'clear');
  assert.equal(await state.openReport(), false);
});

test('a failed protected request clears the selection contents and surfaces the error', async () => {
  const events = [];
  const state = mapSelection(outlines, 'meadow-bend', {
    load: async () => { throw new Error('Locked'); },
    display: () => events.push('display'),
    clear: () => events.push('clear'),
  });
  state.enter('/', 'meadow-bend');
  await assert.rejects(state.openReport(), /Locked/);
  assert.deepEqual(events, ['clear']);
});

test('late results cannot reopen the report after navigation, logout, or a newer request', async () => {
  const loads = [], shown = [];
  const state = mapSelection(outlines, 'meadow-bend', {
    load: signal => new Promise(resolve => loads.push({ signal, resolve })),
    display: data => shown.push(data),
    clear: () => shown.splice(0),
  });
  state.select('meadow-bend');
  const first = state.openReport();
  state.select('east');
  state.select('meadow-bend');
  const second = state.openReport();
  const third = state.openReport();
  loads[2].resolve('current');
  assert.equal(await third, true);
  loads[0].resolve('old');
  loads[1].resolve('older');
  assert.deepEqual(await Promise.all([first, second]), [false, false]);
  assert.deepEqual(shown, ['current']);
  const last = state.openReport();
  state.closeReport();
  loads[3].resolve('late');
  assert.equal(await last, false);
  assert.ok(loads.every(item => item.signal.aborted));
  assert.deepEqual(shown, []);
});

test('only observed footprints get water fill and uncertain pools stay distinct', () => {
  const ring = rectangle(-10, 5, 6, 8);
  const observations = ['observed_water', 'uncertain_water', 'dry_low_modeled',
    'owner_reported_approximate', 'possible_crossing_feature']
    .map(kind => ({ id: kind, kind, ring }));
  const layer = pondLayer({ scale: 2, angle: Math.PI / 2, ox: 50, oy: 50 }, observations);
  const operations = [];
  layer.draw({
    save() {}, restore() {}, beginPath() {}, closePath() {}, lineTo() {},
    moveTo(x, y) { near(x, 40); near(y, 30); },
    setLineDash(dash) { operations.push(dash); },
    fill() { operations.push('fill'); },
    stroke() { operations.push('stroke'); },
  });
  assert.deepEqual(operations, ['fill', [], 'stroke', [5, 4], 'stroke']);
  assert.deepEqual(layer.hit([32, 36], 0), ['observed_water', 'uncertain_water']);
  assert.deepEqual(layer.hit([10, 10], 0), []);
});

test('touch padding preserves small pond choices without filling concave bays', () => {
  const view = { scale: 1, angle: 0, ox: 0, oy: 0 };
  const layer = pondLayer(view, [
    { id: 'west', kind: 'observed_water', ring: [[0,0],[20,0],[20,5],[5,5],[5,20],[0,20]] },
    { id: 'east', kind: 'observed_water', ring: rectangle(26, 0, 3, 3) },
  ]);
  assert.deepEqual(layer.hit([10, 10], 0), []);
  assert.deepEqual(layer.hit([22, 1]), ['west', 'east']);
  assert.deepEqual(layer.hit([27, 1]), ['east', 'west']);
  assert.deepEqual(layer.hit([51, 1]), ['east']);
  assert.deepEqual(layer.hit([52, 1]), []);
  assert.throws(() => pondLayer(view, [{ id: 'bad', kind: 'observed_water', ring: [] }]));
});
