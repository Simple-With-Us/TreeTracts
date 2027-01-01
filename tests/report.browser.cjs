// The report on the public map, against a small host that really keeps the PIN.
// Run with Node and an existing Playwright Chromium installation.  As in guard.browser.cjs
// the checks attach to a plain Chromium, because they need real background tabs.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { mkdtempSync, readFileSync } = require('node:fs');
const { rm } = require('node:fs/promises');
const { createServer } = require('node:http');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const test = require('node:test');

const viewer = name => readFileSync(join(__dirname,'..','viewer',name),'utf8');
const mime = { html: 'text/html', css: 'text/css', mjs: 'text/javascript', js: 'text/javascript', json: 'application/json' };
const PIN = '2468', RED = '#d33b2f', GREEN = '#7ad151';
const open = Object.fromEntries(['map.css','map.mjs','shared-map.mjs','render.mjs','ponds.mjs','layers.mjs','names.mjs','tiles.mjs','tools.mjs','access.mjs']
  .map(name => ['/map/' + name,viewer(name)]));
open['/map/map.json'] = JSON.stringify({
  properties: {
    meadow: { title: 'Meadow', color: '#eebb35', rings: [[[0,0],[200,0],[200,200],[0,200]],[[200,0],[400,0],[400,200],[200,200]]] },
    creek: { title: 'Creek', color: '#17ac99', rings: [[[-300,0],[-100,0],[-100,200],[-300,200]]] },
  },
  entrances: [{ path: 'Meadow', property: 'meadow' },{ path: 'Orchard', property: 'meadow', ring: 1, title: 'Orchard' },{ path: 'Creek', property: 'creek' }],
  reportOwner: 'meadow', rasters: [], features: [], ponds: [], sources: 'Fictional map', credits: 'Example',
  aerialLabel: 'Aerial', terrainLabel: 'Terrain', flowLabel: 'Flow', waterLabel: 'Water',
});
const dead = [[260,60],[300,100],[340,140]], live = [];
for (let x = 210; x < 395; x += 12) for (let y = 10; y < 195; y += 12) live.push([x,y]);
const hidden = {
  '/map/report.mjs': viewer('report.mjs'),
  '/map/report.json': JSON.stringify({
    note: 'Made-up estimates.', caption: 'Example trees',
    places: [{ id: 'all', title: 'All Tracts', figures: [{ label: 'Live Pines', value: '~970', range: '900–1,040' }] },
      { id: 'tract-1', title: 'Field', ring: 0, text: ['No trees.'] },
      { id: 'tract-2', title: 'Orchard', ring: 1, figures: [{ label: 'Live Pines', value: '~250', range: '230–270' }], rows: [['Acres','9.9']] }],
    layers: [{ id: 'live', name: 'live pines', note: 'Not a count.', color: GREEN, shape: 'dot', below: true },
      { id: 'dead', name: 'likely dead pines', one: 'likely dead pine', note: 'Seen from above.', color: RED, shape: 'dot', on: true },
      { id: 'groups', name: 'dead pine groups', note: 'Drawn by eye.', color: '#ffcc00', shape: 'area' }],
    links: [{ label: 'Full Report', href: '/old' },{ label: 'Health Report (PDF)', href: '/old/health.pdf', note: '1 MB' }],
  }),
  '/map/report/live.json': JSON.stringify({ points: live.flat() }),
  '/map/report/dead.json': JSON.stringify({ points: dead.flat(), values: [52,null,61], about: 'height', unit: 'ft' }),
  '/map/report/groups.json': JSON.stringify({ areas: [{ note: 'Group 7, 3 likely dead.', ring: [[250,50],[350,50],[350,150],[250,150]] }] }),
  '/map/guard.js': viewer('guard.js'),
};
const page = viewer('index.html').replace('<html ','<html data-public-map data-report-path="/old" data-report-inline ');
const old = '<!doctype html><html><head><script src="/map/guard.js"></script></head><body><h1>Full Report</h1><a id="lockMaps" href="/_tt/logout">Lock Maps</a></body></html>';

// `tokens` are the accesses the host still honors.  `wait` can hold or fail one address.
async function start(t) {
  const host = { tokens: new Set(), asked: [], errors: [], tries: 0, wait: {}, page };
  const server = createServer(async (request, response) => {
    const { pathname } = new URL(request.url,'http://localhost');
    host.asked.push(request.method + ' ' + pathname);
    const send = (status, type = 'text/plain', body = '', extra = {}) => response.writeHead(status,
      { 'content-type': type, 'cache-control': 'private, no-store', connection: 'close', ...extra }).end(request.method === 'HEAD' ? '' : body);
    const token = /(?:^|; )tt_access=([^;]+)/.exec(request.headers.cookie ?? '')?.[1];
    // The answer belongs to the moment the question came in.
    const unlocked = () => host.tokens.has(token);
    const was = unlocked(), held = await host.wait[pathname]?.();
    if (held === 'cut') return request.socket.destroy();
    if (held?.location) return send(307,'text/plain','',held);
    if (typeof held === 'number') return send(held);
    if (pathname === '/map/access') return send(was ? 204 : 401);
    if (pathname === '/_tt/unlock') {
      if (++host.tries > 5) return send(429);
      if (request.headers.authorization !== 'Basic ' + Buffer.from('map:' + PIN).toString('base64')) return send(403,'text/plain','Check your PIN.\n');
      const fresh = randomUUID();
      host.tokens.add(fresh);
      return send(200,'text/plain','ok\n',{ 'set-cookie': `tt_access=${fresh}; Path=/; Max-Age=15552000; HttpOnly; SameSite=Lax` });
    }
    if (pathname === '/_tt/logout') {
      host.tokens.delete(token);
      return send(302,'text/plain','',{ location: '/_tt/locked', 'set-cookie': 'tt_access=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax' });
    }
    if (pathname === '/_tt/locked') return send(200,mime.html,viewer('locked.html'));
    if (open[pathname]) return send(200,mime[pathname.split('.').pop()],open[pathname]);
    if (['/','/meadow','/orchard','/creek'].includes(pathname.toLowerCase().replace(/(.)\/$/,'$1'))) return send(200,mime.html,host.page);
    if (!unlocked()) return send(pathname === '/old' ? 200 : 401,mime.html,viewer('entry.html'));
    if (pathname === '/old') return send(200,mime.html,old);
    return hidden[pathname] ? send(200,mime[pathname.split('.').pop()],hidden[pathname]) : send(404);
  });
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const folder = mkdtempSync(join(tmpdir(),'report-'));
  const child = spawn(chromium.executablePath(),['--headless=new','--no-sandbox','--remote-debugging-port=0',
    '--user-data-dir=' + folder,'--no-first-run','--no-default-browser-check','--no-proxy-server','--window-size=1100,800',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1','--disable-popup-blocking',
    '--disable-backgrounding-occluded-windows','about:blank'],{ stdio: ['ignore','ignore','pipe'] });
  const closed = new Promise(resolve => child.on('exit',resolve));
  t.after(async () => {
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
  async function tab(path = '/Orchard', init) {
    const page = await context.newPage();
    if (init) await page.addInitScript(init);
    page.on('pageerror',error => host.errors.push(error.message));
    await page.goto(base + path);
    if (path !== '/old') await page.locator('canvas').waitFor();
    return page;
  }
  return { host, tab, base };
}
// How much of the picture has the color of a layer.
const colored = (page, color = RED) => page.evaluate(hex => {
  const c = document.querySelector('canvas'), { data } = c.getContext('2d').getImageData(0,0,c.width,c.height);
  const want = [1,3,5].map(i => parseInt(hex.slice(i,i+2),16));
  let n = 0;
  for (let i = 0; i < data.length; i += 4) if (want.every((v, j) => Math.abs(data[i+j]-v) < 6)) n++;
  return n;
},color);
const until = (page, seen, color = RED) => page.waitForFunction(([hex, seen]) => {
  const c = document.querySelector('canvas'), { data } = c.getContext('2d').getImageData(0,0,c.width,c.height);
  const want = [1,3,5].map(i => parseInt(hex.slice(i,i+2),16));
  for (let i = 0; i < data.length; i += 4) if (want.every((v, j) => Math.abs(data[i+j]-v) < 6)) return seen;
  return !seen;
},[color,seen]);
const click = (page, name) => page.getByRole('button',{ name, exact: true }).click();
const picture = page => page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done(document.querySelector('canvas').toDataURL())))));
async function unlock(page) {
  await click(page,'Report, locked');
  await page.locator('#pin').pressSequentially(PIN);
  await page.locator('#report .figures').waitFor();
  await until(page,true);
}
// Holds the answer of one address until it is let go, or only the first one.
function hold(host, path, answer, first = false) {
  let release;
  const held = new Promise(resolve => { release = () => { if (!first) delete host.wait[path]; resolve(answer); }; });
  const asked = new Promise(resolve => { host.wait[path] = () => { if (first) delete host.wait[path]; resolve(); return held; }; });
  return { asked, release };
}
// Until the host has ended every access and the page has heard so.
async function ended(host, page) {
  for (let i = 0; i < 200 && host.tokens.size; i++) await new Promise(resolve => setTimeout(resolve,20));
  assert.equal(host.tokens.size,0);
  await settled(page);
}
// Nothing in the browser says any more that a lock is open.
const settled = page => page.waitForFunction(() => !Object.keys(localStorage).some(key => key.startsWith('map-lock-')));
const notes = page => page.evaluate(() => Object.keys(localStorage).filter(key => key.startsWith('map-lock-')).sort());
const leave = (page, note) => page.evaluate(note => { localStorage.setItem('map-lock-' + note,'1'); },note);
// A browser that still has access gets no further than the PIN.
async function pinned(page, pending = true) {
  await click(page,'Report, locked');
  await page.waitForTimeout(200);
  assert.equal(await page.locator('#pin').isVisible(),true);
  await bare(page,true,pending);
  await click(page,'Not Now');
}
// A lock from elsewhere.  Its note stays until somebody has settled it, or is settled already.
const say = (page, note = true) => page.evaluate(note => {
  if (note) localStorage.setItem('map-lock-1','1');
  new BroadcastChannel('map-locked').postMessage('map-locked map-lock-1');
},note);
// Nothing that came from the host's protected side is left in the page.
// Only the note of a lock may be left, as long as the host hasn’t confirmed it.
async function bare(page, pending = false, noted = pending) {
  const left = await page.evaluate(pending => ({
    words: document.body.textContent.match(/~\d|Made-up|Example trees|likely dead|live pines|Health Report|Full Report/g),
    rows: document.querySelectorAll('.more').length, panel: document.querySelector('#report > div').childElementCount,
    card: document.querySelector('#detail').classList.contains('trees'), lock: pending || document.querySelector('#lock').hidden,
    pin: document.querySelector('#pin').value, kept: Object.keys(localStorage).filter(key => !['map-locked','map-check','map-settled','property-map-layers'].includes(key) && !key.startsWith('map-lock-')), pending: Object.keys(localStorage).some(key => key.startsWith('map-lock-')),
  }),pending);
  assert.deepEqual(left,{ words: null, rows: 0, panel: 0, card: false, lock: true, pin: '', kept: [], pending: noted });
  assert.equal(await colored(page),0);
  assert.equal(await colored(page,GREEN),0);
}

