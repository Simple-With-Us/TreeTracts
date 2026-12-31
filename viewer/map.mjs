import {
  fitView, moveView, mapSelection, resolveEntrance, resolveView, parseResponse,
} from './shared-map.mjs';
import { renderer } from './render.mjs';

const $ = selector => document.querySelector(selector);
const canvas = $('canvas'), main = $('main'), status = $('#status');
const viewport = () => ({ width: canvas.clientWidth, height: canvas.clientHeight });
const inputs = [...document.querySelectorAll('#layers input')];
const pointers = new Map();
let model, selection, paint, outlines, extent, home, place, view, hit, loaded;
let epoch = 0, pending, frame, minimum, tap, opener;
let viewSize, autoFit = true, printing = false;
const { forwarding, legacyRoot: legacy, publicMap, reportPath } = document.documentElement.dataset;
// Without this mark the page asks for access before it loads or shows anything.
const isPublic = publicMap === '' || publicMap === 'true';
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
  $('#report div').replaceChildren();
}

// Move the focus into a panel, so that it is read out, and back when it closes.
function reveal(panel, from) {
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
}

function conceal() {
  ++epoch;
  pending?.abort();
  pointers.clear(); tap = undefined;
  selection?.select(null);
  place = null;
  dismiss();
  main.hidden = true;
  status.hidden = false;
  status.textContent = waiting;
  hit = view = viewSize = undefined;
  printing = false;
  canvas.width = canvas.height = 0;
  document.title = 'Property Map · TreeTracts';
}

function layers() {
  return Object.fromEntries(inputs.map(input => [input.id, input.checked]));
}
function redraw() {
  // This takes the place of a frame that still waits.
  cancelAnimationFrame(frame);
  frame = undefined;
  if (!view || main.hidden || printing) return;
  const { width, height } = viewport();
  if (!width || !height) return;
  hit = paint(view, layers(), width, height, tract());
  $('#north span').style.transform = 'rotate(' + view.angle + 'rad)';
  // Up to a quarter mile in feet, beyond it in miles.
  const [unit, meters] = 85/view.scale < 402 ? ['ft',.3048] : ['mi',1609.344];
  const most = 85 / (view.scale*meters), base = 10 ** Math.floor(Math.log10(most));
  const length = [5,2,1].map(n => n*base).find(n => n <= most) ?? base;
  $('#scale').style.width = length*meters*view.scale + 'px';
  $('#scale').textContent = Number(length.toPrecision(1)).toLocaleString('en-US') + ' ' + unit;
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
// Keep a moved map anchored under the center, even when only a caption wraps.
// The initial selection and an explicit Fit still use the full available area.
function resize() {
  if (main.hidden || printing) return;
  const size = viewport();
  if (!size.width || !size.height) return;
  // Keep the entire canvas for painting.  Fit ends at the left of the tools.
  const tools = $('#tools');
  const available = { ...size, width: tools.offsetParent ? Math.max(1, tools.offsetLeft) : size.width };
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
  viewSize = size;
  redraw();
}
function fit() {
  // A transient panel can cover essentially the whole map on a phone.
  dismiss();
  autoFit = true;
  resize();
}
function show() {
  const target = selection.target;
  const name = place?.title ?? model.properties[target]?.title ?? 'Show All';
  for (const button of document.querySelectorAll('nav button')) {
    // The property of the link is also all that Show All shows.
    button.setAttribute('aria-pressed',String(!tract() && (button.dataset.id || home) === target));
  }
  $('#open').hidden = target !== model.reportOwner;
  $('#selection').textContent = name;
  document.title = name + ' · TreeTracts';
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
function choose(id) {
  if (main.hidden) return;
  // Show All stays with the property of the link that opened the map.
  const slug = id ?? home;
  if (isPublic) {
    // A fresh address leaves out what belonged to an older link.
    const next = slug === null ? null : entrance(model,slug);
    history.pushState({ home },'','/' + (next?.path ?? ''));
    go(next);
    return;
  }
  const url = new URL(location.href);
  if (slug === null) url.searchParams.set('view','all');
  else {
    url.pathname = '/' + slug;
    url.searchParams.delete('view');
  }
  history.pushState({ home },'',url);
  go(slug === null ? null : { property: slug });
}
function captions() {
  // A printout keeps the caption of the map it shows.
  if (printing) return;
  const active = layers(), values = [];
  if (active.photo) values.push(model.aerialLabel);
  if (active.relief) values.push(model.terrainLabel);
  if (active.contour) values.push(model.contourLabel ?? 'Contours (ft)');
  if (active.flow) values.push(model.flowLabel ?? 'Estimated flow');
  if (active.lows) values.push(model.lowsLabel ?? 'Modeled low spots');
  if (active.water) values.push(model.waterLabel);
  if (active.parcels && model.parcels) values.push(model.parcels.caption);
  const pictures = paint.status(active);
  if (pictures) values.unshift(pictures === 'missing' ? 'A picture is missing, reload to try again' : 'Loading pictures…');
  $('#caption').textContent = values.join(' · ') || 'Property outlines';
}

async function prepare() {
  const data = await read('map.json');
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
      $('#report div').textContent = result.text;
      reveal($('#report'),$('#open'));
    },
    clear: clearReport,
  });
  const controls = [];
  for (const [id,item] of [...Object.entries(data.properties),['',{title:'Show All'}]]) {
    const button = document.createElement('button');
    button.dataset.id = id;
    button.textContent = item.title;
    if (item.color) button.style.setProperty('--swatch',item.color);
    button.onclick = () => choose(id || null);
    controls.push(button);
  }
  $('nav').replaceChildren(...controls);
  $('#credits').textContent = data.credits;
  $('#sources').textContent = data.sources;
  extent = shapes;
  if (data.parcels) {
    const { label, source, area, rings } = data.parcels;
    $('#parcel-layer span').textContent = $('#parcel-note b').textContent = label;
    $('#parcel-note span').textContent = source;
    $('#parcel-layer').hidden = $('#parcel-note').hidden = false;
    // Zooming out reaches the last neighbor.  No property has an empty name.
    extent = new Map([...shapes,['',area ? [area] : rings]]);
  }
  model = data; paint = draw; selection = state; outlines = shapes;
}
// Only the pictures of the layers that are on.  The map is in use meanwhile.
function load() {
  paint.load(layers());
  captions();
}

