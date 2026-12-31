import { toScreen, toGround } from './shared-map.mjs';
import { pondLayer } from './ponds.mjs';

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

// Packed 2 m terrain: red and green hold tenths of a foot above the base.
// Decode once, before compositing the independently positioned image layers.
function relief(image) {
  const canvas = document.createElement('canvas');
  const w = canvas.width = image.naturalWidth, h = canvas.height = image.naturalHeight;
  const g = canvas.getContext('2d', { willReadFrequently: true });
  g.drawImage(image, 0, 0);
  const pixels = g.getImageData(0, 0, w, h), rgba = pixels.data;
  const z = Float32Array.from({ length: w*h }, (_, i) => 250 + (rgba[i*4]*256 + rgba[i*4+1])/10);
  const ramp = [[124,168,152], [177,205,172], [211,220,183], [238,229,194], [227,201,163], [212,181,143]];
  for (let i = 0; i < z.length; i++) {
    const x = i % w, y = Math.floor(i / w);
    const dx = z[i + Number(x < w-1)] - z[i - Number(x > 0)];
    const dy = z[i + (y < h-1 ? w : 0)] - z[i - (y ? w : 0)];
    const shade = Math.min(34, Math.max(-40, 10*(dx+dy) / Math.sqrt(1+.12*(dx*dx+dy*dy))));
    const t = Math.min(ramp.length-1.001, Math.max(0, (z[i]-322)/14)), j = Math.floor(t);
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
    contours: (item.contours ?? []).map(([z, p]) => ({ z, ...shape(p) })),
    flow: (item.flow ?? []).map(([size, warn, p]) => ({ size, warn, ...shape(p) })),
    outside: (item.outside ?? []).map(([,warn,p]) => ({ size: 0, warn, ...shape(p) })),
    lows: (item.lows ?? []).map(p => path(p, true)),
  };
}

// The map is in use while its pictures still arrive.  Each one is drawn at its
// place in the list, whatever order they come in.
function pictures(rasters, changed) {
  const images = rasters.map(([name, bounds, grid]) => {
    if (!/^[a-z0-9-]+\.(jpg|webp|png)$/.test(name)) throw new Error('Invalid map asset');
    return { name, bounds, grid, layer: grid || name.endsWith('.webp') ? 'photo' : 'relief' };
  });
  const absent = layers => images.filter(({ layer, draw }) => layers[layer] && !draw);
  async function ask(image) {
    const { name, bounds, grid } = image, img = new Image();
    image.state = 'loading';
    img.src = '/map/' + name;
    try {
      await img.decode();
      const picture = name === 'terrain.png' ? relief(img) : img;
      image.draw = grid ? mosaic(picture, grid) : g => g.drawImage(picture,...bounds);
    } catch (error) {
      console.error('Map picture ' + name, error);
      image.state = 'missing';
    }
    changed();
  }
  return {
    images,
    load: layers => Promise.all(absent(layers).filter(({ state }) => state !== 'loading').map(ask)),
    status: layers => ['missing','loading'].find(state => absent(layers).some(image => image.state === state)),
  };
}

