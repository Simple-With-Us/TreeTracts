import {
  fitView, keepNear, keepOn, leastScale, moveView, mapSelection, resolveEntrance, resolveView, parseResponse, toGround,
} from './shared-map.mjs';
import { renderer } from './render.mjs';
import { layerList } from './layers.mjs';
import { tools } from './tools.mjs';

const $ = selector => document.querySelector(selector);
const canvas = $('canvas'), main = $('main'), status = $('#status');
const viewport = () => ({ width: canvas.clientWidth, height: canvas.clientHeight });
const hint = canvas.getAttribute('aria-label').replace('Property map.','');
const pointers = new Map();
// The same limits as in the styles.
const phone = window.matchMedia('(max-width: 780px) and (min-height: 501px)');
let model, selection, paint, outlines, extent, bounds, place, view, hit, loaded, extras, slow;
let epoch = 0, pending, frame, minimum, tap, opener;
let viewSize, autoFit = true, printing = false;
// The view of the link, and what is being asked for again.
let first, slowly, retry, off = false, tries = 0, gone = '', repeat, waits = 0;
const { forwarding, legacyRoot: legacy, publicMap, reportPath, reportInline } = document.documentElement.dataset;
// Without this mark the page asks for access before it loads or shows anything.
const isPublic = publicMap === '' || publicMap === 'true';
// With this mark the report opens on the public map itself.  Without it the map only links to it.
// A page from before this script has no place for it.
const inline = isPublic && (reportInline === '' || reportInline === 'true') && Boolean($('#ask'));
let access, report, reading, attempts = 0, unreached = false, held;
const waiting = isPublic ? 'Loading map…' : 'Checking access…';
const options = { cache: isPublic ? 'no-cache' : 'no-store', credentials: 'same-origin', redirect: 'error' };

async function read(name, signal) {
  const response = await fetch('/map/' + name, { ...options, signal });
  if (!response.ok || response.headers.get('content-type')?.split(';')[0] !== 'application/json') {
    throw new Error('Map unavailable');
  }
  return parseResponse(name, await response.json());
}

function clearReport() {
  $('#report').hidden = true;
  $('#report > div').replaceChildren();
  if (!$('#ask')) return;
  clearForm();
  // Without the access script the button opens another page.
  if (access !== null) $('#reports').setAttribute('aria-expanded','false');
}
// Digits that were typed into it go as well.
function clearForm() {
  $('#ask').hidden = true;
  $('#ask').reset();
  $('#answer').textContent = '';
  $('#report').classList.remove('asking');
}

// Move the focus into a panel, so that it is read out, and back when it closes.
function reveal(panel, from) {
  if (narrow()) closeLayers();
  opener = from;
  panel.hidden = false;
  panel.focus({ preventScroll: true });
}
function dismiss() {
  // Leave the focus alone where it has moved on to another control.
  const focused = document.activeElement ?? document.body;
  if (focused === document.body || focused.closest('aside')) opener?.focus({ preventScroll: true });
  opener = undefined;
  selection?.closeReport();
  clearReport();
  $('#detail').hidden = $('#key').hidden = true;
  $('#info').setAttribute('aria-expanded', 'false');
  $('#detail div').replaceChildren();
  $('#detail').classList.remove('trees');
  $('#detail > div').style.visibility = '';
}

// The list of layers stays open while the map is used.  On a phone it gives way to
// a panel, because both have the foot of the page.
function narrow() { return phone.matches; }
function closeLayers() {
  if ($('#layers').hidden) return;
  const inside = $('#layers').contains(document.activeElement);
  $('#layers').hidden = true;
  $('#stack').setAttribute('aria-expanded','false');
  if (inside) $('#stack').focus({ preventScroll: true });
  // The rest of the page has more room again.
  if (autoFit) resize();
}

function conceal(words = waiting) {
  ++epoch;
  clearTimeout(slowly); clearTimeout(retry); clearTimeout(repeat);
  repeat = undefined; gone = '';
  pending?.abort();
  pointers.clear(); tap = undefined;
  selection?.select(null);
  place = null;
  dismiss();
  extras?.close();
  main.hidden = true;
  closeLayers();
  status.hidden = false;
  if (words) status.textContent = words;
  hit = view = viewSize = undefined;
  printing = false;
  canvas.width = canvas.height = 0;
  document.title = 'Property Map · TreeTracts';
}

