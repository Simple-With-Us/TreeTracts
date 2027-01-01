import assert from 'node:assert/strict';
import test from 'node:test';
import { nameLayer, places, textSize } from '../viewer/names.mjs';
import { arrival, tileSets } from '../viewer/tiles.mjs';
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

test('a name stays where it is while the map moves, as long as that place is in view and free', () => {
  // Roomier places come into view with every step.
  const layer = nameLayer([square(0,0,400)],[{ ring: 0, name: 'Example Owner' }]), seen = new Set();
  for (let ox = -246; ox <= -134; ox += 4) {
    const [{ x, y }] = draw(layer,{ ...view, ox, oy: 100 }).shown;
    seen.add([x-ox,y-100].map(v => v.toFixed(3)).join());
  }
  assert.equal(seen.size, 1);
  // A larger neighbor that comes into view keeps off it as well.
  const pair = nameLayer([square(0,0,300,60),square(-1000,0,990,60)],[{ ring: 0, name: 'First Owner' },{ ring: 1, name: 'Second Owner' }]);
  const at = ox => draw(pair,{ ...view, ox, oy: 100 }).shown.find(s => s.name === 'First Owner').x - ox;
  assert.equal(at(200), at(120));
  // It moves on once the place has left the screen.
  const [{ x }] = draw(layer,{ ...view, ox: 760, oy: 100 }).shown;
  assert(x > 760 && x < 1000 && x-760 < Number([...seen][0].split(',')[0]), String(x));
});

test('a printout leaves the names on the screen where they are', () => {
  const layer = nameLayer([square(0,0,400),square(500,0,300)],[{ ring: 0, name: 'First Owner' },{ rings: [0,1], name: 'Second Owner' }]);
  const spots = ox => draw(layer,{ ...view, ox, oy: 100 }).shown;
  // A name that moved along doesn’t stand where a new map would put it, and there is
  // no room for it at that place on the smaller paper.
  spots(-246);
  const first = spots(-134), paper = { ...view, ox: 100, oy: 100, scale: .25 };
  const [x, printed] = [first,layer(sheet(),paper,400,300,[-400,-400,1200,800],[],1,false)].map(shown => shown.find(s => s.name.includes('First')).x);
  assert(Math.abs(x+134 - (printed-100)*4) > 20, `${x+134} and ${(printed-100)*4}`);
  assert.deepEqual(spots(-134), first);
});

test('an outline that two parcels share names the one that has no other label, in any order', () => {
  const rings = [square(0,0,120,26),square(0,100,100,28)];
  const names = [{ ring: 0, name: 'First Owner' },{ rings: [0,1], name: 'Second Owner' }];
  for (const list of [names,[...names].reverse()]) {
    assert.deepEqual(draw(nameLayer(rings,list)).shown.map(s => s.name).sort(), ['First Owner','Second Owner']);
  }
  // While the map moves, no outline takes over a name that is still in view elsewhere.
  const wide = nameLayer([square(0,0,400),square(500,0,300)],names);
  for (let ox = -420; ox <= -252; ox += 4) {
    const { shown } = draw(wide,{ ...view, ox }), second = shown.filter(s => s.name.includes('Second Owner'));
    assert.equal(second.length, 1);
    assert(second[0].x-ox > 500, `${second[0].name} at ${second[0].x-ox}, moved by ${ox}`);
  }
});

test('a name keeps off a parcel inside its own and finds a long narrow strip', () => {
  const inner = square(250,250,100), { g, shown } = draw(nameLayer([square(0,0,600),inner],[{ ring: 0, name: 'Outer Example' },{ ring: 1, name: 'Inner Sample' }]));
  const box = g.boxes[shown.findIndex(s => s.name === 'Outer Example')];
  assert(box[2] <= 250 || box[0] >= 350 || box[3] <= 250 || box[1] >= 350, String(box));
  assert.equal(shown.length, 2);
  // Also when the record has no name for the inner one.
  const alone = draw(nameLayer([square(0,0,600),inner],[{ ring: 0, name: 'Outer Example' }])).g.boxes[0];
  assert(alone[2] <= 250 || alone[0] >= 350 || alone[3] <= 250 || alone[1] >= 350, String(alone));
  const strip = nameLayer([square(0,0,1609,30)],[{ ring: 0, name: 'Example Owner' }]);
  for (const scale of [1,2,5]) assert.equal(draw(strip,{ ...view, oy: 300, scale }).shown.length, 1, `at ${scale}`);
});