// The returned function has two more.  Both look only at the layers they get.
// load asks for every picture that is neither there nor on its way.  status is
// 'missing' or 'loading' while a picture is, and undefined when all are there.
export function renderer(canvas, data, changed = () => {}) {
  const { images, load, status } = pictures(data.rasters ?? [],changed);
  const parcels = (data.parcels?.rings ?? []).map(ring => ({ bounds: box(ring), line: path(ring, true) }));
  const parcelArea = data.parcels?.area && path(data.parcels.area, true);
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

  // A tract in focus gets a stronger outline than its neighbors.
  function paint(view, layers, width, height, tract) {
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.round(width * ratio), h = Math.round(height * ratio);
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    const s = view.scale;
    const ground = box([[-30,-30],[width+30,-30],[width+30,height+30],[-30,height+30]].map(p => toGround(view,p)));
    g.setTransform(ratio,0,0,ratio,0,0);
    g.clearRect(0,0,width,height);
    g.lineJoin = g.lineCap = 'round';
    g.save();
    g.translate(view.ox,view.oy); g.rotate(view.angle); g.scale(s,s);
    for (const { name, layer, draw } of images) {
      if (!draw || !layers[layer]) continue;
      g.globalAlpha = layer === 'photo' || name === 'terrain.png' ? 1 : .65;
      draw(g);
    }
    g.globalAlpha = 1;
    const labels = [];
    function stroke(line, color, weight, dash = []) {
      g.strokeStyle = color; g.lineWidth = weight/s;
      g.setLineDash(dash.map(d => d/s)); g.stroke(line);
    }
    function flow(records, exterior) {
      for (const { points, bounds, line, size, warn } of records) {
        if (!visible(bounds,ground)) continue;
        const dash = warn ? [6,4] : exterior ? [1,4] : [];
        const weight = exterior ? 1.3 : 1 + .55*size;
        stroke(line,'#efffff9c',weight+1.6,dash);
        stroke(line,warn ? '#5d5086' : '#126998',weight,dash);
        if (!exterior || s > .8) arrow(g,points,s);
      }
    }
    for (const item of items) {
      if (!(layers.relief || layers.flow || layers.contour || layers.lows) ||
          !visible(item.coverageBounds,ground)) continue;
      g.save();
      g.clip(item.mask);
      // A local model takes precedence inside its own parcel.  Never join
      // external paths onto the ends of the photo-edited drainage network.
      function exclude(parcels) {
        // Intersect complements separately so overlapping rings stay excluded.
        for (const { outside } of parcels) g.clip(outside,'evenodd');
      }
      exclude(item.neighborExclusions);
      if (layers.contour) for (const { z, bounds, line, points } of item.contours) {
        const major = z % 10 === 0;
        if (!visible(bounds,ground) || (!major && s < .45)) continue;
        stroke(line,major ? '#694928bf' : '#81532e70',major ? 1.2 : .75);
        if (major && s > 1) {
          const point = points[Math.floor(points.length/2)];
          if (g.isPointInPath(item.mask,...toScreen(view,point).map(x => x*ratio))) {
            labels.push([z+' ft',toScreen(view,point)]);
          }
        }
      }
      if (layers.lows) for (const line of item.lows) {
        g.fillStyle = '#ffc94366'; g.fill(line); stroke(line,'#aa6200',1.5);
      }
      if (layers.relief || layers.flow || layers.contour || layers.lows) {
        for (const [runs,color] of [[item.estimates,'#bd531586'],[item.uncertain,'#7138aab0']]) {
          g.fillStyle = color;
          for (const [x,y,n] of runs ?? []) g.fillRect(x,y,n,1);
        }
      }
      if (layers.flow) {
        flow(item.flow,false);
        if (item.outside.length) { exclude(item.exclusions); flow(item.outside,true); }
      }
      g.restore();
    }
    if (layers.parcels) {
      const shown = parcels.filter(({ bounds }) => visible(bounds,ground));
      g.save();
      if (parcelArea) g.clip(parcelArea);
      // Neighbors share their borders, so one must not cover the other's line.
      for (const { line } of shown) stroke(line,'#342847cf',2.2);
      for (const { line } of shown) stroke(line,'#f1d8ff',1);
      g.restore();
    }
    // The outlines of the mapped properties are property lines too, so they go
    // with that layer.  A map without one always shows them.
    if (layers.parcels || !data.parcels) {
      for (const { borders, color } of items) for (const border of borders) {
        stroke(border,'#162b29eb',4.4); stroke(border,color,2.4);
      }
      if (tract) {
        const { borders, color } = items.find(item => item.id === tract.property);
        stroke(borders[tract.ring],'#162b29',7.4); stroke(borders[tract.ring],color,4.8);
      }
    }
    g.restore();
    const ponds = pondLayer(view,layers.water ? data.ponds ?? [] : []);
    ponds.draw(g);
    const targets = [];
    for (const { kind, ring, note } of data.features ?? []) {
      if (!(kind === 'historical' ? layers.water : kind === 'dry_low_modeled' ? layers.lows : layers.flow)) continue;
      const points = ring.map(p => toScreen(view,p));
      const [x0,y0,x1,y1] = box(points), x = (x0+x1)/2, y = (y0+y1)/2;
      if (x < -40 || y < -40 || x > width+40 || y > height+40) continue;
      targets.push({x,y,note});
      g.save();
      const p = path(points);
      if (kind === 'historical' || kind === 'portal') {
        p.moveTo(x+4,y); p.arc(x,y,4,0,2*Math.PI);
        if (kind === 'portal') { g.fillStyle = '#b7ebff'; g.fill(p); }
      } else if (kind === 'crossing') {
        p.moveTo(x-3,y-3); p.lineTo(x+3,y+3); p.moveTo(x+3,y-3); p.lineTo(x-3,y+3);
      } else if (kind !== 'culvert') g.setLineDash([4,3]);
      g.strokeStyle = kind === 'culvert' ? '#122a2b' : '#fffc'; g.lineWidth = 4; g.stroke(p);
      g.strokeStyle = kind === 'culvert' ? '#fff' : kind === 'historical' ? '#075989' : '#674572';
      g.lineWidth = 2; g.stroke(p);
      g.restore();
    }
    g.font = 'bold 11px system-ui'; g.textAlign = 'center';
    g.lineWidth = 3; g.strokeStyle = '#ffffffe0'; g.fillStyle = '#583316';
    const used = new Set();
    for (const [text,[x,y]] of labels) {
      if (x < 18 || x > width-18 || y < 15 || y > height-15) continue;
      const cell = Math.floor(x/100)+','+Math.floor(y/65);
      if (used.has(cell)) continue;
      used.add(cell);
      g.strokeText(text,x,y); g.fillText(text,x,y);
    }
    return point => [
      ...ponds.hit(point).map(id => data.ponds.find(o => o.id === id).note),
      ...targets.filter(({x,y}) => Math.hypot(x-point[0],y-point[1]) <= 22).map(t => t.note),
    ];
  }
  return Object.assign(paint,{ load, status });
}
