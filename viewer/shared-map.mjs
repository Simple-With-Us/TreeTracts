// The host supplies the approved outlines in a common metre grid.
// Treat a route as a camera choice only.  A protected host authorizes every asset.
const segment = /^\/([a-zA-Z0-9]+(?:-[a-zA-Z0-9]+)*)\/?$/;

// These native browser modules have no package loader.  Check decoded JSON
// before constructing paths, requesting raster assets or displaying a report.
function requireShape(ok) {
  if (!ok) throw new TypeError('Invalid map response');
}
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const text = value => typeof value === 'string' && value.trim().length > 0;
const numbers = (value, n) => Array.isArray(value) && value.length === n && value.every(Number.isFinite);
const line = (value, min) => Array.isArray(value) && value.length >= min && value.every(p => numbers(p, 2));
const flow = r => Array.isArray(r) && r.length === 3 && Number.isFinite(r[0]) &&
  r[0] >= 0 && typeof r[1] === 'boolean' && line(r[2], 2);

function collection(item, key, valid) {
  const rows = item[key] ?? [];
  requireShape(Array.isArray(rows) && rows.every(valid));
  return rows;
}

// A picture with this name holds heights.  A version may follow, as in terrain-2.png.
export const holdsHeights = name => /^terrain(-[a-z0-9]+)*\.png$/.test(name);
// The other pictures are photos if they have a grid or are a WebP.
export const isPhoto = ([name, , grid]) => Boolean(grid) || name.endsWith('.webp');

function validRaster(row) {
  if (!Array.isArray(row) || !text(row[0]) || !/^[a-z0-9-]+\.(jpg|webp|png)$/.test(row[0])) return false;
  const [, bounds, grid] = row;
  if (row.length === 2) return numbers(bounds, 4) && bounds[2] > 0 && bounds[3] > 0;
  // Terrain holds heights and takes a rectangle.
  if (row.length !== 3 || holdsHeights(row[0]) || bounds !== null || !record(grid)) return false;
  const { width, height, matrix, spans } = grid;
  return Number.isSafeInteger(width) && width > 0 && Number.isSafeInteger(height) && height > 0 &&
    numbers(matrix, 6) && matrix[0]*matrix[3] !== matrix[1]*matrix[2] &&
    Array.isArray(spans) && spans.length > 0 && spans.every(s =>
      numbers(s, 3) && s.every(Number.isInteger) && s[0] >= 0 && s[0] < height &&
      s[1] >= 0 && s[1] < s[2] && s[2] <= width);
}

// Sharper photo pieces in square cells from the corner of an area, coarse to fine.
// An area is in metres, or in units of its own with a matrix to the metres.
// The name is part of the address, so new pictures always get a new one.
const tileName = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
function validTiles(set) {
  return record(set) && text(set.name) && tileName.test(set.name) && numbers(set.area, 4) && set.area[2] > 0 && set.area[3] > 0 &&
    (set.under === undefined || typeof set.under === 'boolean') && (set.matrix === undefined || (numbers(set.matrix, 6) && set.matrix[0]*set.matrix[3] !== set.matrix[1]*set.matrix[2])) &&
    Array.isArray(set.levels) && set.levels.length > 0 && set.levels.every((level, i) =>
      record(level) && Number.isFinite(level.size) && level.size > 0 && Number.isFinite(level.from) && level.from > 0 &&
      (!i || level.from > set.levels[i-1].from) && set.area[2]*set.area[3]/level.size**2 < 20000 &&
      (level.missing === undefined || (Array.isArray(level.missing) && level.missing.every(key => /^\d+_\d+$/.test(key)))));
}