const list = layerList($('#layers'),picked => {
  if (!model) return;
  // A slider only repaints, unless its layer shows for the first time.  Pictures that
  // didn't come are asked for again by a switch, never by a slider.
  load(Boolean(picked));
  schedule();
});
// The rows of the report carry a name of their own, so none can be taken for a layer of the map.
const rowOf = id => 'tree-' + id;
function trees(state = layers()) {
  return Object.fromEntries((report?.layers ?? []).map(({ id }) => [id,state[rowOf(id)] ?? 0]));
}
function layers() { return list.state(); }
function redraw() {
  // This takes the place of a frame that still waits.
  cancelAnimationFrame(frame);
  frame = undefined;
  if (!view || main.hidden || printing) return;
  const { width, height } = viewport();
  if (!width || !height) return;
  hit = paint(view, layers(), width, height, tract(), controls());
  extras?.draw(canvas.getContext('2d'),view);
  detail();
  $('#shown').setAttribute('aria-pressed',String(list.shown));
  $('#north svg').style.transform = view.angle ? 'rotate(' + view.angle + 'rad)' : '';
  // Up to a quarter mile in feet, beyond it in miles.
  const [unit, meters] = 85/view.scale < 402 ? ['ft',.3048] : ['mi',1609.344];
  const most = 85 / (view.scale*meters), base = 10 ** Math.floor(Math.log10(most));
  const length = [5,2,1].map(n => n*base).find(n => n <= most) ?? base;
  $('#scale').style.width = length*meters*view.scale + 'px';
  $('#scale').textContent = Number(length.toPrecision(1)).toLocaleString('en-US') + ' ' + unit;
}
function controls() {
  const from = canvas.getBoundingClientRect();
  return ['#bar','#zoom','#pick','#tools button','#foot','#open','#layers','aside'].flatMap(s => [...document.querySelectorAll(s)])
    .map(e => e.getBoundingClientRect()).filter(r => r.width).map(r => [r.left-from.left,r.top-from.top,r.right-from.left,r.bottom-from.top]);
}
function schedule() {
  cancelAnimationFrame(frame);
  frame = requestAnimationFrame(redraw);
}
function tract() {
  return place?.ring === undefined ? undefined : place;
}
// A tract only narrows the view.  Everything around it stays on the map.
function fitted(area) {
  if (!tract()) return fitView(outlines,selection.target,area);
  return fitView(new Map([[place.property,[outlines.get(place.property)[place.ring]]]]),place.property,area);
}
// With covered ground the screen never shows anything beside it.  Without, the center
// stays on the map.
function kept(next, size) {
  return model.covered ? keepOn(next,size,model.covered) : keepNear(next,size,bounds);
}
// 48 screen pixels a metre give each pixel of a 2.5 cm photo one of its own on every screen.
function closest() {
  return 48 / Math.min(2,window.devicePixelRatio || 1);
}
function least(angle) {
  return model.covered ? leastScale(viewport(),angle,model.covered) : minimum;
}
// Keep a moved map anchored under the center, even when only a caption wraps.
// The initial selection and an explicit Fit still use the full available area.
function resize() {
  if (main.hidden || printing) return;
  const size = viewport();
  if (!size.width || !size.height) return;
  const available = room(size);
  minimum = fitView(extent,null,available).scale;
  if (autoFit || !view || !viewSize) {
    view = fitted(available);
  } else {
    view = {
      ...view,
      ox: view.ox + (size.width - viewSize.width)/2,
      oy: view.oy + (size.height - viewSize.height)/2,
    };
  }
  if (model.covered) view = kept(view,size);
  viewSize = size;
  redraw();
}
// The part of the map that no control covers.  A phone has them above and below, and
// a wide screen only at the right.  Everything under them is still map.
function room({ width, height }) {
  const from = canvas.getBoundingClientRect();
  const edge = (selector, side, otherwise) => $(selector).offsetParent ? $(selector).getBoundingClientRect()[side] - from[['left','right'].includes(side) ? 'left' : 'top'] : otherwise;
  const right = Math.max(1,edge('#tools','left',width));
  if (!phone.matches) return { width: right, height };
  const top = edge('#bar','bottom',0), bottom = Math.min(edge('#foot','top',height),$('#layers').hidden ? height : edge('#layers','top',height));
  // The tools leave the middle of a phone free, so a wide view may pass under them.
  return bottom - top > 80 ? { top, width: right + (width-right)/2, height: bottom-top, padding: 14 } : { width: right, height };
}
// The view that the link opened, also after Show All.
function home() {
  if (place === first) fit();
  else go(first);
}
function fit() {
  // A transient panel can cover essentially the whole map on a phone.
  dismiss();
  autoFit = true;
  resize();
}
function show() {
  const target = selection.target;
  // The page shows the name of a tract, never of a property.  The browser tab and a
  // screen reader get both, because neither can show where the map is.
  const name = place?.title ?? '', full = name || model.properties[target]?.title;
  canvas.setAttribute('aria-label',(full ?? 'Property') + ' map.' + hint);
  $('#open').hidden = inline || target !== model.reportOwner;
  offer();
  $('#selection').textContent = name;
  $('#selection').hidden = !name;
  document.title = (full ?? 'Property Map') + ' · TreeTracts';
  status.hidden = true;
  main.hidden = false;
  fit();
}
function entrance(data, id) {
  return data.entrances.find(e => e.property === id && e.ring === undefined);
}
function go(next) {
  dismiss();
  place = next;
  selection.select(place?.property ?? null);
  show();
}
// Show All stays with the property of the link.  Only a tract has more to show.
// The address stays as well, and the house returns to the tract.
function showAll() {
  if (tract()) go(entrance(model,place.property));
  else fit();
}
// A line of the key for a layer of the report, with the mark it has on the map.
function sample({ name, color, shape, note }) {
  const line = document.createElement('p'), mark = document.createElement('i'), title = document.createElement('b');
  mark.className = 'mark ' + shape;
  mark.style.setProperty('--c',color);
  title.textContent = name[0].toUpperCase() + name.slice(1);
  line.append(mark,' ',title,': ' + note);
  return line;
}
function captions() {
  // A printout keeps the caption of the map it shows.
  if (printing) return;
  const active = layers(), values = [model.aerialLabel];
  if (active.relief) values.push(model.terrainLabel);
  if (active.contour) values.push(model.contourLabel ?? 'Contours (ft)');
  if (active.flow) values.push(model.flowLabel ?? 'Estimated flow');
  if (active.lows) values.push(model.lowsLabel ?? 'Modeled low spots');
  if (active.water) values.push(model.waterLabel);
  if (active.parcels && model.parcels) values.push(model.parcels.caption);
  if (active.names && model.parcels?.owners) values.push(model.parcels.owners.caption);
  const dots = report && access.state === 'open' && Object.values(trees(active)).some(Boolean);
  if (dots) values.push(report.caption);
  // The map itself shows only the line of the photo.  The key and a printout have all of them.
  $('#caption').textContent = values.join(' · ');
  // On paper the panel with the notes is missing.
  if ($('#paper')) $('#paper').textContent = dots ? report.paper(trees(active)) : '';
  $('#parcel-note').hidden = !(active.parcels && model.parcels);
  $('#outline-note').hidden = Boolean(model.parcels) && !active.parcels;
  $('#tract-note').hidden = !tract();
  $('#tree-note').replaceChildren(...dots ? report.layers.filter(({ id }) => active[rowOf(id)]).map(sample) : []);
  $('#name-note').hidden = !(active.names && model.parcels?.owners);
  $('#ground-note').hidden = !active.relief;
  $('#low-note').hidden = !(active.relief || active.contour || active.lows);
  detail();
}
// What is still on its way, or missing.  Close-up pieces often come at once, so
// their line waits a moment.
function detail() {
  if (printing || !model) return;
  const dots = access?.state === 'open' && report?.status(), pictures = paint.status(layers()) || dots, { waiting = 0, failed = false } = paint.detail ?? {};
  if (!waiting) { clearTimeout(slow); slow = undefined; }
  else if (slow === undefined) slow = setTimeout(() => { slow = true; detail(); },1500);
  const lost = pictures === 'missing' ? (dots === 'missing' ? 'A tree layer' : 'A picture') + ' is missing.' : !pictures && failed ? 'Some photo detail is missing.' : '';
  // The words stay while it is asked for again, so that the line doesn't flicker.
  if (lost || (!pictures && !waiting)) gone = lost;
  if (!gone) { clearTimeout(repeat); repeat = undefined; waits = 0; }
  else if (lost) repeat ??= setTimeout(() => { repeat = undefined; if (!document.hidden) again(); },[10,20,40,60][Math.min(waits++,3)]*1000);
  const words = unreached ? 'Report hidden until access can be checked' : gone ? gone + '\u00a0 Trying again…' : pictures ? 'Loading pictures…' :
    waiting && slow === true ? 'Loading a sharper photo…' : model.aerialLabel;
  if ($('#photo-line').textContent !== words) $('#photo-line').textContent = words;
  // Only a lack is read out, and only once.
  const lack = unreached || gone ? words : '';
  if ($('#lack').textContent !== lack) $('#lack').textContent = lack;
}

