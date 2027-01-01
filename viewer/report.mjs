// The report on the map:  figures for a panel, and layers of trees on the photo.
// The host serves this file and everything it reads only to an unlocked browser.
// Nothing is worked out here.  Figures, ranges and notes appear as they were supplied.
import { inside } from './names.mjs';
import { toGround, toScreen } from './shared-map.mjs';

function requireShape(ok) {
  if (!ok) throw new TypeError('Invalid report');
}
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const text = value => typeof value === 'string' && value.trim().length > 0;
const maybe = value => value === undefined || text(value);
const list = (value, valid) => Array.isArray(value) && value.every(valid);
// Nothing but the named keys.  A file with more in it isn't the one the host promised.
const only = (value, ...keys) => record(value) && Object.keys(value).every(key => keys.includes(key));
const id = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const percent = value => value === undefined || (Number.isInteger(value) && value >= 0 && value <= 100);
// A browser reads some paths, such as /\host, as another site.
function local(path) {
  return text(path) && path.startsWith('/') && new URL(path,'https://here.invalid').origin === 'https://here.invalid';
}

export function parseReport(body) {
  requireShape(only(body,'note','caption','places','layers','links') && text(body.note) && text(body.caption));
  const { note, caption, places, layers = [], links = [] } = body;
  requireShape(list(places, p => only(p,'id','title','ring','figures','rows','text') && text(p.id) && id.test(p.id) && text(p.title) &&
    (p.ring === undefined || (Number.isSafeInteger(p.ring) && p.ring >= 0)) &&
    list(p.figures ?? [], f => only(f,'label','value','range','note') && text(f.label) && text(f.value) && maybe(f.range) && maybe(f.note)) &&
    list(p.rows ?? [], r => Array.isArray(r) && r.length === 2 && r.every(text)) && list(p.text ?? [], text)));
  // The first one stands for everything, the others for one tract each.
  requireShape(places.length > 0 && places[0].ring === undefined && places.slice(1).every(p => p.ring !== undefined) &&
    new Set(places.map(p => p.id)).size === places.length && new Set(places.map(p => p.ring)).size === places.length);
  requireShape(list(layers, l => only(l,'id','name','one','detail','note','color','shape','fade','on','below') && text(l.id) && id.test(l.id) && text(l.name) && maybe(l.one) && maybe(l.detail) && text(l.note) &&
    /^#[0-9a-f]{6}$/i.test(l.color) && ['dot','area'].includes(l.shape) && percent(l.fade) &&
    ['on','below'].every(key => l[key] === undefined || typeof l[key] === 'boolean')));
  requireShape(new Set(layers.map(l => l.id)).size === layers.length);
  requireShape(list(links, l => only(l,'label','href','note') && text(l.label) && local(l.href) && maybe(l.note)));
  return { note, caption, places, layers, links };
}

// A dot is a position in metres, and it can have a figure of its own, such as a height.
// Numbers follow each other without brackets, because there are many.
export function parseMarks(body, shape) {
  requireShape(record(body));
  if (shape === 'area') {
    requireShape(only(body,'areas') && list(body.areas, a => only(a,'note','ring') && text(a.note) && list(a.ring, p => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite)) && a.ring.length > 2));
    return body.areas;
  }
  const { points, values, about, unit } = body;
  requireShape(only(body,'points','values','about','unit') && maybe(about) && maybe(unit));
  requireShape(Array.isArray(points) && points.length % 2 === 0 && points.every(Number.isFinite));
  requireShape(values === undefined || (text(about) && text(unit) && values.length === points.length/2 && list(values, v => v === null || Number.isFinite(v))));
  return { points, values, about, unit };
}

// Dots by squares of ground, so a close view looks only at the few it can show.
const SQUARE = 64;
export function squares(points) {
  const cells = new Map();
  for (let i = 0; i < points.length; i += 2) {
    const key = Math.floor(points[i]/SQUARE) + '_' + Math.floor(points[i+1]/SQUARE);
    if (!cells.has(key)) cells.set(key,[]);
    cells.get(key).push(i);
  }
  return ([l, t, r, b]) => {
    const found = [];
    const [x0, y0, x1, y1] = [l,t,r,b].map(v => Math.floor(v/SQUARE));
    // Far out there are fewer squares with dots than squares on the screen.
    if ((x1-x0+1)*(y1-y0+1) > cells.size) {
      for (const [key, some] of cells) {
        const [x, y] = key.split('_').map(Number);
        if (x >= x0 && x <= x1 && y >= y0 && y <= y1) found.push(some);
      }
    } else for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const some = cells.get(x + '_' + y);
      if (some) found.push(some);
    }
    return found;
  };
}