export function parseResponse(name, body) {
  requireShape(record(body));
  if (name === 'report') {
    requireShape(typeof body.text === 'string');
    return { text: body.text };
  }
  requireShape(name === 'map.json' && record(body.properties) && text(body.reportOwner) &&
    Object.hasOwn(body.properties, body.reportOwner));
  for (const key of ['credits', 'sources', 'aerialLabel', 'terrainLabel', 'waterLabel']) {
    requireShape(text(body[key]));
  }
  for (const key of ['contourLabel', 'flowLabel', 'lowsLabel']) {
    requireShape(body[key] == null || text(body[key]));
  }
  const properties = Object.fromEntries(Object.entries(body.properties).map(([id, item]) => {
    requireShape(/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id) && record(item) && text(item.title) &&
      text(item.color) && /^#[0-9a-f]{6}$/i.test(item.color) && Array.isArray(item.rings) &&
      item.rings.length > 0 && item.rings.every(r => line(r, 3)));
    const run = r => numbers(r, 3) && r[2] > 0;
    return [id, {
      ...item,
      contours: collection(item, 'contours', r => Array.isArray(r) && r.length === 2 &&
        Number.isFinite(r[0]) && line(r[1], 2)),
      flow: collection(item, 'flow', flow),
      outside: collection(item, 'outside', flow),
      lows: collection(item, 'lows', r => line(r, 3)),
      estimates: collection(item, 'estimates', run),
      uncertain: collection(item, 'uncertain', run),
    }];
  }));
  const ponds = collection(body, 'ponds', p => record(p) && text(p.id) && text(p.note) &&
    ['observed_water', 'uncertain_water'].includes(p.kind) && line(p.ring, 3));
  requireShape(new Set(ponds.map(p => p.id)).size === ponds.length);
  const paths = new Set();
  const entrances = collection(body, 'entrances', e => {
    if (!record(e) || !text(e.path) || !segment.test('/' + e.path) || e.path.endsWith('/') ||
        !Object.hasOwn(properties, e.property)) return false;
    paths.add(e.path.toLowerCase());
    // A tract needs its own name.  A whole property already has one.
    return e.ring === undefined ? e.title === undefined :
      Number.isSafeInteger(e.ring) && e.ring >= 0 && e.ring < properties[e.property].rings.length && text(e.title);
  });
  requireShape(paths.size === entrances.length);
  const { parcels, latlon, covered, terrainRange = [315,395] } = body;
  // Ground with a picture everywhere, as x, y, width and height.  Every property is on it,
  // and it fills a large screen even at the closest zoom.
  requireShape(covered == null || (numbers(covered, 4) && covered[2] >= 200 && covered[3] >= 200 &&
    Object.values(properties).every(({ rings }) => rings.flat().every(([x, y]) =>
      x >= covered[0] && y >= covered[1] && x <= covered[0]+covered[2] && y <= covered[1]+covered[3]))));
  // The heights in feet where the colors of the terrain begin and end.
  requireShape(numbers(terrainRange, 2) && terrainRange[0] < terrainRange[1]);
  requireShape(latlon == null || (numbers(latlon, 6) && latlon[1]*latlon[5] !== latlon[2]*latlon[4]));
  // A parcel names its outline, or all its outlines when it has several parts.
  const { owners } = parcels ?? {}, validRings = list => Array.isArray(list) && list.length > 0 && new Set(list).size === list.length &&
    list.every(ring => Number.isSafeInteger(ring) && ring >= 0 && ring < parcels.rings?.length);
  requireShape(owners == null || (record(owners) && text(owners.source) && text(owners.caption) && Array.isArray(owners.names) &&
    owners.names.every(n => record(n) && text(n.name) && (n.rings === undefined ? validRings([n.ring]) : n.ring === undefined && validRings(n.rings)))));
  requireShape(parcels == null || (record(parcels) && ['label', 'caption', 'source'].every(key => text(parcels[key])) &&
    (parcels.area == null || line(parcels.area, 3)) &&
    Array.isArray(parcels.rings) && parcels.rings.length > 0 && parcels.rings.every(r => line(r, 3))));
  return {
    ...body, properties, ponds, entrances, terrainRange,
    features: collection(body, 'features', f => record(f) && text(f.kind) && text(f.note) && line(f.ring, 1)),
    rasters: collection(body, 'rasters', validRaster),
    tiles: collection(body, 'tiles', set => validTiles(set) && (set.base === undefined ||
      (!set.under && body.rasters?.some(row => row[0] === set.base && isPhoto(row))))),
  };
}

export function resolveView(pathname, outlines, legacyRoot = null) {
  // Pass location.pathname separately so old photo keys and fragments stay intact.
  if (typeof pathname !== 'string') throw new TypeError('Expected a pathname');
  const slug = pathname === '/' ? legacyRoot : segment.exec(pathname)?.[1].toLowerCase();
  if (!slug || !outlines.has(slug)) throw new RangeError('Unknown map view');
  return slug;
}

// A public map opens at an entrance: a property, one of its tracts, or at the
// root everything.  The first entrance of a whole property is its own address.
export function resolveEntrance(pathname, entrances) {
  if (typeof pathname !== 'string') throw new TypeError('Expected a pathname');
  if (pathname === '/') return null;
  const path = segment.exec(pathname)?.[1].toLowerCase();
  const entrance = entrances.find(e => e.path.toLowerCase() === path);
  if (!entrance) throw new RangeError('Unknown map entrance');
  return entrance;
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
export function moveView(view, from, to, minScale, { factor = 1, turn = 0, most = 24 } = {}) {
  if (from.length !== 2 || to.length !== 2 ||
      ![...from, ...to, factor, turn, minScale, most].every(Number.isFinite) ||
      factor <= 0 || minScale <= 0 || minScale > most) {
    throw new RangeError('Invalid map gesture');
  }
  const scale = Math.min(most, Math.max(minScale, view.scale * factor));
  const angle = view.angle + turn;
  const [x, y] = rotate(toGround(view, from), angle);
  return { scale, angle, ox: to[0] - x * scale, oy: to[1] - y * scale };
}

// The center of the screen stays on the map, so nobody gets lost beside it.
export function keepNear(view, { width, height }, [left, top, right, bottom]) {
  const [x, y] = toGround(view, [width/2, height/2]);
  const [dx, dy] = rotate([x - Math.min(right, Math.max(left, x)), y - Math.min(bottom, Math.max(top, y))], view.angle);
  return dx || dy ? { ...view, ox: view.ox + dx*view.scale, oy: view.oy + dy*view.scale } : view;
}

// The scale at which the screen, turned or not, just fits on the covered ground.
export function leastScale({ width, height }, angle, [, , w, h]) {
  const c = Math.abs(Math.cos(angle)), s = Math.abs(Math.sin(angle));
  return Math.min(24, Math.max((width*c + height*s)/w, (width*s + height*c)/h));
}
// No part of the screen leaves the covered ground.  A view from too far comes closer first.
export function keepOn(view, viewport, covered) {
  const { width, height } = viewport, { angle } = view, middle = [width/2, height/2];
  const scale = Math.max(view.scale, leastScale(viewport, angle, covered));
  const c = Math.abs(Math.cos(angle)), s = Math.abs(Math.sin(angle));
  const reach = [(width*c + height*s)/2/scale, (width*s + height*c)/2/scale];
  const [x, y] = rotate(toGround(view, middle).map((v, i) => {
    const low = covered[i] + reach[i], high = covered[i] + covered[i+2] - reach[i];
    return low < high ? Math.min(high, Math.max(low, v)) : (low + high)/2;
  }), angle);
  return { angle, scale, ox: middle[0] - x*scale, oy: middle[1] - y*scale };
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
