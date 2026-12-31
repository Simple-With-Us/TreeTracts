import { toScreen } from './shared-map.mjs';

// Names of owners inside their outlines.  A name keeps its place on the ground
// while the map moves, stays off other labels and waits when it has no room.
// Lengths are measured at the plain size and grow with the text.
const PLAIN = 11.5, LINE = 14, WIDEST = 128, LEAST = 8.5;
const font = size => '600 ' + size + 'px "Segoe UI",system-ui,sans-serif';

// The text grows slowly with the zoom, so it stays readable far out and never gets
// huge.  The visitor's own size comes on top, but no text gets too small to read.
export const textSize = (scale, own = 1) => Math.max(7,PLAIN*own*Math.min(1.35,Math.max(.8,(scale/.5)**.18)));

function inside(ring, x, y) {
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
export function places(ring, area, count = 9) {
  const xs = ring.map(p => p[0]), ys = ring.map(p => p[1]);
  const x0 = Math.min(...xs), y0 = Math.min(...ys), w = Math.max(...xs)-x0, h = Math.max(...ys)-y0;
  const step = Math.max(w,h)/28, found = [], list = [];
  for (let x = x0+step/2; x < x0+w; x += step) for (let y = y0+step/2; y < y0+h; y += step) {
    if (inside(ring,x,y) && (!area || inside(area,x,y))) found.push([x,y,Math.min(clearance(ring,x,y),area ? clearance(area,x,y) : Infinity)]);
  }
  found.sort((a,b) => b[2]-a[2]);
  for (const p of found) {
    if (list.length === count) break;
    if (list.every(q => Math.hypot(p[0]-q[0],p[1]-q[1]) > step*4)) list.push(p);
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
const holds = (outline, box) => inside(outline,(box[0]+box[2])/2,(box[1]+box[3])/2) &&
  outline.every((p, i) => !enters(outline.at(i-1),p,box));

const touch = (a, b, gap = 4) => a[0] < b[2]+gap && a[2] > b[0]-gap && a[1] < b[3]+gap && a[3] > b[1]-gap;

// A parcel gets one label, also when it has several parts.  A name also stays inside
// the area, where the lines are drawn.
export function nameLayer(rings, names, area) {
  const owners = new Map();
  for (const { ring, rings: all = [ring], name } of names) {
    const key = [...all].sort((a,b) => a-b).join();
    if (!owners.has(key)) owners.set(key,{ all, list: [] });
    owners.get(key).list.push(name);
  }
  const items = [...owners.values()].map(({ all, list }) => {
    const parts = all.map(index => {
      const ring = rings[index], xs = ring.map(p => p[0]), ys = ring.map(p => p[1]);
      const box = [Math.min(...xs),Math.min(...ys),Math.max(...xs),Math.max(...ys)];
      return { ring, box, size: (box[2]-box[0])*(box[3]-box[1]) };
    });
    return { list, name: list.join(' / '), parts: parts.sort((a,b) => b.size-a.size) };
  });
  items.sort((a,b) => b.parts[0].size - a.parts[0].size);

  // ground is the part of the map on the screen, taken the rectangles of labels
  // that are there already.  Adds the rectangle of each name to them.
  return (g, view, width, height, ground, taken, own = 1) => {
    g.save();
    g.textAlign = 'center'; g.textBaseline = 'middle';
    // A name that finds no room gets smaller before it waits.
    const wish = textSize(view.scale,own), sizes = [1,.86,.74].map(k => k*wish).filter((size, i) => !i || size >= LEAST);
    const onScreen = outline => outline.map(p => toScreen(view,p)), edge = area && onScreen(area);
    // A second set of places for a parcel larger than the screen, on a grid that
    // doubles with the zoom.
    const grid = 2**Math.ceil(Math.log2(90/view.scale)), shown = [];
    // A place for the name in one part of its parcel.
    const place = (item, part) => {
      const { ring, box } = part;
      if (box[0] > ground[2] || box[1] > ground[3] || box[2] < ground[0] || box[3] < ground[1]) return;
      // Too small on the screen for any name.
      if (Math.max(box[2]-box[0],box[3]-box[1])*view.scale < 30) return;
      if (!item.forms) { g.font = font(PLAIN); item.forms = forms(g,item.list); }
      let outline;
      // room is the distance to the nearest side, where it is known.
      const fits = ({ rows, width: wide }, size, [px, py, room = Infinity]) => {
        const k = size/PLAIN, w = wide*k/2 + 5, h = rows.length*LINE*k/2 + 3;
        if (Math.min(w,h) > room*view.scale) return;
        const [x, y] = toScreen(view,[px,py]), b = [x-w,y-h,x+w,y+h];
        if (b[0] < 6 || b[1] < 6 || b[2] > width-6 || b[3] > height-6 || taken.some(t => touch(b,t))) return;
        if (repeated(x,y)) return;
        outline ??= onScreen(ring);
        return holds(outline,b) && (!edge || holds(edge,b)) ? { x, y, b, rows, size } : undefined;
      };
      part.places ??= places(ring,area);
      // One name for neighboring parcels of the same owner is enough until there is more room.
      const repeated = (x, y) => shown.some(s => s.name === item.name && Math.hypot(s.x-x,s.y-y) < 170);
      if (part.places.length && repeated(...toScreen(view,part.places[0]))) return;
      const first = points => {
        for (const size of sizes) for (const form of item.forms) for (const point of points) {
          const found = fits(form,size,point);
          if (found) return { ...found, point };
        }
      };
      let spot = first(part.places);
      if (!spot && Math.max(box[2]-box[0],box[3]-box[1])*view.scale > Math.min(width,height)/2) {
        const [l, t, r, b] = [0,1,2,3].map(i => Math[i < 2 ? 'max' : 'min'](ground[i],box[i])), free = [];
        for (let y = Math.ceil(t/grid)*grid; y < b; y += grid) for (let x = Math.ceil(l/grid)*grid; x < r; x += grid) free.push([x,y]);
        // Where it was before the map moved, or else near the middle of the screen.
        const from = part.last?.[2] === grid ? part.last : [(ground[0]+ground[2])/2,(ground[1]+ground[3])/2];
        free.sort((p,q) => Math.hypot(p[0]-from[0],p[1]-from[1]) - Math.hypot(q[0]-from[0],q[1]-from[1]));
        spot = first(free);
        if (spot) part.last = [...spot.point,grid];
      }
      return spot;
    };
    for (const item of items) {
      // The part that had the name before the map moved, then the largest one.
      const order = item.part ? [item.part,...item.parts.filter(part => part !== item.part)] : item.parts;
      let spot;
      for (const part of order) if ((spot = place(item,part))) { item.part = part; break; }
      if (!spot) continue;
      const { x, y, b, rows, size } = spot;
      taken.push(b);
      shown.push({ name: item.name, x, y, size });
      g.fillStyle = '#ffffffb8';
      g.beginPath(); g.roundRect(b[0],b[1],b[2]-b[0],b[3]-b[1],4); g.fill();
      g.fillStyle = '#15190f';
      g.font = font(size);
      rows.forEach((row, i) => g.fillText(row,x,y + (i-(rows.length-1)/2)*LINE*size/PLAIN + .5));
    }
    g.restore();
    return shown;
  };
}
