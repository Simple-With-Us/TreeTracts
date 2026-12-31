import assert from 'node:assert/strict';
import test from 'node:test';
import { renderer } from '../viewer/render.mjs';

test('the parcel layer draws every property line, below fixed borders, at constant screen width, or none', async t => {
  class TestPath {
    moveTo(x, y) { this.start = [x, y]; }
    lineTo() {}
    closePath() {}
    addPath() {}
    arc() {}
    rect() {}
  }
  t.after(() => { delete globalThis.Path2D; delete globalThis.window; });
  globalThis.Path2D = TestPath;
  globalThis.window = { devicePixelRatio: 2 };
  const strokes = [], clips = [];
  const context = {
    clip(area) { clips.push(area.start); },
    setTransform() {}, clearRect() {}, save() {}, restore() {}, translate() {},
    rotate() {}, scale() {}, setLineDash() {},
    stroke(line) { strokes.push({ x: line.start[0], width: this.lineWidth }); },
  };
  const canvas = { getContext: () => context };
  const ring = x => [[x,0],[x+10,0],[x+10,10],[x,10]];
  const data = {
    properties: { meadow: { color: '#117733', rings: [ring(0)] } },
    parcels: { rings: [ring(150),ring(160),ring(5000)], area: [[-20,-20],[165,-20],[165,90]] },
  };
  const paint = renderer(canvas, data), plain = renderer(canvas, { properties: data.properties });
  await paint.load({ photo: true, relief: true });
  assert.equal(paint.status({ photo: true, relief: true }), undefined);
  for (const scale of [0.5, 2]) {
    const view = { ox: 0, oy: 0, angle: 0, scale };
    paint(view, { parcels: true }, 400, 200);
    // A shared border keeps its light line, and nothing is drawn past the area.
    assert.deepEqual(strokes.map(s => s.x), [150,160,150,160,0,0]);
    assert.deepEqual(strokes.map(s => s.width * scale), [2.2,2.2,1,1,4.4,2.4]);
    assert.deepEqual(clips.splice(0), [[-20,-20]]);
    strokes.length = 0;
    paint(view, { parcels: false }, 400, 200);
    assert.deepEqual(strokes, []);
    const tract = { property: 'meadow', ring: 0 };
    paint(view, { parcels: false }, 400, 200, tract);
    assert.deepEqual(strokes, []);
    // A tract in focus is drawn once more, wider.
    paint(view, { parcels: true }, 400, 200, tract);
    assert.deepEqual(strokes.splice(0).slice(4).map(s => s.width * scale), [4.4,2.4,7.4,4.8]);
    clips.length = 0;
    // Without the layer nothing could bring the outlines back.
    plain(view, {}, 400, 200, tract);
    assert.deepEqual(strokes.splice(0).map(s => s.width * scale), [4.4,2.4,7.4,4.8]);
  }
});
