import { holdsHeights, isPhoto, toScreen, toGround } from './shared-map.mjs';
import { pondLayer } from './ponds.mjs';
import { nameLayer } from './names.mjs';
import { arrival, tileSets } from './tiles.mjs';

function path(points, close = false) {
  const shape = new Path2D();
  shape.moveTo(...points[0]);
  for (const point of points.slice(1)) shape.lineTo(...point);
  if (close) shape.closePath();
  return shape;
}

function box(points) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of points) {
    x0 = Math.min(x0, x); x1 = Math.max(x1, x);
    y0 = Math.min(y0, y); y1 = Math.max(y1, y);
  }
  return [x0, y0, x1, y1];
}

function visible([x0, y0, x1, y1], [l, t, r, b]) {
  return x0 <= r && y0 <= b && x1 >= l && y1 >= t;
}

// Use a union of consistently wound rings and rounded edge buffers.  A bounding
// rectangle alone would include unrelated terrain between disjoint tracts.
function coverage(rings, margin) {
  const mask = new Path2D();
  for (const ring of rings) {
    let area = 0, last = ring.at(-1);
    for (const p of ring) {
      area += last[0] * p[1] - p[0] * last[1];
      last = p;
    }
    const points = area < 0 ? ring.slice().reverse() : ring;
    mask.addPath(path(points, true));
    if (!margin) continue;
    let [a, b] = points.at(-1);
    for (const [x, y] of points) {
      const length = Math.hypot(x - a, y - b);
      if (length) {
        const u = margin * (y - b) / length, v = margin * (a - x) / length;
        mask.addPath(path([[a,b], [a+u,b+v], [x+u,y+v], [x,y]], true));
        mask.moveTo(x + margin, y);
        mask.arc(x, y, margin, 0, Math.PI * 2);
      }
      a = x; b = y;
    }
  }
  return mask;
}

// Packed terrain:  red and green hold tenths of a foot above the base.  The
// colors are strong, because the layer usually lets the photo through.  A clear
// pixel has no height.
function relief(image, [low, high]) {
  const canvas = document.createElement('canvas');
  const w = canvas.width = image.naturalWidth, h = canvas.height = image.naturalHeight;
  const g = canvas.getContext('2d', { willReadFrequently: true });
  g.drawImage(image, 0, 0);
  const pixels = g.getImageData(0, 0, w, h), rgba = pixels.data;
  const z = Float32Array.from({ length: w*h }, (_, i) => 250 + (rgba[i*4]*256 + rgba[i*4+1])/10);
  const has = Uint8Array.from({ length: w*h }, (_, i) => rgba[i*4+3] === 255);
  const ramp = [[31,138,112], [143,208,122], [244,229,143], [239,155,77], [196,61,43]];
  for (let i = 0; i < z.length; i++) {
    if (!has[i]) { rgba[4*i+3] = 0; continue; }
    const x = i % w, y = Math.floor(i / w), at = (inside, step) => inside && has[i+step] ? z[i+step] : z[i];
    const dx = at(x < w-1,1) - at(x > 0,-1);
    const dy = at(y < h-1,w) - at(y > 0,-w);
    const shade = Math.min(40, Math.max(-60, 14*(dx+dy) / Math.sqrt(1+.12*(dx*dx+dy*dy))));
    const t = Math.min(ramp.length-1.001, Math.max(0, (z[i]-low)/(high-low)*(ramp.length-1))), j = Math.floor(t);
    for (let c = 0; c < 3; c++) rgba[4*i+c] = ramp[j][c] + (ramp[j+1][c]-ramp[j][c])*(t-j) + shade;
  }
  g.putImageData(pixels, 0, 0);
  return canvas;
}

function arrow(g, points, scale) {
  const middle = Math.floor(points.length / 2);
  let i = middle, j = middle;
  while (Math.hypot(points[j][0]-points[i][0], points[j][1]-points[i][1])*scale < 14) {
    if (!i && j === points.length-1) return;
    if (i) i--;
    if (j < points.length-1) j++;
  }
  g.save();
  g.translate(...points[middle]);
  g.rotate(Math.atan2(points[j][1]-points[i][1], points[j][0]-points[i][0]));
  g.scale(1/scale, 1/scale);
  g.fillStyle = '#063f70';
  g.fill(path([[4,0],[-4,-3],[-3,0],[-4,3]], true));
  g.restore();
}

