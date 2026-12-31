// The protected host supplies the approved outlines in a common metre grid.
// Treat a route as a camera choice only.  Server authorization applies to every asset.
const segment = /^\/([a-zA-Z0-9]+(?:-[a-zA-Z0-9]+)*)\/?$/;

export function resolveView(pathname, outlines, legacyRoot = null) {
  // Pass location.pathname separately so old photo keys and fragments stay intact.
  if (typeof pathname !== 'string') throw new TypeError('Expected a pathname');
  const slug = pathname === '/' ? legacyRoot : segment.exec(pathname)?.[1].toLowerCase();
  if (!slug || !outlines.has(slug)) throw new RangeError('Unknown map view');
  return slug;
}

function rotate([x, y], angle) {
  const c = Math.cos(angle), s = Math.sin(angle);
  return [x * c - y * s, x * s + y * c];
}

// The viewport is the unobscured rectangle in CSS pixels, after panels and controls.
// A null target means Show All.  Changing the fit never clips a neighboring property.
export function fitView(outlines, target, viewport, angle = 0) {
  const { left = 0, top = 0, width, height, padding = 24 } = viewport;
  if (![left, top, width, height, padding, angle].every(Number.isFinite) ||
      padding < 0 || width <= 0 || height <= 0) {
    throw new RangeError('Invalid map viewport');
  }
  const fitPadding = Math.min(padding, Math.min(width, height) / 4);

  let west = Infinity, north = Infinity, east = -Infinity, south = -Infinity;
  const groups = target === null ? outlines.values() : [outlines.get(target)];
  for (const rings of groups) {
    if (!rings?.length) throw new RangeError('Missing property outlines');
    for (const ring of rings) {
      if (ring.length < 3) throw new RangeError('Incomplete property outline');
      for (const point of ring) {
        if (!Number.isFinite(point[0]) || !Number.isFinite(point[1])) {
          throw new RangeError('Invalid map position');
        }
        const [x, y] = rotate(point, angle);
        west = Math.min(west, x);
        east = Math.max(east, x);
        north = Math.min(north, y);
        south = Math.max(south, y);
      }
    }
  }
  if (!(east > west && south > north)) throw new RangeError('Empty map extent');
  const scale = Math.min(24, (width - 2 * fitPadding) / (east - west),
                             (height - 2 * fitPadding) / (south - north));
  return {
    scale, angle,
    ox: left + width / 2 - (west + east) / 2 * scale,
    oy: top + height / 2 - (north + south) / 2 * scale,
  };
}

export function toScreen(view, point) {
  const [x, y] = rotate(point, view.angle);
  return [view.ox + x * view.scale, view.oy + y * view.scale];
}

export function toGround(view, [x, y]) {
  return rotate([(x - view.ox) / view.scale, (y - view.oy) / view.scale], -view.angle);
}

// One drag, wheel or two-finger step.  The gesture anchor follows the fingers.
// Derive the lower limit from the combined fit so even a narrow screen can zoom out.
export function moveView(view, from, to, minScale, { factor = 1, turn = 0 } = {}) {
  if (from.length !== 2 || to.length !== 2 ||
      ![...from, ...to, factor, turn, minScale].every(Number.isFinite) ||
      factor <= 0 || minScale <= 0 || minScale > 24) {
    throw new RangeError('Invalid map gesture');
  }
  const scale = Math.min(24, Math.max(minScale, view.scale * factor));
  const angle = view.angle + turn;
  const [x, y] = rotate(toGround(view, from), angle);
  return { scale, angle, ox: to[0] - x * scale, oy: to[1] - y * scale };
}

// Keep report data out of the initial map.  Wire openReport only to the explicit
// report control, and closeReport to logout, loss of access and pagehide.
export function mapSelection(outlines, reportSlug, { load, display, clear }) {
  if (!outlines.has(reportSlug) || !reportSlug) throw new RangeError('Unknown report owner');
  let selected = null;
  let active;
  function closeReport() {
    const previous = active;
    active = undefined;
    if (previous) {
      previous.abort();
      clear();
    }
  }
  function select(target) {
    selected = null;
    closeReport();
    if (target !== null && !outlines.has(target)) throw new RangeError('Unknown map view');
    selected = target;
  }
  function enter(pathname, legacyRoot = null) {
    // Drop the previous selection even if this navigation fails to resolve.
    select(null);
    selected = resolveView(pathname, outlines, legacyRoot);
  }
  async function openReport() {
    closeReport();
    if (selected !== reportSlug) return false;
    const request = new AbortController();
    active = request;
    try {
      const result = await load(request.signal);
      if (active !== request) return false;
      display(result);
      return true;
    } catch (error) {
      if (active !== request) return false;
      closeReport();
      throw error;
    }
  }
  return { enter, select, openReport, closeReport, get target() { return selected; } };
}
