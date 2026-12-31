import assert from 'node:assert/strict';
import test from 'node:test';
import { nameLayer, places, textSize } from '../viewer/names.mjs';
import { measure, toMap } from '../viewer/tools.mjs';
import { parseResponse, toScreen } from '../viewer/shared-map.mjs';

// Letters are 6 pixels wide here.  Records the box behind each name.
function sheet() {
  const boxes = [], text = [];
  return { boxes, text, save() {}, restore() {}, beginPath() {}, fill() {},
    roundRect(x, y, w, h) { boxes.push([x,y,x+w,y+h]); }, fillText(words) { text.push(words); },
    measureText: words => ({ width: words.length*6 }) };
}
const view = { ox: 0, oy: 0, angle: 0, scale: 1 };
const square = (x, y, w, h = w) => [[x,y],[x+w,y],[x+w,y+h],[x,y+h]];
const draw = (layer, camera = view, taken = [], size = [1000,800]) => {
  const g = sheet();
  const k = size.map(v => v/camera.scale), x = -camera.ox/camera.scale, y = -camera.oy/camera.scale;
  return { g, shown: layer(g,camera,...size,[x,y,x+k[0],y+k[1]],taken) };
};

test('a name stands inside its own outline, also in a bent one, and never on another label', () => {
  // The middle of an L is not part of it.
  const bent = [[0,0],[400,0],[400,90],[90,90],[90,400],[0,400]], other = square(120,120,280);
  const names = [{ ring: 0, name: 'Example Owner' },{ ring: 1, name: 'Second Owner' }];
  const { g, shown } = draw(nameLayer([bent,other],names));
  assert.deepEqual(shown.map(s => s.name).sort(), ['Example Owner','Second Owner']);
  const own = { 'Example Owner': ([x, y]) => (x > 0 && x < 400 && y > 0 && y < 90) || (x > 0 && x < 90 && y > 0 && y < 400),
    'Second Owner': ([x, y]) => x > 120 && x < 400 && y > 120 && y < 400 };
  shown.forEach(({ name }, i) => {
    const [l, t, r, b] = g.boxes[i];
    for (const corner of [[l,t],[r,t],[r,b],[l,b]]) assert(own[name](corner), `${name} at ${corner}`);
  });
  // A label that is there already keeps its place.
  const taken = [[0,0,400,90],[0,0,90,400]];
  assert.deepEqual(draw(nameLayer([bent,other],names),view,taken).shown.map(s => s.name), ['Second Owner']);
  assert.equal(taken.length, 3);
});

test('no side of an outline crosses a label, not even a narrow notch', () => {
  // All corners of a label over the notch lie inside.
  const notched = [[0,0],[40,0],[40,14],[48,14],[48,0],[140,0],[140,44],[0,44]];
  const layer = nameLayer([notched],[{ ring: 0, name: 'FictionalParcelOwner' }]);
  assert.deepEqual(draw(layer).shown, []);
  const near = { ...view, scale: 4 }, { g, shown } = draw(layer,near);
  assert.equal(shown.length, 1);
  const [l, , r, b] = g.boxes[0].map(v => v/4), top = g.boxes[0][1]/4;
  assert(l >= 0 && r <= 140 && b <= 44 && (top >= 14 || r <= 40 || l >= 48), String([l,top,r,b]));
  // The same for the edge of the area.
  assert.deepEqual(draw(nameLayer([square(0,0,140,44)],[{ ring: 0, name: 'FictionalParcelOwner' }],notched)).shown, []);
});

test('names grow slowly with the zoom, shrink to fit a small lot and follow the visitor’s size', () => {
  const far = textSize(.12), middle = textSize(.5), close = textSize(24);
  assert(far >= 9 && far < middle && middle < close && close < 16, String([far,middle,close]));
  assert.equal(textSize(24,2), close*2);
  assert.equal(textSize(.12,.6), 7);
  const lot = nameLayer([square(20,20,30)],[{ ring: 0, name: 'Example Owner' }]);
  const sizes = [.8,1.8,2.2,8].map(scale => draw(lot,{ ...view, scale }).shown[0]?.size);
  assert.equal(sizes[0], undefined);
  assert(sizes[1] < textSize(1.8) && sizes[1] >= 8.5, String(sizes));
  assert.equal(sizes[3], textSize(8));
  // A larger size needs more room.
  const wide = draw(lot,{ ...view, scale: 8 }).g.boxes[0], g = sheet();
  const [{ size }] = lot(g,{ ...view, scale: 8 },1000,800,[0,0,125,100],[],1.5);
  assert.equal(size, textSize(8,1.5));
  assert(g.boxes[0][2]-g.boxes[0][0] > wide[2]-wide[0]);
});