// How far each point is from the start of its line.
function along(points) {
  let far = 0;
  return points.map((p, i) => far += i ? Math.hypot(p[0]-points[i-1][0],p[1]-points[i-1][1]) : 0);
}
// Heights stand on the lines and turn with them.  Their places are spaced by the
// zoom, so they hold still while the map moves.
function heights(contours, view) {
  const list = [], step = 2**Math.ceil(Math.log2(300/view.scale));
  for (const { z, points, along } of contours) {
    const long = along.at(-1);
    if (long*view.scale < 110) continue;
    for (let far = long < step ? long/2 : step/2; far < long; far += step) {
      let i = along.findIndex(d => d > far);
      if (i < 1) i = points.length-1;
      const part = (far-along[i-1]) / (along[i]-along[i-1] || 1);
      const at = [0,1].map(k => points[i-1][k] + (points[i][k]-points[i-1][k])*part);
      let a = i-1, b = i;
      while (a > 0 && (far-along[a])*view.scale < 12) a--;
      while (b < points.length-1 && (along[b]-far)*view.scale < 12) b++;
      const turn = Math.atan2(points[b][1]-points[a][1],points[b][0]-points[a][0]) + view.angle;
      // Never upside down.
      list.push({ text: String(z), at, turn: turn - Math.PI*Math.round(turn/Math.PI) });
    }
  }
  return list;
}
function light(color) {
  const [r,g,b] = [1,3,5].map(i => parseInt(color.slice(i,i+2),16));
  return .299*r + .587*g + .114*b > 128;
}

function shape(points) {
  return { points, bounds: box(points), line: path(points) };
}

// Trace only the perimeter.  Separate row rectangles can antialias against
// each other after rotation and let the underlying photo show through.
function aerialMask(spans, width, height) {
  const edges = new Map(), rows = new Map(), stride = width + 1;
  function edge(from, to) {
    if (!edges.has(from)) edges.set(from, []);
    edges.get(from).push(to);
  }
  for (const [y, start, end] of spans) {
    if (![y, start, end].every(Number.isInteger) || start < 0 || start >= end ||
        end > width || y < 0 || y >= height) throw new Error('Invalid aerial coverage');
    if (!rows.has(y)) rows.set(y, []);
    rows.get(y).push([start,end]);
  }
  // Opposite horizontal edges cancel where successive rows overlap.
  const sides = new Map();
  function side(y, x, delta) {
    if (!sides.has(y)) sides.set(y, []);
    sides.get(y).push([x,delta]);
  }
  for (const [y, runs] of rows) {
    runs.sort((a,b) => a[0]-b[0]);
    for (let i = 0; i < runs.length; i++) {
      let [left,right] = runs[i];
      while (i+1 < runs.length && runs[i+1][0] <= right) right = Math.max(right,runs[++i][1]);
      const a = y*stride + left, b = y*stride + right;
      edge(a+stride,a);
      edge(b,b+stride);
      side(y,left,1); side(y,right,-1);
      side(y+1,left,-1); side(y+1,right,1);
    }
  }
  for (const [y, events] of sides) {
    events.sort((a,b) => a[0]-b[0]);
    let prev, direction = 0;
    for (const [x, delta] of events) {
      const current = y*stride + x;
      if (direction && prev !== current) {
        if (direction > 0) edge(prev,current);
        else edge(current,prev);
      }
      direction += delta;
      prev = current;
    }
  }
  const mask = new Path2D();
  for (const [start, outgoing] of edges) {
    while (outgoing.length) {
      let p = start;
      mask.moveTo(p % stride, Math.floor(p/stride));
      do {
        p = edges.get(p).pop();
        mask.lineTo(p % stride, Math.floor(p/stride));
      } while (p !== start);
      mask.closePath();
    }
  }
  return mask;
}