test('a stranger sees a lock on the family\u2019s links and asks for nothing', async t => {
  const { host, tab, base } = await start(t);
  const page = await tab('/');
  const report = page.locator('#reports');
  assert.equal(await report.isVisible(),true);
  assert.equal(await report.getAttribute('aria-label'),'Report, locked');
  assert.equal(await page.locator('#open').isVisible(),false);
  await page.locator('#stack').click();
  await page.getByText('tree layers').waitFor();
  await page.goto(base + '/Creek/?a=1#b');
  await page.locator('canvas').waitFor();
  assert.equal(await report.isVisible(),false);
  await page.locator('#stack').click();
  assert.equal(await page.locator('#more').isVisible(),false);
  await bare(page);
  assert.deepEqual(host.asked.filter(path => /_tt|access$|report/.test(path)),[]);
  // The host keeps its side without the page.
  for (const path of ['/map/report.mjs','/map/report.json','/map/report/dead.json']) for (const init of [{},{ method: 'HEAD' },{ headers: { range: 'bytes=0-9' } },{ headers: { 'if-none-match': '*' } }]) {
    const answer = await fetch(base + path,init);
    assert.equal(answer.status,401);
    assert.match(answer.headers.get('cache-control'),/no-store/);
  }
  assert.deepEqual(host.errors,[]);
});

test('the PIN opens the report in place, and the lock takes away only the report', async t => {
  const { host, tab, base } = await start(t);
  const page = await tab('/Orchard?a=1#b');
  const canvas = page.locator('canvas');
  // A view of one\u2019s own:  closer, moved and without water.
  await click(page,'Zoom in');
  await canvas.focus();
  for (const key of ['ArrowLeft','ArrowUp','ArrowUp']) await page.keyboard.press(key);
  await page.locator('#stack').click();
  await page.locator('#water').uncheck();
  await click(page,'Close map layers');
  const before = await picture(page);
  await click(page,'Report, locked');
  assert.equal(await page.evaluate(() => document.activeElement.id),'pin');
  await page.locator('#pin').pressSequentially('1111');
  await page.getByText('That PIN didn\u2019t match').waitFor();
  assert.equal(await page.locator('#pin').inputValue(),'');
  await bare(page);
  await page.locator('#pin').pressSequentially(PIN);
  // The figures are those of the tract in the link, and the focus is at their head.
  await page.getByText('~250').waitFor();
  assert.equal(await page.evaluate(() => document.activeElement.textContent),'Farm Report');
  assert.equal(await page.locator('#report select').inputValue(),'tract-2');
  assert.equal(await page.getByText('~970').count(),0);
  await page.locator('#report select').selectOption('all');
  await page.getByText('900–1,040').waitFor();
  await until(page,true);
  assert.equal(await page.locator('#reports').getAttribute('aria-label'),'Report');
  assert.equal(await page.getByRole('link',{ name: 'Health Report (PDF)' }).getAttribute('target'),'_blank');
  // Its layers stand in the one list and follow their switches and sliders.
  await click(page,'Choose Tree Layers');
  assert.equal(await page.evaluate(() => document.activeElement.id),'tree-live');
  assert.equal(await page.locator('#more').isVisible(),false);
  assert.equal(await colored(page,GREEN),0);
  await page.getByRole('switch',{ name: 'live pines' }).check();
  await until(page,true,GREEN);
  await page.getByRole('switch',{ name: 'likely dead pines' }).uncheck();
  await until(page,false);
  await page.getByRole('switch',{ name: 'live pines' }).uncheck();
  await until(page,false,GREEN);
  assert.equal(await picture(page),before);
  await page.getByRole('switch',{ name: 'likely dead pines' }).check();
  await page.getByRole('switch',{ name: 'dead pine groups' }).check();
  await until(page,true);
  assert.match(await page.locator('#caption').textContent(),/Example trees/);
  await click(page,'Layers');
  await until(page,false);
  await click(page,'Layers');
  await until(page,true);
  // With every switch off a press also brings back what the report starts with.
  for (const box of await page.locator('#layers .row:not([hidden]) [role=switch]').all()) await box.uncheck();
  await until(page,false);
  await click(page,'Layers');
  await until(page,true);
  assert.equal(await page.locator('#tree-dead').isChecked(),true);
  assert.equal(await page.locator('#tree-live').isChecked(),false);
  await page.locator('#water').uncheck();
  await click(page,'Close map layers');
  // Each file came once.
  assert.deepEqual(host.asked.filter(path => path.includes('/report/')).sort(),['GET /map/report/dead.json','GET /map/report/groups.json','GET /map/report/live.json']);
  await page.locator('#info').click();
  await page.getByRole('link',{ name: 'Lock Report' }).click();
  await page.getByRole('button',{ name: 'Report, locked' }).waitFor();
  await ended(host,page);
  await bare(page);
  assert.equal(await picture(page),before);
  assert.equal(page.url(),base + '/Orchard?a=1#b');
  assert.equal(host.tokens.size,0);
  await page.locator('#stack').click();
  assert.equal(await page.locator('#water').isChecked(),false);
  assert.equal(await page.locator('#more').isVisible(),true);
  // A lock isn\u2019t the end of it.
  await unlock(page);
  assert.deepEqual(host.errors,[]);
});