test('two parcels on one outline share its label, and an outline without a name stays empty', () => {
  const rings = [square(0,0,400),square(500,0,400)];
  const { g, shown } = draw(nameLayer(rings,[{ ring: 0, name: 'First Owner' },{ ring: 0, name: 'Second Owner' }]));
  assert.deepEqual(shown.map(s => s.name), ['First Owner / Second Owner']);
  assert.deepEqual(g.text, ['First Owner','Second Owner']);
  // Without room for both there is no label, because one name alone would mislead.
  const low = [square(0,0,120,26)], one = [{ ring: 0, name: 'First Owner' }];
  assert.equal(draw(nameLayer(low,one)).shown.length, 1);
  assert.deepEqual(draw(nameLayer(low,[...one,{ ring: 0, name: 'Second Owner' }])).shown, []);
  // The same name twice is written once.
  assert.deepEqual(draw(nameLayer(rings,[...one,...one])).g.text, ['First Owner']);
});

test('a parcel that shares one outline and has others is named once in a view, and nobody is left out', () => {
  // The last one is another parcel with the same name.
  const rings = [square(0,0,300),square(400,0,350),square(800,0,100),square(400,400,300)];
  const layer = nameLayer(rings,[{ ring: 0, name: 'First Owner' },{ rings: [0,1], name: 'Second Owner' },{ rings: [1,2], name: 'Third Owner' },
    { ring: 3, name: 'Second Owner' }]);
  const names = size => draw(layer,view,[],size).shown.map(s => s.name).sort();
  assert.deepEqual(names([1000,800]), ['First Owner','Second Owner','Second Owner / Third Owner']);
  // Only the first outline is in view.
  assert.deepEqual(names([350,800]), ['First Owner / Second Owner']);
  assert.deepEqual(names([1000,800]), ['First Owner / Second Owner','Second Owner','Third Owner']);
});

test('a parcel in several parts gets one label, in a part that has room on the screen', () => {
  const rings = [square(0,0,60,20),square(100,0,300),square(2000,0,500),square(500,0,300)];
  const layer = nameLayer(rings,[{ rings: [0,1,2], name: 'Example Owner' },{ ring: 3, name: 'Example Owner' }]);
  const x = camera => draw(layer,camera).shown.map(s => Math.floor((s.x-camera.ox)/camera.scale/100));
  // The largest part is off the screen.  A second parcel of the same owner has a label of its own.
  const near = x(view);
  assert.equal(near.length, 2);
  assert(near[0] >= 1 && near[0] < 4 && near[1] >= 5 && near[1] < 8, String(near));
  // With both in view the name stays where it was, and moves once that part has left.
  const wide = { ...view, scale: .4 };
  assert.equal(x(wide).filter(v => v < 5 || v >= 20).length, 1);
  assert(x(wide).some(v => v < 4));
  assert.deepEqual(x({ ...view, ox: -1900 }).map(v => v >= 20 && v < 25), [true]);
  assert(x(wide).some(v => v >= 20));
  // Too small a part is passed over.
  assert.deepEqual(draw(nameLayer(rings,[{ rings: [0,1], name: 'Example Owner' }])).shown.length, 1);
  // Two records of the same parts share one label.
  const both = draw(nameLayer(rings,[{ rings: [1,2], name: 'First Owner' },{ rings: [2,1], name: 'Second Owner' }]));
  assert.deepEqual(both.shown.map(s => s.name), ['First Owner / Second Owner']);
});

test('small outlines wait for more room, each parcel of an owner has a label, and names end with the area', () => {
  const rings = [square(0,0,60,20),square(100,0,150),square(260,0,150)];
  const names = rings.map((_, ring) => ({ ring, name: ring ? 'Example Owner' : 'Tiny Parcel' }));
  assert.deepEqual(draw(nameLayer(rings,names)).shown.map(s => s.name), ['Example Owner','Example Owner']);
  const close = { ...view, scale: 3 };
  assert.deepEqual(draw(nameLayer(rings,names),close,[],[1400,800]).shown.map(s => s.name), ['Example Owner','Example Owner','Tiny Parcel']);
  const area = square(-10,-10,170,500);
  const { g } = draw(nameLayer([square(0,0,900,400)],[{ ring: 0, name: 'Example Owner' }],area));
  assert(g.boxes[0][2] <= 160);
});