// Pictures and pieces that didn't come.
function again() {
  load();
  schedule();
}

async function prepare() {
  // Long enough for a weak signal.  A request that hangs would never be tried again.
  const stop = new AbortController(), timer = setTimeout(() => stop.abort(),90000);
  const data = await read('map.json',stop.signal).finally(() => clearTimeout(timer));
  // A browser reads some paths, such as /\host, as another site.
  if (isPublic && !(reportPath?.startsWith('/') && new URL(reportPath,location.href).origin === location.origin)) {
    throw new TypeError('The report has no address');
  }
  if (isPublic && !Object.keys(data.properties).every(id => entrance(data,id))) {
    throw new TypeError('A property has no entrance');
  }
  const draw = renderer(canvas,data,() => { captions(); schedule(); });
  const shapes = new Map(Object.entries(data.properties).map(([id,item]) => [id,item.rings]));
  const state = mapSelection(shapes,data.reportOwner,{
    load: signal => read('report',signal),
    display(result) {
      $('#report > div').textContent = result.text;
      reveal($('#report'),$('#open'));
    },
    clear: clearReport,
  });
  $('#credits').textContent = data.credits;
  $('#sources').textContent = data.sources;
  extent = shapes;
  const [low, high] = $('#ground-note').querySelectorAll('span');
  [low.textContent, high.textContent] = data.terrainRange;
  if (data.parcels) {
    const { label, source, area, rings, owners } = data.parcels;
    $('#parcel-layer b').textContent = $('#parcel-note b').textContent = label;
    $('#parcel-note span').textContent = source;
    $('#parcel-layer').hidden = false;
    $('#name-layer').hidden = !owners;
    $('#name-note span').textContent = owners?.source ?? '';
    // Zooming out reaches the last neighbor.  No property has an empty name.
    extent = new Map([...shapes,['',area ? [area] : rings]]);
  }
  $('#old-ponds').hidden = !data.features.some(({ kind }) => kind === 'historical');
  const xs = [...extent.values()].flat(2).map(p => p[0]), ys = [...extent.values()].flat(2).map(p => p[1]);
  bounds = [xs,ys].map(v => v.reduce((a,b) => Math.min(a,b))).concat([xs,ys].map(v => v.reduce((a,b) => Math.max(a,b))));
  extras = tools({
    message: $('#message'), ruler: $('#ruler'), locate: $('#locate'), undo: $('#undo'), done: $('#done'),
    latlon: data.latlon, redraw: schedule, area: () => data.covered ? [data.covered[0],data.covered[1],data.covered[0]+data.covered[2],data.covered[1]+data.covered[3]] : bounds,
    show(point) {
      autoFit = false;
      const scale = Math.max(view.scale,2), [x, y] = center(), at = toGround(view,[x,y]);
      view = moveView(view,[x,y],[x,y],least(view.angle),{ factor: scale/view.scale, most: Math.max(closest(),view.scale) });
      move([(point[0]-at[0])*Math.cos(view.angle)*scale - (point[1]-at[1])*Math.sin(view.angle)*scale,
        (point[0]-at[0])*Math.sin(view.angle)*scale + (point[1]-at[1])*Math.cos(view.angle)*scale],[0,0]);
    },
  });
  model = data; paint = draw; selection = state; outlines = shapes;
}
// Only the pictures of the layers that are on.  The map is in use meanwhile.
function load(again = true) {
  paint.load(layers(),again);
  report?.load(trees(),again);
  captions();
}