test('a moved map names the same owners as a new one', () => {
  const at = ox => ({ ...view, ox, oy: 300 }), row = widths => widths.map(([x, w]) => [[x,0],[x+w,0],[x+w,26],[x,26]]);
  const said = shown => shown.map(s => s.name).sort();
  // Each label has to make room for one more name when its outline's other owner leaves.
  for (const [rings, names, from, to] of [
    [row([[0,120],[-340,115],[560,110]]),[{ rings: [0,1], name: 'First Owner' },{ rings: [0,2], name: 'Second Owner' }],300,400],
    [row([[0,120],[200,115],[500,110]]),[{ ring: 0, name: 'First Owner' },{ rings: [0,1], name: 'Second Owner' },{ rings: [1,2], name: 'Third Owner' }],300,430],
  ]) {
    const moved = nameLayer(rings,names);
    draw(moved,at(from));
    assert.deepEqual(said(draw(moved,at(to)).shown), said(draw(nameLayer(rings,names),at(to)).shown));
  }
  // Two parcels of one owner in one outline, wider in one part than in the other.
  const wide = [[0,0],[232,0],[232,-45],[618,-45],[618,152],[232,152],[232,18],[0,18]];
  const twice = nameLayer([wide],[{ ring: 0, name: 'Example Owner' },{ ring: 0, name: 'Example Owner' }]);
  const [first] = draw(twice,at(688)).shown, [later] = draw(twice,at(568)).shown;
  assert.deepEqual([later.x-568,later.y,later.size],[first.x-688,first.y,first.size]);
});

test('a strip that crosses the screen has its name wherever the map stands', () => {
  for (const ring of [[[0,0],[1609,0],[1609,10],[0,10]],[[0,0],[10,0],[1000,1200],[990,1200]]]) {
    for (let k = .1; k < .9; k += .1) {
      const x = ring[0][0]+k*(ring[2][0]-ring[1][0] || 1600), y = k*(ring[2][1] > 100 ? 1200 : 10);
      const shown = draw(nameLayer([ring],[{ ring: 0, name: 'Owner' }]),{ ...view, scale: 8, ox: 500-8*x, oy: 400-8*y }).shown;
      assert.equal(shown.length, 1, `${ring[2]} at ${k.toFixed(1)}`);
    }
  }
});

test('a parcel cut off at the border of another keeps its ground', () => {
  for (const inner of [[[400,20],[400,400],[20,400]],[[150,0],[400,0],[400,400],[0,400],[0,300]]]) {
    const { g } = draw(nameLayer([square(0,0,400),inner],[{ ring: 0, name: 'Outer' }]),{ ...view, ox: 100, oy: 100 });
    const [l, u, r, b] = g.boxes[0].map(v => v-100), corners = [[l,u],[r,u],[r,b],[l,b]];
    // The outer name lies on the other side of the inner one's long side.
    const [p, q] = inner.length === 3 ? [inner[0],inner[2]] : [inner[0],inner[4]];
    const side = ([x, y]) => (q[0]-p[0])*(y-p[1])-(q[1]-p[1])*(x-p[0]);
    assert(corners.every(c => Math.sign(side(c)) === Math.sign(side([0,0]))), String(g.boxes[0]));
  }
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

test('a rounded size asks for no piece beyond the last one', t => {
  const asked = [];
  // The pieces never come here, so the time they may take must not hold up the run.
  t.mock.timers.enable({ apis: ['setTimeout'] });
  globalThis.Image = class { set src(v) { asked.push(v); } decode() { return new Promise(() => {}); } };
  t.after(() => { delete globalThis.Image; });
  // 768 pixels of 5 cm in pieces of 256.
  const sets = tileSets([{ name: 'field-1', area: [0,0,768*.05,768*.05], levels: [{ size: 256*.05, from: 1 }] }],() => {});
  const { waiting } = sets.load([0,0,40,40],4);
  assert.equal(waiting, 9);
  assert(asked.length && asked.every(src => /\/[0-2]_[0-2]\.webp$/.test(src)), String(asked));
});

test('the ruler measures length and area, and a position lands on its place', () => {
  assert.deepEqual(measure([[0,0],[30,40]]), { length: 50, area: 0 });
  assert.deepEqual(measure([[0,0],[100,0],[100,100],[0,100]]), { length: 300, area: 10000 });
  const latlon = [40,1e-7,-9e-6,-90,1.1e-5,2e-7], place = [123,-456];
  const latitude = latlon[0]+latlon[1]*place[0]+latlon[2]*place[1], longitude = latlon[3]+latlon[4]*place[0]+latlon[5]*place[1];
  toMap(latlon,latitude,longitude).forEach((v, i) => assert(Math.abs(v-place[i]) < 1e-3));
  assert.deepEqual(toScreen(view,place), place);
});

test('a hanging picture gets 3, 6 and then always 12 minutes, and 3 again once it has come', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const picture = decode => ({ src: 'https://map.invalid/map/tiles/a/0/1_1.webp', decode }), hang = () => new Promise(() => {});
  async function given(minutes) {
    let over = false;
    const wait = arrival(picture(hang)).catch(() => { over = true; });
    t.mock.timers.tick(minutes * 60000 - 1);
    await new Promise(resolve => { setImmediate(resolve); });
    assert.equal(over,false);
    t.mock.timers.tick(1);
    await wait;
    assert.equal(over,true);
  }
  for (const minutes of [3,6,12,12]) await given(minutes);
  await arrival(picture(async () => {}));
  await given(3);
});