test('a name finds a place in a parcel much larger than the screen and holds still while the map moves', () => {
  const layer = nameLayer([square(0,0,5000)],[{ ring: 0, name: 'Example Owner' }]);
  // Far from the middle of the parcel.
  const first = { ...view, ox: -4*700, oy: -4*700, scale: 4 }, moved = { ...first, ox: first.ox-25, oy: first.oy+10 };
  const [a, b] = [first,moved].map(camera => draw(layer,camera).shown[0]);
  assert(a && b);
  assert.deepEqual([b.x-a.x,b.y-a.y], [-25,10]);
  // It also stays when the place it had to avoid gets free.
  const beside = nameLayer([square(0,0,5000)],[{ ring: 0, name: 'Example Owner' }]);
  const [c, d] = [draw(beside,first,[[430,330,570,470]]),draw(beside,moved)].map(({ shown }) => shown[0]);
  assert.deepEqual([d.x-c.x,d.y-c.y], [-25,10]);
  // In a low gap it gets smaller.
  const low = draw(layer,first,[[0,0,1000,385],[0,415,1000,800]]).shown[0];
  assert(low && low.size < textSize(4), String(low?.size));
  assert.equal(places(square(0,0,100)).length > 1, true);
});

test('map data ties each owner name to one outline', () => {
  const ring = square(0,0,10);
  const data = names => ({
    properties: { meadow: { title: 'Meadow', color: '#112233', rings: [ring] } }, reportOwner: 'meadow',
    credits: 'Example', sources: 'Example', aerialLabel: 'Photo', terrainLabel: 'Terrain', waterLabel: 'Water',
    parcels: { label: 'CAD', caption: 'Lines', source: 'Example', rings: [ring,ring], owners: { caption: 'Names 2026', source: 'Example', names } },
  });
  parseResponse('map.json',data([{ ring: 1, name: 'Example Owner' },{ rings: [0,1], name: 'Example Owner' }]));
  for (const wrong of [{ ring: 2, name: 'Example Owner' },{ ring: -1, name: 'Example Owner' },{ ring: 0, name: ' ' },{ name: 'Example Owner' },
    ...[[],[0,0],[0,2],['0'],0].map(rings => ({ rings, name: 'Example Owner' })),{ ring: 0, rings: [0,1], name: 'Example Owner' }]) {
    assert.throws(() => parseResponse('map.json',data([wrong])));
  }
});

test('photo pieces need an area, rising sharpness and a plain name', () => {
  const data = set => ({
    properties: { meadow: { title: 'Meadow', color: '#112233', rings: [square(0,0,10)] } }, reportOwner: 'meadow',
    credits: 'Example', sources: 'Example', aerialLabel: 'Photo', terrainLabel: 'Terrain', waterLabel: 'Water', tiles: [set],
    rasters: [['field.webp',[0,0,100,100]],['terrain-2017.png',[0,0,100,100]],['flat.jpg',[0,0,100,100]],
      ['turned.jpg',null,{ width: 10, height: 10, matrix: [1,0,0,1,0,0], spans: [[0,0,10]] }]],
  });
  const good = { name: 'field-2026', area: [0,0,100,100], levels: [{ size: 50, from: 1, missing: ['0_1'] },{ size: 10, from: 4 }] };
  parseResponse('map.json',data(good));
  parseResponse('map.json',data({ ...good, matrix: [.5,0,0,.5,9,9] }));
  parseResponse('map.json',data({ ...good, under: true }));
  parseResponse('map.json',data({ ...good, base: 'field.webp' }));
  parseResponse('map.json',data({ ...good, base: 'turned.jpg' }));
  for (const wrong of [{ name: '../field' },{ under: 'yes' },{ base: 'other.webp' },{ base: 'terrain-2017.png' },{ base: 'flat.jpg' },{ base: 'field.webp', under: true },{ area: [0,0,0,100] },{ levels: [] },{ matrix: [1,1,1,1,0,0] },
    { levels: [{ size: 50, from: 4 },{ size: 10, from: 4 }] },{ levels: [{ size: 50, from: 1, missing: ['a'] }] },{ levels: [{ size: .01, from: 1 }] }]) {
    assert.throws(() => parseResponse('map.json',data({ ...good, ...wrong })), JSON.stringify(wrong));
  }
});

test('the ruler measures length and area, and a position lands on its place', () => {
  assert.deepEqual(measure([[0,0],[30,40]]), { length: 50, area: 0 });
  assert.deepEqual(measure([[0,0],[100,0],[100,100],[0,100]]), { length: 300, area: 10000 });
  const latlon = [40,1e-7,-9e-6,-90,1.1e-5,2e-7], place = [123,-456];
  const latitude = latlon[0]+latlon[1]*place[0]+latlon[2]*place[1], longitude = latlon[3]+latlon[4]*place[0]+latlon[5]*place[1];
  toMap(latlon,latitude,longitude).forEach((v, i) => assert(Math.abs(v-place[i]) < 1e-3));
  assert.deepEqual(toScreen(view,place), place);
});