function destination() {
  if (isPublic) return resolveEntrance(location.pathname,model.entrances);
  const slug = resolveView(location.pathname,outlines,legacy);
  return new URL(location.href).searchParams.get('view') === 'all' ? null : { property: slug };
}
// A dropped signal is no reason to load the page again, because then nothing may come
// back at all.  The map is asked for again after a pause, and at once when the signal or
// the visitor returns.
function unloaded() {
  if (!off) {
    const button = document.createElement('button');
    button.className = 'plain';
    button.textContent = 'Try Again';
    button.onclick = () => { off = false; enter(); };
    status.textContent = 'The map didn\u2019t load.\u00a0 It tries again by itself.';
    status.append(button);
    off = true;
  }
  retry = setTimeout(() => { if (!document.hidden) enter(); },[5,15,30,60][Math.min(tries++,3)]*1000);
}
function back() {
  if (off) enter();
  else if (gone && !main.hidden) again();
}
// A kept protected page already has a decoded map.  Hide it synchronously on
// exit and require a fresh, explicit grant before exposing any of it on
// restoration.  A public map has nothing to hide and keeps its view.
async function enter() {
  // While the map tries again, the line that says so stays.
  conceal(off ? '' : waiting);
  const ticket = epoch;
  let lost = false;
  pending = new AbortController();
  // Nothing is stopped by this.  The map may still come.
  if (isPublic && !off) slowly = setTimeout(() => { status.textContent = 'Still loading.\u00a0 The signal may be weak.'; },8000);
  try {
    if (!isPublic) {
      const access = await fetch('/map/access',{ ...options, signal: pending.signal });
      if (ticket !== epoch) return;
      if (access.status !== 204) throw new Error('Locked');
    }
    // Share an in-flight load, but never cache a failed map across a return.
    await (loaded ??= prepare().catch(error => {
      loaded = undefined;
      throw error;
    }));
    if (ticket !== epoch) return;
    clearTimeout(slowly);
    // An unknown address asks for no picture.
    lost = true;
    first = destination();
    lost = off = false;
    tries = 0;
    load();
    go(first);
  } catch {
    if (ticket !== epoch) return;
    if (!isPublic || lost) {
      off = false;
      conceal(isPublic ? 'This link doesn\u2019t lead to a map.\u00a0 Check the address.' : 'Map unavailable.\u00a0 Check access and reopen the link.');
    } else {
      conceal('');
      unloaded();
    }
  }
}

