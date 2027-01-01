import { toScreen } from './shared-map.mjs';

// Names of owners inside their outlines.  A name keeps its place on the ground
// while the map moves, stays off other labels and waits when it has no room.
// Lengths are measured at the plain size and grow with the text.
const PLAIN = 11.5, LINE = 14, WIDEST = 128, LEAST = 8.5;
const font = size => '600 ' + size + 'px "Segoe UI",system-ui,sans-serif';

// The text grows slowly with the zoom, so it stays readable far out and never gets
// huge.  The visitor's own size comes on top, but no text gets too small to read.
export const textSize = (scale, own = 1) => Math.max(7,PLAIN*own*Math.min(1.35,Math.max(.8,(scale/.5)**.18)));

export function inside(ring, x, y) {
  let odd = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [ax,ay] = ring[i], [bx,by] = ring[j];
    if (ay > y !== by > y && x < (bx-ax)*(y-ay)/(by-ay) + ax) odd = !odd;
  }
  return odd;
}
function clearance(ring, x, y) {
  let best = Infinity;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [ax,ay] = ring[j], dx = ring[i][0]-ax, dy = ring[i][1]-ay, long = dx*dx + dy*dy;
    const t = long ? Math.min(1,Math.max(0,((x-ax)*dx + (y-ay)*dy)/long)) : 0;
    best = Math.min(best,(x-ax-t*dx)**2 + (y-ay-t*dy)**2);
  }
  return Math.sqrt(best);
}
// Places to try, the roomiest first.  Later ones keep away from those before.
// Holes are other parcels inside this one.
export function places(ring, area, holes = [], count = 9) {
  const xs = ring.map(p => p[0]), ys = ring.map(p => p[1]);
  const x0 = Math.min(...xs), y0 = Math.min(...ys), w = Math.max(...xs)-x0, h = Math.max(...ys)-y0;
  // A long narrow strip needs smaller steps to be hit in its middle.
  const long = Math.max(w,h), step = Math.max(long/600,Math.min(long/28,Math.min(w,h)/5)), found = [], list = [];
  const edges = area ? [ring,area,...holes] : [ring,...holes];
  for (let x = x0+step/2; x < x0+w; x += step) for (let y = y0+step/2; y < y0+h; y += step) {
    if (!inside(ring,x,y) || (area && !inside(area,x,y)) || holes.some(hole => inside(hole,x,y))) continue;
    found.push([x,y,Math.min(...edges.map(edge => clearance(edge,x,y)))]);
  }
  found.sort((a,b) => b[2]-a[2]);
  for (const p of found) {
    if (list.length === count) break;
    if (list.every(q => Math.hypot(p[0]-q[0],p[1]-q[1]) > long/7)) list.push(p);
  }
  return list;
}

// As few lines as fit, and those as even as possible.  Then more lines, as long as
// that makes the name narrower.
function layouts(g, name) {
  const words = name.split(' '), wide = part => g.measureText(part.join(' ')).width;
  const split = (rest, count) => {
    if (count === 1 || rest.length === 1) return { rows: [rest.join(' ')], most: wide(rest) };
    let best;
    for (let i = 1; i < rest.length; i++) {
      const tail = split(rest.slice(i),count-1), most = Math.max(wide(rest.slice(0,i)),tail.most);
      if (!best || most < best.most) best = { rows: [rest.slice(0,i).join(' '),...tail.rows], most };
    }
    return best;
  };
  const found = [];
  for (let count = 1; count <= Math.min(4,words.length); count++) {
    const next = split(words,count), last = found.at(-1);
    if (last && next.most >= last.most) continue;
    if (last?.most > WIDEST) found.pop();
    found.push(next);
  }
  return found.map(({ rows }) => rows);
}

// The owners of the same ground share a label, each on lines of its own.
function forms(g, list) {
  const all = list.map(name => layouts(g,name));
  return Array.from({ length: Math.max(...all.map(l => l.length)) }, (_, i) => {
    const rows = all.flatMap(l => l[Math.min(i,l.length-1)]);
    return { rows, width: Math.max(...rows.map(row => g.measureText(row).width)) };
  });
}

// Whether a line reaches into a box.
function enters([ax, ay], [bx, by], [l, t, r, b]) {
  let from = 0, to = 1;
  for (const [start, step, low, high] of [[ax,bx-ax,l,r],[ay,by-ay,t,b]]) {
    if (!step) { if (start <= low || start >= high) return false; continue; }
    const near = (low-start)/step, far = (high-start)/step;
    from = Math.max(from,Math.min(near,far)); to = Math.min(to,Math.max(near,far));
  }
  return from < to;
}
// A box is inside an outline if its middle is and no side of the outline reaches
// into it, not even a narrow notch between its corners.
const middle = (outline, box) => inside(outline,(box[0]+box[2])/2,(box[1]+box[3])/2);
const crosses = (outline, box) => outline.some((p, i) => enters(outline.at(i-1),p,box));
const holds = (outline, box) => middle(outline,box) && !crosses(outline,box);
const free = (outline, box) => !middle(outline,box) && !crosses(outline,box);

