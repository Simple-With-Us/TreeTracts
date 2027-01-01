// Sharper photo pieces for a closer look.  Only pieces on the screen are loaded,
// the nearest to its center first, and pieces that left it are let go again.
const AT_ONCE = 6, SPARE = 12;

// A request that hangs would never be asked for again.  After three minutes it counts as failed.
// An image doesn't tell whether it is still arriving, so a slow one is stopped too, and each further try gets twice as long, up to twelve minutes.
const patience = new Map();
export async function arrival(img) {
  const address = img.src, limit = patience.get(address) || 180000;
  let timer;
  try {
    await Promise.race([img.decode(), new Promise((_, reject) => {
      timer = setTimeout(() => { patience.set(address,Math.min(limit * 2,720000)); img.src = ''; reject(new Error('The picture did not arrive')); },limit);
    })]);
    patience.delete(address);
  } finally { clearTimeout(timer); }
}

const bounds = points => [Math.min,Math.max].flatMap(most => [0,1].map(i => most(...points.map(p => p[i]))));
const corners = ([l, t, r, b]) => [[l,t],[r,t],[r,b],[l,b]];
const touch = (a, b) => a[0] < b[2] && a[1] < b[3] && a[2] > b[0] && a[3] > b[1];

// One level of a set.  A piece is made when it is first in view, so a map with many
// thousands of them only ever looks at those on the screen.
function grid({ name, area: [x0,y0,w,h], matrix = [1,0,0,1,0,0] }, { size, from, missing = [] }, level) {
  const [a,b,c,d,e,f] = matrix, flat = a*d - b*c, gone = new Set(missing), made = new Map();
  const place = ([x, y]) => [a*x + c*y + e,b*x + d*y + f];
  const back = ([x, y]) => [(d*(x-e) - c*(y-f))/flat,(a*(y-f) - b*(x-e))/flat];
  function piece(column, row) {
    const key = column + '_' + row;
    if (!made.has(key)) {
      const x = x0+column*size, y = y0+row*size, rect = [x,y,Math.min(size,x0+w-x),Math.min(size,y0+h-y)];
      made.set(key,{ rect, box: bounds(corners([x,y,x+rect[2],y+rect[3]]).map(place)),
        src: '/map/tiles/' + name + '/' + level + '/' + key + '.webp' });
    }
    return made.get(key);
  }
  // The pieces that touch a part of the ground.
  function on(ground) {
    const [l,t,r,b] = bounds(corners(ground).map(back)), found = [];
    // A remainder below a millionth of a piece comes from rounding and is no piece.
    const last = (length, end) => Math.min(Math.ceil(length/size-1e-6)-1,Math.floor(end/size));
    for (let row = Math.max(0,Math.floor((t-y0)/size)); row <= last(h,b-y0); row++) {
      for (let column = Math.max(0,Math.floor((l-x0)/size)); column <= last(w,r-x0); column++) {
        if (!gone.has(column + '_' + row)) found.push(piece(column,row));
      }
    }
    return found.filter(({ box }) => touch(box,ground));
  }
  return { from, on };
}

export function tileSets(sets, changed) {
  const groups = sets.map(set => {
    const { under = false, base, matrix = [1,0,0,1,0,0] } = set;
    return { under, base, matrix, unit: Math.sqrt(Math.abs(matrix[0]*matrix[3] - matrix[1]*matrix[2])),
      levels: set.levels.map((level, i) => grid(set,level,i)) };
  });
  const levels = groups.flatMap(set => set.levels);
  // Pieces that are there or on their way, and those that didn't come.
  const open = new Set(), failed = new Set();

  async function ask(piece) {
    const img = piece.img = new Image();
    open.add(piece);
    img.src = piece.src;
    try {
      await arrival(img);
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

  // sharpness is the number of screen pixels per metre.
  const there = ({ levels }, ground, sharpness) => levels.filter(({ from }) => sharpness >= from)
    .flatMap(level => level.on(ground)).filter(({ ready }) => ready);
  function put(g, { matrix }, pieces, lap = 0) {
    g.save();
    g.transform(...matrix);
    for (const { img, rect: [x, y, w, h] } of pieces) g.drawImage(img,x-lap,y-lap,w+2*lap,h+2*lap);
    g.restore();
  }
  // Sets marked under are drawn on their own, because the pictures of the map lie on
  // them.  Nothing lies below those, so they overlap by a hair.  Otherwise the page
  // shows through where two of them meet.  A set with a base is drawn with its picture.
  function draw(g, ground, sharpness, under = false) {
    for (const set of groups) if (set.under === under && !set.base) put(g,set,there(set,ground,sharpness),under ? .75/sharpness/set.unit : 0);
  }
  // Draws the pieces that refine this picture.  Undefined when none is there.
  function finer(ground, sharpness, name) {
    const found = groups.filter(({ base }) => base === name).map(set => [set,there(set,ground,sharpness)]).filter(([, pieces]) => pieces.length);
    return found.length ? g => { for (const [set, pieces] of found) put(g,set,pieces); } : undefined;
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
  return { draw, finer, load, retry() { failed.clear(); } };
}