function arrive() {
  let next;
  if (isPublic) next = resolveEntrance(location.pathname,model.entrances);
  else {
    const slug = resolveView(location.pathname,outlines,legacy);
    next = new URL(location.href).searchParams.get('view') === 'all' ? null : { property: slug };
  }
  // A reload, Back and Forward keep the property of the first link.
  const kept = history.state?.home;
  home = kept === null || outlines.has(kept) ? kept : next?.property ?? null;
  go(next);
}
// A kept protected page already has a decoded map.  Hide it synchronously on
// exit and require a fresh, explicit grant before exposing any of it on
// restoration.  A public map has nothing to hide and keeps its view.
async function enter() {
  conceal();
  const ticket = epoch;
  pending = new AbortController();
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
    load();
    arrive();
  } catch {
    if (ticket !== epoch) return;
    conceal();
    status.textContent = isPublic ? 'Map unavailable.  Check the link and reload the page.' :
      'Map unavailable.  Check access and reopen the link.';
  }
}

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
  dismiss();
  if (open) reveal($('#key'),$('#info'));
  $('#info').setAttribute('aria-expanded',String(open));
};
document.addEventListener('keydown',e => { if (e.key === 'Escape') dismiss(); });
for (const button of document.querySelectorAll('.close')) button.onclick = dismiss;
for (const input of inputs) input.onchange = () => { dismiss(); load(); resize(); };
$('#fit').onclick = () => fit();
$('#north').onclick = () => {
  if (view && view.angle) move(center(),center(),1,-view.angle);
};
function center() { return [canvas.clientWidth/2, canvas.clientHeight/2]; }
function move(from, to, factor = 1, turn = 0) {
  if (!view || printing) return;
  autoFit = false;
  view = moveView(view,from,to,Math.min(minimum,view.scale),{factor,turn});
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
  else if (e.key === 'Home') fit();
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
  if (e.button !== 0 || !view || pointers.size >= 2) return;
  canvas.setPointerCapture(e.pointerId);
  const point = [e.offsetX,e.offsetY];
  pointers.set(e.pointerId,point);
  tap = pointers.size === 1 ? point : undefined;
};
canvas.onpointermove = e => {
  if (!pointers.has(e.pointerId)) return;
  const before = gesture();
  pointers.set(e.pointerId,[e.offsetX,e.offsetY]);
  const after = gesture();
  if (tap && Math.hypot(tap[0]-e.offsetX,tap[1]-e.offsetY) > 5) tap = undefined;
  move(before.point,after.point,after.length/before.length,after.angle-before.angle);
};
canvas.onpointercancel = canvas.onlostpointercapture = e => {
  if (pointers.delete(e.pointerId)) tap = undefined;
};
canvas.onpointerup = e => { pointers.delete(e.pointerId); };
// After a tap a browser still sends the mouse events, and the click comes last.
// A panel shown before them would lose the focus or take the click itself.
canvas.onclick = () => {
  const point = tap;
  tap = undefined;
  if (point) inspect(point);
};
function inspect(point) {
  // The last move may still wait for its frame.
  if (frame) redraw();
  if (!hit) return;
  const notes = hit(point);
  // On a protected map an empty spot must not close or stop a report.  None is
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
  paint(fitted(size), layers(), size.width, size.height, tract());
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
if (isPublic) {
  $('#lock').hidden = false;
  // Tell open report tabs what guard.js listens for.  They cover themselves at
  // once, before the host has answered.  When it has, locked.html tells them again.
  const name = 'map-locked';
  let channel;
  try { channel = new BroadcastChannel(name); } catch { /* unsupported */ }
  const tell = () => {
    try { localStorage.setItem(name,Date.now() + ' ' + Math.random()); } catch { /* blocked */ }
    channel?.postMessage(name);
  };
  for (const type of ['click','auxclick']) $('#lock a').addEventListener(type,event => {
    if (event.button !== 2) tell();
  });
  // The browser kept the map, maybe with a picture missing.
  window.addEventListener('pageshow',event => { if (event.persisted && !main.hidden) load(); });
} else {
  window.addEventListener('pagehide',conceal);
  window.addEventListener('pageshow',event => { if (event.persisted) enter(); });
}
// The host may be sending an old saved link on to the report.
if (forwarding === undefined) enter();
