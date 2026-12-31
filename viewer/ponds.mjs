import { toScreen } from './shared-map.mjs';

// The host selects the applicable imagery date and supplies only reviewed footprints.
// An uncertain pool can be outlined, but search boxes and modeled lows are never water.
export function pondLayer(view, observations) {
  const shapes = [];
  for (const { id, kind, ring } of observations) {
    if (kind !== 'observed_water' && kind !== 'uncertain_water') continue;
    if (!id || !Array.isArray(ring) || ring.length < 3 ||
        !ring.every(p => Number.isFinite(p[0]) && Number.isFinite(p[1]))) {
      throw new RangeError('Incomplete pond footprint');
    }
    shapes.push({ id, observed: kind === 'observed_water', points: ring.map(p => toScreen(view, p)) });
  }

  // Draw in CSS pixels.  Hit padding never expands the visible shoreline.
  function draw(context) {
    context.save();
    try {
      context.lineJoin = 'round';
      context.lineWidth = 2;
      for (const { observed, points } of shapes) {
        context.beginPath();
        context.moveTo(...points[0]);
        for (let i = 1; i < points.length; i++) context.lineTo(...points[i]);
        context.closePath();
        if (observed) {
          context.fillStyle = 'rgba(25, 136, 226, 0.18)';
          context.fill();
        }
        context.setLineDash(observed ? [] : [5, 4]);
        context.strokeStyle = observed ? '#0877d1' : '#65549d';
        context.stroke();
      }
    } finally {
      context.restore();
    }
  }

  // Return every nearby ID so a phone can offer a choice where targets overlap.
  // Prefer a footprint under the finger to a nearby one, then the closer edge.
  function hit(point, radius = 22) {
    return shapes.map(({ id, points }) => ({ id, distance: distanceToPond(point, points) }))
      .filter(item => item.distance <= radius)
      .sort((a, b) => a.distance - b.distance)
      .map(item => item.id);
  }

  return { draw, hit };
}

function distanceToPond([x, y], ring) {
  let inside = false, nearest = Infinity;
  let [a, b] = ring.at(-1);
  for (const [c, d] of ring) {
    if ((b > y) !== (d > y) && x < a + (y - b) * (c - a) / (d - b)) inside = !inside;
    const dx = c - a, dy = d - b, length2 = dx * dx + dy * dy;
    const t = length2 ? Math.max(0, Math.min(1, ((x - a) * dx + (y - b) * dy) / length2)) : 0;
    nearest = Math.min(nearest, Math.hypot(x - a - t * dx, y - b - t * dy));
    [a, b] = [c, d];
  }
  return inside ? 0 : nearest;
}