test('a tap tells of the nearest tree, and a lock closes its card', async t => {
  const { host, tab } = await start(t);
  const page = await tab();
  await unlock(page);
  await click(page,'Close report');
  const box = await page.locator('canvas').boundingBox();
  await click(page,'First view');
  // The tract reaches from 200 to 400 m and its middle stays in the middle of the room for the map.
  const middle = await page.evaluate(() => (document.querySelector('#tools').getBoundingClientRect().left)/2);
  await page.mouse.click(middle,box.height/2);
  await page.getByText('Likely dead pine.\u00a0 Seen from above.').waitFor();
  // An outline around it tells of itself as well.
  await page.keyboard.press('Escape');
  await page.locator('#stack').click();
  await page.getByRole('switch',{ name: 'dead pine groups' }).check();
  await click(page,'Close map layers');
  await until(page,true,'#ffcc00');
  await page.mouse.click(middle,box.height/2);
  await page.getByText('Group 7, 3 likely dead.\u00a0 Drawn by eye.').waitFor();
  assert.equal(await page.locator('#detail p').count(),2);
  // The dot up to the left has a height of its own.
  await page.keyboard.press('Escape');
  const [x, y] = await page.evaluate(hex => {
    const c = document.querySelector('canvas'), { data } = c.getContext('2d').getImageData(0,0,c.width,c.height), want = [1,3,5].map(i => parseInt(hex.slice(i,i+2),16));
    const i = data.findIndex((_, i) => i % 4 === 0 && want.every((v, j) => Math.abs(data[i+j]-v) < 6))/4, sharp = c.width/c.clientWidth;
    return [(i % c.width)/sharp,Math.floor(i/c.width)/sharp + 2];
  },RED);
  await page.mouse.click(x,y);
  await page.getByText('Likely dead pine.\u00a0 Height ~52 ft.\u00a0 Seen from above.').waitFor();
  // A lock takes the open card away.
  await say(page);
  await until(page,false);
  assert.equal(await page.locator('#detail').isVisible(),false);
  await bare(page,true);
  await page.mouse.click(middle,box.height/2);
  assert.equal(await page.locator('#detail').isVisible(),false);
  assert.deepEqual(host.errors,[]);
});

test('no late answer opens the report again', async t => {
  const { host, tab } = await start(t);
  const page = await tab();
  // The figures are on their way when the lock comes.
  let release;
  host.wait['/map/report.json'] = () => new Promise(resolve => { release = resolve; });
  await click(page,'Report, locked');
  await page.locator('#pin').pressSequentially(PIN);
  await page.getByText('Opening the report').waitFor();
  while (!release) await new Promise(resolve => setTimeout(resolve,20));
  delete host.wait['/map/report.json'];
  await page.evaluate(() => { dispatchEvent(new StorageEvent('storage',{ key: 'map-locked', newValue: 'map-locked map-lock-1 1' })); });
  release();
  await page.waitForTimeout(300);
  await bare(page);
  // A lock in another window while the PIN is on its way.
  let answer;
  host.wait['/_tt/unlock'] = () => new Promise(resolve => { answer = resolve; });
  host.tokens.clear();
  await click(page,'Report, locked');
  await page.locator('#pin').pressSequentially(PIN);
  while (!answer) await new Promise(resolve => setTimeout(resolve,20));
  await page.evaluate(() => { dispatchEvent(new StorageEvent('storage',{ key: 'map-locked', newValue: 'map-locked map-lock-2 2' })); });
  answer();
  await page.waitForTimeout(300);
  await bare(page);
  await page.getByText('closed in the meantime').waitFor();
  assert.deepEqual(host.errors,[]);
});

test('a lock reaches every other window, also the full report, before the host has answered', async t => {
  const { host, tab } = await start(t);
  const first = await tab();
  await unlock(first);
  const second = await tab('/Meadow');
  await unlock3(second);
  const full = await tab('/old');
  await full.getByText('Full Report').waitFor();
  let release;
  host.wait['/_tt/logout'] = () => new Promise(resolve => { release = resolve; });
  await first.bringToFront();
  await until(first,true);
  if (!await first.locator('#report').isVisible()) await click(first,'Report');
  await click(first,'Lock Report');
  await bare(first,true);
  await second.waitForFunction(() => document.querySelector('#reports').getAttribute('aria-label') === 'Report, locked');
  await bare(second,true);
  // The host still says yes there, and that opens nothing.
  await second.bringToFront();
  await click(second,'Report, locked');
  await second.waitForTimeout(200);
  assert.equal(await second.locator('#pin').isVisible(),true);
  assert.equal(host.tokens.size,1);
  await bare(second,true);
  await click(second,'Not Now');
  // The guard says this on a yes of the host only if it has heard of the lock.
  await full.bringToFront();
  await full.getByText('The maps were locked.').waitFor();
  assert.equal(await full.evaluate(() => 'mapHidden' in document.documentElement.dataset),true);
  await first.bringToFront();
  while (!release) await new Promise(resolve => setTimeout(resolve,20));
  release();
  await first.waitForTimeout(200);
  assert.equal(host.tokens.size,0);
  // The other way round:  the lock of the full report closes the map.
  delete host.wait['/_tt/logout'];
  await first.bringToFront();
  await unlock(first);
  const again = await tab('/old');
  await again.getByText('Full Report').waitFor();
  await again.getByRole('link',{ name: 'Lock Maps' }).click();
  await first.waitForFunction(() => document.querySelector('#reports').getAttribute('aria-label') === 'Report, locked');
  // The map it leads to finds out that the host has done it.
  await first.bringToFront();
  await settled(first);
  await bare(first);
  assert.deepEqual(host.errors,[]);
  async function unlock3(page) {
    // This browser has the access already, so no PIN is needed.
    await until(page,true);
    await click(page,'Report');
    await page.locator('#report .figures').waitFor();
  }
});

test('in the background nothing of the report stays on the page until a fresh answer', async t => {
  const { host, tab } = await start(t);
  const page = await tab();
  await unlock(page);
  await page.locator('#report select').focus();
  // The link of another property offers nothing, also in a browser that has the access.
  const other = await tab('/Creek');
  assert.equal(await other.locator('#reports').isVisible(),false);
  await other.waitForTimeout(200);
  assert.deepEqual(await other.evaluate(() => [document.querySelectorAll('.more').length,document.querySelector('#report > div').childElementCount]),[0,0]);
  assert.equal(await colored(other),0);
  await page.waitForFunction(() => document.querySelector('main').classList.contains('covered'));
  assert.equal(await colored(page),0);
  assert.equal(await page.locator('#report .figures').isVisible(),false);
  // Without an answer it stays covered, and comes back with one.
  let down = true;
  host.wait['/map/access'] = () => down ? 503 : undefined;
  await page.bringToFront();
  await page.getByText('The report comes back by itself').waitFor();
  assert.equal(await page.locator('#photo-line').textContent(),'Report hidden until access can be checked');
  assert.equal(await colored(page),0);
  assert.equal(await page.locator('#report .figures').isVisible(),false);
  down = false;
  await until(page,true);
  assert.equal(await page.locator('#report .figures').isVisible(),true);
  assert.equal(await page.getByText('The report comes back by itself').isVisible(),false);
  assert.equal(await page.evaluate(() => document.activeElement.tagName),'SELECT');
  // The 180 days are over while the tab is away.
  await other.bringToFront();
  await page.waitForFunction(() => document.querySelector('main').classList.contains('covered'));
  host.tokens.clear();
  await page.bringToFront();
  await page.getByRole('button',{ name: 'Report, locked' }).waitFor();
  await bare(page);
  assert.deepEqual(host.errors,[]);
});

test('an open report comes back after a reload, and an ended access is asked about once', async t => {
  const { host, tab } = await start(t);
  const page = await tab();
  await unlock(page);
  await page.reload();
  await until(page,true);
  assert.equal(await page.locator('#report').isVisible(),false);
  assert.equal(host.asked.filter(path => path.endsWith('/_tt/unlock')).length,1);
  host.tokens.clear();
  await page.reload();
  await page.waitForFunction(() => localStorage.getItem('map-report') === null);
  await bare(page);
  host.asked.length = 0;
  await page.reload();
  await page.locator('canvas').waitFor();
  await page.waitForTimeout(200);
  assert.deepEqual(host.asked.filter(path => /_tt|access$|report/.test(path)),[]);
  // A request that is refused ends it too.
  await unlock(page);
  host.tokens.clear();
  await click(page,'Choose Tree Layers');
  await page.getByRole('switch',{ name: 'live pines' }).click();
  await page.getByRole('button',{ name: 'Report, locked' }).waitFor();
  await bare(page);
  assert.deepEqual(host.errors,[]);
});

