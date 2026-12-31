// Sharper photo pieces for a closer look.  Only pieces on the screen are loaded,
// the nearest to its center first, and pieces that left it are let go again.
const AT_ONCE = 6, SPARE = 12;

const bounds = points => [Math.min,Math.max].flatMap(most => [0,1].map(i => most(...points.map(p => p[i]))));
const corners = ([l, t, r, b]) => [[l,t],[r,t],[r,b],[l,b]];
const touch = (a, b) => a[0] < b[2] && a[1] < b[3] && a[2] > b[0] && a[3] > b[1];

// One level of a set.  A piece is made when it is first in view, so a map with many
// thousands of them only ever looks at those on the screen.
function grid({ name, area: [x0,y0,w,h], matrix = [1,0,0,1,0,0], under = false }, { size, from, missing = [] }, level) {
  const [a,b,c,d,e,f] = matrix, flat = a*d - b*c, gone = new Set(missing), made = new Map();
  const place = ([x, y]) => [a*x + c*y + e,b*x + d*y + f];
  const back = ([x, y]) => [(d*(x-e) - c*(y-f))/flat,(a*(y-f) - b*(x-e))/flat];
  function piece(column, row) {
    const key = column + '_' + row;
    if (!made.has(key)) {
      const x = x0+column*size, y = y0+row*size, rect = [x,y,Math.min(size,x0+w-x),Math.min(size,y0+h-y)];
      made.set(key,{ matrix, rect, box: bounds(corners([x,y,x+rect[2],y+rect[3]]).map(place)),
        src: '/map/tiles/' + name + '/' + level + '/' + key + '.webp' });
    }
    return made.get(key);
  }
  // The pieces that touch a part of the ground.
  function on(ground) {
    const [l,t,r,b] = bounds(corners(ground).map(back)), found = [];
    const last = (length, end) => Math.min(Math.ceil(length/size)-1,Math.floor(end/size));
    for (let row = Math.max(0,Math.floor((t-y0)/size)); row <= last(h,b-y0); row++) {
      for (let column = Math.max(0,Math.floor((l-x0)/size)); column <= last(w,r-x0); column++) {
        if (!gone.has(column + '_' + row)) found.push(piece(column,row));
      }
    }
    return found.filter(({ box }) => touch(box,ground));
  }
  return { from, under, on, unit: Math.sqrt(Math.abs(flat)) };
}

export function tileSets(sets, changed) {
  const levels = sets.flatMap(set => set.levels.map((level, i) => grid(set,level,i)));
  // Pieces that are there or on their way, and those that didn't come.
  const open = new Set(), failed = new Set();

  async function ask(piece) {
    const img = piece.img = new Image();
    open.add(piece);
    img.src = piece.src;
    try {
      await img.decode();
      if (piece.img !== img) return;
      piece.ready = true;
    } catch {
      // A piece that was let go also ends here.
      if (piece.img !== img) return;
      piece.img = undefined;
      open.delete(piece);
      failed.add(piece);
    }
    changed();
  }
  function release(piece) {
    const { img } = piece;
    piece.img = undefined; piece.ready = false;
    open.delete(piece);
    img.src = '';
  }

  // sharpness is the number of screen pixels per metre.  Sets marked under are drawn
  // on their own, because the pictures of the map lie on them.  Nothing lies below those,
  // so they overlap by a hair.  Otherwise the page shows through where two of them meet.
  function draw(g, ground, sharpness, under = false) {
    for (const level of levels) if (level.under === under && sharpness >= level.from) for (const piece of level.on(ground)) {
      if (!piece.ready) continue;
      const [x, y, w, h] = piece.rect, lap = under ? .75/sharpness/level.unit : 0;
      g.save();
      g.transform(...piece.matrix);
      g.drawImage(piece.img,x-lap,y-lap,w+2*lap,h+2*lap);
      g.restore();
    }
  }
  function load(ground, sharpness) {
    const cx = (ground[0]+ground[2])/2, cy = (ground[1]+ground[3])/2;
    const far = ({ box }) => ((box[0]+box[2])/2-cx)**2 + ((box[1]+box[3])/2-cy)**2;
    const seen = levels.filter(({ from }) => sharpness >= from).flatMap(level => level.on(ground)), here = new Set(seen), spare = [];
    let busy = 0;
    for (const piece of open) {
      if (here.has(piece)) busy += piece.ready ? 0 : 1;
      else if (piece.ready) spare.push(piece);
      else release(piece);
    }
    spare.sort((a,b) => far(a)-far(b)).slice(SPARE).forEach(release);
    const wanted = seen.filter(p => !p.img && !failed.has(p)).sort((a,b) => far(a)-far(b));
    wanted.slice(0,Math.max(0,AT_ONCE-busy)).forEach(ask);
    return { waiting: busy + wanted.length, failed: seen.some(p => failed.has(p)) };
  }
  return { draw, load, retry() { failed.clear(); } };
}
