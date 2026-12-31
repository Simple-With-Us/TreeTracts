// Run with Node and an existing Playwright Chromium installation.
// Playwright keeps every page it launches visible and focused.  These checks need real
// background tabs and side-by-side windows, so they attach to a plain Chromium instead.
// It can reach only the small server that each check starts on this machine.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { mkdtempSync, readFileSync } = require('node:fs');
const { rm } = require('node:fs/promises');
const { createServer } = require('node:http');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const test = require('node:test');

const viewer = name => readFileSync(join(__dirname,'..','viewer',name),'utf8');
const link = '<p><a id="lockMaps" href="/lock">Lock Maps</a></p>';
const pages = {
  report: `<!doctype html><html><head><script src="/map/guard.js"></script>
    <script>signal = document.documentElement.dataset.mapGuard; born = Math.random()</script>
    <style>dialog, h1 { transition: opacity 9s } h1 { opacity: 1 }</style></head>
    <body style="height:3000px"><h1>Example Report</h1><canvas width="300" height="200"></canvas>
    <p>Example figures</p><input aria-label="Search">${link}
    <dialog><p>Example details</p></dialog>
    <script>seen = getComputedStyle(document.querySelector('h1')).visibility;
      if (location.search === '?focus') document.querySelector('input').focus();</script></body></html>`,
  // A host that keeps its page covered until the guard is ready.
  sealed: `<!doctype html><html><head><script src="/map/guard.js"></script>
    <style>html:not([data-map-guard=ready]) body { opacity: 0 !important; pointer-events: none }</style></head>
    <body><h1>Example Report</h1></body></html>`,
  // The shared map with what a host adds when it protects the map too.
  map: viewer('index.html').replace('<head>','$&<script src="/map/guard.js"></script>')
    .replace('<h2>Reading The Map</h2>', link + '$&'),
  // The same page as anyone gets it.  It only links to the report.
  open: viewer('index.html').replace('<html ','<html data-public-map data-report-path="/report" ')
    .replace('/_tt/logout','/lock'),
  entry: '<!doctype html><title>Entry</title><label>PIN <input id="pin"></label>',
  blank: '<!doctype html><style>html { background: #f4f6ed }</style>',
  locked: viewer('locked.html').replaceAll("'/'","'/report'"),
  // It arrives in two parts.
  slow: ['<!doctype html><html><head><script src="/map/guard.js"></script></head><body><input aria-label="Search">',
    '<p>Example figures</p></body></html>'],
};
const modules = Object.fromEntries(['map.css','map.mjs','shared-map.mjs','render.mjs','ponds.mjs','layers.mjs','names.mjs','tiles.mjs','tools.mjs','guard.js']
  .map(name => ['/map/' + name,viewer(name)]));
const mime = { html: 'text/html', css: 'text/css', mjs: 'text/javascript', js: 'text/javascript' };
const map = {
  properties: { meadow: { title: 'Meadow', color: '#eebb35', rings: [[[0,0],[90,0],[90,120],[0,120]]] } },
  entrances: [{ path: 'Orchard', property: 'meadow' }],
  reportOwner: 'meadow', rasters: [], features: [], ponds: [], sources: 'Fictional map', credits: 'Example',
  aerialLabel: 'Aerial', terrainLabel: 'Terrain', flowLabel: 'Flow', waterLabel: 'Water',
};