test('the page says when the host can\u2019t be reached or asks to wait', async t => {
  const { host, tab } = await start(t);
  const page = await tab();
  host.tries = 5;
  await click(page,'Report, locked');
  await page.locator('#pin').pressSequentially(PIN);
  await page.getByText('Too many tries').waitFor();
  host.tries = 0;
  host.wait['/_tt/unlock'] = () => 'cut';
  await page.locator('#pin').pressSequentially(PIN);
  await page.getByText('Check your connection').waitFor();
  delete host.wait['/_tt/unlock'];
  // The report itself fails once.
  host.wait['/map/report.mjs'] = () => 503;
  await page.locator('#pin').pressSequentially(PIN);
  await page.getByText('The report is unavailable').waitFor();
  delete host.wait['/map/report.mjs'];
  await click(page,'Try Again');
  await page.locator('#report .figures').waitFor();
  await until(page,true);
  // The lock can\u2019t reach the host.  The page is clear all the same and says so.
  host.wait['/_tt/logout'] = host.wait['/map/access'] = () => 'cut';
  await click(page,'Lock Report');
  assert.equal(await colored(page),0);
  await page.getByText('didn\u2019t confirm the lock').waitFor();
  assert.equal(host.tokens.size,1);
  host.wait = {};
  await click(page,'Lock Again');
  await page.waitForFunction(() => document.querySelector('#report').hidden);
  await ended(host,page);
  await bare(page);
  assert.deepEqual(host.errors,[]);
});

test('nothing that follows a lock stops it, and an unconfirmed one needs the PIN', async t => {
  const { host, tab } = await start(t);
  const page = await tab();
  await unlock(page);
  // The report is asked for again while the lock is on its way.
  let release;
  host.wait['/_tt/logout'] = () => new Promise(resolve => { release = resolve; });
  await click(page,'Lock Report');
  await click(page,'Report, locked');
  while (!release) await new Promise(resolve => setTimeout(resolve,20));
  await page.waitForTimeout(200);
  await bare(page,true);
  release();
  await ended(host,page);
  await page.waitForTimeout(200);
  assert.equal(await page.locator('#pin').isVisible(),true);
  await bare(page);
  // The lock never arrives.  The host still says yes, and that isn\u2019t enough.
  await page.locator('#pin').pressSequentially(PIN);
  await page.locator('#report .figures').waitFor();
  host.wait['/_tt/logout'] = () => 503;
  await click(page,'Lock Report');
  await page.getByText('didn\u2019t confirm the lock').waitFor();
  assert.equal(await page.locator('#reports').getAttribute('aria-expanded'),'true');
  await click(page,'Close report');
  await pinned(page);
  await page.reload();
  await pinned(page);
  assert.equal(host.tokens.size,1);
  // The map key offers the lock again as long as it is open, and only where the report belongs.
  const again = page.getByRole('link',{ name: 'Lock Report' });
  await page.locator('#info').click();
  await again.click();
  await page.getByText('didn\u2019t confirm the lock').waitFor();
  // Somebody who types the PIN by then keeps it.
  let held = hold(host,'/_tt/logout',503);
  await click(page,'Lock Again');
  await click(page,'Report, locked');
  await page.locator('#pin').pressSequentially('12');
  await held.asked;
  held.release();
  await page.locator('#answer',{ hasText: 'didn\u2019t confirm the lock' }).waitFor();
  assert.equal(await page.locator('#pin').inputValue(),'12');
  await click(page,'Not Now');
  const other = await tab('/Creek');
  await other.locator('#info').click();
  assert.equal(await other.getByRole('link',{ name: 'Lock Report' }).isVisible(),false);
  await other.close();
  await page.bringToFront();
  host.wait['/_tt/logout'] = () => 503;
  host.tokens.clear();
  await unlock(page);
  assert.deepEqual(await notes(page),[]);
  // The page can\u2019t even clear itself, and the lock reaches the host all the same.
  delete host.wait['/_tt/logout'];
  await page.evaluate(() => { CanvasRenderingContext2D.prototype.clearRect = () => { throw new Error('made up'); }; });
  await click(page,'Lock Report');
  await ended(host,page);
  assert.equal(await page.locator('#report').isVisible(),false);
  assert.equal(await page.locator('.more').count(),0);
  assert.equal(await colored(page),0);
  assert.doesNotMatch(await page.locator('#caption').textContent(),/Example/);
  assert.ok(host.errors.length > 0 && host.errors.every(error => error === 'made up'),host.errors.join());
});

test('only a 401 confirms a lock, and only a 204 opens the report', async t => {
  const { host, tab } = await start(t);
  const page = await tab();
  for (const answer of [200,403,404,503,{ location: '/_tt/locked' }]) {
    const name = JSON.stringify(answer);
    host.tries = 0;
    host.tokens.clear();
    await unlock(page);
    // While the report is open, the page covers it and waits.
    host.wait['/map/access'] = () => answer;
    await page.evaluate(() => { dispatchEvent(new Event('focus')); });
    await page.getByText('The report comes back by itself').waitFor();
    assert.equal(await colored(page),0,name);
    assert.equal(await page.locator('#report .figures').isVisible(),false,name);
    host.wait = {};
    await until(page,true);
    // The lock fails, and the answer doesn\u2019t say so.
    host.wait['/_tt/logout'] = () => 503;
    host.wait['/map/access'] = () => answer;
    await click(page,'Lock Report');
    await page.getByText('didn\u2019t confirm the lock').waitFor();
    assert.equal(await colored(page),0,name);
    assert.equal(await page.locator('.more').count(),0,name);
    assert.equal(host.tokens.size,1,name);
    host.wait = {};
    await page.reload();
    await pinned(page);
  }
  // A lock that works leaves nothing behind.
  host.tries = 0;
  host.tokens.clear();
  await unlock(page);
  await click(page,'Lock Report');
  await ended(host,page);
  await bare(page);
  assert.equal(await page.locator('#report').isVisible(),false);
  assert.deepEqual(host.errors,[]);
});

test('a lock in the full report that fails is remembered, with or without a map beside it', async t => {
  const { host, tab, base } = await start(t);
  let page = await tab();
  await unlock(page);
  for (const beside of [true,false]) {
    const full = await tab('/old');
    await full.waitForFunction(() => !('mapHidden' in document.documentElement.dataset));
    if (!beside) await page.close();
    host.wait['/_tt/logout'] = () => 503;
    await full.locator('#lockMaps').click();
    if (beside) {
      await page.bringToFront();
      await page.getByRole('button',{ name: 'Report, locked' }).waitFor();
      await bare(page,true);
      await page.reload();
    } else page = await tab();
    assert.equal(host.tokens.size,1);
    await page.waitForTimeout(300);
    await pinned(page);
    await full.close();
    host.wait = {};
    await unlock(page);
    await settled(page);
    host.tokens.delete([...host.tokens][0]);
    // With the PIN it is an access like any other.
    await page.reload();
    await until(page,true);
  }
  // A lock that works is settled by the map it leads to.
  const full = await tab('/old');
  await full.waitForFunction(() => !('mapHidden' in document.documentElement.dataset));
  await full.locator('#lockMaps').click();
  await full.waitForURL(base + '/');
  await ended(host,full);
  // The PIN page of the full report lets this browser in again, and once is enough.
  await full.evaluate(pin => fetch('/_tt/unlock',{ headers: { Authorization: 'Basic ' + btoa('map:' + pin) } }),PIN);
  for (const one of [full,page]) {
    await one.bringToFront();
    await click(one,'Report, locked');
    await one.locator('#report .figures').waitFor();
  }
  assert.deepEqual(host.errors,[]);
});