// Coordinates in the world file describe pixel centers.  The packer supplies
// the corresponding edge transform and valid spans before lossy encoding.
function mosaic(image, grid) {
  const { width, height, matrix, spans } = grid;
  if (width !== image.naturalWidth || height !== image.naturalHeight ||
      matrix.length !== 6 || !matrix.every(Number.isFinite) ||
      matrix[0]*matrix[3] === matrix[1]*matrix[2] || !spans.length) {
    throw new Error('Invalid aerial placement');
  }
  const mask = aerialMask(spans, width, height);
  return g => {
    g.save();
    g.transform(...matrix);
    g.clip(mask);
    g.drawImage(image, 0, 0);
    g.restore();
  };
}

function prepare(item) {
  return {
    ...item, bounds: box(item.rings.flat()), mask: coverage(item.rings, 75),
    borders: item.rings.map(r => path(r, true)),
    contours: (item.contours ?? []).map(([z, p]) => ({ z, ...shape(p), ...(z % 10 ? {} : { along: along(p) }) })),
    flow: (item.flow ?? []).map(([size, warn, p]) => ({ size, warn, ...shape(p) })),
    outside: (item.outside ?? []).map(([,warn,p]) => ({ size: 0, warn, ...shape(p) })),
    lows: (item.lows ?? []).map(p => path(p, true)),
  };
}

// The map is in use while its pictures still arrive.  Each one is drawn at its
// place in the list, whatever order they come in.
function pictures(rasters, heights, changed) {
  const images = rasters.map(row => {
    const [name, bounds, grid] = row;
    if (!/^[a-z0-9-]+\.(jpg|webp|png)$/.test(name)) throw new Error('Invalid map asset');
    const [x, y, w, h] = bounds ?? [0,0,grid.width,grid.height], [a,b,c,d,e,f] = grid?.matrix ?? [1,0,0,1,0,0];
    const corners = [[x,y],[x+w,y],[x+w,y+h],[x,y+h]].map(([x, y]) => [a*x + c*y + e,b*x + d*y + f]);
    return { name, bounds, grid, corners, layer: isPhoto(row) ? 'photo' : 'relief' };
  });
  const absent = layers => images.filter(({ layer, draw }) => layers[layer] && !draw);
  async function ask(image) {
    const { name, bounds, grid } = image, img = new Image();
    image.state = 'loading';
    img.src = '/map/' + name;
    try {
      await arrival(img);
      const picture = holdsHeights(name) ? relief(img,heights) : img;
      image.draw = grid ? mosaic(picture, grid) : g => g.drawImage(picture,...bounds);
    } catch (error) {
      console.error('Map picture ' + name, error);
      image.state = 'missing';
    }
    changed();
  }
  return {
    images,
    load: (layers, again) => Promise.all(absent(layers).filter(({ state }) => !state || (again && state === 'missing')).map(ask)),
    status: layers => ['missing','loading'].find(state => absent(layers).some(image => image.state === state)),
  };
}