// Dots are as wide as a small crown from far out, so that their color shows the share
// of ground they cover.  Closer in they stay small, so that the tree stays in sight.
export const dotSize = (scale, below) => Math.max(.9,Math.min(below ? 5 : 8,scale*2.6));
const CLOSE = 1;   // pixels per metre from where a tap means a tree and not a tract
const REACH = 16;
const start = words => words[0].toUpperCase() + words.slice(1);

// `get` reads one protected file, `changed` asks for a new picture.
export async function openReport(get, changed) {
  const { note, caption, places, layers, links } = parseReport(await get('report.json'));
  const marks = new Map(), missing = new Set();
  let closed = false, state = {}, view, ground;

  // Only what is on, and each once.  A file that didn't come is asked for again by a switch, never by a slider.
  async function load(next, again = true) {
    state = next;
    await Promise.all(layers.filter(l => state[l.id] && !marks.has(l.id) && (again || !missing.has(l.id))).map(async l => {
      marks.set(l.id,null);
      missing.delete(l.id);
      try {
        const body = parseMarks(await get('report/' + l.id + '.json'),l.shape);
        if (closed) return;
        marks.set(l.id,l.shape === 'area' ? { areas: body.map(({ ring, note }) => ({ ring, note, path: outline(ring) })) } : { ...body, near: squares(body.points) });
        changed();
      } catch {
        if (closed) return;
        marks.delete(l.id);
        missing.add(l.id);
        changed();
      }
    }));
  }
  // What is on and not there yet.
  function status() {
    const on = layers.filter(l => state[l.id]);
    return on.some(l => missing.has(l.id)) ? 'missing' : on.some(l => marks.get(l.id) === null) ? 'loading' : '';
  }
  function outline(ring) {
    const path = new Path2D();
    ring.forEach((p, i) => i ? path.lineTo(...p) : path.moveTo(...p));
    path.closePath();
    return path;
  }

  // Two steps:  what lies on the ground comes below the lines, and the rest above them.
  // Within a step an area never covers a dot.
  const order = [...layers].sort((a, b) => (b.shape === 'area') - (a.shape === 'area'));
  function draw(below, now, box, layer) {
    view = now; ground = box;
    for (const l of order) {
      const some = marks.get(l.id);
      if (!some || !state[l.id] || Boolean(l.below) !== below) continue;
      layer(state[l.id],g => some.areas ? areas(g,l,some.areas) : dots(g,l,some));
    }
  }
  function areas(g, { color }, rows) {
    g.save();
    g.translate(view.ox,view.oy); g.rotate(view.angle); g.scale(view.scale,view.scale);
    g.setLineDash([]);
    for (const { path } of rows) {
      g.fillStyle = color + '38'; g.fill(path);
      g.strokeStyle = '#1b1f1ab0'; g.lineWidth = 3.4/view.scale; g.stroke(path);
      g.strokeStyle = color; g.lineWidth = 1.8/view.scale; g.stroke(path);
    }
    g.restore();
  }
  const stamps = new Map();
  function stamp(style, r, ratio) {
    const key = [style,r.toFixed(2),ratio].join();
    if (!stamps.has(key)) {
      if (stamps.size > 40) stamps.clear();
      const disc = document.createElement('canvas'), g = disc.getContext('2d');
      disc.width = disc.height = Math.ceil(2*r*ratio) + 2;
      g.fillStyle = style;
      g.arc(disc.width/2,disc.width/2,r*ratio,0,7);
      g.fill();
      stamps.set(key,disc);
    }
    return stamps.get(key);
  }
  function dots(g, { color, below }, { points, near }) {
    const size = dotSize(view.scale,below), cos = Math.cos(view.angle)*view.scale, sin = Math.sin(view.angle)*view.scale;
    const some = near(ground), round = size >= 2.5;
    // Many equal dots are quickest as one small picture that is set down again and again.
    const each = (edge, style) => {
      g.fillStyle = style;
      const r = size/2 + edge, disc = round && stamp(style,r,g.getTransform().a), w = disc ? disc.width/g.getTransform().a : 2*r;
      for (const cell of some) for (const i of cell) {
        const x = view.ox + points[i]*cos - points[i+1]*sin - w/2, y = view.oy + points[i]*sin + points[i+1]*cos - w/2;
        if (disc) g.drawImage(disc,x,y,w,w); else g.fillRect(x,y,w,w);
      }
    };
    if (round) { if (below) each(.9,'#1b1f1a99'); else each(1.4,'#fffe'); }
    each(0,color);
  }

  // What lies under a tap:  the nearest tree, and every outline around it.
  function hit(point) {
    if (!view) return [];
    const notes = [];
    let best, most = REACH;
    for (const l of layers) {
      const some = marks.get(l.id);
      if (!some || !state[l.id]) continue;
      if (some.areas) {
        for (const { ring, note } of some.areas) if (inside(ring,...toGround(view,point))) notes.push(note + '\u00a0 ' + l.note);
      } else if (view.scale >= CLOSE) {
        const { points, values, about, unit, near } = some;
        for (const cell of near(ground)) for (const i of cell) {
          const [x, y] = toScreen(view,[points[i],points[i+1]]), far = Math.hypot(x-point[0],y-point[1]);
          if (far < most) { most = far; best = [l,values?.[i/2],about,unit]; }
        }
      }
    }
    if (best) {
      const [l, value, about, unit] = best;
      notes.unshift([start(l.one ?? l.name) + '.',...(value == null ? [] : [start(about) + ' ~' + value + ' ' + unit + '.']),l.note].join('\u00a0 '));
    }
    return notes;
  }

  // The panel for one place.  `act` has what the page does for its buttons.
  function panel(root, ring, act) {
    const make = (tag, words, parent = root, kind = '') => {
      const e = document.createElement(tag);
      if (words) e.textContent = words;
      if (kind) e.className = kind;
      parent.append(e);
      return e;
    };
    root.replaceChildren();
    make('h2','Farm Report');
    let pick;
    if (places.length > 1) {
      const label = make('label','Show figures for',root,'place');
      pick = make('select','',label);
      for (const { id, title } of places) make('option',title,pick).value = id;
      pick.value = (places.find(p => p.ring === ring) ?? places[0]).id;
      pick.onchange = show;
    }
    const figures = make('div','',root,'figures'), rows = make('dl'), words = make('div');
    function show() {
      const place = places.find(p => p.id === pick?.value) ?? places[0];
      for (const part of [figures,rows,words]) part.replaceChildren();
      for (const { label, value, range, note } of place.figures ?? []) {
        const card = make('p','',figures);
        make('span',label,card); make('b',value,card);
        if (range) make('span',range,card,'range');
        if (note) make('small',note,card);
      }
      for (const [name, value] of place.rows ?? []) { const row = make('div','',rows); make('dt',name,row); make('dd',value,row); }
      for (const line of place.text ?? []) make('p',line,words);
      figures.hidden = !figures.childElementCount; rows.hidden = !rows.childElementCount; words.hidden = !words.childElementCount;
    }
    show();
    make('p',note,root,'note');
    if (layers.length) make('button','Choose Tree Layers',root,'plain').onclick = act.layers;
    if (links.length) {
      const ways = make('ul');
      for (const { label, href, note } of links) {
        const item = make('li','',ways), link = make('a',label,item);
        link.href = href;
        // A file opens beside the map, a page takes its place.
        if (/\.[a-z0-9]+$/i.test(new URL(href,'https://here.invalid').pathname)) { link.target = '_blank'; link.rel = 'noopener'; }
        if (note) make('small',note,item);
      }
    }
    make('button','Lock Report',root,'plain lock').onclick = act.lock;
  }

  // What a printout with these layers has to say about them.
  function paper(on) {
    return [note,...layers.filter(l => on[l.id]).map(l => start(l.name) + ': ' + l.note)].join('\u00a0 ');
  }

  return {
    caption, layers, load, status, draw, hit, panel, paper,
    // Nothing of it stays behind in this page.
    close() {
      closed = true;
      for (const some of marks.values()) if (some) for (const key of Object.keys(some)) delete some[key];
      marks.clear();
      for (const rows of [places,layers,order,links]) rows.length = 0;
      state = {};
    },
  };
}