test('a printout carries the notes of its tree layers, and no other printout has any', async t => {
  const { host, tab } = await start(t);
  const page = await tab();
  const paper = async () => {
    await page.emulateMedia({ media: 'print' });
    const words = await page.evaluate(() => document.body.innerText.replaceAll('\u00a0',' '));
    await page.emulateMedia({ media: null });
    return words;
  };
  const any = /Made-up|Example trees|Seen from above|Not a count/;
  assert.match(await paper(),/Aerial/);
  assert.doesNotMatch(await paper(),any);
  await unlock(page);
  let words = await paper();
  for (const part of ['Example trees','Made-up estimates.','Likely dead pines: Seen from above.']) assert.ok(words.includes(part),part);
  assert.doesNotMatch(words,/Not a count/);
  await click(page,'Choose Tree Layers');
  await page.getByRole('switch',{ name: 'live pines' }).click();
  assert.match(await paper(),/Live pines: Not a count\./);
  for (const name of ['live pines','likely dead pines']) await page.getByRole('switch',{ name, exact: true }).click();
  assert.doesNotMatch(await paper(),any);
  await page.getByRole('switch',{ name: 'likely dead pines', exact: true }).click();
  assert.match(await paper(),any);
  // Covered, and then locked.
  host.wait['/map/access'] = () => 'cut';
  await page.evaluate(() => { dispatchEvent(new Event('focus')); });
  await until(page,false);
  assert.doesNotMatch(await paper(),any);
  host.wait = {};
  await until(page,true);
  assert.match(await paper(),any);
  await say(page);
  await until(page,false);
  assert.doesNotMatch(await paper(),any);
  await bare(page,true);
  assert.deepEqual(host.errors,[]);
});

test('a confirmed lock asks nobody for the PIN twice, and a covered report goes on asking', async t => {
  const { host, tab } = await start(t);
  const first = await tab();
  await unlock(first);
  const second = await tab();
  await until(second,true);
  await first.bringToFront();
  await until(first,true);
  await click(first,'Lock Report');
  await ended(host,first);
  await unlock(first);
  await second.bringToFront();
  await click(second,'Report, locked');
  await second.locator('#report .figures').waitFor();
  await until(second,true);
  // Word of a lock that has been settled meanwhile closes the report, and no more.
  await say(second,false);
  await click(second,'Report, locked');
  await second.locator('#report .figures').waitFor();
  // The first one still brings its report back by itself.
  await first.bringToFront();
  await first.reload();
  await until(first,true);
  // The answer comes when the page has left the screen, and then the host is gone.
  await second.close();
  await first.evaluate(() => localStorage.removeItem('map-report'));
  await first.reload();
  await first.locator('canvas').waitFor();
  const held = hold(host,'/map/access');
  await click(first,'Report, locked');
  await held.asked;
  const other = await tab('/Creek');
  held.release();
  await first.waitForTimeout(200);
  host.wait['/map/access'] = host.wait['/_tt/unlock'] = () => 'cut';
  await first.bringToFront();
  await first.getByText('The report comes back by itself').waitFor();
  await first.locator('#pin').pressSequentially(PIN);
  await first.getByText('Check your connection').waitFor();
  host.wait = {};
  await first.locator('#report .figures').waitFor();
  await until(first,true);
  // A dialog that never says it is done leaves nothing uncovered later.
  await first.evaluate(() => { dispatchEvent(new Event('beforeprint')); });
  for (const media of ['print',null]) {
    await first.emulateMedia({ media });
    await picture(first);
  }
  await other.bringToFront();
  await other.waitForTimeout(200);
  assert.equal(await colored(first),0);
  assert.deepEqual(host.errors,[]);
});

test('a late no of the host settles no newer lock', async t => {
  const { host, tab } = await start(t);
  const first = await tab();
  await unlock(first);
  const second = await tab();
  await until(second,true);
  await first.bringToFront();
  await until(first,true);
  // The first lock works, and its confirmation takes a while.
  let held = hold(host,'/map/access',undefined,true);
  await click(first,'Lock Report');
  await held.asked;
  assert.equal(host.tokens.size,0);
  // Meanwhile somebody unlocks the other window and locks it again, and that fails.
  await second.bringToFront();
  await unlock(second);
  host.wait['/_tt/logout'] = () => 503;
  await click(second,'Lock Report');
  await second.getByText('didn\u2019t confirm the lock').waitFor();
  // The PIN has settled the older one.
  const newer = await notes(second);
  assert.equal(newer.length,1);
  held.release();
  await second.waitForTimeout(400);
  assert.deepEqual(await notes(second),newer);
  await second.reload();
  await pinned(second);
  assert.equal(host.tokens.size,1);
  host.wait = {};
  await first.close();

  // The same where the newer note is there before any word of it:  on a start, ...
  host.tokens.clear();
  held = hold(host,'/map/access',undefined,true);
  await second.reload();
  await held.asked;
  await leave(second,2);
  held.release();
  await second.waitForTimeout(300);
  assert.deepEqual(await notes(second),['map-lock-2']);
  // ... when the PIN is checked, ...
  held = hold(host,'/_tt/unlock',undefined,true);
  await click(second,'Report, locked');
  await second.locator('#pin').pressSequentially(PIN);
  await held.asked;
  await leave(second,3);
  held.release();
  await second.getByText('closed in the meantime').waitFor();
  assert.deepEqual(await notes(second),['map-lock-3']);
  await click(second,'Not Now');
  await pinned(second);
  // ... when an open report is asked about, ...
  await unlock(second);
  host.tokens.clear();
  held = hold(host,'/map/access',undefined,true);
  await second.evaluate(() => { dispatchEvent(new Event('focus')); });
  await held.asked;
  await leave(second,4);
  held.release();
  await second.getByRole('button',{ name: 'Report, locked' }).waitFor();
  assert.deepEqual(await notes(second),['map-lock-4']);
  // ... and when the full report finds out and calls the others.
  await unlock(second);
  const full = await tab('/old');
  await full.waitForFunction(() => !('mapHidden' in document.documentElement.dataset));
  await second.close();
  host.tokens.clear();
  await leave(full,5);
  await full.evaluate(() => { dispatchEvent(new Event('focus')); });
  await full.waitForFunction(() => localStorage.getItem('map-check') !== null && !document.querySelector('#lockMaps'));
  assert.deepEqual(await notes(full),['map-lock-5']);
  assert.deepEqual(host.errors,[]);
});

test('a window that was unlocked while a lock was on its way closes as soon as the host is done', async t => {
  const { host, tab } = await start(t);
  const first = await tab();
  await unlock(first);
  const second = await tab();
  await until(second,true);
  await first.bringToFront();
  await until(first,true);
  const held = hold(host,'/_tt/logout');
  await click(first,'Lock Report');
  await held.asked;
  await second.bringToFront();
  await unlock(second);
  // The answer to the old lock takes the new cookie with it.
  held.release();
  await second.getByRole('button',{ name: 'Report, locked' }).waitFor();
  await settled(second);
  await bare(second);
  assert.deepEqual(host.errors,[]);
});

test('where the browser stores nothing, each open window remembers a lock that failed', async t => {
  const { host, tab } = await start(t);
  const opened = async page => {
    await page.bringToFront();
    await click(page,'Report, locked');
    await page.locator('#report .figures').waitFor();
    await until(page,true);
  };
  // It is blocked, or it can only be read.
  for (const nothing of [() => { Object.defineProperty(window,'localStorage',{ get() { throw new Error('blocked'); } }); },
    () => { Storage.prototype.setItem = () => { throw new Error('full'); }; }]) {
    host.wait = {};
    host.tries = 0;
    host.tokens.clear();
    const first = await tab('/Orchard',nothing);
    await unlock(first);
    const second = await tab('/Orchard',nothing);
    await opened(second);
    await first.bringToFront();
    await until(first,true);
    host.wait['/_tt/logout'] = () => 503;
    await click(first,'Lock Report');
    await first.getByText('didn\u2019t confirm the lock').waitFor();
    await click(first,'Close report');
    for (const page of [first,second]) {
      await page.bringToFront();
      await click(page,'Report, locked');
      await page.waitForTimeout(200);
      assert.equal(await page.locator('#pin').isVisible(),true);
      assert.equal(await colored(page),0);
      await click(page,'Not Now');
    }
    assert.equal(host.tokens.size,1);
    // Once the host has confirmed a lock, one PIN is enough for both.
    await unlock(second);
    host.wait = {};
    await click(second,'Lock Report');
    await second.waitForTimeout(300);
    await unlock(second);
    await opened(first);
    await first.close();
    await second.close();
  }
  assert.deepEqual(host.errors,[]);
});