// The report on the public map.  It belongs to one property, so it is offered where that
// one is in the link, and never on the link of another.
function offered() {
  return inline && access !== undefined && Boolean(model) && (selection.target === null || selection.target === model.reportOwner);
}
function offer() {
  if (!$('#reports')) return;
  $('#reports').hidden = !offered();
  $('#more').hidden = !offered() || Boolean(report);
  // Only where the report was open before, so a stranger's visit asks nothing.
  if (offered() && access?.state === 'locked' && access.before) access.open();
}
function unlocked(state) {
  $('#reports').classList.toggle('open',state !== 'locked');
  $('#reports').setAttribute('aria-label',state === 'locked' ? 'Report, locked' : 'Report');
  $('#lock').hidden = state === 'locked';
}
// What the access allows is on the screen before this returns.
function follow(state, waiting = false) {
  unreached = waiting;
  unlocked(state);
  main.classList.toggle('covered',state === 'covered');
  const active = document.activeElement, last = active === document.body ? held : active;
  // A covered part loses the focus and gets it back.
  if (state === 'locked') held = undefined;
  else if (state === 'covered' && active?.closest('#report > div,#detail.trees,.more')) held = active;
  if (state === 'locked') {
    if (paint) paint.more = undefined;
    reading?.abort();
    report?.close();
    reading = report = undefined;
    if (!$('#report').hidden || $('#detail').classList.contains('trees')) dismiss();
  }
  // On a phone an empty card would hide the line that says why it is empty.
  if (waiting && narrow() && $('#detail').classList.contains('trees')) dismiss();
  cover();
  try {
    // Not even a printout keeps what the screen may not show.
    if (state !== 'open') restoreScreen();
    redraw();
  } catch (error) {
    // Better an empty canvas than an old picture with the report on it.
    if (state !== 'open') canvas.width += 0;
    throw error;
  } finally {
    if (state === 'locked') {
      if (last?.closest('.more')) $('#layers').focus({ preventScroll: true });
      list.remove();
      offer();
    }
    if (model) captions();
    schedule();
  }
  if (state !== 'open') return;
  if (!report && !reading) fetchReport();
  // The part may have been replaced meanwhile.
  if (held && document.activeElement === document.body) (held.isConnected ? held : $('#report')).focus({ preventScroll: true });
  held = undefined;
}
// Done here and not in the styles, so that it holds whatever else has loaded.
function cover() {
  const away = access?.state === 'covered';
  for (const part of [$('#report > div'),$('.more'),$('#detail.trees > div')]) if (part) part.style.visibility = away ? 'hidden' : '';
  $('#wait').hidden = !(away && unreached);
}
// A request that never ends would leave the panel waiting for good.
async function timed(stop, work) {
  const own = new AbortController(), end = () => own.abort();
  const late = new Promise((_, reject) => own.signal.addEventListener('abort',() => reject(new Error('Report unavailable'))));
  const timer = setTimeout(end,60000);
  stop.addEventListener('abort',end);
  if (stop.aborted) end();
  try {
    return await Promise.race([work(own.signal),late]);
  } finally {
    clearTimeout(timer);
    stop.removeEventListener('abort',end);
  }
}
async function fetchReport() {
  const stop = reading = new AbortController();
  tell('Opening the report…');
  const get = name => timed(stop.signal,async signal => {
    const response = await fetch('/map/' + name,{ cache: 'no-store', credentials: 'same-origin', redirect: 'error', signal });
    // The access ended without a word.  What is on the screen goes until that is clear.
    if (response.status === 401 || response.status === 403) access.check(Boolean(report));
    if (!response.ok || response.headers.get('content-type')?.split(';')[0] !== 'application/json') throw new Error('Report unavailable');
    return response.json();
  });
  try {
    // A browser may keep a failed module, so another try gets another address.
    const { openReport } = await timed(stop.signal,() => import('/map/report.mjs' + (attempts++ ? '?' + attempts : '')));
    const made = await openReport(get,schedule);
    if (stop.signal.aborted) return made.close();
    report = made;
    list.add('Trees',report.layers.map(layer => ({ ...layer, id: rowOf(layer.id) })));
    $('#more').hidden = true;
    cover();
    paint.more = (...step) => { if (access.state === 'open') report?.draw(...step); };
    report.load(trees());
    captions();
    schedule();
    if (!$('#report').hidden) figures();
  } catch {
    if (stop.signal.aborted) return;
    access.check(false);
    tell('The report is unavailable.\u00a0 Try again shortly.','Try Again',() => { fetchReport(); });
  } finally {
    if (reading === stop && !report) reading = undefined;
  }
}
// A line in the panel of the report in place of the report, if the panel is open.
function tell(words, label, act) {
  if ($('#report').hidden) return;
  const inside = $('#report').contains(document.activeElement), line = document.createElement('p');
  clearForm();
  line.setAttribute('role','status');
  line.textContent = words;
  $('#report > div').replaceChildren(line);
  if (label) {
    const button = document.createElement('button');
    button.className = 'plain';
    button.textContent = label;
    button.onclick = act;
    $('#report > div').append(button);
  }
  if (inside) readOut(line);
}
// What had the focus is gone.  What took its place gets it and is read out.
function readOut(part) {
  part.tabIndex = -1;
  part.focus({ preventScroll: true });
}
function figures() {
  const inside = $('#report').contains(document.activeElement);
  clearForm();
  report.panel($('#report > div'),tract()?.ring,{
    layers() {
      dismiss();
      if ($('#layers').hidden) $('#stack').onclick();
      $('.more').scrollIntoView({ block: 'start' });
      $('.more [role=switch]')?.focus({ preventScroll: true });
    },
    lock,
  });
  if (inside) readOut($('#report > div h2'));
}
function askPin() {
  $('#report > div').replaceChildren();
  $('#ask').hidden = false;
  $('#report').classList.add('asking');
  $('#pin').focus({ preventScroll: true });
}
function openPanel(from) {
  dismiss();
  reveal($('#report'),from);
  $('#reports').setAttribute('aria-expanded','true');
}
async function showReport(from) {
  openPanel(from);
  // Asking again at once is quicker than the next try.
  if (access.state === 'covered') access.check(true);
  if (report) return figures();
  if (access.state !== 'locked') return reading ? tell('Opening the report…') : fetchReport();
  // The form is there at once.  A browser that still has access doesn't need it.
  askPin();
  await access.open();
}
let locks = 0;
async function lock() {
  const mine = ++locks, done = access.lock();
  dismiss();
  $('#reports').focus({ preventScroll: true });
  // Only the newest lock has a say.
  if (await done || mine !== locks || access.state !== 'locked') return;
  const words = 'The report is closed here, but the host didn\u2019t confirm the lock.\u00a0 This browser may still have access.';
  // Somebody may be typing the PIN by now.
  if (!$('#ask').hidden) {
    $('#answer').textContent = words;
    return;
  }
  openPanel($('#reports'));
  tell(words,'Lock Again',lock);
}
function connect({ reportAccess }) {
  access = reportAccess(follow);
  unlocked('locked');
  $('#reports').onclick = () => { if ($('#report').hidden) showReport($('#reports')); else dismiss(); };
  $('#more').onclick = () => { if (narrow()) closeLayers(); showReport($('#stack')); };
  $('#later').onclick = dismiss;
  // The fourth digit is enough.
  $('#pin').oninput = () => { $('#answer').textContent = ''; if (!$('#ask').hidden && /^[0-9]{4}$/.test($('#pin').value)) $('#ask').requestSubmit(); };
  $('#ask').onsubmit = async event => {
    event.preventDefault();
    if ($('#ask').hidden || $('#unlock').disabled || !/^[0-9]{4}$/.test($('#pin').value)) return;
    const pin = $('#pin').value;
    $('#pin').value = '';
    $('#unlock').disabled = true;
    $('#unlock').textContent = 'Checking…';
    const result = await access.unlock(pin);
    $('#unlock').disabled = false;
    $('#unlock').textContent = 'Unlock';
    if (result === 'open' || $('#ask').hidden) {
      $('#pin').value = '';
      return;
    }
    // Somebody has seen the slip and typed another one meanwhile.
    if (result === 'wrong' && /^[0-9]{4}$/.test($('#pin').value)) {
      $('#ask').requestSubmit();
      return;
    }
    $('#answer').textContent = {
      wrong: 'That PIN didn\u2019t match.\u00a0 Try again.',
      wait: 'Too many tries.\u00a0 Wait a moment and try again.',
      stale: 'The report was closed in the meantime.\u00a0 Enter the PIN again.',
      refused: 'This browser didn\u2019t keep the access.\u00a0 Allow cookies for this site and try again.',
      unknown: 'Check your connection and try again.',
    }[result] ?? 'The report is unavailable.\u00a0 Try again shortly.';
    // Nobody is called back from another part of the map.
    if (document.activeElement === document.body || $('#report').contains(document.activeElement)) $('#pin').focus({ preventScroll: true });
  };
}
// The map doesn't wait for this.  Without it the button leads to the full report.
if (inline) import('/map/access.mjs').then(connect).catch(() => {
  access = null;
  for (const name of ['aria-expanded','aria-controls']) $('#reports').removeAttribute(name);
  $('#lock').hidden = false;
  $('#reports').onclick = $('#more').onclick = () => { location.assign(reportPath); };
}).then(() => { if (!main.hidden) offer(); });

