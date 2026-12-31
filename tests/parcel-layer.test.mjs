import assert from 'node:assert/strict';
import test from 'node:test';
import { renderer } from '../viewer/render.mjs';

test('optional parcels draw outside property coverage, below fixed borders, at constant screen width', async t => {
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
  const strokes = [];
  const context = {
    setTransform() {}, clearRect() {}, save() {}, restore() {}, translate() {},
    rotate() {}, scale() {}, setLineDash() {},
    stroke(line) { strokes.push({ x: line.start[0], width: this.lineWidth }); },
  };
  const canvas = { getContext: () => context };
  const ring = x => [[x,0],[x+10,0],[x+10,10],[x,10]];
  const data = {
    properties: { meadow: { color: '#117733', rings: [ring(0)] } },
    parcels: { rings: [ring(150),ring(5000)] },
  };
  const paint = await renderer(canvas, data);
  for (const scale of [0.5, 2]) {
    const view = { ox: 0, oy: 0, angle: 0, scale };
    paint(view, { parcels: true }, 400, 200);
    assert.deepEqual(strokes.map(s => s.x), [150,150,0,0]);
    assert.deepEqual(strokes.map(s => s.width * scale), [2.2,1,4.4,2.4]);
    strokes.length = 0;
    paint(view, { parcels: false }, 400, 200);
    assert.deepEqual(strokes.map(s => s.x), [0,0]);
    strokes.length = 0;
    // A tract in focus is drawn once more, wider.
    paint(view, {}, 400, 200, { property: 'meadow', ring: 0 });
    assert.deepEqual(strokes.map(s => s.width * scale), [4.4,2.4,7.4,4.8]);
    strokes.length = 0;
  }
});