test('the PIN page settles a lock, the lock page leaves no second note, and a new tab locks this one', async t => {
  const { host, tab, base } = await start(t);
  // Somebody has locked the report, and no map has asked how that went.
  const page = await tab('/old');
  await leave(page,1);
  await page.locator('#pin').fill('1111');
  await page.keyboard.press('Enter');
  await page.getByText('That PIN didn\u2019t match').waitFor();
  assert.deepEqual(await notes(page),['map-lock-1']);
  await page.locator('#pin').fill(PIN);
  await page.keyboard.press('Enter');
  await page.getByText('Full Report').waitFor();
  const map = await tab();
  await click(map,'Report, locked');
  await map.locator('#report .figures').waitFor();
  // A lock that came while the PIN was checked stays.
  host.tokens.clear();
  await page.goto(base + '/old');
  const held = hold(host,'/_tt/unlock');
  await page.locator('#pin').fill(PIN);
  await page.keyboard.press('Enter');
  await held.asked;
  await leave(page,2);
  await page.evaluate(() => { localStorage.setItem('map-locked','map-locked map-lock-2 2'); });
  held.release();
  await page.getByText('Full Report').waitFor();
  assert.deepEqual(await notes(page),['map-lock-2']);
  await map.bringToFront();
  await map.getByRole('button',{ name: 'Report, locked' }).waitFor();
  await pinned(map);
  await unlock(map);
  await settled(map);
  // The lock page asks the host itself and calls the others after a clear no.
  await map.evaluate(() => { window.keys = []; addEventListener('storage',event => { window.keys.push(event.key); }); });
  host.tokens.clear();
  await page.goto(base + '/_tt/locked');
  await page.waitForURL(base + '/');
  await map.getByRole('button',{ name: 'Report, locked' }).waitFor();
  assert.deepEqual(await map.evaluate(() => [...new Set(window.keys)]),['map-check']);
  await bare(map);
  await page.close();
  await map.close();
  // The lock opens in another tab and fails there.  This browser has no channel, or no storage.
  for (const without of [() => { delete window.BroadcastChannel; }, () => { Object.defineProperty(window,'localStorage',{ get() { throw new Error('blocked'); } }); }]) {
    host.wait = {};
    host.tries = 0;
    host.tokens.clear();
    const alone = await tab('/Orchard',without);
    await unlock(alone);
    host.wait['/_tt/logout'] = () => 503;
    await alone.locator('#info').click();
    await alone.getByRole('link',{ name: 'Lock Report' }).click({ modifiers: ['ControlOrMeta'] });
    await alone.getByRole('button',{ name: 'Report, locked' }).waitFor();
    await click(alone,'Report, locked');
    await alone.waitForTimeout(200);
    assert.equal(await alone.locator('#pin').isVisible(),true);
    assert.equal(await colored(alone),0);
    assert.equal(host.tokens.size,1);
    await alone.close();
  }
  assert.deepEqual(host.errors,[]);
});

test('a lock in the very moment another one is settled isn\u2019t lost', async t => {
  const { host, tab } = await start(t);
  // Right before this page takes anything out of the storage or writes there, another window locks.
  const meanwhile = page => page.evaluate(() => {
    const { removeItem, setItem } = Storage.prototype;
    const first = () => { Object.assign(Storage.prototype,{ removeItem, setItem }); localStorage.setItem('map-lock-9','1'); localStorage.setItem('map-locked','map-locked map-lock-9 9 9'); };
    Storage.prototype.removeItem = function (key) { if (/^map-lock/.test(key)) first(); return removeItem.call(this,key); };
    Storage.prototype.setItem = function (key, value) { if (key === 'map-settled') first(); return setItem.call(this,key,value); };
  });
  for (const older of ['note','words']) {
    const write = page => older === 'note' ? leave(page,1) : page.evaluate(() => { localStorage.setItem('map-locked',Date.now() + ' 0.5'); });
    // The host says no to the map, ...
    let page = await tab();
    await write(page);
    let held = hold(host,'/map/access');
    await page.reload();
    await held.asked;
    await meanwhile(page);
    held.release();
    await page.waitForFunction(() => localStorage.getItem('map-lock-9'));
    await page.waitForTimeout(100);
    assert.deepEqual(await notes(page),['map-lock-9'],older);
    // ... the map sends the PIN, ...
    await unlock(page);
    assert.deepEqual(await notes(page),[]);
    await write(page);
    await page.reload();
    await pinned(page,older === 'note');
    await click(page,'Report, locked');
    await meanwhile(page);
    await page.locator('#pin').pressSequentially(PIN);
    await page.getByText('closed in the meantime').waitFor();
    assert.deepEqual(await notes(page),['map-lock-9'],older);
    await page.reload();
    await pinned(page);
    // ... or the PIN page does.
    await unlock(page);
    await page.close();
    host.tokens.clear();
    page = await tab('/old');
    await write(page);
    await meanwhile(page);
    await page.locator('#pin').fill(PIN);
    await page.keyboard.press('Enter');
    await page.getByText('Full Report').waitFor();
    assert.deepEqual(await notes(page),['map-lock-9'],older);
    await page.close();
    page = await tab();
    await pinned(page);
    await unlock(page);
    await page.evaluate(() => { localStorage.clear(); });
    await page.close();
    host.tokens.clear();
    host.tries = 0;
  }
  assert.deepEqual(host.errors,[]);
});

test('a lock is heard even where the browser takes its note and nothing else', async t => {
  const { host, tab } = await start(t);
  const scarce = () => {
    delete window.BroadcastChannel;
    const { setItem } = Storage.prototype;
    Storage.prototype.setItem = function (key, value) { if (['map-locked','map-check','map-settled'].includes(key)) throw new Error('full'); return setItem.call(this,key,value); };
  };
  const map = await tab('/Orchard',scarce);
  await unlock(map);
  const other = await tab('/Orchard',scarce), full = await tab('/old',scarce);
  const press = (page, name) => page.evaluate(name => { document.querySelector(name).click(); },name);
  host.wait['/_tt/logout'] = () => 503;
  // The one in front stays there, so nothing but the note can tell it.
  await full.waitForFunction(() => !('mapHidden' in document.documentElement.dataset));
  await press(map,'#lock a');
  await full.waitForFunction(() => 'mapHidden' in document.documentElement.dataset);
  await full.reload();
  await full.waitForFunction(() => !('mapHidden' in document.documentElement.dataset));
  await other.bringToFront();
  await unlock(other);
  await settled(other);
  await press(full,'#lockMaps');
  await other.getByRole('button',{ name: 'Report, locked' }).waitFor();
  await bare(other,true);
  await pinned(other);
  await unlock(other);
  await settled(other);
  // Words that can\u2019t be marked as settled ask for one PIN and no more.
  const old = await tab('/Creek');
  await old.evaluate(() => { localStorage.setItem('map-locked','1798700000000 0.5'); });
  await other.bringToFront();
  await other.getByRole('button',{ name: 'Report, locked' }).waitFor();
  await unlock(other);
  assert.deepEqual(host.errors,[]);
});

test('the words of a page from before the notes count until they are settled', async t => {
  const { host, tab } = await start(t);
  let page = await tab();
  await unlock(page);
  await page.close();
  // Such a page locked, and the host never heard of it.
  for (const words of ['1798700000000 0.5','map-locked 1798700000001 0.5']) {
    page = await tab('/Creek');
    await page.evaluate(words => { localStorage.setItem('map-locked',words); },words);
    await page.close();
    page = await tab();
    await pinned(page,false);
    await unlock(page);
    // The words stay where they are, and nobody asks about them again.
    assert.equal(await page.evaluate(() => localStorage.getItem('map-locked')),words);
    await page.reload();
    await until(page,true);
    await page.close();
  }
  // A call to ask again is no lock.
  page = await tab('/Creek');
  await page.evaluate(() => { localStorage.setItem('map-locked','map-check 1798700000002 0.5'); });
  await page.close();
  page = await tab();
  await until(page,true);
  assert.deepEqual(host.errors,[]);
});

test('a yes that was asked for before a lock opens nothing', async t => {
  const { host, tab } = await start(t);
  const page = await tab();
  await unlock(page);
  // While an open report is asked about.
  let held = hold(host,'/map/access');
  await page.evaluate(() => { dispatchEvent(new Event('focus')); });
  await held.asked;
  await say(page);
  await page.getByRole('button',{ name: 'Report, locked' }).waitFor();
  held.release();
  await page.waitForTimeout(500);
  await bare(page,true);
  assert.equal(host.tokens.size,1);
  // While the report is asked for.
  await page.reload();
  held = hold(host,'/map/access');
  await click(page,'Report, locked');
  await held.asked;
  await say(page);
  await page.waitForTimeout(100);
  held.release();
  await page.waitForTimeout(500);
  await bare(page,true);
  // While a lock is open that another window then finds confirmed.
  await page.reload();
  held = hold(host,'/map/access',204);
  await click(page,'Report, locked');
  await held.asked;
  host.tokens.clear();
  await page.evaluate(() => { localStorage.removeItem('map-lock-1'); });
  held.release();
  await page.waitForTimeout(500);
  assert.equal(await page.locator('#pin').isVisible(),true);
  await bare(page);
  assert.deepEqual(host.errors,[]);
});