// `locked` is the host's state.  `access` answers one question, or cuts it off
// with 0.  `lock` ends when the lock reaches the host, `page` when its page is sent.
async function start(t, init) {
  const host = { locked: false, guard: true, rest: async () => {}, asked: 0, errors: [], lock: async () => {}, page: async () => {},
    access: async () => host.locked ? 401 : 204 };
  const server = createServer(async (request, response) => {
    const { pathname } = new URL(request.url,'http://localhost');
    const send = (status, type, body) => response.writeHead(status,
      { 'content-type': type, 'cache-control': 'no-store', connection: 'close' }).end(body);
    if (pathname === '/map/access') {
      host.asked++;
      const status = await host.access();
      return status ? send(status,'text/plain') : request.socket.destroy();
    }
    if (pathname === '/lock') {
      await host.lock();
      host.locked = true;
      return response.writeHead(302,{ location: '/locked', connection: 'close' }).end();
    }
    if (pathname === '/locked') {
      await host.page();
      return send(200,mime.html,pages.locked);
    }
    if (pathname === '/Orchard') return send(200,mime.html,pages.open);
    if (modules[pathname] && pathname !== '/map/guard.js') return send(200,mime[pathname.split('.').pop()],modules[pathname]);
    if (pathname === '/map/map.json') return send(200,'application/json',JSON.stringify(map));
    if (host.locked) return pathname.startsWith('/map/') ? send(401,'text/plain') : send(200,mime.html,pages.entry);
    if (pathname === '/map/guard.js') return host.guard ? send(200,mime.js,modules[pathname]) : send(503,'text/plain');
    if (pathname === '/slow') {
      response.writeHead(200,{ 'content-type': mime.html, connection: 'close' }).write(pages.slow[0]);
      await host.rest();
      return response.end(pages.slow[1]);
    }
    if (pathname === '/sealed' || pathname === '/report' || pathname === '/blank') return send(200,mime.html,pages[pathname.slice(1)]);
    if (pathname === '/meadow') return send(200,mime.html,pages.map);
    return send(404,'text/plain');
  });
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
  const base = `http://127.0.0.1:${server.address().port}`;

  const folder = mkdtempSync(join(tmpdir(),'guard-'));
  const child = spawn(chromium.executablePath(),['--headless=new','--no-sandbox','--remote-debugging-port=0',
    '--user-data-dir=' + folder,'--no-first-run','--no-default-browser-check','--no-proxy-server',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1','--disable-popup-blocking',
    '--disable-backgrounding-occluded-windows','about:blank'],{ stdio: ['ignore','ignore','pipe'] });
  const closed = new Promise(resolve => child.on('exit',resolve));
  t.after(async () => {
    // Killing it outright leaves helpers that still write to the profile.
    child.kill();
    const late = setTimeout(() => child.kill('SIGKILL'),5000);
    await closed;
    clearTimeout(late);
    server.close();
    server.closeAllConnections();
    await rm(folder,{ recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });
  const address = await new Promise((resolve, reject) => {
    let text = '';
    child.stderr.on('data',part => {
      const found = /DevTools listening on (ws:\S+)/.exec(text += part);
      if (found) resolve(found[1]);
    });
    child.on('exit',() => reject(new Error(text)));
  });
  const browser = await chromium.connectOverCDP(address,{ noDefaults: true });
  const context = browser.contexts()[0];
  context.setDefaultTimeout(5000);
  if (init) await context.addInitScript(init);
  async function tab(path, wait = true) {
    const page = await context.newPage();
    page.on('pageerror',error => host.errors.push(error.message));
    await page.goto(base + path);
    if (wait) await uncovered(page);
    return page;
  }
  async function beside(page, path) {
    const opened = context.waitForEvent('page');
    await page.evaluate(url => { open(url,'_blank','popup,width=500,height=400'); },path);
    const other = await opened;
    other.on('pageerror',error => host.errors.push(error.message));
    await uncovered(other);
    return other;
  }
  return { host, tab, beside, opened: () => context.waitForEvent('page') };
}

const state = page => page.evaluate(() => {
  // The body's opacity does not reach an open dialog, which is drawn above it.
  const clear = el => getComputedStyle(el).opacity === '0' ||
    !el.matches(':modal') && el !== document.documentElement && clear(el.parentElement);
  const all = [...document.querySelectorAll('body, body *')];
  return {
    front: document.visibilityState === 'visible',
    shown: all.filter(el => !clear(el)).length,
    backdrops: all.filter(el => el.matches(':modal') && getComputedStyle(el,'::backdrop').opacity !== '0').length,
    note: document.querySelector('html > [role=status]')?.textContent,
    // An open dialog takes the note out of hit testing.
    top: document.querySelector('dialog:modal') ? 'status' : document.elementFromPoint(9,9)?.getAttribute('role'),
  };
});
async function covered(page) {
  const { shown, backdrops, top } = await state(page);
  assert.deepEqual({ shown, backdrops },{ shown: 0, backdrops: 0 });
  assert.equal(top,'status');
}
// A background tab draws no frames, so ask it on a timer.
const when = (page, condition) => page.waitForFunction(condition,undefined,{ polling: 50 });
const front = page => when(page,() => document.visibilityState === 'visible');
const uncovered = page => when(page,() => document.documentElement?.dataset.mapGuard === 'ready' &&
  !('mapHidden' in document.documentElement.dataset));
const hidden = page => when(page,() => 'mapHidden' in document.documentElement.dataset);
const focus = page => page.evaluate(() => {
  dispatchEvent(new Event('focus'));
  return 'mapHidden' in document.documentElement.dataset;
});
const entry = page => page.locator('#pin').waitFor();
const path = page => page.evaluate(() => location.pathname + location.search + location.hash);
function gate() {
  let open;
  const wait = new Promise(resolve => { open = resolve; });
  return { wait, open };
}

test('a lock hides every open tab before its next answer and keeps each address', async t => {
  const { host, tab, beside } = await start(t);
  const back = await tab('/report?photo=2022#tract=3&layers=a,b');
  const first = await tab('/report');
  const next = await beside(first,'/meadow?view=all');
  await next.locator('main').waitFor();
  assert.equal(await first.evaluate(() => signal),'ready');
  // Both windows are visible and the background tab is not.
  assert.deepEqual([(await state(first)).front,(await state(next)).front,(await state(back)).front],[true,true,false]);
  assert.equal((await state(first)).shown > 5,true);
  assert.equal((await state(next)).shown > 5,true);
  await covered(back);

  const answer = gate();
  host.access = async () => { await answer.wait; return host.locked ? 401 : 204; };
  await first.locator('#lockMaps').click();
  await entry(first);
  await hidden(next);
  await covered(next);
  assert.equal(await path(next),'/meadow?view=all');
  await back.bringToFront();
  await front(back);
  await covered(back);
  answer.open();
  await entry(next);
  await entry(back);
  assert.equal(await path(next),'/meadow?view=all');
  assert.equal(await path(back),'/report?photo=2022#tract=3&layers=a,b');
  assert.deepEqual(host.errors,[]);
});

test('a returning tab resumes the same view only after a fresh answer', async t => {
  const { host, tab } = await start(t);
  const page = await tab('/report#tract=3');
  await page.locator('input').fill('oak');
  await page.locator('input').focus();
  await page.evaluate(() => scrollTo(0,700));
  const facts = () => page.evaluate(() => [born,scrollY,document.activeElement.value,
    document.querySelector('canvas').getBoundingClientRect().top,document.querySelector('dialog').open]);
  const before = await facts();
  const other = await tab('/report');
  await covered(page);
  const answer = gate();
  host.access = async () => { await answer.wait; return 204; };
  await page.bringToFront();
  await front(page);
  await covered(page);
  answer.open();
  await uncovered(page);
  assert.deepEqual(await facts(),before);
  // An open dialog sits above everything else in the page.
  await page.evaluate(() => document.querySelector('dialog').showModal());
  await other.bringToFront();
  await covered(page);
  const again = gate();
  host.access = async () => { await again.wait; return 204; };
  await page.bringToFront();
  await front(page);
  await covered(page);
  // Not one pixel of the page or its dialog may differ from an empty page.
  const clip = { x: 0, y: 0, width: 400, height: 400 };
  const picture = await page.screenshot({ clip });
  again.open();
  await uncovered(page);
  assert.equal(await page.getByText('Example details').isVisible(),true);
  assert(!picture.equals(await page.screenshot({ clip })));
  const blank = await tab('/blank',false);
  assert(picture.equals(await blank.screenshot({ clip })));
  assert.equal(await page.evaluate(() => born),before[0]);
  assert.deepEqual(host.errors,[]);
});

test('a late 204 cannot undo a lock', async t => {
  const { host, tab, beside } = await start(t);
  const first = await tab('/report');
  const next = await beside(first,'/report');
  // The first question leaves before the lock and its answer arrives after it.
  const early = gate(), late = gate();
  const answers = [[early,204],[late,401]];
  host.access = async () => {
    const [step, status] = answers.shift() ?? [late,401];
    await step.wait;
    return status;
  };
  await next.evaluate(() => { dispatchEvent(new PageTransitionEvent('pageshow',{ persisted: true })); });
  await hidden(next);
  await first.locator('#lockMaps').click();
  await entry(first);
  early.open();
  await next.waitForTimeout(400);
  await covered(next);
  late.open();
  await entry(next);
  assert.deepEqual(host.errors,[]);
});

test('a stalled lock stays a lock until somebody opens a fresh page', async t => {
  const { host, tab, beside } = await start(t);
  const first = await tab('/report');
  const next = await beside(first,'/report#tract=3');
  const slow = gate();
  host.lock = () => slow.wait;
  await first.locator('#lockMaps').click({ noWaitAfter: true });
  // The host still answers 204, however long the lock takes.
  await next.getByText(/were locked/).waitFor();
  await next.evaluate(() => { const now = Date.now; Date.now = () => now() + 3600000; });
  const asked = host.asked;
  await next.waitForTimeout(1500);
  assert(host.asked > asked);
  await covered(next);
  await next.reload();
  await uncovered(next);
  assert.equal(await path(next),'/report#tract=3');
  slow.open();
  await entry(first);
  await entry(next);
  assert.deepEqual(host.errors,[]);
});

test('a report opened while a lock stalls is told when the lock arrives', async t => {
  const { host, tab, beside } = await start(t);
  const first = await tab('/report');
  const next = await beside(first,'/report#tract=3');
  const slow = gate(), last = gate();
  host.lock = () => slow.wait;
  host.page = () => last.wait;
  await first.locator('#lockMaps').click({ noWaitAfter: true });
  await next.getByText(/were locked/).waitFor();
  await next.reload();
  await uncovered(next);
  // The first page hears that the access is gone before its next page is there.
  slow.open();
  await entry(first);
  await entry(next);
  last.open();
  assert.deepEqual(host.errors,[]);
});

test('the lock link opened in a new tab locks the page it came from too', async t => {
  const { host, tab, opened } = await start(t);
  const page = await tab('/report?photo=2022');
  const answer = gate();
  host.access = async () => { await answer.wait; return host.locked ? 401 : 204; };
  const next = opened();
  await page.locator('#lockMaps').click({ modifiers: ['ControlOrMeta'] });
  await entry(await next);
  assert(host.locked);
  // The browser decides which of the two tabs is in front.
  await covered(page);
  answer.open();
  await page.bringToFront();
  await entry(page);
  assert.equal(await path(page),'/report?photo=2022');
  assert.deepEqual(host.errors,[]);
});

for (const modifiers of [[],['ControlOrMeta']]) {
  test(`the public map ${modifiers.length ? 'locks from a new tab' : 'locks'} and hides an open report before the host answers`, async t => {
    const { host, tab, beside } = await start(t);
    const page = await tab('/Orchard',false);
    await page.locator('main').waitFor();
    const report = await beside(page,'/report#tract=3');
    assert.deepEqual([(await state(page)).front,(await state(report)).front],[true,true]);
    const asked = host.asked, slow = gate();
    host.lock = () => slow.wait;
    await page.getByRole('button',{ name: 'Map Key' }).click();
    await page.getByRole('link',{ name: 'Lock Report' }).click({ modifiers, noWaitAfter: true });
    await report.getByText(/were locked/).waitFor();
    await covered(report);
    // The public page itself never asked for access.
    assert.equal(asked,1);
    slow.open();
    await entry(report);
    assert.equal(await path(report),'/report#tract=3');
    // Whoever has no access still gets the map.
    const again = await tab('/Orchard',false);
    await again.locator('main').waitFor();
    // The lock belongs to its click.  Leaving the map later locks nobody out.
    host.locked = false;
    await report.reload();
    await uncovered(report);
    const questions = host.asked;
    await page.goto(again.url());
    await page.locator('main').waitFor();
    await new Promise(resolve => setTimeout(resolve,300));
    assert.equal(host.asked,questions);
    assert.equal(await report.evaluate(() => 'mapHidden' in document.documentElement.dataset),false);
    assert.deepEqual(host.errors,[]);
  });
}

test('a page is covered from the start until its first answer', async t => {
  const { host, tab } = await start(t);
  const answer = gate();
  host.access = async () => { await answer.wait; return host.locked ? 401 : 204; };
  const page = await tab('/report',false);
  await covered(page);
  // The page can still measure itself while it is covered.
  assert.deepEqual(await page.evaluate(() => [signal,seen]),['ready','visible']);
  // Another tab locked the maps between this document and its script.
  host.locked = true;
  answer.open();
  await entry(page);
  assert.deepEqual(host.errors,[]);
});

test('a page that waits for its guard shows nothing when the script never loads', async t => {
  const { host, tab } = await start(t);
  host.guard = false;
  const page = await tab('/sealed',false);
  await page.waitForLoadState();
  const { shown, note } = await state(page);
  assert.deepEqual([shown,note,host.asked],[0,undefined,0]);
  host.guard = true;
  await page.reload();
  await uncovered(page);
  assert((await state(page)).shown > 0);
  assert.deepEqual(host.errors,[]);
});

test('nothing on a covered page takes keys before the first yes', async t => {
  const { host, tab } = await start(t);
  let answer = gate();
  host.access = async () => { await answer.wait; return 204; };
  const page = await tab('/report?focus',false);
  const active = () => page.evaluate(() => document.activeElement.tagName);
  await covered(page);
  assert.equal(await active(),'BODY');
  await page.keyboard.press('Tab');
  await page.keyboard.type('oak');
  assert.equal(await page.evaluate(() => {
    document.querySelector('a').focus();
    return document.activeElement.tagName + document.querySelector('input').value;
  }),'BODY');
  answer.open();
  await uncovered(page);
  // What the page asked for while it was covered is not made up for.
  await page.keyboard.press('Tab');
  assert.equal(await active(),'INPUT');
  await page.keyboard.type('elm');
  assert.equal(await page.locator('input').inputValue(),'elm');

  // The same for a tab that opens in the background.
  const [back] = await Promise.all([page.waitForEvent('popup'),page.evaluate(() => { open('/report?focus'); })]);
  await uncovered(back);
  answer = gate();
  await back.reload();
  await page.bringToFront();
  await when(back,() => document.visibilityState === 'hidden');
  await covered(back);
  assert.equal(await back.evaluate(() => document.body.inert),true);
  assert.deepEqual(host.errors,[]);
});

test('a page takes no keys while its second half is still on the way', async t => {
  const { host, tab } = await start(t);
  const rest = gate(), answer = gate();
  host.rest = () => rest.wait;
  host.access = async () => { await answer.wait; return 204; };
  const page = await tab('/blank',false);
  await page.evaluate(() => { setTimeout(() => { location = '/slow'; }); });
  await when(page,() => location.pathname === '/slow' && document.querySelector('input'));
  assert.deepEqual(await page.evaluate(() => [document.readyState,document.body.inert]),['loading',true]);
  await page.keyboard.press('Tab');
  await page.keyboard.type('oak');
  assert.deepEqual(await page.evaluate(() => [document.activeElement.tagName,document.querySelector('input').value]),['BODY','']);
  await covered(page);
  answer.open();
  await uncovered(page);
  assert.equal(await page.evaluate(() => document.readyState),'loading');
  await page.locator('input').fill('elm');
  rest.open();
  await page.getByText('Example figures').waitFor();
  assert.equal(await page.locator('input').inputValue(),'elm');
  assert.deepEqual(host.errors,[]);
});

test('a lock by its address, without a click, hides a visible report too', async t => {
  const { host, tab, beside } = await start(t);
  const first = await tab('/report');
  const next = await beside(first,'/report#tract=3');
  const answer = gate();
  host.access = async () => { await answer.wait; return host.locked ? 401 : 204; };
  const typed = await tab('/lock',false);
  await entry(typed);
  await hidden(next);
  assert.equal((await state(next)).front,true);
  await covered(next);
  answer.open();
  await entry(next);
  assert.equal(await path(next),'/report#tract=3');
  assert.deepEqual(host.errors,[]);
});

test('the page after a lock tells nobody while the access lasts', async t => {
  const { host, tab, beside } = await start(t);
  const first = await tab('/report');
  const asked = host.asked;
  await first.evaluate(() => { window.born = 'before'; });
  const next = await beside(first,'/locked');
  await uncovered(next);
  assert.equal(await path(next),'/report');
  await first.waitForTimeout(300);
  await uncovered(first);
  assert.equal(await first.evaluate(() => window.born),'before');
  assert(host.asked >= asked+2);
  assert.deepEqual(host.errors,[]);
});

test('leaving the page after a lock early still lets a visible report ask', async t => {
  const { host, tab, beside } = await start(t);
  const first = await tab('/report');
  const next = await beside(first,'/report#tract=3');
  const answer = gate();
  host.access = async () => { await answer.wait; return host.locked ? 401 : 204; };
  const asked = host.asked;
  const typed = await tab('/lock',false);
  while (host.asked === asked) await typed.waitForTimeout(20);
  await uncovered(next);
  await typed.getByText('Return to the map').click();
  await entry(typed);
  await hidden(next);
  answer.open();
  await entry(next);
  assert.deepEqual(host.errors,[]);
});

test('the page after a lock goes on inside another page too, and tells nobody', async t => {
  const { host, tab, beside } = await start(t);
  const first = await tab('/report');
  const next = await beside(first,'/report');
  await first.evaluate(() => { window.born = 'before'; });
  await next.evaluate(() => {
    document.body.append(Object.assign(document.createElement('iframe'),{ src: '/locked', name: 'inside' }));
  });
  await when(next,() => frames.inside?.location.pathname === '/report');
  await first.waitForTimeout(300);
  await uncovered(first);
  assert.equal(await first.evaluate(() => window.born),'before');
  assert.deepEqual(host.errors,[]);
});

test('a page that finds the access gone tells the others', async t => {
  const { host, tab, beside } = await start(t);
  const first = await tab('/report');
  const next = await beside(first,'/report');
  host.locked = true;
  await first.evaluate(() => { dispatchEvent(new Event('focus')); });
  await entry(first);
  await entry(next);
  assert.deepEqual(host.errors,[]);
});

test('access that ends without a lock and comes back leaves the other tabs usable', async t => {
  const { host, tab, beside } = await start(t);
  const first = await tab('/report');
  const next = await beside(first,'/report#tract=3');
  const born = await next.evaluate(() => window.born);
  const back = await tab('/report?photo=2022');
  const kept = await back.evaluate(() => window.born);
  await first.bringToFront();
  await front(first);
  await uncovered(first);
  // Refused when the window gets the focus and when the page then checks.  After
  // that the host answers 204 again.
  const answers = [401,401];
  host.access = async () => answers.shift() ?? 204;
  await first.evaluate(() => { window.born = 'before'; dispatchEvent(new Event('focus')); });
  await when(first,() => window.born !== 'before');
  await uncovered(first);
  await uncovered(next);
  assert.equal(await next.evaluate(() => window.born),born);
  await back.bringToFront();
  await front(back);
  await uncovered(back);
  assert.equal(await back.evaluate(() => window.born),kept);
  assert.deepEqual(host.errors,[]);
});

test('reloading the page that was used to lock leaves a report opened since alone', async t => {
  const { host, tab, opened } = await start(t);
  const page = await tab('/report?photo=2022');
  const answer = gate();
  host.access = async () => { await answer.wait; return host.locked ? 401 : 204; };
  const next = opened();
  await page.locator('#lockMaps').click({ modifiers: ['ControlOrMeta'] });
  const other = await next;
  await entry(other);
  await other.bringToFront();
  await front(other);
  // Somebody enters the PIN there while the first page is still covered.
  host.locked = false;
  answer.open();
  await other.goto(new URL('/report?photo=2023',page.url()).href);
  await uncovered(other);
  await page.bringToFront();
  await page.getByText(/were locked/).waitFor();
  await page.reload();
  await uncovered(page);
  await other.bringToFront();
  await front(other);
  await uncovered(other);
  assert.deepEqual(host.errors,[]);
});

test('an open dialog on a covered page takes no keys and gets them back', async t => {
  const { host, tab } = await start(t);
  const page = await tab('/report');
  await page.evaluate(() => {
    const dialog = document.querySelector('dialog'), box = document.createElement('input');
    box.id = 'inside';
    dialog.append(box);
    dialog.showModal();
    box.focus();
  });
  await page.keyboard.type('oak');
  const answer = gate();
  host.access = async () => { await answer.wait; return 204; };
  await page.evaluate(() => { dispatchEvent(new PageTransitionEvent('pageshow',{ persisted: true })); });
  await covered(page);
  await page.keyboard.type('elm');
  await page.keyboard.press('Tab');
  await page.keyboard.type('fir');
  const facts = () => page.evaluate(() => [document.querySelector('#inside').value,document.activeElement.id]);
  assert.deepEqual(await facts(),['oak','']);
  answer.open();
  await uncovered(page);
  assert.deepEqual(await facts(),['oak','inside']);
  assert.equal(await page.evaluate(() => document.querySelector('dialog').matches(':modal')),true);
  assert.deepEqual(host.errors,[]);
});

test('a page that is served but refused reloads once, not forever', async t => {
  const { host, tab } = await start(t);
  host.access = async () => 401;
  const page = await tab('/report',false);
  await page.getByText(/were locked/).waitFor();
  const born = await page.evaluate(() => window.born);
  await page.waitForTimeout(1000);
  assert.equal(await page.evaluate(() => window.born),born);
  assert.equal(host.asked,2);
  await covered(page);
  assert.deepEqual(host.errors,[]);
});

test('a window that gets the focus keeps its click and hides without a clear yes', async t => {
  const { host, tab } = await start(t);
  const page = await tab('/report');
  const answer = gate();
  host.access = async () => { await answer.wait; return 0; };
  assert.equal(await focus(page),false);
  answer.open();
  await page.getByText(/No connection/).waitFor();
  await covered(page);
  host.access = async () => host.locked ? 401 : 204;
  await uncovered(page);
  // The access ended without a word from another tab.
  host.locked = true;
  await focus(page);
  await entry(page);
  assert.deepEqual(host.errors,[]);
});

for (const [name, failure] of [['a connection',0],['a working host',503]]) {
  test(`without ${name} the view stays in memory, hidden, and only a visible tab asks again`, async t => {
    const { host, tab } = await start(t);
    const page = await tab('/report#tract=3');
    const other = await tab('/report');
    const born = await page.evaluate(() => window.born);
    host.access = async () => failure;
    await page.bringToFront();
    await page.getByText(/No connection/).waitFor();
    await covered(page);
    // The pauses grow from a quarter of a second to eight seconds.
    let asked = host.asked;
    await page.waitForTimeout(2200);
    assert(host.asked > asked && host.asked - asked <= 4,`${host.asked - asked} questions`);
    host.access = async () => 204;
    await other.bringToFront();
    await uncovered(other);
    asked = host.asked;
    await other.waitForTimeout(1500);
    assert.equal(host.asked,asked);
    await covered(page);
    await page.bringToFront();
    await uncovered(page);
    assert.equal(await page.evaluate(() => window.born),born);
    assert.equal(await path(page),'/report#tract=3');
    assert.deepEqual(host.errors,[]);
  });
}

test('a printout started before leaving is drawn, and the return is checked as usual', async t => {
  const { host, tab } = await start(t);
  const page = await tab('/report');
  await page.evaluate(() => { dispatchEvent(new Event('beforeprint')); });
  const other = await tab('/report');
  await when(page,() => document.visibilityState === 'hidden');
  assert.equal((await state(page)).shown > 5,true);
  const answer = gate();
  host.access = async () => { await answer.wait; return 204; };
  await page.bringToFront();
  await hidden(page);
  await covered(page);
  answer.open();
  await uncovered(page);
  await other.bringToFront();
  await covered(page);
  assert.deepEqual(host.errors,[]);
});

const noStorage = () => {
  Object.defineProperty(window,'localStorage',{ get() { throw new Error('blocked'); } });
};
const noChannel = () => { delete window.BroadcastChannel; };
for (const [name, init] of [['blocked storage',noStorage],['no broadcast channel',noChannel]]) {
  test(`a lock reaches the other tabs with ${name}`, async t => {
    const { host, tab, beside } = await start(t,init);
    const back = await tab('/report');
    const first = await tab('/report');
    const next = await beside(first,'/report');
    await first.locator('#lockMaps').click();
    await entry(first);
    await entry(next);
    await back.bringToFront();
    await entry(back);
    assert.deepEqual(host.errors,[]);
  });
}

test('with no way to be told, the focus covers a window at once', async t => {
  const { host, tab, beside } = await start(t,`(${noStorage})(); (${noChannel})();`);
  const first = await tab('/report');
  const next = await beside(first,'/report');
  await next.evaluate(() => scrollTo(0,700));
  const facts = () => next.evaluate(() => [born,scrollY,
    document.querySelector('canvas').getBoundingClientRect().top]);
  const before = await facts();
  const answer = gate();
  host.access = async () => { await answer.wait; return 204; };
  assert.equal(await focus(next),true);
  await covered(next);
  answer.open();
  await uncovered(next);
  assert.deepEqual(await facts(),before);
  host.access = async () => 0;
  await focus(next);
  await next.getByText(/No connection/).waitFor();
  await covered(next);
  host.access = async () => host.locked ? 401 : 204;
  await uncovered(next);
  assert.deepEqual(await facts(),before);
  await first.bringToFront();
  await uncovered(first);
  await first.locator('#lockMaps').click();
  await entry(first);
  await focus(next);
  await entry(next);
  assert.deepEqual(host.errors,[]);
});
