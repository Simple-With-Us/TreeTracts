import { toGround, toScreen } from './shared-map.mjs';

// Names of owners inside their outlines.  A name keeps its place on the ground
// while the map moves, stays off other labels and waits when it has no room.
const FONT = '600 11.5px "Segoe UI",system-ui,sans-serif', LINE = 14, WIDEST = 128;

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

// The owners of one outline share a label, each on lines of its own.
function forms(g, list) {
  const all = list.map(name => layouts(g,name));
  return Array.from({ length: Math.max(...all.map(l => l.length)) }, (_, i) => {
    const rows = all.flatMap(l => l[Math.min(i,l.length-1)]);
    return { rows, width: Math.max(...rows.map(row => g.measureText(row).width)) };
  });
}

const touch = (a, b, gap = 4) => a[0] < b[2]+gap && a[2] > b[0]-gap && a[1] < b[3]+gap && a[3] > b[1]-gap;

// A name also stays inside the area, where the lines are drawn.
export function nameLayer(rings, names, area) {
  const on = (ring, x, y) => inside(ring,x,y) && (!area || inside(area,x,y));
  const owners = new Map();
  for (const { ring, name } of names) owners.set(ring,[...owners.get(ring) ?? [],name]);
  const items = [...owners].map(([index, list]) => {
    const ring = rings[index], xs = ring.map(p => p[0]), ys = ring.map(p => p[1]);
    return { ring, list, name: list.join(' / '), box: [Math.min(...xs),Math.min(...ys),Math.max(...xs),Math.max(...ys)] };
  });
  items.sort((a,b) => (b.box[2]-b.box[0])*(b.box[3]-b.box[1]) - (a.box[2]-a.box[0])*(a.box[3]-a.box[1]));

  // ground is the part of the map on the screen, taken the rectangles of labels
  // that are there already.  Adds the rectangle of each name to them.
  return (g, view, width, height, ground, taken) => {
    g.save();
    g.font = FONT; g.textAlign = 'center'; g.textBaseline = 'middle';
    // A second set of places for a parcel larger than the screen, on a grid that
    // doubles with the zoom.
    const grid = 2**Math.ceil(Math.log2(110/view.scale)), shown = [];
    for (const item of items) {
      const { ring, box } = item;
      if (box[0] > ground[2] || box[1] > ground[3] || box[2] < ground[0] || box[3] < ground[1]) continue;
      // Too small on the screen for any name.
      if (Math.max(box[2]-box[0],box[3]-box[1])*view.scale < 44) continue;
      item.forms ??= forms(g,item.list);
      const fits = ({ rows, width: wide }, [px, py]) => {
        const w = wide/2 + 5, h = rows.length*LINE/2 + 3, [x, y] = toScreen(view,[px,py]), b = [x-w,y-h,x+w,y+h];
        if (b[0] < 6 || b[1] < 6 || b[2] > width-6 || b[3] > height-6 || taken.some(t => touch(b,t))) return;
        if (repeated(x,y)) return;
        return [[b[0],b[1]],[b[2],b[1]],[b[2],b[3]],[b[0],b[3]],[x,b[1]],[x,b[3]]]
          .every(corner => on(ring,...toGround(view,corner))) ? { x, y, b, rows } : undefined;
      };
      item.places ??= places(ring,area);
      // One name for neighboring parcels of the same owner is enough until there is more room.
      const repeated = (x, y) => shown.some(s => s.name === item.name && Math.hypot(s.x-x,s.y-y) < 170);
      if (item.places.length && repeated(...toScreen(view,item.places[0]))) continue;
      let spot;
      for (const form of item.forms) for (const p of item.places) if ((spot ??= fits(form,p))) break;
      if (!spot && (box[2]-box[0])*view.scale > width/2) {
        for (let y = Math.ceil(ground[1]/grid)*grid; !spot && y < ground[3]; y += grid) {
          for (let x = Math.ceil(ground[0]/grid)*grid; !spot && x < ground[2]; x += grid) spot = fits(item.forms[0],[x,y]);
        }
      }
      if (!spot) continue;
      const { x, y, b, rows } = spot;
      taken.push(b);
      shown.push({ name: item.name, x, y });
      g.fillStyle = '#ffffffb8';
      g.beginPath(); g.roundRect(b[0],b[1],b[2]-b[0],b[3]-b[1],4); g.fill();
      g.fillStyle = '#15190f';
      rows.forEach((row, i) => g.fillText(row,x,y + (i-(rows.length-1)/2)*LINE + .5));
    }
    g.restore();
    return shown;
  };
}