// The middle of each stretch inside an outline, along a line across it.
function middles(ring, axis, at) {
  const cuts = [];
  ring.forEach((p, i) => {
    const q = ring.at(i-1);
    if (p[axis] > at !== q[axis] > at) cuts.push(p[1-axis] + (at-p[axis])*(q[1-axis]-p[1-axis])/(q[axis]-p[axis]));
  });
  cuts.sort((a,b) => a-b);
  return cuts.flatMap((cut, i) => i % 2 ? [(cut+cuts[i-1])/2] : []);
}
const areaOf = ring => Math.abs(ring.reduce((sum, [x, y], i) => sum + ring.at(i-1)[0]*y - x*ring.at(i-1)[1],0))/2;

const touch = (a, b, gap = 4) => a[0] < b[2]+gap && a[2] > b[0]-gap && a[1] < b[3]+gap && a[3] > b[1]-gap;

const namesOf = list => [...new Set(list.map(p => p.name))], keyOf = list => JSON.stringify(namesOf(list));

// A parcel is named once in a view, also when it has several parts.  An outline that
// several parcels share names all of them that aren’t named elsewhere.  A name also
// stays inside the area, where the lines are drawn, and off a parcel inside its own.
export function nameLayer(rings, names, area) {
  const parts = new Map(), written = new Map();
  // The labels of the last picture, each with its part, and what they were made for.
  let before = [], made = {};
  const part = index => {
    if (!parts.has(index)) {
      const ring = rings[index], xs = ring.map(p => p[0]), ys = ring.map(p => p[1]);
      const box = [Math.min(...xs),Math.min(...ys),Math.max(...xs),Math.max(...ys)];
      parts.set(index,{ ring, box, size: (box[2]-box[0])*(box[3]-box[1]), on: [] });
    }
    return parts.get(index);
  };
  const parcels = names.map(({ ring, rings: all = [ring], name }) => {
    const parcel = { name, parts: all.map(part).sort((a,b) => b.size-a.size) };
    for (const { on } of parcel.parts) on.push(parcel);
    return parcel;
  });
  parcels.sort((a,b) => b.parts[0].size - a.parts[0].size || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  const shared = parcels.filter(({ parts }) => parts.some(({ on }) => on.length > 1));
  // Other outlines that begin inside this one and don’t reach out of its box, also
  // those without a name.
  let boxes;
  const holes = part => {
    boxes ??= rings.map(ring => [0,1].map(i => ring.map(p => p[i]))).map(([xs, ys]) => [Math.min(...xs),Math.min(...ys),Math.max(...xs),Math.max(...ys)]);
    return part.holes ??= rings.filter((ring, i) => {
      const box = boxes[i];
      return ring !== part.ring && box[0] >= part.box[0] && box[1] >= part.box[1] && box[2] <= part.box[2] && box[3] <= part.box[3] &&
        areaOf(ring) < areaOf(part.ring) && ring.some(([x, y], i) => inside(part.ring,x,y) || inside(part.ring,(x+ring.at(i-1)[0])/2,(y+ring.at(i-1)[1])/2));
    });
  };

  // ground is the part of the map on the screen, taken the rectangles of labels
  // that are there already.  Adds the rectangle of each name to them.  A printout
  // passes false for remember, so the names keep their places on the screen.
  return (g, view, width, height, ground, taken, own = 1, remember = true) => {
    g.save();
    g.textAlign = 'center'; g.textBaseline = 'middle';
    // A name that finds no room gets smaller before it waits.
    const wish = textSize(view.scale,own), sizes = [1,.86,.74].map(k => k*wish).filter((size, i) => !i || size >= LEAST);
    const onScreen = outline => outline.map(p => toScreen(view,p)), edge = area && onScreen(area);
    // A second set of places for a parcel larger than the screen, on a grid that
    // doubles with the zoom, and in the middle of the parcel along its lines.
    const grid = 2**Math.ceil(Math.log2(90/view.scale)), shown = [], now = [];
    // While the map only moves, a label that is still free and in view stays where it
    // is, and the others keep off it.
    const still = made.scale === view.scale && made.angle === view.angle && made.own === own, kept = new Map();
    const someKept = (part, test) => {
      for (const [other, k] of kept) if (other !== part && test(k)) return true;
      return false;
    };
    // Whether a parcel keeps its name in another outline.
    const elsewhere = (p, part) => someKept(part,({ list }) => list.includes(p));
    // Whether a box at this place is in view and free.
    const open = (b, part) => b[0] >= 6 && b[1] >= 6 && b[2] <= width-6 && b[3] <= height-6 && !taken.some(t => touch(b,t)) &&
      !someKept(part,k => touch(b,k.b));
    for (const { part, list, spot } of still ? before : []) {
      const [x, y] = toScreen(view,spot.point), [w, h] = spot.half, b = [x-w,y-h,x+w,y+h];
      if (open(b)) kept.set(part,{ ...spot, x, y, b, list, key: keyOf(list) });
    }
    // Not the ones whose outline has to name somebody else as well by now.
    for (let count = -1; count !== kept.size;) {
      count = kept.size;
      for (const [part, { list }] of kept) if (part.on.some(p => !list.includes(p) && !elsewhere(p,part))) kept.delete(part);
    }
    // A place for these names inside one outline.
    const place = (part, list, key) => {
      const { ring, box } = part, name = list.join(' / '), old = kept.get(part);
      if (old?.key === key) return old;
      if (box[0] > ground[2] || box[1] > ground[3] || box[2] < ground[0] || box[3] < ground[1]) return;
      // Too small on the screen for any name.
      if (Math.max(box[2]-box[0],box[3]-box[1])*view.scale < 30) return;
      if (!written.has(key)) { g.font = font(PLAIN); written.set(key,forms(g,list)); }
      let outline, others;
      // room is the distance to the nearest side, where it is known.
      const fits = ({ rows, width: wide }, size, [px, py, room = Infinity]) => {
        const k = size/PLAIN, w = wide*k/2 + 5, h = rows.length*LINE*k/2 + 3;
        if (Math.min(w,h) > room*view.scale) return;
        const [x, y] = toScreen(view,[px,py]), b = [x-w,y-h,x+w,y+h];
        if (!open(b,part)) return;
        outline ??= onScreen(ring); others ??= holes(part).map(onScreen);
        return holds(outline,b) && (!edge || holds(edge,b)) && others.every(hole => free(hole,b)) ? { x, y, b, rows, size, half: [w,h] } : undefined;
      };
      part.places ??= places(ring,area,holes(part));
      const first = points => {
        for (const size of sizes) for (const form of written.get(key)) for (const point of points) {
          const found = fits(form,size,point);
          if (found) return { ...found, point };
        }
      };
      // The place it had comes first, also at another zoom.
      let spot = first(part.point ? [part.point,...part.places] : part.places);
      if (!spot && Math.max(box[2]-box[0],box[3]-box[1])*view.scale > Math.min(width,height)/2) {
        const [l, t, r, b] = [0,1,2,3].map(i => Math[i < 2 ? 'max' : 'min'](ground[i],box[i])), spread = [];
        for (let y = Math.ceil(t/grid)*grid; y < b; y += grid) {
          for (let x = Math.ceil(l/grid)*grid; x < r; x += grid) spread.push([x,y]);
          for (const x of middles(ring,1,y)) spread.push([x,y]);
        }
        for (let x = Math.ceil(l/grid)*grid; x < r; x += grid) for (const y of middles(ring,0,x)) spread.push([x,y]);
        // Near where it was, or else near the middle of the screen.
        const from = part.point ?? [(ground[0]+ground[2])/2,(ground[1]+ground[3])/2];
        spread.sort((p,q) => Math.hypot(p[0]-from[0],p[1]-from[1]) - Math.hypot(q[0]-from[0],q[1]-from[1]));
        spot = first(spread);
      }
      return spot && { ...spot, name };
    };
    // What found no room in this picture won’t find any later, unless a label moves.
    const named = new Set(), failed = new Map();
    const write = parcel => {
      if (named.has(parcel)) return;
      // The part that had the name before the map moved, then the largest one.
      const order = parcel.part ? [parcel.part,...parcel.parts.filter(part => part !== parcel.part)] : parcel.parts;
      let spot;
      for (const part of order) {
        const on = part.on.filter(p => !named.has(p) && !elsewhere(p,part));
        if (!on.includes(parcel)) continue;
        const key = keyOf(on);
        if (failed.get(part) === key) continue;
        spot = place(part,namesOf(on),key);
        if (!spot) { failed.set(part,key); continue; }
        for (const p of on) named.add(p);
        if (kept.has(part) && spot !== kept.get(part)) failed.clear();
        kept.delete(part);
        now.push({ part, list: on, spot });
        break;
      }
      if (!spot) return;
      const { x, y, b, rows, size, name } = spot;
      taken.push(b);
      shown.push({ name, x, y, size });
      g.fillStyle = '#ffffffb8';
      g.beginPath(); g.roundRect(b[0],b[1],b[2]-b[0],b[3]-b[1],4); g.fill();
      g.fillStyle = '#15190f';
      g.font = font(size);
      rows.forEach((row, i) => g.fillText(row,x,y + (i-(rows.length-1)/2)*LINE*size/PLAIN + .5));
    };
    parcels.forEach(write);
    // An outline whose shared label found no room may need fewer names by now.
    for (let count = -1; count !== named.size;) { count = named.size; shared.forEach(write); }
    if (remember) {
      for (const { part, list, spot } of now) {
        part.point = spot.point;
        for (const parcel of list) parcel.part = part;
      }
      before = now; made = { scale: view.scale, angle: view.angle, own };
    }
    g.restore();
    return shown;
  };
}
