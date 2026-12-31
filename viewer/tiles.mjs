// Sharper photo pieces for a closer look.  Only pieces on the screen are loaded,
// the nearest to its center first, and pieces that left it are let go again.
const AT_ONCE = 6, SPARE = 12;

export function tileSets(sets, changed) {
  const pieces = sets.flatMap(({ name, area: [x0,y0,w,h], matrix = [1,0,0,1,0,0], levels }) => {
    const [a,b,c,d,e,f] = matrix, place = (x, y) => [a*x + c*y + e,b*x + d*y + f];
    return levels.flatMap(({ size, from, missing = [] }, level) => {
      const gone = new Set(missing), list = [];
      for (let row = 0; row*size < h; row++) for (let column = 0; column*size < w; column++) {
        const key = column + '_' + row;
        if (gone.has(key)) continue;
        const rect = [x0+column*size,y0+row*size,Math.min(size,w-column*size),Math.min(size,h-row*size)];
        const [x,y,pw,ph] = rect, corners = [place(x,y),place(x+pw,y),place(x+pw,y+ph),place(x,y+ph)];
        const xs = corners.map(p => p[0]), ys = corners.map(p => p[1]);
        list.push({ from, rect, matrix, box: [Math.min(...xs),Math.min(...ys),Math.max(...xs),Math.max(...ys)],
          src: '/map/tiles/' + name + '/' + level + '/' + key + '.webp' });
      }
      return list;
    });
  });
  const seen = ({ from, box }, [l,t,r,b], sharpness) => sharpness >= from && box[0] < r && box[1] < b && box[2] > l && box[3] > t;

  async function ask(piece) {
    const img = piece.img = new Image();
    img.src = piece.src;
    try {
      await img.decode();
      if (piece.img !== img) return;
      piece.ready = true;
    } catch {
      // A piece that was let go also ends here.
      if (piece.img !== img) return;
      piece.img = undefined;
      piece.failed = true;
    }
    changed();
  }
  function release(piece) {
    const { img } = piece;
    piece.img = undefined; piece.ready = false;
    img.src = '';
  }

  // sharpness is the number of screen pixels per metre.
  function draw(g, ground, sharpness) {
    for (const piece of pieces) if (piece.ready && seen(piece,ground,sharpness)) {
      g.save();
      g.transform(...piece.matrix);
      g.drawImage(piece.img,...piece.rect);
      g.restore();
    }
  }
  function load(ground, sharpness) {
    const cx = (ground[0]+ground[2])/2, cy = (ground[1]+ground[3])/2;
    const far = ({ box }) => ((box[0]+box[2])/2-cx)**2 + ((box[1]+box[3])/2-cy)**2;
    const spare = [];
    let busy = 0;
    for (const piece of pieces) if (piece.img) {
      if (seen(piece,ground,sharpness)) busy += piece.ready ? 0 : 1;
      else if (piece.ready) spare.push(piece);
      else release(piece);
    }
    spare.sort((a,b) => far(a)-far(b)).slice(SPARE).forEach(release);
    const wanted = pieces.filter(p => !p.img && !p.failed && seen(p,ground,sharpness)).sort((a,b) => far(a)-far(b));
    wanted.slice(0,Math.max(0,AT_ONCE-busy)).forEach(ask);
    return { waiting: busy + wanted.length, failed: pieces.some(p => p.failed && seen(p,ground,sharpness)) };
  }
  return { draw, load, retry() { for (const piece of pieces) piece.failed = false; } };
}