// layers says how solid each layer is, from 0 for hidden to 1, the ink of the
// contour lines and the size of the names.  The returned function has two more.
// load asks for every picture of a visible layer that nobody asked for yet, and
// with again also for pictures and pieces that failed.  status is 'missing' or
// 'loading' while such a picture is, and undefined when all are there.
export function renderer(canvas, data, changed = () => {}) {
  const { images, load, status } = pictures(data.rasters ?? [],data.terrainRange,changed);
  const tiles = tileSets(data.tiles ?? [],changed);
  const parcels = (data.parcels?.rings ?? []).map(ring => ({ bounds: box(ring), line: path(ring, true) }));
  const parcelArea = data.parcels?.area && path(data.parcels.area, true);
  const names = nameLayer(data.parcels?.rings ?? [],data.parcels?.owners?.names ?? [],data.parcels?.area);
  const items = Object.entries(data.properties).map(([id, item]) => ({ ...prepare(item), id }));
  if (items.length) {
    // One fixed extent contains every 75 m coverage buffer, including its edge.
    const [left, top, right, bottom] = box(items.flatMap(item => [
      item.bounds.slice(0,2), item.bounds.slice(2),
    ]));
    for (const item of items) {
      const [x0, y0, x1, y1] = item.bounds;
      item.coverageBounds = [x0-75, y0-75, x1+75, y1+75];
      item.exclusions = item.borders.map((border, i) => {
        const outside = new Path2D();
        outside.rect(left-76, top-76, right-left+152, bottom-top+152);
        outside.addPath(border);
        return { bounds: box(item.rings[i]), outside };
      });
    }
    for (const item of items) {
      item.neighborExclusions = items.filter(neighbor => neighbor !== item)
        .flatMap(neighbor => neighbor.exclusions)
        .filter(({ bounds }) => visible(bounds,item.coverageBounds));
    }
  }
  const g = canvas.getContext('2d');
  let sheet;

  // Lines and areas of one layer overlap.  A layer that lets the photo through is
  // drawn as a whole first, so nothing shows through itself.
  function layer(solid, draw) {
    if (!solid) return;
    if (solid === 1) {
      g.save(); draw(g); g.restore();
      return;
    }
    apart(solid,draw);
  }
  // Draws on a sheet of its own first, and then the sheet.  Corners on the ground
  // limit both to that part of the screen.
  function apart(solid, draw, corners) {
    sheet ??= document.createElement('canvas').getContext('2d');
    if (sheet.canvas.width !== canvas.width || sheet.canvas.height !== canvas.height) {
      sheet.canvas.width = canvas.width; sheet.canvas.height = canvas.height;
    }
    const now = g.getTransform();
    let [l, t, r, b] = [0,0,canvas.width,canvas.height];
    if (corners) {
      const part = box(corners.map(([x, y]) => [now.a*x + now.c*y + now.e,now.b*x + now.d*y + now.f]));
      l = Math.max(l,Math.floor(part[0])); t = Math.max(t,Math.floor(part[1]));
      r = Math.min(r,Math.ceil(part[2])); b = Math.min(b,Math.ceil(part[3]));
      if (l >= r || t >= b) return;
    }
    sheet.save();
    sheet.setTransform(1,0,0,1,0,0);
    sheet.beginPath(); sheet.rect(l,t,r-l,b-t); sheet.clip();
    sheet.clearRect(l,t,r-l,b-t);
    sheet.setTransform(now);
    sheet.lineJoin = sheet.lineCap = 'round';
    draw(sheet);
    sheet.restore();
    g.save();
    g.setTransform(1,0,0,1,0,0);
    g.globalAlpha = solid;
    g.drawImage(sheet.canvas,l,t,r-l,b-t,l,t,r-l,b-t);
    g.restore();
    // Nothing of a layer stays behind here when it goes.
    sheet.clearRect(l,t,r-l,b-t);
  }

  // A tract in focus gets a stronger outline than its neighbors.  No label lies under
  // a control of the page.  Without controls the picture is a printout, which asks
  // for no more pieces.
  function paint(view, layers, width, height, tract, controls) {
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.round(width * ratio), h = Math.round(height * ratio);
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    const s = view.scale;
    const ground = box([[-30,-30],[width+30,-30],[width+30,height+30],[-30,height+30]].map(p => toGround(view,p)));
    const sharpness = s*ratio;
    // Lines and marks get finer when the whole map is on a small screen.
    const thick = Math.min(1,.5+s*.6);
    paint.detail = !controls ? { waiting: 0, failed: false } : tiles.load(box([[0,0],[width,0],[width,height],[0,height]].map(p => toGround(view,p))),sharpness);
    g.setTransform(ratio,0,0,ratio,0,0);
    g.clearRect(0,0,width,height);
    g.lineJoin = g.lineCap = 'round';
    g.save();
    g.translate(view.ox,view.oy); g.rotate(view.angle); g.scale(s,s);
    // The photo is the ground of everything, and terrain lies on it.
    const photo = images.filter(image => image.layer === 'photo'), terrain = images.filter(image => image.layer === 'relief');
    if (layers.photo) tiles.draw(g,ground,sharpness,true);
    for (const { name, draw, corners } of layers.photo ? photo : []) {
      if (!draw) continue;
      const finer = tiles.finer(ground,sharpness,name);
      // The picture decides how solid the photo is, and sharper pieces only add detail.
      // A photo that fades out at its edge then fades the same at every level.
      if (finer) apart(1,g => { draw(g); g.globalCompositeOperation = 'source-atop'; finer(g); },corners);
      else draw(g);
    }
    if (layers.photo) tiles.draw(g,ground,sharpness);
    layer(layers.relief,g => { for (const { draw } of terrain) draw?.(g); });
    // A report adds its layers in pixels of the page, some below the lines and some above them.
    const more = below => {
      if (!paint.more) return;
      g.save();
      g.setTransform(ratio,0,0,ratio,0,0);
      paint.more(below,view,ground,layer);
      g.restore();
    };
    more(true);

    function stroke(g, line, color, weight, dash = []) {
      g.strokeStyle = color; g.lineWidth = weight/s;
      g.setLineDash(dash.map(d => d/s)); g.stroke(line);
    }
    // A local model takes precedence inside its own parcel.  Never join
    // external paths onto the ends of the photo-edited drainage network.
    function exclude(g, parcels) {
      // Intersect complements separately so overlapping rings stay excluded.
      for (const { outside } of parcels) g.clip(outside,'evenodd');
    }
    const near = items.filter(item => visible(item.coverageBounds,ground));
    function each(g, draw) {
      for (const item of near) {
        g.save();
        g.clip(item.mask);
        exclude(g,item.neighborExclusions);
        draw(item);
        g.restore();
      }
    }
    layer(layers.lows,g => each(g,item => {
      for (const line of item.lows) {
        g.fillStyle = '#ffc94366'; g.fill(line); stroke(g,line,'#aa6200',1.5);
      }
    }));
    // Where heights are estimates, every layer that shows the ground says so.  Drainage
    // across them is dashed instead, so that nothing covers a roof in the photo.
    layer(Math.max(...['relief','contour','lows'].map(id => layers[id] ?? 0)),g => each(g,item => {
      for (const [runs,color] of [[item.estimates,'#bd531586'],[item.uncertain,'#7138aab0']]) {
        g.fillStyle = color;
        for (const [x,y,n] of runs ?? []) g.fillRect(x,y,n,1);
      }
    }));
    const taken = [...controls ?? []];
    layer(layers.contour,g => {
      const bright = light(layers.ink), labels = [];
      each(g,item => {
        const lines = item.contours.filter(({ z, bounds }) => (z % 10 === 0 || s >= .45) && visible(bounds,ground));
        const weight = z => (z % 10 ? .9 : 1.8)*thick;
        // The edge is dark around a light color and light around a dark one.
        for (const { z, line } of lines) stroke(g,line,bright ? '#0008' : '#fffc',weight(z) + 1.5*thick);
        for (const { z, line } of lines) stroke(g,line,layers.ink,weight(z));
        labels.push(...heights(lines.filter(({ along }) => along),view)
          .filter(({ at }) => g.isPointInPath(item.mask,...toScreen(view,at).map(v => v*ratio))));
      });
      g.setTransform(ratio,0,0,ratio,0,0);
      g.font = '600 ' + (thick < .75 ? 9.5 : 11.5) + 'px "Segoe UI",system-ui,sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.lineWidth = 3; g.strokeStyle = bright ? '#000d' : '#fffe'; g.fillStyle = layers.ink; g.setLineDash([]);
      for (const { text, at, turn } of labels) {
        const [x, y] = toScreen(view,at);
        if (x < 16 || y < 16 || x > width-16 || y > height-16 || taken.some(b => Math.hypot((b[0]+b[2])/2-x,(b[1]+b[3])/2-y) < 64)) continue;
        taken.push([x-14,y-10,x+14,y+10]);
        g.save();
        g.translate(x,y); g.rotate(turn);
        g.strokeText(text,0,0); g.fillText(text,0,0);
        g.restore();
      }
    });
    function flow(g, records, exterior) {
      for (const { points, bounds, line, size, warn } of records) {
        if (!visible(bounds,ground)) continue;
        const dash = warn ? [6,4] : exterior ? [1,4] : [];
        const weight = (exterior ? 1.3 : 1 + .55*size)*thick;
        stroke(g,line,'#efffff9c',weight+1.6*thick,dash);
        stroke(g,line,warn ? '#5d5086' : '#126998',weight,dash);
        if (s > (exterior ? .8 : .25)) arrow(g,points,s);
      }
    }
    layer(layers.flow,g => each(g,item => {
      flow(g,item.flow,false);
      if (item.outside.length) { exclude(g,item.exclusions); flow(g,item.outside,true); }
    }));
    // The outlines of the mapped properties are property lines too, so they go
    // with that layer.  A map without one always shows them.
    layer(data.parcels ? layers.parcels : 1,g => {
      const shown = parcels.filter(({ bounds }) => visible(bounds,ground));
      g.save();
      if (parcelArea) g.clip(parcelArea);
      // Neighbors share their borders, so one must not cover the other's line.
      for (const { line } of shown) stroke(g,line,'#1b1f1ab0',2.4*thick);
      for (const { line } of shown) stroke(g,line,'#f1d8ff',1.1*thick);
      g.restore();
      for (const { borders, color } of items) for (const border of borders) {
        stroke(g,border,'#162b29eb',4.4*thick); stroke(g,border,color,2.4*thick);
      }
      if (tract) {
        const { borders, color } = items.find(item => item.id === tract.property);
        stroke(g,borders[tract.ring],'#162b29',7.4); stroke(g,borders[tract.ring],color,4.8);
      }
    });
    g.restore();
    const ponds = pondLayer(view,layers.water ? data.ponds ?? [] : []);
    layer(layers.water,g => ponds.draw(g));
    const targets = [];
    for (const [solid, kinds] of [[layers.water,['historical']],[layers.lows,['dry_low_modeled']],[layers.flow,null]]) {
      if (!solid) continue;
      const some = (data.features ?? []).filter(({ kind }) => kinds ? kinds.includes(kind) : !['historical','dry_low_modeled'].includes(kind));
      layer(solid,g => { for (const feature of some) mark(g,feature); });
    }
    function mark(g, { kind, ring, note }) {
      const points = ring.map(p => toScreen(view,p));
      const [x0,y0,x1,y1] = box(points), x = (x0+x1)/2, y = (y0+y1)/2;
      if (x < -40 || y < -40 || x > width+40 || y > height+40) return;
      targets.push({x,y,note});
      taken.push([x-10,y-10,x+10,y+10]);
      const p = path(points);
      g.setLineDash([]);
      if (kind === 'historical' || kind === 'portal') {
        p.moveTo(x+4*thick,y); p.arc(x,y,4*thick,0,2*Math.PI);
        if (kind === 'portal') { g.fillStyle = '#b7ebff'; g.fill(p); }
      } else if (kind === 'crossing') {
        const a = 3*thick;
        p.moveTo(x-a,y-a); p.lineTo(x+a,y+a); p.moveTo(x+a,y-a); p.lineTo(x-a,y+a);
      } else if (kind !== 'culvert') g.setLineDash([4,3]);
      g.strokeStyle = kind === 'culvert' ? '#122a2b' : '#fffc'; g.lineWidth = 4*thick; g.stroke(p);
      g.strokeStyle = kind === 'culvert' ? '#fff' : kind === 'historical' ? '#075989' : '#674572';
      g.lineWidth = 2*thick; g.stroke(p);
    }
    more(false);
    paint.names = [];
    layer(layers.names,g => { paint.names = names(g,view,width,height,ground,taken,layers.size,Boolean(controls)); });
    return point => [
      ...ponds.hit(point).map(id => data.ponds.find(o => o.id === id).note),
      ...targets.filter(({x,y}) => Math.hypot(x-point[0],y-point[1]) <= 22).map(t => t.note),
    ];
  }
  return Object.assign(paint,{ status, load(layers, again = true) { if (again) tiles.retry(); return load(layers,again); } });
}