$('#open').onclick = async () => {
  dismiss();
  if (isPublic) {
    location.assign(reportPath);
    return;
  }
  const ticket = epoch;
  try { await selection.openReport(); }
  catch {
    if (ticket === epoch) {
      conceal();
      status.textContent = 'Report unavailable.  Check access and reopen the link.';
    }
  }
};
$('#info').onclick = () => {
  const open = $('#key').hidden;
  // After a lock that the host hasn't confirmed somebody may want to try again.
  if (open && access) $('#lock').hidden = access.state === 'locked' && !(access.doubtful && offered());
  dismiss();
  if (open) reveal($('#key'),$('#info'));
  $('#info').setAttribute('aria-expanded',String(open));
};
$('#stack').onclick = () => {
  if (!$('#layers').hidden) return closeLayers();
  if (narrow()) dismiss();
  // The switches say what is on the map, so nothing stays hidden behind them.
  if (list.photoOnly) list.photoOnly = false;
  $('#layers').hidden = false;
  $('#stack').setAttribute('aria-expanded','true');
  $('#layers').focus({ preventScroll: true });
  if (autoFit) resize();
};
$('.shut').onclick = closeLayers;
$('#shown').onclick = () => { list.shown = !list.shown; };
document.addEventListener('keydown',e => { if (e.key === 'Escape') { dismiss(); closeLayers(); } });
for (const button of document.querySelectorAll('.close')) button.onclick = dismiss;
$('#all').onclick = showAll;
$('#fit').onclick = home;
// While the compass is on, nothing turns the map.  Switched on again it brings north back up.
let locked, spin;
function lockNorth(on) {
  locked = on;
  spin = undefined;
  $('#north').setAttribute('aria-pressed',String(on));
  $('#north').title = on ? 'North stays up.\u00a0 Press to let the map turn.' : 'Twist with two fingers, or drag with the right mouse button, to turn the map.';
  if (on && view?.angle) move(center(),center(),1,-view.angle);
}
lockNorth(true);
$('#north').onclick = () => lockNorth(!locked);
function center() { return [canvas.clientWidth/2, canvas.clientHeight/2]; }
function move(from, to, factor = 1, turn = 0) {
  if (!view || printing) return;
  autoFit = false;
  // A fitted view may start below the limit, and turning may raise it.
  const limit = model.covered ? least(view.angle+turn) : Math.min(minimum,view.scale);
  // A view that came from a screen with larger pixels stays as close as it is.
  const most = Math.max(closest(),view.scale);
  view = kept(moveView(view,from,to,limit,{factor,turn,most}),viewport());
  schedule();
}
function zoom(factor, point = center()) { move(point,point,factor); }
$('#plus').onclick = () => zoom(1.6);
$('#minus').onclick = () => zoom(1/1.6);
canvas.onwheel = e => {
  e.preventDefault();
  zoom(Math.exp(Math.min(1,Math.max(-1,-e.deltaY*.002))),[e.offsetX,e.offsetY]);
};
canvas.onkeydown = e => {
  // Leave the browser its own shortcuts, such as Alt and Left to go back.
  if (e.altKey || e.ctrlKey || e.metaKey) return;
  // Small enough that a step can bring every feature into the reach of Enter.
  const delta = {ArrowUp: [0,30], ArrowDown: [0,-30], ArrowLeft: [30,0], ArrowRight: [-30,0]}[e.key];
  if (delta) move([0,0],delta);
  else if (['+','='].includes(e.key)) zoom(1.6);
  else if (e.key === '-') zoom(1/1.6);
  else if (e.key === 'Home') home();
  else if (e.key === 'Enter') inspect(center());
  else return;
  e.preventDefault();
};
function gesture() {
  const [a,b] = pointers.values();
  if (!b) return { point:a, length:1, angle:0 };
  return {
    point:[(a[0]+b[0])/2,(a[1]+b[1])/2],
    length:Math.max(1,Math.hypot(b[0]-a[0],b[1]-a[1])),
    angle:Math.atan2(b[1]-a[1],b[0]-a[0]),
  };
}
canvas.onpointerdown = e => {
  // A mouse has no second finger.
  if (e.button === 2 && !locked && view && !pointers.size) {
    canvas.setPointerCapture(e.pointerId);
    spin = { id: e.pointerId, x: e.offsetX };
    return;
  }
  if (e.button !== 0 || !view || pointers.size >= 2) return;
  canvas.setPointerCapture(e.pointerId);
  const point = [e.offsetX,e.offsetY];
  pointers.set(e.pointerId,point);
  tap = pointers.size === 1 ? point : undefined;
};
canvas.onpointermove = e => {
  if (spin?.id === e.pointerId) {
    const turn = (e.offsetX-spin.x)*.006;
    spin.x = e.offsetX;
    return move(center(),center(),1,turn);
  }
  if (!pointers.has(e.pointerId)) return;
  const before = gesture();
  pointers.set(e.pointerId,[e.offsetX,e.offsetY]);
  const after = gesture();
  if (tap && Math.hypot(tap[0]-e.offsetX,tap[1]-e.offsetY) > 5) tap = undefined;
  move(before.point,after.point,after.length/before.length,locked ? 0 : after.angle-before.angle);
};
// Another finger that lifts leaves the turning alone.
function still(e) { if (spin?.id === e.pointerId) spin = undefined; }
canvas.onpointercancel = canvas.onlostpointercapture = e => {
  still(e);
  if (pointers.delete(e.pointerId)) tap = undefined;
};
canvas.onpointerup = e => { still(e); pointers.delete(e.pointerId); };
canvas.oncontextmenu = e => { if (!locked) e.preventDefault(); };
// After a tap a browser still sends the mouse events, and the click comes last.
// A panel shown before them would lose the focus or take the click itself.
canvas.onclick = () => {
  const point = tap;
  tap = undefined;
  if (point) inspect(point);
};
function inspect(point) {
  if (view && extras?.add(toGround(view,point))) return;
  // The last move may still wait for its frame.
  if (frame) redraw();
  if (!hit) return;
  const found = access?.state === 'open' && report ? report.hit(point) : [];
  const notes = [...found,...hit(point)];
  // On a protected map an empty spot must not close or stop a report.  None is
  // open or loading beside the map key.
  if (!notes.length && !isPublic && $('#key').hidden) {
    $('#detail').hidden = true;
    return;
  }
  dismiss();
  for (const note of notes) {
    const p = document.createElement('p');
    p.textContent = note;
    $('#detail div').append(p);
  }
  // A lock closes what tells of a tree.
  $('#detail').classList.toggle('trees',found.length > 0);
  if (notes.length) reveal($('#detail'),canvas);
}
new ResizeObserver(resize).observe(canvas);
// Page layout can change after beforeprint.  Fit the selected property into
// the bitmap once, then let print CSS scale it uniformly without moving view.
window.addEventListener('beforeprint', () => {
  if (main.hidden || !view || printing) return;
  const size = viewport();
  if (!size.width || !size.height) return;
  printing = true;
  const sheet = fitted(size);
  paint(model.covered ? kept(sheet,size) : sheet, layers(), size.width, size.height, tract());
});
function restoreScreen() {
  if (!printing) return;
  printing = false;
  captions();
  resize();
}
window.addEventListener('afterprint', restoreScreen);
// Some print dialogs leave print media without dispatching afterprint.
window.matchMedia('print').addEventListener('change', event => {
  if (!event.matches) restoreScreen();
});
window.addEventListener('popstate',enter);
if (inline) {
  $('#lock a').addEventListener('click',event => {
    if (!access || event.ctrlKey || event.metaKey || event.shiftKey) return;
    event.preventDefault();
    lock();
  });
} else if (isPublic) $('#lock').hidden = false;
if (isPublic) {
  // Tell open report tabs what guard.js listens for.  They cover themselves at
  // once, before the host has answered.  When it has, locked.html tells them again.
  const name = 'map-locked';
  let channel;
  try { channel = new BroadcastChannel(name); } catch { /* unsupported */ }
  const tell = () => {
    const note = 'map-lock-' + Date.now() + '-' + Math.random();
    let words = name;
    try { localStorage.setItem(note,'1'); words += ' ' + note; } catch { /* blocked */ }
    try { localStorage.setItem(name,words + ' ' + Date.now() + ' ' + Math.random()); } catch { /* blocked */ }
    channel?.postMessage(words);
  };
  for (const type of ['click','auxclick']) $('#lock a').addEventListener(type,event => {
    // The lock above has told them already.
    if (event.button === 2 || event.defaultPrevented) return;
    if (access) access.aside(); else tell();
  });
  // The browser kept the map, maybe with a picture missing.
  window.addEventListener('pageshow',event => { if (event.persisted && !main.hidden) again(); });
  window.addEventListener('online',back);
  document.addEventListener('visibilitychange',() => { if (!document.hidden) back(); });
} else {
  window.addEventListener('pagehide',() => conceal());
  window.addEventListener('pageshow',event => { if (event.persisted) enter(); });
}
// The host may be sending an old saved link on to the report.
if (forwarding === undefined) enter();