test('a printout, the browser\u2019s own cache and a refused file show nothing too long', async t => {
  const { host, tab } = await start(t);
  const page = await tab();
  await unlock(page);
  // A lock while the page is being printed.
  await page.evaluate(() => { dispatchEvent(new Event('beforeprint')); });
  assert.ok(await colored(page) > 0);
  await say(page);
  await until(page,false);
  await page.evaluate(() => { dispatchEvent(new Event('afterprint')); });
  await bare(page,true);
  // The browser kept the page and brings it back.
  await unlock(page);
  await page.evaluate(() => { dispatchEvent(new PageTransitionEvent('pagehide',{ persisted: true })); });
  await until(page,false);
  let held = hold(host,'/map/access');
  await page.evaluate(() => { dispatchEvent(new PageTransitionEvent('pageshow',{ persisted: true })); });
  await held.asked;
  assert.equal(await colored(page),0);
  assert.equal(await page.locator('#report .figures').isVisible(),false);
  held.release();
  await until(page,true);
  // It slept there while somebody locked the report and the host didn\u2019t hear of it.
  await page.evaluate(() => {
    dispatchEvent(new PageTransitionEvent('pagehide',{ persisted: true }));
    localStorage.setItem('map-lock-1','1');
    dispatchEvent(new PageTransitionEvent('pageshow',{ persisted: true }));
  });
  await pinned(page);
  assert.equal(host.tokens.size,2);
  await unlock(page);
  // The host refuses a file, and its word on the access takes a while.
  await click(page,'Choose Tree Layers');
  host.tokens.clear();
  held = hold(host,'/map/access');
  await page.getByRole('switch',{ name: 'live pines' }).click();
  await held.asked;
  await until(page,false);
  assert.equal(await page.locator('.more').evaluate(e => getComputedStyle(e).visibility),'hidden');
  held.release();
  await page.getByRole('button',{ name: 'Report, locked' }).waitFor();
  await bare(page);
  // The access is over when the window comes to the front.
  await unlock(page);
  host.tokens.clear();
  await page.evaluate(() => { dispatchEvent(new Event('focus')); });
  await page.getByRole('button',{ name: 'Report, locked' }).waitFor();
  await bare(page);
  assert.deepEqual(host.errors,[]);
});

test('the PIN follows no redirect, and one typed meanwhile is the next try after a wrong one', async t => {
  const { host, tab } = await start(t);
  const page = await tab();
  host.wait['/_tt/unlock'] = () => ({ location: '/elsewhere' });
  await click(page,'Report, locked');
  await page.locator('#pin').pressSequentially(PIN);
  await page.getByText('Check your connection').waitFor();
  assert.deepEqual(host.asked.filter(path => path.includes('elsewhere')),[]);
  // Whoever has gone on to something else stays there.
  let held = hold(host,'/_tt/unlock',403);
  await page.locator('#pin').pressSequentially(PIN);
  await held.asked;
  await page.locator('#info').focus();
  held.release();
  await page.getByText('That PIN didn\u2019t match').waitFor();
  assert.equal(await page.evaluate(() => document.activeElement.id),'info');
  // Half of one stays in the field, ...
  held = hold(host,'/_tt/unlock',403);
  await page.locator('#pin').pressSequentially('1111');
  await held.asked;
  await page.locator('#pin').pressSequentially(PIN.slice(0,2));
  held.release();
  await page.getByText('That PIN didn\u2019t match').waitFor();
  held = hold(host,'/_tt/unlock',403);
  await page.locator('#pin').pressSequentially(PIN.slice(2));
  await held.asked;
  // ... a whole one is tried at once, ...
  await page.locator('#pin').pressSequentially(PIN);
  held.release();
  await page.locator('#report .figures').waitFor();
  assert.equal(await page.locator('#pin').inputValue(),'');
  // ... and after a right one it goes.
  await click(page,'Lock Report');
  await ended(host,page);
  await click(page,'Report, locked');
  held = hold(host,'/_tt/unlock');
  await page.locator('#pin').pressSequentially(PIN);
  await held.asked;
  await page.locator('#pin').pressSequentially(PIN);
  held.release();
  await page.locator('#report .figures').waitFor();
  assert.equal(await page.locator('#pin').inputValue(),'');
  assert.equal(host.asked.filter(path => path.endsWith('/_tt/unlock')).length,6);
  assert.deepEqual(host.errors,[]);
});

test('a tree layer that doesn\u2019t come is named, and a switch asks for it again', async t => {
  const { host, tab } = await start(t);
  const page = await tab();
  host.wait['/map/report/dead.json'] = () => 503;
  await click(page,'Report, locked');
  await page.locator('#pin').pressSequentially(PIN);
  await page.getByText('A tree layer is missing').first().waitFor();
  const times = () => host.asked.filter(path => path.endsWith('dead.json')).length;
  assert.equal(times(),1);
  delete host.wait['/map/report/dead.json'];
  await click(page,'Choose Tree Layers');
  await page.locator('#water').uncheck();
  await until(page,true);
  assert.equal(times(),2);
  const dead = page.getByRole('switch',{ name: 'likely dead pines' });
  await dead.uncheck();
  await dead.check();
  await until(page,true);
  assert.equal(times(),2);
  assert.equal(await page.getByText('A tree layer is missing').count(),0);
  assert.deepEqual(host.errors,[]);
});

test('the focus comes back with the report, or goes to the list its switch was in', async t => {
  const { host, tab } = await start(t);
  const page = await tab(), at = () => page.evaluate(() => document.activeElement.closest('#report,#layers')?.id);
  // The connection goes while the report is on its way.
  const held = hold(host,'/map/report.json','cut');
  await click(page,'Report, locked');
  await page.locator('#pin').pressSequentially(PIN);
  await held.asked;
  host.wait['/map/access'] = () => 'cut';
  held.release();
  await page.getByText('The report comes back by itself').waitFor();
  host.wait = {};
  await page.locator('#report .figures').waitFor();
  assert.equal(await at(),'report');
  // The access ends while another tab is in front.
  await click(page,'Choose Tree Layers');
  const other = await tab('/Creek');
  await page.waitForTimeout(200);
  host.tokens.clear();
  await page.bringToFront();
  await page.getByRole('button',{ name: 'Report, locked' }).waitFor();
  assert.equal(await at(),'layers');
  await other.close();
  assert.deepEqual(host.errors,[]);
});

test('only the newest lock says that it isn\u2019t confirmed', async t => {
  const { host, tab } = await start(t);
  const page = await tab();
  await unlock(page);
  const held = hold(host,'/_tt/logout',503,true);
  await click(page,'Lock Report');
  await held.asked;
  await page.locator('#info').click();
  await page.getByRole('link',{ name: 'Lock Report' }).click();
  await ended(host,page);
  // The older one gets no answer at all.
  host.wait['/map/access'] = () => 503;
  held.release();
  await page.waitForTimeout(300);
  assert.equal(await page.getByText('didn\u2019t confirm the lock').count(),0);
  // The map key has nothing left to offer either.
  await page.locator('#info').click();
  await page.keyboard.press('Escape');
  await bare(page);
  assert.deepEqual(host.errors,[]);
});

test('on an upright phone an open tree card makes way for the line that says what is missing', async t => {
  const { host, tab } = await start(t);
  const page = await tab();
  await unlock(page);
  await click(page,'Close report');
  await page.setViewportSize({ width: 390, height: 844 });
  await click(page,'First view');
  const [x, y] = await page.evaluate(hex => {
    const c = document.querySelector('canvas'), { data } = c.getContext('2d').getImageData(0,0,c.width,c.height), want = [1,3,5].map(i => parseInt(hex.slice(i,i+2),16));
    const i = data.findIndex((_, i) => i % 4 === 0 && want.every((v, j) => Math.abs(data[i+j]-v) < 6))/4, sharp = c.width/c.clientWidth;
    return [(i % c.width)/sharp,Math.floor(i/c.width)/sharp + 2];
  },RED);
  await page.mouse.click(x,y);
  await page.locator('#detail p').first().waitFor();
  host.wait['/map/access'] = () => 'cut';
  await page.evaluate(() => { dispatchEvent(new Event('focus')); });
  await page.getByText('Report hidden until access can be checked').first().waitFor();
  assert.equal(await page.locator('#detail').isVisible(),false);
  assert.equal(await page.locator('#foot').isVisible(),true);
  host.wait = {};
  await until(page,true);
  assert.deepEqual(host.errors,[]);
});

