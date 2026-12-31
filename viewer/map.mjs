import { fitView, moveView, mapSelection, resolveView, parseResponse } from './shared-map.mjs';
import { renderer } from './render.mjs';

const $ = selector => document.querySelector(selector);
const canvas = $('canvas'), main = $('main'), status = $('#status');
const viewport = () => ({ width: canvas.clientWidth, height: canvas.clientHeight });
const inputs = [...document.querySelectorAll('#layers input')];
const pointers = new Map();
let model, selection, paint, outlines, view, hit, loaded;
let epoch = 0, pending, frame, minimum, tap;
let viewSize, autoFit = true, printing = false;
const legacy = document.documentElement.dataset.legacyRoot;
const options = { cache: 'no-store', credentials: 'same-origin', redirect: 'error' };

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

function dismiss() {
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
  dismiss();
  main.hidden = true;
  status.hidden = false;
  status.textContent = 'Checking access…';
  hit = view = viewSize = undefined;
  printing = false;
  canvas.width = canvas.height = 0;
  document.title = 'Property Map · TreeTracts';
}

function layers() {
  return Object.fromEntries(inputs.map(input => [input.id, input.checked]));
}
function redraw() {
  if (!view || main.hidden || printing) return;
  const { width, height } = viewport();
  if (!width || !height) return;
  hit = paint(view, layers(), width, height);
  $('#north span').style.transform = 'rotate(' + view.angle + 'rad)';
  const base = 10 ** Math.floor(Math.log10(85 / view.scale));
  const meters = [5,2,1].map(n => n*base).find(n => n*view.scale <= 85) ?? base;
  $('#scale').style.width = meters*view.scale + 'px';
  $('#scale').textContent = meters >= 1000 ? meters/1000 + ' km' : meters + ' m';
}
function schedule() {
  cancelAnimationFrame(frame);
  frame = requestAnimationFrame(redraw);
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
  minimum = fitView(outlines,null,available).scale;
  if (autoFit || !view || !viewSize) {
    view = fitView(outlines,selection.target,available);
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
  const name = model.properties[target]?.title ?? 'Show All';
  for (const button of document.querySelectorAll('nav button')) {
    button.setAttribute('aria-pressed',String(button.dataset.id === (target ?? '')));
  }
  $('#open').hidden = target !== model.reportOwner;
  $('#selection').textContent = name;
  document.title = name + ' · TreeTracts';
  status.hidden = true;
  main.hidden = false;
  fit();
}
function choose(slug) {
  if (main.hidden) return;
  const url = new URL(location.href);
  if (slug === null) url.searchParams.set('view','all');
  else {
    url.pathname = '/' + slug;
    url.searchParams.delete('view');
  }
  history.pushState(null,'',url);
  dismiss();
  selection.select(slug);
  show();
}
function captions() {
  const active = layers(), values = [];
  if (active.photo) values.push(model.aerialLabel);
  if (active.relief) values.push(model.terrainLabel);
  if (active.contour) values.push(model.contourLabel ?? 'Contours (ft)');
  if (active.flow) values.push(model.flowLabel ?? 'Estimated flow');
  if (active.lows) values.push(model.lowsLabel ?? 'Modeled low spots');
  if (active.water) values.push(model.waterLabel);
  $('#caption').textContent = values.join(' · ') || 'Property outlines';
}

async function prepare() {
  const data = await read('map.json');
  const draw = await renderer(canvas,data);
  const shapes = new Map(Object.entries(data.properties).map(([id,item]) => [id,item.rings]));
  const state = mapSelection(shapes,data.reportOwner,{
    load: signal => read('report',signal),
    display(result) {
      $('#report div').textContent = result.text;
      $('#report').hidden = false;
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
  model = data; paint = draw; selection = state; outlines = shapes;
  captions();
}

// A kept page already has a decoded map.  Hide it synchronously on exit and
// require a fresh, explicit grant before exposing any of it on restoration.
async function enter() {
  conceal();
  const ticket = epoch;
  pending = new AbortController();
  try {
    const access = await fetch('/map/access',{ ...options, signal: pending.signal });
    if (ticket !== epoch) return;
    if (access.status !== 204) throw new Error('Locked');
    // Share an in-flight load, but never cache a failed map across a return.
    await (loaded ??= prepare().catch(error => {
      loaded = undefined;
      throw error;
    }));
    if (ticket !== epoch) return;
    const slug = resolveView(location.pathname,outlines,legacy);
    selection.select(new URL(location.href).searchParams.get('view') === 'all' ? null : slug);
    show();
  } catch {
    if (ticket !== epoch) return;
    conceal();
    status.textContent = 'Map unavailable.  Check access and reopen the link.';
  }
}

$('#open').onclick = async () => {
  dismiss();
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
  $('#key').hidden = !open;
  $('#info').setAttribute('aria-expanded',String(open));
};
for (const button of document.querySelectorAll('.close')) button.onclick = dismiss;
for (const input of inputs) input.onchange = () => { dismiss(); captions(); resize(); };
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
  const delta = {ArrowUp: [0,64], ArrowDown: [0,-64], ArrowLeft: [64,0], ArrowRight: [-64,0]}[e.key];
  if (delta) move([0,0],delta);
  else if (['+','='].includes(e.key)) zoom(1.6);
  else if (e.key === '-') zoom(1/1.6);
  else if (e.key === 'Home') fit();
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
canvas.onpointerup = e => {
  if (!pointers.delete(e.pointerId) || !tap || !hit) return;
  const notes = hit(tap);
  tap = undefined;
  dismiss();
  for (const note of notes) {
    const p = document.createElement('p');
    p.textContent = note;
    $('#detail div').append(p);
  }
  $('#detail').hidden = !notes.length;
};
new ResizeObserver(resize).observe(canvas);
// Page layout can change after beforeprint.  Fit the selected property into
// the bitmap once, then let print CSS scale it uniformly without moving view.
window.addEventListener('beforeprint', () => {
  if (main.hidden || !view || printing) return;
  const size = viewport();
  if (!size.width || !size.height) return;
  printing = true;
  paint(fitView(outlines,selection.target,size), layers(), size.width, size.height);
});
function restoreScreen() {
  if (!printing) return;
  printing = false;
  resize();
}
window.addEventListener('afterprint', restoreScreen);
// Some print dialogs leave print media without dispatching afterprint.
window.matchMedia('print').addEventListener('change', event => {
  if (!event.matches) restoreScreen();
});
window.addEventListener('popstate',enter);
window.addEventListener('pagehide',conceal);
window.addEventListener('pageshow',event => { if (event.persisted) enter(); });
enter();