test('reset puts back the sliders of a closed report too', async t => {
  const { host, tab } = await start(t);
  const page = await tab();
  const fades = () => page.evaluate(() => JSON.parse(localStorage.getItem('property-map-layers')).fades);
  const reset = page.getByRole('button',{ name: 'Reset All Sliders' });
  await page.evaluate(() => { localStorage.setItem('property-map-layers',JSON.stringify({ fades: { 'tree-dead': 40 } })); });
  await page.reload();
  await page.locator('#stack').click();
  // Every slider in the list stands where it began.
  assert.equal(await reset.isVisible(),false);
  await page.evaluate(() => { localStorage.setItem('property-map-layers',JSON.stringify({ fades: { 'tree-dead': 40, water: 30 } })); });
  await page.reload();
  await page.locator('#stack').click();
  await reset.click();
  assert.deepEqual(await fades(),{});
  await click(page,'Close map layers');
  await unlock(page);
  await click(page,'Choose Tree Layers');
  assert.equal(await page.locator('.more .row',{ has: page.locator('#tree-dead') }).locator('[type=range]').inputValue(),'0');
  assert.deepEqual(host.errors,[]);
});

test('without the access script the button leads to the full report', async t => {
  const { host, tab, base } = await start(t);
  host.wait['/map/access.mjs'] = () => 404;
  const page = await tab();
  // The link that locks is there for an access from elsewhere.
  await page.locator('#info').click();
  assert.equal(await page.getByRole('link',{ name: 'Lock Report' }).isVisible(),true);
  // It opens no panel here and doesn\u2019t say so.
  await page.keyboard.press('Escape');
  for (const name of ['aria-expanded','aria-controls']) assert.equal(await page.locator('#reports').getAttribute(name),null);
  await page.locator('#reports').click();
  await page.waitForURL(base + '/old');
  assert.deepEqual(host.errors,[]);
});

test('a page from before the report still opens its map', async t => {
  const { host, tab } = await start(t);
  host.page = page.replace(/<form id="ask"[^]*?<\/form>/,'').replace(/<p id="wait"[^]*?<\/p>/,'').replace(/<button id="(reports|more)"[^]*?<\/button>/g,'');
  assert.doesNotMatch(host.page,/id="(ask|wait|reports|more)"/);
  const old = await tab();
  assert.equal(await old.locator('#open').isVisible(),true);
  await old.locator('#info').click();
  assert.equal(await old.getByRole('link',{ name: 'Lock Report' }).isVisible(),true);
  assert.deepEqual(host.asked.filter(path => /access/.test(path)),[]);
  assert.deepEqual(host.errors,[]);
});

test('on a phone the PIN sheet lies under the bar and every button fits', async t => {
  const { host, base } = await start(t);
  const browser = await chromium.launch({ args: ['--no-sandbox'] });
  t.after(() => browser.close());
  for (const [width, height] of [[390,844],[320,568],[844,390],[700,390],[568,320],[470,400],[440,480],[360,420],[1280,800]]) {
    const context = await browser.newContext({ viewport: { width, height }, hasTouch: width < 1000, isMobile: width < 1000, deviceScaleFactor: 2 });
    const page = await context.newPage();
    page.setDefaultTimeout(5000);
    page.on('pageerror',error => host.errors.push(error.message));
    await page.goto(base + '/Orchard');
    await page.locator('canvas').waitFor();
    const fits = () => page.evaluate(() => {
      const shown = e => e.getClientRects().length > 0 && getComputedStyle(e).visibility !== 'hidden';
      const box = e => { const { left, top, right, bottom } = e.getBoundingClientRect(); return [left,top,right,bottom]; };
      const cut = [...document.querySelectorAll('#bar button,#report:not([hidden]) button,#report:not([hidden]) input')].filter(shown)
        .filter(e => e.scrollWidth > e.clientWidth + 1 || box(e)[0] < 0 || box(e)[2] > innerWidth).map(e => e.id || e.textContent);
      const parts = ['#bar','#zoom','#pick','#report'].map(s => document.querySelector(s)).filter(e => e && shown(e) && box(e)[2] > box(e)[0]);
      const over = [], low = innerHeight <= 500, asks = document.querySelector('#report').classList.contains('asking');
      // In a low window only the zoom buttons share a frame.
      if (low) parts.push(...[...document.querySelectorAll('#tools button:not(#zoom button)')].filter(shown));
      // There the sheet for the PIN takes the place of the bar.
      if (low && asks) parts.splice(parts.indexOf(document.querySelector('#bar')),1);
      for (const a of parts) for (const b of parts) if (a.id < b.id) {
        const [p, q] = [box(a),box(b)];
        if (p[0] < q[2]-1 && q[0] < p[2]-1 && p[1] < q[3]-1 && q[1] < p[3]-1) over.push(a.id + ' over ' + b.id);
      }
      return { cut, over };
    });
    assert.deepEqual(await fits(),{ cut: [], over: [] },width + ' by ' + height);
    await click(page,'Report, locked');
    const sheet = await page.locator('#report').boundingBox(), bar = await page.locator('#bar').boundingBox();
    if (height > 500) assert.ok(sheet.y >= bar.y + bar.height,width + ' by ' + height);
    // The number keys take about the lower half of an upright phone.
    if (width < height && height > 500) assert.ok((await page.locator('#unlock').boundingBox()).y + 46 < height*.56,width + ' by ' + height);
    // On its side the phone has only a strip at the top left.
    if (height <= 500) {
      const field = await page.locator('#pin').boundingBox();
      assert.ok(field.width >= 70,width + ' by ' + height);
      await page.locator('#pin').pressSequentially('1111');
      await page.getByText('That PIN didn\u2019t match').waitFor();
      for (const part of ['#pin','#answer','#unlock']) {
        const box = await page.locator(part).boundingBox();
        assert.ok(box.y + box.height < height*.37,part + ' at ' + width + ' by ' + height);
      }
      // The answer pushes the field nowhere else.
      assert.equal((await page.locator('#pin').boundingBox()).x,field.x);
      assert.equal(await page.getByLabel('4-Digit PIN').count(),1);
    }
    assert.deepEqual(await fits(),{ cut: [], over: [] },width + ' by ' + height);
    await page.locator('#pin').pressSequentially(PIN);
    await page.locator('#report .figures').waitFor();
    assert.deepEqual((await fits()).cut,[]);
    for (const e of await page.locator('#report :is(button,select,a):visible').all()) assert.ok((await e.boundingBox()).height >= 44);
    // While a slider is held on a phone, only its row covers the map.
    if (width < 781 || height < 501) {
      await click(page,'Choose Tree Layers');
      const shown = () => page.evaluate(() => [...document.querySelectorAll('#layers .row')].filter(e => e.getClientRects().length && getComputedStyle(e).visibility === 'visible').map(e => e.querySelector('[role=switch]').id));
      const all = await shown(), slider = page.locator('.more .row',{ has: page.locator('#tree-dead') }).locator('[type=range]');
      assert.ok(all.length > 5);
      await slider.dispatchEvent('pointerdown');
      assert.deepEqual(await shown(),['tree-dead']);
      // The report goes while the finger is down.
      await say(page);
      await page.getByRole('button',{ name: 'Report, locked',includeHidden: true }).waitFor({ state: 'attached' });
      await page.waitForFunction(() => !document.querySelector('.more'));
      assert.deepEqual(await shown(),all.filter(id => !id.startsWith('tree-')));
      await click(page,'Close map layers');
      await click(page,'Report, locked');
      await page.locator('#pin').pressSequentially(PIN);
      await page.locator('#report .figures').waitFor();
    }
    await click(page,'Lock Report');
    await settled(page);
    await bare(page);
    host.tries = 0;
    await context.close();
  }
  assert.deepEqual(host.errors,[]);
});
