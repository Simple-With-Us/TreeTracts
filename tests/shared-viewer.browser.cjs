// Run with Node and an existing Playwright Chromium installation.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');

function parcel(title, x, color) {
  return {
    title, color, rings: [[[x,0],[x+90,0],[x+90,120],[x,120]]],
    contours: [[340, [[x,10],[x+80,40]]]], flow: [[1,false,[[x+40,0],[x+40,120]]]], lows: [],
  };
}

const map = {
  properties: {
    meadow: parcel('Meadow',100,'#eebb35'),
    creek: parcel('Creek',-200,'#17ac99'),
    hill: parcel('Hill',0,'#fa8090'),
  },
  reportOwner: 'meadow', rasters: [], features: [], ponds: [],
  sources: 'Fictional map', credits: 'Example', aerialLabel: 'Aerial example',
  terrainLabel: 'Example terrain', flowLabel: 'Estimated flow', waterLabel: 'Example shorelines',
};
const assets = new Map(['index.html','map.css','map.mjs','shared-map.mjs','render.mjs','ponds.mjs','layers.mjs','names.mjs','tiles.mjs','tools.mjs']
  .map(name => [name,readFileSync(join(__dirname,'..','viewer',name))]));
const mime = { html: 'text/html', css: 'text/css', mjs: 'text/javascript' };

// Wait for a view.  The label for screen readers and the browser tab name every view, the
// foot of the map only a tract.  Each call says what must stand there, and '' means nothing.
function inView(page, title, foot) {
  assert.equal(typeof foot, 'string');
  return page.waitForFunction(([title, name, tab]) => {
    const label = document.querySelector('#selection');
    return !document.querySelector('main').hidden && label.textContent === name && label.hidden === !name &&
      document.querySelector('canvas').getAttribute('aria-label').startsWith(title + ' map.') &&
      document.title === tab + ' · TreeTracts';
  }, title === 'Show All' ? ['Property', foot, 'Property Map'] : [title, foot, title]);
}

// The switches are in a panel of their own.
async function layerPanel(page) {
  if (!await page.locator('#layers').isVisible()) await page.locator('#stack').click();
}
const photoLine = (page, text) => page.waitForFunction(value => document.querySelector('#photo-line').textContent.startsWith(value), text);

test('only an explicit local selection can show a protected report', async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: {width: 390, height: 844}, serviceWorkers: 'block' });
  page.setDefaultTimeout(5000);
  const errors = [];
  let locked = false, calls = 0, release;
  const slow = new Promise(resolve => { release = resolve; });
  page.on('pageerror', e => errors.push(e.message));
  await page.route('**/*',async route => {
    const { origin, pathname } = new URL(route.request().url());
    const reply = (status, body = '', contentType = 'text/plain') => route.fulfill({ status, body, contentType });
    if (origin === 'https://map.invalid') {
      if (pathname === '/map/access') return reply(locked ? 403 : 204);
      if (locked) return reply(403);
      if (pathname === '/map/map.json') return reply(200,JSON.stringify(map),'application/json');
      if (pathname === '/map/report') {
        if (++calls === 1) await slow;
        return reply(200,JSON.stringify({ text: 'Example result' }),'application/json');
      }
      const key = /^\/(meadow|hill|creek)\/?$/i.test(pathname) ? 'index.html' :
        pathname.startsWith('/map/') ? pathname.slice(5) : '';
      if (assets.has(key)) return reply(200,assets.get(key),mime[key.split('.').pop()]);
    }
    errors.push(pathname);
    return route.abort();
  });
  const click = name => page.getByRole('button',{name, exact:true}).click();
  async function ready(title) {
    await inView(page,title,'');
    assert.equal(await page.locator('#open').isVisible(), title === 'Meadow');
    assert.equal(await page.locator('#report div').textContent(),'');
  }
  for (const [slug, title] of [['cReEk','Creek'],['HILL','Hill'],['MeAdOw','Meadow']]) {
    for (const tail of ['', '/']) {
      const url = 'https://map.invalid/' + slug + tail + '?photo=Old%2FKey#Tab3';
      await page.goto(url);
      await ready(title);
      assert.equal(page.url(),url);
    }
  }
  assert.equal(calls,0);
  const request = page.waitForRequest('https://map.invalid/map/report');
  await click('Open Report');
  await request;
  // A step within the page drops a report that is still on its way.
  await page.evaluate(() => { location.hash = 'Tab4'; });
  release();
  await ready('Meadow');
  await page.goBack();
  await ready('Meadow');
  await page.goForward();
  await ready('Meadow');
  assert.equal(calls,1);
  await click('Open Report');
  await page.getByText('Example result').waitFor();
  await page.locator('canvas').click({ position: { x: 200, y: 450 } });
  assert.equal(await page.getByText('Example result').isVisible(),true);
  await click('Show All');
  await ready('Meadow');
  assert.equal(page.url(),'https://map.invalid/MeAdOw/?photo=Old%2FKey#Tab4');
  await page.goto('https://map.invalid/hill?view=all&photo=1');
  await ready('Show All');
  await click('Show All');
  await ready('Show All');
  assert.equal(page.url(),'https://map.invalid/hill?view=all&photo=1');
  await page.evaluate(() => { location.hash = 'Tab2'; });
  await ready('Show All');
  locked = true;
  await page.goBack();
  await page.getByText(/Map unavailable/).waitFor();
  assert.equal(await page.locator('main').isVisible(),false);
  assert.equal(await page.locator('#report div').textContent(),'');
  assert.equal(calls,2);
  assert.deepEqual(errors,[]);
});

test('rotated aerial masks preserve opaque interiors, holes and separated runs', async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ serviceWorkers: 'block' });
  const image = await page.evaluate(() => {
    const c = document.createElement('canvas');
    c.width = 1024; c.height = 768;
    const g = c.getContext('2d');
    g.fillStyle = '#172215'; g.fillRect(0,0,c.width,c.height);
    g.fillStyle = '#fff'; g.fillRect(90,90,20,20);
    g.fillStyle = '#030603'; g.fillRect(190,90,20,20);
    return c.toDataURL();
  });
  await page.route('**/*', route => {
    const { origin, pathname } = new URL(route.request().url());
    if (origin === 'https://map.invalid') {
      if (pathname === '/') return route.fulfill({ contentType: 'text/html', body: '<canvas></canvas>' });
      if (pathname === '/map/grid.png') {
        return route.fulfill({ contentType: 'image/png', body: Buffer.from(image.split(',')[1], 'base64') });
      }
      const key = pathname.slice(5);
      if (assets.has(key)) return route.fulfill({ contentType: 'text/javascript', body: assets.get(key) });
    }
    return route.abort();
  });
  await page.goto('https://map.invalid/');
  const result = await page.evaluate(async () => {
    const { renderer } = await import('/map/render.mjs');
    const c = document.querySelector('canvas'), g = c.getContext('2d');
    const matrix = [.7993,.01075,-.01075,.7993,13.55,7.36];
    const spans = [];
    for (let y = 0; y < 768; y++) {
      if (y >= 360 && y < 420) spans.push([y,10,470],[y,530,950]);
      else spans.push([y,10,950]);
      spans.push([y,975,1010]);
    }
    const grid = {width:1024,height:768,matrix,spans};
    const draw = renderer(c,{ properties:{}, rasters:[['grid.png',null,grid]], features:[], ponds:[] });
    await draw.load({ photo:1 });
    if (draw.status({ photo:1 })) throw new Error('No picture');
    draw({scale:1,angle:0,ox:0,oy:0},{ photo:1 },850,640);
    const pixels = g.getImageData(0,0,c.width,c.height).data;
    const toGrid = new DOMMatrix(matrix).inverse();
    let valid = 0, missing = 0, blended = 0, leaked = 0;
    for (let y = 0; y < c.height; y++) for (let x = 0; x < c.width; x++) {
      const u = (x+.5)*toGrid.a + (y+.5)*toGrid.c + toGrid.e;
      const v = (x+.5)*toGrid.b + (y+.5)*toGrid.d + toGrid.f;
      const alpha = pixels[4*(y*c.width+x)+3];
      if (v < 4 || v > 764) continue;
      if ((u > 14 && u < 946 && (u < 466 || u > 534 || v < 356 || v > 424)) ||
          (u > 979 && u < 1006)) {
        valid++;
        if (alpha !== 255) blended++;
      } else if ((u > 474 && u < 526 && v > 364 && v < 416) ||
                 (u > 954 && u < 971) || u < 6 || u > 1014) {
        missing++;
        if (alpha !== 0) leaked++;
      }
    }
    const color = x => {
      const {x: u, y: v} = new DOMMatrix(matrix).transformPoint({x,y:100});
      const i = 4*(Math.floor(v)*c.width+Math.floor(u));
      return [...pixels.slice(i,i+4)];
    };
    return { valid, missing, blended, leaked, bright:color(100), dark:color(200) };
  });
  assert(result.valid > 400000 && result.missing > 10000);
  assert.equal(result.leaked,0);
  assert.equal(result.blended,0);
  assert.deepEqual(result.bright,[255,255,255,255]);
  assert.deepEqual(result.dark,[3,6,3,255]);
  // Two overlapping neighbors must exclude their intersection as well as
  // their individual interiors.  Omitting all their optional layers is valid.
  const clipping = await page.evaluate(async () => {
    const { renderer } = await import('/map/render.mjs');
    const c = document.querySelector('canvas'), g = c.getContext('2d');
    const ring = (a,b) => [[a,10],[b,10],[b,110],[a,110]];
    const parcel = (a,b) => ({color:'#114433',rings:[ring(a,b)]});
    const draw = renderer(c,{ properties:{
      west: { ...parcel(10,100), lows:[ring(10,170)], outside:[[1,false,[[15,85],[165,85]]]] },
      first: parcel(60,120), second: parcel(90,140),
    } });
    const view = {scale:1,angle:0,ox:0,oy:0};
    const samples = (x,y,w=1) => g.getImageData(x,y,w,1).data.some((v,i) => i%4===3 && v>0);
    const row = () => [35,75,95,115,130,155].map(x => samples(x,50));
    draw(view,{lows:1,water:1},200,120);
    const lows = row();
    draw(view,{flow:1},200,120);
    const outside = [samples(20,85,30),samples(145,85,20)];
    draw(view,{},200,120);
    return {lows,outside,empty:row()};
  });
  assert.deepEqual(clipping.lows,[true,false,false,false,false,true]);
  assert.deepEqual(clipping.outside,[false,true]);
  assert.deepEqual(clipping.empty,Array(6).fill(false));

  // A neighbor's line ends at the area, and none follows the cut.
  const cut = await page.evaluate(async () => {
    const { renderer } = await import('/map/render.mjs');
    const c = document.querySelector('canvas'), g = c.getContext('2d');
    const rings = [[[10,10],[150,10],[150,60],[10,60]]], area = [[0,0],[100,0],[100,110],[0,110]];
    return [area,undefined].map(area => {
      renderer(c,{ properties:{}, parcels:{ rings, area } })({scale:1,angle:0,ox:0,oy:0},{parcels:1},200,120);
      return [[60,10],[10,35],[97,10],[103,10],[99,35],[150,35]]
        .map(([x,y]) => g.getImageData(x,y,1,1).data[3] > 0);
    });
  });
  assert.deepEqual(cut,[[true,true,true,false,false,false],[true,true,true,true,false,true]]);

  // A picture of another size than its placement is missing.
  const states = await page.evaluate(async () => {
    const { renderer } = await import('/map/render.mjs');
    return Promise.all([1024,1000].map(async width => {
      const grid = { width, height:768, matrix:[1,0,0,1,0,0], spans:[[0,0,9]] };
      const draw = renderer(document.createElement('canvas'),{ properties:{}, rasters:[['grid.png',null,grid]] });
      const before = draw.status({ photo:1 });
      await draw.load({ photo:1 });
      return [before,draw.status({ photo:1 }),draw.status({ relief:1 })].map(state => state ?? '');
    }));
  });
  assert.deepEqual(states,[['','',''],['','missing','']]);
});

async function fixturePage(t, viewport, serveMap) {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport, serviceWorkers: 'block' });
  page.setDefaultTimeout(5000);
  await page.route('**/*', route => {
    const { origin, pathname } = new URL(route.request().url());
    if (origin !== 'https://map.invalid') return route.abort();
    if (pathname === '/map/access' || pathname === '/map/map.json') return serveMap(route, pathname);
    const key = pathname === '/meadow' ? 'index.html' : pathname.slice(5);
    if (assets.has(key)) return route.fulfill({ contentType: mime[key.split('.').pop()], body: assets.get(key) });
    return route.abort();
  });
  await page.goto('https://map.invalid/meadow');
  return page;
}

test('a kept page retries a rejected map only after a fresh access grant', async t => {
  const requests = [];
  let grants = 0, maps = 0;
  const page = await fixturePage(t, { width: 390, height: 844 }, (route, pathname) => {
    requests.push(pathname);
    if (pathname === '/map/access') return route.fulfill({ status: ++grants === 2 ? 403 : 204 });
    if (++maps === 1) return route.fulfill({ status: 503 });
    return route.fulfill({ json: map });
  });
  const unavailable = page.getByText(/Map unavailable/);
  const restore = () => page.evaluate(() => {
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
  });
  const leave = () => page.evaluate(() => {
    window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));
    return [document.querySelector('#status').textContent,document.querySelector('main').hidden];
  });
  await unavailable.waitFor();
  await restore();
  await unavailable.waitFor();
  assert.equal(await page.locator('main').isVisible(), false);
  assert.equal(maps, 1);
  await restore();
  await inView(page,'Meadow','');
  assert.deepEqual(requests, ['/map/access', '/map/map.json', '/map/access', '/map/access', '/map/map.json']);
  // A page that the browser keeps has nothing of the map on it, and says why.
  assert.deepEqual(await leave(),['Checking access…',true]);
  await restore();
  await inView(page,'Meadow','');
});

test('a map is in use before its pictures arrive, keeps their order and says when one is missing', async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 500, height: 500 }, serviceWorkers: 'block' });
  page.setDefaultTimeout(5000);
  const everything = [-300,-300,900,900], held = {}, gates = {}, errors = [];
  const hold = name => { gates[name] = new Promise(resolve => { held[name] = resolve; }); };
  ['under.webp','over.webp','gone.webp'].forEach(hold);
  let missing = true, asked = 0;
  page.on('pageerror', e => errors.push(e.message));
  const color = name => ({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9">' +
    `<rect width="9" height="9" fill="${name}"/></svg>` });
  await page.route('**/*', async route => {
    const { origin, pathname } = new URL(route.request().url()), key = pathname.slice(5);
    if (origin !== 'https://map.invalid') return route.abort();
    if (pathname === '/map/access') return route.fulfill({ status: 204 });
    if (pathname === '/map/map.json') return route.fulfill({ json: { ...map, rasters: [
      ['far.png',[5000,5000,9,9]], ['under.webp',everything], ['over.webp',[-300,-300,445,900]], ['gone.webp',everything],
    ] } });
    if (key === 'gone.webp') asked++;
    await gates[key];
    if (key === 'gone.webp' && missing) return route.fulfill({ status: 404 });
    if (/webp$|png$/.test(key)) return route.fulfill(color({ 'under.webp': '#f00', 'over.webp': '#0f0' }[key] ?? '#00f'));
    if (assets.has(key)) return route.fulfill({ contentType: mime[key.split('.').pop()], body: assets.get(key) });
    return route.fulfill({ contentType: 'text/html', body: assets.get('index.html') });
  });
  const caption = text => photoLine(page,text);
  const lack = () => page.locator('#lack').textContent();
  // The upper corners, without lines or outlines.
  const seen = (...pixels) => page.waitForFunction(values => {
    const c = document.querySelector('canvas');
    return [3,c.width-4].every((x, i) => [...c.getContext('2d').getImageData(x,3,1,1).data].join() === values[i]);
  }, pixels);
  await page.addInitScript(() => {
    const { decode } = HTMLImageElement.prototype;
    window.tries = window.settled = 0;
    HTMLImageElement.prototype.decode = function() {
      window.tries++;
      return decode.call(this).finally(() => { window.settled++; });
    };
  });
  const [none, red, green, blue] = ['0,0,0,0','255,0,0,255','0,255,0,255','0,0,255,255'];
  await page.goto('https://map.invalid/meadow');
  await page.locator('main').waitFor();
  await caption('Loading pictures…');
  await seen(none,none);
  // Another layer doesn't ask again for a picture on its way.  Terrain comes when
  // somebody wants it.
  await layerPanel(page);
  await page.locator('#contour').check();
  await page.locator('#contour').uncheck();
  assert.equal(await page.evaluate(() => window.tries), 3);
  await page.locator('#relief').check();
  assert.equal(await page.evaluate(() => window.tries), 4);
  await page.locator('#relief').uncheck();
  assert.equal(await lack(), '');
  held['over.webp']();
  await seen(green,none);
  // It is told while another picture is still on its way.
  held['gone.webp']();
  await caption('A picture is missing');
  assert.match(await lack(), /A picture is missing/);
  // The one that comes late still goes below.
  held['under.webp']();
  await seen(green,red);
  await inView(page,'Meadow','');

  const back = async () => {
    await page.evaluate(() => { window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })); });
    await page.locator('main').waitFor();
  };
  // Every change of layers tries again.  The line stays the same meanwhile.
  asked = 0;
  await layerPanel(page);
  const done = await page.evaluate(() => window.settled), answered = count => page.waitForFunction(n => window.settled >= n,done+count);
  await page.locator('#contour').check();
  await answered(1);
  await caption('A picture is missing');
  await page.locator('#contour').uncheck();
  await answered(2);
  await caption('A picture is missing');
  assert.equal(asked, 2);

  // Coming back tries again.  A printout doesn't change under way.
  missing = false;
  hold('gone.webp');
  await back();
  await caption('Loading pictures…');
  const settled = await page.evaluate(() => {
    window.dispatchEvent(new Event('beforeprint'));
    return window.settled;
  });
  held['gone.webp']();
  await page.waitForFunction(before => window.settled > before, settled);
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await caption('Loading pictures…');
  await seen(green,red);
  await page.evaluate(() => { window.dispatchEvent(new Event('afterprint')); });
  await caption('Aerial example');
  await seen(blue,blue);
  assert.equal(await lack(), '');
  assert.equal(asked, 3);
  assert.deepEqual(errors, []);
});

test('a public map with a missing picture comes back without asking for anything else', async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 500, height: 500 }, serviceWorkers: 'block' });
  page.setDefaultTimeout(5000);
  const asked = [], errors = [], square = '<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"><rect width="9" height="9" fill="#00f"/></svg>';
  let missing = true;
  page.on('pageerror', e => errors.push(e.message));
  const html = assets.get('index.html').toString().replace('<html ','<html data-public-map data-report-path="/meadow/report/" ');
  const data = { ...map, rasters: [['here.webp',[-300,-300,900,900]], ['gone.webp',[-300,-300,900,900]]],
    entrances: [{ path: 'West', property: 'meadow', ring: 0, title: 'Tract 1' },
      ...['meadow','creek','hill'].map(id => ({ path: id, property: id }))] };
  await page.route('**/*', route => {
    const { origin, pathname } = new URL(route.request().url()), key = pathname.slice(5);
    if (origin !== 'https://map.invalid') return route.abort();
    asked.push(pathname);
    if (key === 'map.json') return asked.filter(path => path === pathname).length > 1 ? route.abort() : route.fulfill({ json: data });
    if (key === 'gone.webp' && missing) return route.fulfill({ status: 404 });
    if (key.endsWith('.webp')) return route.fulfill({ contentType: 'image/svg+xml', body: square });
    if (assets.has(key)) return route.fulfill({ contentType: mime[key.split('.').pop()], body: assets.get(key) });
    return route.fulfill({ contentType: 'text/html', body: html });
  });
  async function shows(title, foot, caption) {
    await inView(page,title,foot);
    await photoLine(page,caption);
  }
  await page.goto('https://map.invalid/West');
  await shows('Tract 1','Tract 1','A picture is missing');
  // Only a switch asks again for what didn't come, never a slider.
  const tries = asked.length;
  await layerPanel(page);
  for (const value of [1,100,99,100,0]) await slide(page,'water',value);
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.equal(asked.length, tries);
  await page.evaluate(() => { history.pushState(null,'','/Creek'); dispatchEvent(new PopStateEvent('popstate')); });
  await shows('Creek','','A picture is missing');
  asked.length = 0;
  asked.push('/map/map.json');
  await page.goBack();
  await shows('Tract 1','Tract 1','A picture is missing');
  assert.deepEqual(asked,['/map/map.json','/map/gone.webp']);
  // The browser kept the page while another one was open.
  await Promise.all([page.waitForRequest('**/map/gone.webp'),page.evaluate(() => {
    window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
  })]);
  await shows('Tract 1','Tract 1','A picture is missing');
  missing = false;
  await page.goForward();
  await shows('Creek','','Aerial example');
  assert.deepEqual(asked.slice(2),['/map/gone.webp','/map/gone.webp']);
  await page.goBack();
  await shows('Tract 1','Tract 1','Aerial example');
  assert.equal(asked.length,4);
  assert.deepEqual(errors,[]);
});

test('a layer that shows for the first time through its slider asks for nothing that failed', async t => {
  const asked = [], count = key => asked.filter(path => path === key).length;
  const data = { ...layered, rasters: [['terrain-7.png',[0,0,400,400]],['base.webp',[0,0,400,400]]],
    tiles: [{ name: 'field-1', area: [0,0,400,400], levels: [{ size: 400, from: .01 }] }] };
  // The fixture refuses every picture.
  const page = await fixturePage(t, { width: 900, height: 700 }, (route, pathname) =>
    pathname === '/map/access' ? route.fulfill({ status: 204 }) : route.fulfill({ json: data }));
  page.on('request', request => asked.push(new URL(request.url()).pathname));
  const settled = () => page.waitForFunction(() => document.querySelector('#photo-line').textContent.startsWith('A picture is missing'));
  const base = '/map/base.webp', piece = '/map/tiles/field-1/0/0_0.webp', terrain = '/map/terrain-7.png';
  await settled();
  await layerPanel(page);
  await page.locator('#relief').check();
  await slide(page,'relief',100);
  await page.reload();
  await settled();
  await layerPanel(page);
  asked.length = 0;
  const comes = (path, act) => Promise.all([page.waitForRequest('**' + path),act()]);
  await comes(piece,() => page.locator('#relief').check());
  await settled();
  // The switch asks again for what failed, but the terrain can't be seen yet.
  assert.deepEqual([base,piece,terrain].map(count), [1,1,0]);
  await comes(terrain,() => slide(page,'relief',99));
  for (const value of [100,50,100,0]) await slide(page,'relief',value);
  await settled();
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.deepEqual([base,piece,terrain].map(count), [1,1,1]);
  await comes(piece,() => page.locator('#contour').check());
  await settled();
  assert.deepEqual([base,piece,terrain].map(count), [2,2,2]);
});

test('compact controls and contour captions leave the camera usable through resize and north reset', async t => {
  const data = {
    ...map,
    properties: {
      ...map.properties,
      hill: { ...map.properties.hill, rings: [[[130,48],[160,48],[160,72],[130,72]]] },
    },
    terrainLabel: '2017 terrain', flowLabel: 'Estimated flow', contourLabel: 'Contours',
  };
  const page = await fixturePage(t, { width: 320, height: 440 }, (route, pathname) =>
    pathname === '/map/access' ? route.fulfill({ status: 204 }) : route.fulfill({ json: data }));
  await page.locator('main').waitFor();
  const layout = await page.evaluate(() => {
    const root = document.documentElement;
    const labels = [...document.querySelectorAll('#bar button, #tools button, #foot, #open')]
      .filter(el => el.getClientRects().length).map(el => {
        const r = el.getBoundingClientRect(), p = el.parentElement.getBoundingClientRect();
        return { left:Math.max(p.left,r.left), right:Math.min(p.right,r.right), top:r.top, bottom:r.bottom };
      }).filter(r => r.right > r.left);
    const overlaps = labels.some((a, i) => labels.slice(i + 1).some(b =>
      a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom));
    return { width: root.scrollWidth, height: root.scrollHeight, overlaps };
  });
  assert.deepEqual(layout, { width: 320, height: 440, overlaps: false });
  await layerPanel(page);
  for (const id of ['relief', 'flow', 'lows', 'water']) await page.locator('#' + id).uncheck();
  await page.locator('#contour').check();
  await page.getByRole('button', { name: 'Close map layers' }).click();
  const caption = await page.locator('#caption').textContent();
  assert.match(caption, /Contours/i);
  assert.doesNotMatch(caption, /flow|drainage/i);

  const canvas = page.locator('canvas');
  const marker = () => canvas.evaluate(async c => {
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    // Measure the opaque pink outline of the small interior parcel in canvas pixels.
    const { width, height } = c;
    const pixels = c.getContext('2d').getImageData(0, 0, width, height).data;
    let left = width, top = height, right = -1, bottom = -1;
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const i = 4 * (y * width + x);
      if (pixels[i] !== 250 || pixels[i + 1] !== 128 || pixels[i + 2] !== 144 || pixels[i + 3] !== 255) continue;
      left = Math.min(left,x); top = Math.min(top,y); right = Math.max(right,x); bottom = Math.max(bottom,y);
    }
    return {
      canvasHeight: height, width: right - left, height: bottom - top,
      x: (left + right - width) / 2, y: (top + bottom - height) / 2,
    };
  });
  const near = (actual, expected) => assert(Math.abs(actual - expected) <= 2, `${actual} differs from ${expected}`);
  const fitted = await marker();
  const toolsLeft = await page.locator('#tools').evaluate(el => el.offsetLeft);
  near(fitted.x, (toolsLeft - 320) / 2);
  await page.getByRole('button', { name: 'Map Key' }).click();
  await page.getByRole('button', { name: 'First view' }).click();
  assert.equal(await page.locator('#key').isVisible(), false);
  const center = async () => {
    const bounds = await canvas.boundingBox();
    return { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
  };
  assert(fitted.width > 0);
  await page.getByRole('button', { name: 'Zoom in' }).click();
  const { x, y } = await center();
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 22, y + 18);
  await page.mouse.up();
  const moved = await marker();
  assert(moved.width > 1.4 * fitted.width);
  near(moved.x - fitted.x * 1.6, 22);
  near(moved.y - fitted.y * 1.6, 18);

  await page.setViewportSize({ width: 320, height: 600 });
  const resized = await marker();
  assert(resized.canvasHeight > moved.canvasHeight);
  for (const key of ['width', 'height', 'x', 'y']) near(resized[key], moved[key]);

  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 2 });
  const anchor = await center();
  const touch = (type, dx, dy) => cdp.send('Input.dispatchTouchEvent', {
    type, touchPoints: type === 'touchEnd' ? [] : [
      { id: 1, x: anchor.x - dx, y: anchor.y - dy },
      { id: 2, x: anchor.x + dx, y: anchor.y + dy },
    ],
  });
  const angle = () => page.locator('#north svg').evaluate(el => {
    const transform = getComputedStyle(el).transform;
    return transform === 'none' ? 0 : new DOMMatrix(transform).b;
  });
  const compass = page.getByRole('button', { name: 'Keep north up' });
  const look = () => compass.evaluate(el => getComputedStyle(el).backgroundColor);
  const twist = async () => {
    await touch('touchStart', 30, 0);
    await touch('touchMove', 24, 18);
    await touch('touchEnd');
    return marker();
  };
  // North stays up from the start.  The same two fingers still zoom.
  assert.equal(await compass.getAttribute('aria-pressed'), 'true');
  const on = await look(), still = await twist();
  assert.equal(await angle(), 0);
  for (const key of ['width', 'height', 'x', 'y']) near(still[key], resized[key]);
  await touch('touchStart', 30, 0);
  await touch('touchMove', 48, 36);
  await touch('touchEnd');
  near((await marker()).width, resized.width * 2);
  assert.equal(await angle(), 0);
  await touch('touchStart', 48, 36);
  await touch('touchMove', 30, 0);
  await touch('touchEnd');
  near((await marker()).width, resized.width);
  // Switched off it lets them turn the map, and only its color says so.
  const words = await page.locator('main').innerText();
  await compass.click();
  assert.equal(await compass.getAttribute('aria-pressed'), 'false');
  assert.notEqual(await look(), on);
  assert.equal(await page.locator('main').innerText(), words);
  await twist();
  assert(Math.abs(await angle()) > 0.1);
  // Switched on again it brings north back up.
  await compass.click();
  const north = await marker();
  assert.equal(await look(), on);
  assert.equal(await angle(), 0);
  near(north.width, resized.width);
  near(north.height, resized.height);
  near(north.x, resized.x);
  near(north.y, resized.y);
});

test('the right mouse button turns the map only while the compass is off', async t => {
  const page = await fixturePage(t, { width: 1000, height: 700 }, (route, pathname) =>
    pathname === '/map/access' ? route.fulfill({ status: 204 }) : route.fulfill({ json: map }));
  await page.locator('main').waitFor();
  const turned = () => page.locator('#north svg').evaluate(el => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(el.style.transform)))));
  const menus = () => page.evaluate(() => window.menus);
  await page.evaluate(() => { window.menus = []; addEventListener('contextmenu',e => window.menus.push(e.defaultPrevented)); });
  const drag = async () => {
    await page.mouse.move(400,350);
    await page.mouse.down({ button: 'right' });
    await page.mouse.move(520,350,{ steps: 4 });
    await page.mouse.up({ button: 'right' });
    return turned();
  };
  assert.equal(await drag(), '');
  await page.locator('#north').click();
  assert.match(await drag(), /^rotate\(0\.7\d*rad\)$/);
  // A finger that taps meanwhile doesn't end it.
  await page.mouse.move(400,350);
  await page.mouse.down({ button: 'right' });
  const first = await turned();
  await page.locator('canvas').evaluate(element => {
    element.setPointerCapture = () => {};
    for (const type of ['pointerdown','pointerup']) element.dispatchEvent(new PointerEvent(type,{ pointerId: 77, clientX: 300, clientY: 300, button: 0, bubbles: true, pointerType: 'touch' }));
    delete element.setPointerCapture;
  });
  await page.mouse.move(440,350);
  await page.mouse.up({ button: 'right' });
  assert.notEqual(await turned(), first);
  // After the button is up the mouse moves freely.
  const before = await turned();
  await page.mouse.move(600,350);
  assert.equal(await turned(), before);
  await page.locator('#north').click();
  assert.equal(await turned(), '');
  // The menu of the browser only stays away while it would be in the way.
  assert.deepEqual(await menus(), [false,true,true]);
});

test('keys open and close the notes and the map key, and a long name stays inside a phone', async t => {
  const data = {
    ...map,
    properties: { ...map.properties, meadow: { ...map.properties.meadow, title: 'Meadow With a Name Much Too Long for a Phone' } },
    // Under the center of the canvas, a little to the right of the parcel's own center.
    features: [{ kind: 'portal', ring: [[154,60]], note: 'Example culvert, seen in 2026' }],
  };
  const page = await fixturePage(t, { width: 390, height: 844 }, (route, pathname) =>
    pathname === '/map/access' ? route.fulfill({ status: 204 }) : route.fulfill({ json: data }));
  await page.locator('main').waitFor();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
  const active = () => page.evaluate(() => document.activeElement.id || document.activeElement.tagName);
  await page.locator('#fit').focus();
  assert.equal(await page.locator('#aim').isVisible(), false);
  await page.locator('canvas').focus();
  assert.equal(await page.locator('#aim').isVisible(), true);
  await page.keyboard.press('Enter');
  await page.getByText('Example culvert, seen in 2026').waitFor();
  assert.equal(await active(), 'detail');
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#detail').isVisible(), false);
  assert.equal(await active(), 'CANVAS');
  // All in one frame, so Enter has to look at the moved map.
  await page.locator('canvas').evaluate(el => {
    for (const key of ['ArrowRight','ArrowRight','Enter']) el.dispatchEvent(new KeyboardEvent('keydown',{ key }));
  });
  assert.equal(await page.locator('#detail').isVisible(), false);
  // The browser keeps its own shortcuts.  None of them moves the map.
  assert.deepEqual(await page.locator('canvas').evaluate(el => [{ key: 'ArrowRight' },{ key: 'ArrowRight', altKey: true },
    { key: '-', ctrlKey: true },{ key: 'ArrowLeft', metaKey: true },{ key: 'ArrowLeft' }].map(keys =>
    el.dispatchEvent(new KeyboardEvent('keydown',{ ...keys, cancelable: true })))),[false,true,true,true,false]);
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Enter');
  await page.getByText('Example culvert, seen in 2026').waitFor();
  assert.equal(await page.locator('#detail').evaluate(el => getComputedStyle(el).outlineStyle), 'solid');
  await page.keyboard.press('Escape');

  const info = page.getByRole('button', { name: 'Map Key', exact: true });
  await info.focus();
  await page.keyboard.press('Enter');
  assert.equal(await active(), 'key');
  assert.equal(await info.getAttribute('aria-expanded'), 'true');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  assert.equal(await page.locator('#key').isVisible(), false);
  assert.equal(await active(), 'info');
  assert.equal(await info.getAttribute('aria-expanded'), 'false');
  // The focus returns from beyond the last control too, but not from another one.
  await page.keyboard.press('Enter');
  await page.evaluate(() => document.activeElement.blur());
  await page.keyboard.press('Escape');
  assert.equal(await active(), 'info');
  await page.keyboard.press('Enter');
  await page.locator('#fit').focus();
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#key').isVisible(), false);
  assert.equal(await active(), 'fit');
});

test('a tap opens the notes and keeps them open, also under the close button', async t => {
  // The lines around it leave room to drag the map.
  const data = { ...map, features: [{ kind: 'portal', ring: [[154,60]], note: 'Example culvert, seen in 2026' }],
    parcels: { label: 'ExampleCAD', caption: 'Example lines', source: 'Fictional', rings: [[[-900,-900],[900,-900],[900,900],[-900,900]]] } };
  const page = await fixturePage(t, { width: 390, height: 844 }, (route, pathname) =>
    pathname === '/map/access' ? route.fulfill({ status: 204 }) : route.fulfill({ json: data }));
  await page.locator('main').waitFor();
  // The panel opens at the foot of a phone, where these would take the tap.
  await page.addStyleTag({ content: '#foot, #open { visibility: hidden }' });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true });
  const bounds = await page.locator('canvas').boundingBox();
  const middle = [bounds.x + bounds.width/2, bounds.y + bounds.height/2];
  async function tapped([x, y]) {
    await page.evaluate(() => { clicks = 0; addEventListener('click',() => { clicks++; },{ once: true }); });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await page.waitForFunction(() => clicks);
    await page.getByText('Example culvert, seen in 2026').waitFor();
    assert.equal(await page.evaluate(() => document.activeElement.id), 'detail');
  }
  await tapped(middle);
  const close = await page.getByRole('button', { name: 'Close details' }).boundingBox();
  await page.keyboard.press('Escape');
  const corner = [close.x + close.width/2, close.y + close.height/2];
  await page.mouse.move(...middle);
  await page.mouse.down();
  await page.mouse.move(...corner, { steps: 3 });
  await page.mouse.up();
  assert.equal(await page.locator('#detail').isVisible(), false);
  await tapped(corner);
  // A tap in the frame of a move looks at the moved map.
  await page.keyboard.press('Escape');
  await page.evaluate(() => addEventListener('click',() => {
    for (let n = 0; n < 6; n++) document.querySelector('canvas').dispatchEvent(new KeyboardEvent('keydown',{ key: 'ArrowRight' }));
  },{ capture: true, once: true }));
  // Every paint starts by clearing the canvas.
  await page.evaluate(() => {
    const context = document.querySelector('canvas').getContext('2d'), clear = context.clearRect;
    paints = 0;
    context.clearRect = (...area) => { paints++; clear.apply(context,area); };
  });
  const painted = () => page.evaluate(() => new Promise(resolve =>
    requestAnimationFrame(() => requestAnimationFrame(() => resolve(paints)))));
  await page.mouse.click(...corner);
  assert.equal(await page.locator('#detail').isVisible(), false);
  assert.equal(await painted(), 1);
  // Without a move there is nothing to paint.
  await page.mouse.click(...corner);
  assert.equal(await painted(), 1);
  // An empty spot closes the map key.
  const info = page.getByRole('button', { name: 'Map Key', exact: true });
  await info.click();
  assert.equal(await page.locator('#key').isVisible(), true);
  await page.mouse.click(bounds.x + 20, bounds.y + 200);
  assert.equal(await page.locator('#key').isVisible(), false);
  assert.equal(await info.getAttribute('aria-expanded'), 'false');
});

test('the controls name no property, keep apart and stay on the screen at every size', async t => {
  const names = { meadow: 'Meadow Farm', creek: 'Orchard Property', hill: 'Hilltop Property' };
  const properties = Object.fromEntries(Object.entries(map.properties).map(([id, item]) => [id,{ ...item, title: names[id] }]));
  const page = await fixturePage(t, { width: 320, height: 568 }, (route, pathname) =>
    pathname === '/map/access' ? route.fulfill({ status: 204 }) : route.fulfill({ json: { ...map, properties, latlon: [40,0,-1e-5,-90,1e-5,0] } }));
  await page.locator('main').waitFor();
  for (const name of Object.values(names)) assert.equal(await page.getByText(name).count(), 0);
  // Upright, low, on its side with a notch at both ends, tablets and desks.
  for (const [width, height, notch] of [[320,700,0],[320,460,0],[440,300,0],[568,280,0],[412,400,0],[567,400,0],[390,700,0],[430,700,0],[760,700,0],[900,700,0],[901,700,0],
    [568,320,0],[667,375,0],[812,375,47],[844,390,47],[768,1024,0],[834,1112,0],[1280,700,0],[1280,520,0],[1920,1080,0]]) {
    await page.setViewportSize({ width, height });
    await page.evaluate(px => {
      for (const side of ['--left','--right']) document.documentElement.style.setProperty(side,px ? px + 'px' : '');
    }, notch);
    const boxes = () => page.locator('#bar button:visible, #tools button:visible, #foot:visible, #open:visible, #layers:visible').evaluateAll(all =>
      all.map(el => [el.id || el.textContent,el.getBoundingClientRect()]).map(([id, r]) => [id,r.left,r.top,r.right,r.bottom]));
    for (const panel of [false,true]) {
      if (panel) await layerPanel(page);
      const list = await boxes(), at = `${panel ? 'with layers ' : ''}at ${width} by ${height}`;
      for (const [id, left, top, right, bottom] of list) {
        assert(left >= (id === 'layers' ? 0 : notch) && right <= width - (id === 'layers' ? 0 : notch) && top >= 0 && bottom <= height, `${id} leaves the screen ${at}`);
        if (id !== 'foot' && id !== 'layers') assert(right-left >= 44 && bottom-top >= 44, `${id} is small ${at}`);
      }
      // On a phone the zoom buttons are at the bottom right, no wider than the others.
      if (!panel && height > 320 && (width <= 780 || height <= 500)) {
        const [plus, minus, north] = ['plus','minus','north'].map(id => list.find(b => b[0] === id));
        for (const zoom of [plus,minus]) assert.deepEqual([zoom[1],zoom[3]], [north[1],north[3]], `zoom sticks out ${at}`);
        assert.equal(north[3], Math.max(...list.map(b => b[3])), `a gap beside the compass ${at}`);
        assert.equal(plus[4], minus[2]);
        assert(minus[4] > height-100, `zoom is too high ${at}`);
      }
      list.forEach((a, i) => list.slice(i+1).forEach(b => assert(
        a[1] >= b[3]-.5 || b[1] >= a[3]-.5 || a[2] >= b[4]-.5 || b[2] >= a[4]-.5 || (panel && [a[0],b[0]].includes('layers')), `${a[0]} covers ${b[0]} ${at}`)));
    }
    await page.getByRole('button', { name: 'Close map layers' }).click();
  }
  // In a low window the zoom buttons are side by side, and in the lowest one they are
  // gone and the foot gets their room.  It never runs under Open Report, whose words stay
  // inside it in a wide font too, which the wider spacing stands for, and in a large one,
  // such as the smallest size a visitor allows in the browser.
  const room = () => page.locator('#foot').evaluate(el => {
    el.style.width = '999px';
    const { width } = el.getBoundingClientRect();
    el.style.width = '';
    return width;
  });
  for (const [open, font, style] of [[true,'',''],[true,' in a wide font','letter-spacing: 2px'],[true,' in a large font','font-size: 24px'],[false,'','']]) {
    await page.locator('#open').evaluate((el, [open, style]) => { el.hidden = !open; el.style.cssText = style; }, [open,style]);
    for (const [width, height, zoom, free, kept] of [[440,420,'above',54,154],[440,320,'beside',98,154],[440,300,'beside',98,154],[440,260,'gone',0,154],[340,420,'above',54,140]]) {
      await page.setViewportSize({ width, height });
      const [plus, minus, foot, report] = await page.evaluate(() => {
        const foot = document.querySelector('#foot');
        foot.style.width = '999px';
        const boxes = ['#plus','#minus','#foot','#open'].map(s => document.querySelector(s)).map(el => el.getClientRects().length ? el.getBoundingClientRect().toJSON() : null);
        foot.style.width = '';
        return boxes;
      });
      const at = `at ${width} by ${height}${open ? ` with Open Report${font}` : ''}`;
      if (zoom === 'gone') assert.deepEqual([plus,minus], [null,null], at);
      else if (zoom === 'beside') assert(plus.top === minus.top && minus.left >= plus.right, `zoom isn't side by side ${at}`);
      else assert(plus.left === minus.left && minus.top >= plus.bottom, `zoom isn't one above the other ${at}`);
      assert.equal(foot.width, width - 20 - (open ? kept : free), `room for the foot ${at}`);
      if (open) {
        assert(foot.right <= report.left, `the foot runs under Open Report ${at}`);
        if (minus) assert(minus.bottom <= report.top, `Open Report reaches the zoom ${at}`);
        assert(await page.locator('#open').evaluate(el => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight), `Open Report is too small for its words ${at}`);
      }
    }
  }
  // While the layer list is open on a phone, Open Report is away and the foot keeps no room
  // for it.  On an upright one the foot has the whole width above the list.
  await page.locator('#open').evaluate(el => { el.hidden = false; });
  await layerPanel(page);
  for (const [width, height, free] of [[390,844,28],[340,640,28],[844,390,20 + 54],[340,420,20 + 54]]) {
    await page.setViewportSize({ width, height });
    assert.equal(await page.locator('#open').isVisible(), false);
    assert.equal(await room(), width - free, `room for the foot beside the layer list at ${width} by ${height}`);
  }
});

test('print media exit restores the camera with early or missing afterprint and allows gestures', async t => {
  const screen = { width: 390, height: 844 };
  const page = await fixturePage(t,screen,(route, pathname) =>
    pathname === '/map/access' ? route.fulfill({ status: 204 }) : route.fulfill({ json: map }));
  await page.locator('main').waitFor();
  await page.getByRole('button',{name:'Zoom in'}).click();
  const measure = () => page.locator('canvas').evaluate(async c => {
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const r = c.getBoundingClientRect();
    return { aspect: r.width/r.height, bitmap: c.width/c.height, scale: document.querySelector('#scale').outerHTML };
  });
  const before = await measure();
  await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')));
  await page.emulateMedia({media:'print'});
  for (const size of [{width:1056,height:816},{width:816,height:1056}]) {
    await page.setViewportSize(size);
    const printed = await measure();
    assert(Math.abs(printed.aspect/printed.bitmap - 1) < .005);
    assert.equal(printed.bitmap,before.bitmap);
  }
  await page.emulateMedia({media:'screen'});
  await page.setViewportSize(screen);
  // A dismissed print dialog can switch media back without firing afterprint.  The
  // preserved screen view must resume drawing and accept input.
  assert.deepEqual(await measure(),before);
  await page.getByRole('button',{name:'Zoom in'}).click();
  const zoomed = await measure();
  assert.notEqual(zoomed.scale,before.scale);
  const canvas = page.locator('canvas');
  const image = await canvas.evaluate(c => c.toDataURL());
  await page.evaluate(() => {
    window.dispatchEvent(new Event('beforeprint'));
    window.dispatchEvent(new Event('afterprint'));
  });
  assert.equal(await canvas.evaluate(c => c.toDataURL()),image);
  // The dialog can send afterprint while the print layout is still active.
  await page.emulateMedia({media:'print'});
  await page.evaluate(() => {
    if (!matchMedia('print').matches) throw new Error('Expected print media');
    window.dispatchEvent(new Event('beforeprint'));
    window.dispatchEvent(new Event('afterprint'));
  });
  await measure();
  await page.emulateMedia({media:'screen'});
  assert.deepEqual(await measure(),zoomed);
  assert.equal(await canvas.evaluate(c => c.toDataURL()),image);
  const bounds = await canvas.boundingBox();
  const x = bounds.x + bounds.width/2, y = bounds.y + bounds.height/2;
  await page.mouse.move(x,y);
  await page.mouse.down();
  await page.mouse.move(x+24,y+18);
  await page.mouse.up();
  await measure();
  assert.notEqual(await canvas.evaluate(c => c.toDataURL()),image);
});

test('fit uses the canvas width when the tools have no layout box', async t => {
  const page = await fixturePage(t,{width:390,height:844},(route, pathname) =>
    pathname === '/map/access' ? route.fulfill({status:204}) : route.fulfill({json:map}));
  await page.locator('main').waitFor();
  const canvas = page.locator('canvas');
  const meadowWidth = () => canvas.evaluate(async c => {
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const {width,height} = c, pixels = c.getContext('2d').getImageData(0,0,width,height).data;
    let left = width, right = -1;
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const i = 4*(y*width+x);
      if (pixels[i] === 238 && pixels[i+1] === 187 && pixels[i+2] === 53 && pixels[i+3] === 255) {
        left = Math.min(left,x); right = Math.max(right,x);
      }
    }
    return right-left;
  });
  const withTools = await meadowWidth();
  assert(withTools > 0);
  await page.locator('#tools').evaluate(el => { el.style.display = 'none'; });
  assert.equal(await page.locator('#tools').evaluate(el => el.offsetParent),null);
  await canvas.focus();
  await page.keyboard.press('Home');
  const withoutTools = await meadowWidth();
  assert(withoutTools > withTools+15);
  assert(Math.abs(withoutTools-(390-28)) <= 8, `unexpected full-width fit: ${withoutTools}`);
});

test('public entrances fit a tract and navigate to the protected report only on click', async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 800, height: 640 }, serviceWorkers: 'block' });
  page.setDefaultTimeout(5000);
  const tract = [[900,0],[960,0],[960,100],[900,100]];
  const data = {
    ...map,
    properties: { ...map.properties, meadow: { ...map.properties.meadow, rings: [...map.properties.meadow.rings, tract] } },
    entrances: [
      { path: 'Orchard', property: 'meadow' }, { path: 'West', property: 'meadow', ring: 1, title: 'Tract 2' },
      { path: 'Creek', property: 'creek' }, { path: 'Creeks', property: 'creek' }, { path: 'Hill', property: 'hill' },
    ],
    parcels: { label: 'ExampleCAD', caption: 'ExampleCAD 2026, not a survey', source: 'Fictional appraisal lines', rings: [[[915,20],[945,20],[945,80],[915,80]]] },
  };
  const origin = 'https://map.invalid';
  const privileged = [], errors = [];
  let requests = 0, forwarding = '';
  page.on('pageerror', e => errors.push(e.message));
  const html = assets.get('index.html').toString().replace('<html lang="en">',
    '<html lang="en" data-public-map data-report-path="/meadow/report/">');
  await page.route('**/*', route => {
    const url = new URL(route.request().url()), path = url.pathname;
    requests++;
    if (url.origin !== origin) return route.abort();
    if (['/map/access', '/map/report', '/meadow/report/'].includes(path)) {
      privileged.push([path, route.request().isNavigationRequest()]);
      return route.fulfill({ status: 403, contentType: 'text/html', body: 'Protected report' });
    }
    if (path === '/map/map.json') return route.fulfill({ json: data });
    if (path.startsWith('/map/')) {
      const key = path.slice(5);
      if (assets.has(key)) return route.fulfill({ contentType: mime[key.split('.').pop()], body: assets.get(key) });
      return route.abort();
    }
    return route.fulfill({ contentType: 'text/html', body: html.replace('<html ', '<html ' + forwarding) });
  });
  const click = name => page.getByRole('button', { name, exact: true }).click();
  async function selected(title, foot, reportVisible) {
    await inView(page,title,foot);
    assert.equal(await page.locator('#open').isVisible(), reportVisible);
  }
  const canvas = page.locator('canvas');
  const bitmap = () => canvas.evaluate(async c => {
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    return c.toDataURL();
  });

  // Which outlines are in view, by their exact colors.
  const visible = () => canvas.evaluate(async (c, list) => {
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const pixels = new Uint32Array(c.getContext('2d').getImageData(0,0,c.width,c.height).data.buffer), found = new Set(pixels);
    const pixel = color => new Uint32Array(Uint8Array.from([...color.slice(1).match(/../g).map(x => parseInt(x,16)),255]).buffer)[0];
    return list.filter(([, color]) => found.has(pixel(color))).map(([title]) => title);
  }, Object.values(data.properties).map(item => [item.title,item.color]));

  // The link decides what the map shows first, and no button names a property.
  // Show All returns to that from anywhere, without another step for Back.
  for (const [path, title, first] of [['/','Show All',['Meadow','Creek','Hill']],['/cReEks','Creek',['Creek']],['/HILL/','Hill',['Meadow','Hill']]]) {
    await page.goto(origin + path);
    await selected(title, '', false);
    assert.deepEqual((await page.locator('#bar button:visible').allTextContents()).map(text => text.trim()), ['All','Key','Layers']);
    assert.deepEqual(await visible(), first);
    const start = await bitmap(), steps = await page.evaluate(() => history.length);
    for (let i = 0; i < 12; i++) await page.locator('#minus').click();
    assert.deepEqual(await visible(), ['Meadow','Creek','Hill']);
    await canvas.press('ArrowRight');
    assert.notEqual(await bitmap(), start);
    await click('Show All');
    await selected(title, '', false);
    assert.equal(await bitmap(), start);
    assert.equal(page.url(), origin + path);
    assert.equal(await page.evaluate(() => history.length), steps);
  }

  // The parcel layer shows or hides every property line, in every view alike.
  const parcels = page.getByRole('switch', { name: /ExampleCAD/i });
  async function onlyLines() {
    await layerPanel(page);
    for (const layer of ['#relief','#contour','#flow','#lows','#water']) await page.locator(layer).uncheck();
  }
  const empty = () => canvas.evaluate(async c => {
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    return !new Uint32Array(c.getContext('2d').getImageData(0,0,c.width,c.height).data.buffer).some(pixel => pixel);
  });
  for (const [path, title, foot, report, first] of [['/','Show All','',false,['Meadow','Creek','Hill']],['/Orchard','Meadow','',true,['Meadow','Hill']],
    ['/West','Tract 2','Tract 2',true,['Meadow']],['/Creek','Creek','',false,['Creek']],['/Hill','Hill','',false,['Meadow','Hill']]]) {
    await page.goto(origin + path);
    await selected(title, foot, report);
    await onlyLines();
    assert.equal(await parcels.isChecked(), true);
    assert.equal(await page.locator('#caption').textContent(), 'Aerial example · ExampleCAD 2026, not a survey');
    assert.deepEqual(await visible(), first, path);
    const lines = await bitmap();
    await parcels.uncheck();
    assert.equal(await empty(), true, path);
    assert.equal(await page.locator('#caption').textContent(), 'Aerial example');
    await click('Show All');
    assert.equal(await empty(), true, path);
    // Coming back by the same link leaves the check marks alone.
    await page.evaluate(() => dispatchEvent(new PopStateEvent('popstate')));
    await selected(title, foot, report);
    await layerPanel(page);
    await parcels.check();
    assert.equal(await bitmap(), lines, path);
  }
  await page.goto(origin + '/orchard');
  await selected('Meadow', '', true);
  const wholeMeadow = await bitmap();
  assert.equal(await page.locator('#scale').textContent(), '200 ft');

  await page.goto(origin + '/wEsT/?photo=Old%2FKey#Tab3');
  await selected('Tract 2', 'Tract 2', true);
  // The tract fills the map, and a printout as well.
  assert.equal(await page.locator('#scale').textContent(), '20 ft');
  const printed = () => canvas.evaluate(c => {
    window.dispatchEvent(new Event('beforeprint'));
    const image = c.toDataURL();
    window.dispatchEvent(new Event('afterprint'));
    return image;
  });
  const paper = await printed();
  const fitted = await bitmap();
  assert.notEqual(fitted, wholeMeadow);
  assert.match(await page.locator('#caption').textContent(), /ExampleCAD 2026, not a survey/);
  await click('Map Key');
  await page.getByText('ExampleCAD: Fictional appraisal lines').waitFor();
  await layerPanel(page);
  await parcels.uncheck();
  assert.doesNotMatch(await page.locator('#caption').textContent(), /ExampleCAD/);
  assert.notEqual(await printed(), paper);
  await parcels.check();
  await canvas.press('ArrowRight');
  assert.notEqual(await bitmap(), fitted);
  assert.equal(await printed(), paper);
  await page.locator('#fit').click();
  assert.equal(await bitmap(), fitted);
  // From a tract Show All goes to its whole property, also after a look around.
  // The address and the history stay, so the same link opens the tract again.
  const link = page.url(), steps = await page.evaluate(() => history.length);
  await canvas.press('ArrowRight');
  await click('Show All');
  await selected('Meadow', '', true);
  assert.equal(await bitmap(), wholeMeadow);
  await canvas.press('ArrowRight');
  await click('Show All');
  assert.equal(await bitmap(), wholeMeadow);
  // The house always goes back to what the link opened, and so does its key.
  await page.locator('#fit').click();
  await selected('Tract 2', 'Tract 2', true);
  assert.equal(await bitmap(), fitted);
  await click('Show All');
  await selected('Meadow', '', true);
  await canvas.press('Home');
  await selected('Tract 2', 'Tract 2', true);
  assert.equal(await bitmap(), fitted);
  assert.equal(page.url(), link);
  assert.equal(await page.evaluate(() => history.length), steps);
  await page.reload();
  await selected('Tract 2', 'Tract 2', true);
  assert.equal(await bitmap(), fitted);
  assert.equal(page.url(), link);
  assert.deepEqual(privileged, []);
  await page.locator('#open').click();
  await page.waitForURL(origin + '/meadow/report/');
  assert.deepEqual(privileged, [['/meadow/report/', true]]);

  // Zooming out ends where the last neighbor is in view, or with the area.
  data.parcels.rings.push([[4000,0],[4100,0],[4100,90]]);
  data.parcels.area = [[-200,-10],[2200,-10],[2200,130],[-200,130]];
  await page.goto(origin + '/West');
  await selected('Tract 2', 'Tract 2', true);
  for (let i = 0; i < 12; i++) await page.locator('#minus').click();
  assert.equal(await page.locator('#scale').textContent(), '500 ft');
  delete data.parcels.area;
  await page.goto(origin + '/West');
  await selected('Tract 2', 'Tract 2', true);
  for (let i = 0; i < 12; i++) await page.locator('#minus').click();
  assert.equal(await page.locator('#scale').textContent(), '0.2 mi');

  // A view kept by the browser needs no new answer from the host.
  const kept = await bitmap(), asked = requests;
  await page.evaluate(() => {
    window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
  });
  assert.equal(await bitmap(), kept);
  assert.equal(requests, asked);

  delete data.parcels;
  await page.goto(origin + '/West');
  await selected('Tract 2', 'Tract 2', true);
  await click('Map Key');
  for (const part of ['#parcels','#parcel-note']) assert.equal(await page.locator(part).isVisible(), false);
  // Outlines that no checkbox controls are always there.
  await onlyLines();
  assert.deepEqual(await visible(), ['Meadow']);
  assert.equal(await page.locator('#caption').textContent(), 'Aerial example');
  await page.reload();
  await selected('Tract 2', 'Tract 2', true);
  const without = await bitmap();
  await page.goto(origin + '/unknown');
  await page.getByText(/This link doesn’t lead to a map/).waitFor();
  assert.equal(await page.getByRole('button', { name: 'Try Again' }).count(), 0);
  assert.equal(await page.locator('main').isVisible(), false);

  // A property's own field cannot take the place of its name in the list.
  data.properties.meadow.id = 'creek';
  await page.goto(origin + '/West');
  await selected('Tract 2', 'Tract 2', true);
  assert.equal(await bitmap(), without);

  // The browser keeps the first of two equal attributes.
  for (const path of ['','report','//elsewhere.invalid/','/\\elsewhere.invalid/','/\t/elsewhere.invalid/']) {
    forwarding = `data-report-path="${path}" `;
    await page.goto(origin + '/West');
    await page.locator('#status',{ hasText: 'The map didn’t load' }).waitFor();
    assert.equal(await page.locator('#open').isVisible(), false);
  }
  forwarding = 'data-public-map="false" ';
  await page.goto(origin + '/West');
  await page.getByText(/Check access/).waitFor();
  assert.equal(await page.locator('main').isVisible(), false);
  assert.deepEqual(privileged.splice(1), [['/map/access', false]]);

  // The host sends an old saved link on.  The map must not load meanwhile.
  forwarding = 'data-forwarding ';
  let loads = 0;
  page.on('request', request => { loads += request.url().endsWith('/map/map.json'); });
  await page.goto(origin + '/West');
  await page.waitForTimeout(300);
  assert.equal(await page.locator('main').isVisible(), false);
  assert.equal(loads, 0);
  assert.deepEqual(privileged, [['/meadow/report/', true]]);
  assert.deepEqual(errors, []);
});

// A map with a square for every layer, and what the canvas shows at a point of it.
const square = (x, y, size = 40) => [[x,y],[x+size,y],[x+size,y+size],[x,y+size]];
const layered = { ...map, properties: {
  meadow: { title: 'Meadow', color: '#eebb35', rings: [square(0,0,400)], contours: [[340,[[20,100],[380,100]]]], lows: [square(40,300)] },
}, features: [{ kind: 'portal', ring: [[200,200]], note: 'Example inflow' },{ kind: 'dry_low_modeled', ring: [[60,320]], note: 'Example low spot' }] };
async function at(page, x, y) {
  return page.evaluate(async ([x, y]) => {
    const { fitView } = await import('/map/shared-map.mjs');
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const c = document.querySelector('canvas'), right = document.querySelector('#tools').getBoundingClientRect().left;
    const v = fitView(new Map([['m',[[[0,0],[400,0],[400,400],[0,400]]]]]),'m',{ width: right, height: c.clientHeight });
    const p = [v.ox+x*v.scale,v.oy+y*v.scale];
    return { p, rgba: [...c.getContext('2d').getImageData(...p,1,1).data] };
  }, [x, y]);
}
const slide = (page, id, value) => page.locator('#' + id).evaluate((box, value) => {
  const slider = box.closest('.row').querySelector('[type=range]');
  slider.value = value;
  slider.dispatchEvent(new Event('input',{ bubbles: true }));
  slider.dispatchEvent(new Event('change',{ bubbles: true }));
}, value);

test('a slider fades its layer over the photo, only repaints, and stays in the browser', async t => {
  const asked = [], heights = [[78,1]];
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 900, height: 700 }, serviceWorkers: 'block' });
  page.setDefaultTimeout(5000);
  // Even ground 353 ft high, and a blue photo.
  const picture = await page.evaluate(([[high, low]]) => {
    const c = document.createElement('canvas'), g = c.getContext('2d');
    c.width = c.height = 8;
    g.fillStyle = `rgb(${high},${low},0)`; g.fillRect(0,0,8,8);
    g.clearRect(0,0,8,1);
    return c.toDataURL().split(',')[1];
  }, [[4,6]]);
  await page.route('**/*', route => {
    const { origin, pathname } = new URL(route.request().url()), key = pathname.slice(5);
    if (origin !== 'https://map.invalid') return route.abort();
    asked.push(pathname);
    if (pathname === '/map/access') return route.fulfill({ status: 204 });
    if (key === 'map.json') return route.fulfill({ json: { ...layered, terrainRange: [300,400], rasters: [['terrain-7.png',[0,0,400,400]],['base.webp',[0,0,400,400]]] } });
    if (key === 'terrain-7.png') return route.fulfill({ contentType: 'image/png', body: Buffer.from(picture,'base64') });
    if (key === 'base.webp') return route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"><rect width="9" height="9" fill="#00f"/></svg>' });
    if (assets.has(key)) return route.fulfill({ contentType: mime[key.split('.').pop()], body: assets.get(key) });
    return route.fulfill({ contentType: 'text/html', body: assets.get('index.html') });
  });
  await page.goto('https://map.invalid/meadow');
  await photoLine(page,'Aerial example');
  const ground = async () => (await at(page,300,250)).rgba;
  assert.deepEqual(await ground(), [0,0,255,255]);
  assert(!asked.includes('/map/terrain-7.png'));
  await layerPanel(page);
  await page.locator('#relief').check();
  await photoLine(page,'Aerial example');
  await slide(page,'relief',0);
  const solid = await ground();
  // Green below the middle of the range, red above it.  Here it is just past yellow.
  assert(solid[0] > 200 && solid[1] > 180 && solid[2] < 200 && solid[3] === 255, String(solid));
  // The upper row of the picture has no height, so the photo stays.
  assert.deepEqual((await at(page,300,20)).rgba, [0,0,255,255]);
  const scale = await page.locator('#scale').evaluate(el => el.outerHTML);
  let steps = asked.length;
  await slide(page,'relief',50);
  const half = await ground();
  half.slice(0,3).forEach((v, i) => assert(Math.abs(v - (solid[i]+[0,0,255][i])/2) <= 2, `${half} of ${solid}`));
  await slide(page,'relief',100);
  assert.deepEqual(await ground(), [0,0,255,255]);
  assert.equal(await page.locator('#relief').isChecked(), true);
  assert.doesNotMatch(await page.locator('#caption').textContent(), /Example terrain/);
  // A layer that opens at 100 needs its picture once the slider lets it show.
  assert.equal(asked.length, steps);
  await page.reload();
  await photoLine(page,'Aerial example');
  asked.length = 0;
  await layerPanel(page);
  await page.locator('#relief').check();
  assert(!asked.includes('/map/terrain-7.png'));
  await slide(page,'relief',0);
  await page.waitForFunction(() => !document.querySelector('#photo-line').textContent.includes('Loading'));
  assert(asked.includes('/map/terrain-7.png'));
  assert.deepEqual(await ground(), solid);
  steps = asked.length;
  await slide(page,'relief',100);

  // An invisible layer takes no taps.
  const { p } = await at(page,200,200);
  await page.mouse.click(...p);
  await page.getByText('Example inflow').waitFor();
  await page.keyboard.press('Escape');
  await layerPanel(page);
  await slide(page,'flow',100);
  await page.mouse.click(...p);
  assert.equal(await page.locator('#detail').isVisible(), false);
  await slide(page,'flow',99);
  await page.mouse.click(...p);
  await page.getByText('Example inflow').waitFor();
  await page.keyboard.press('Escape');

  // The color of the contour lines and their fade don't touch each other.
  await layerPanel(page);
  await page.locator('#contour').check();
  const line = async () => (await at(page,300,100)).rgba;
  const near = (a, b) => a.every((v, i) => Math.abs(v-b[i]) <= 3);
  assert(near(await line(),[255,210,138,255]), String(await line()));
  await page.getByRole('button', { name: 'pink', exact: true }).click();
  assert(near(await line(),[255,122,217,255]), String(await line()));
  await slide(page,'contour',50);
  assert(near(await line(),[128,61,236,255]), String(await line()));
  await page.getByRole('button', { name: 'white', exact: true }).click();
  assert.equal(await page.getByRole('button', { name: 'reset contour lines, now 50%' }).count(), 1);
  assert.equal(asked.length, steps);
  assert.equal(await page.locator('#scale').evaluate(el => el.outerHTML), scale);

  await page.reload();
  await photoLine(page,'Aerial example');
  await layerPanel(page);
  await page.locator('#contour').check();
  assert(near(await line(),[128,128,255,255]), String(await line()));
  await page.getByRole('button', { name: 'Reset All Sliders' }).click();
  assert(near(await line(),[255,255,255,255]), String(await line()));
  assert.equal(await page.getByRole('button', { name: 'Reset All Sliders' }).isVisible(), false);
  // One button hides everything else until somebody wants it back.  It is green while
  // layers show, and its word stays the same.
  const shown = page.getByRole('button', { name: 'Layers', exact: true });
  const look = () => shown.evaluate(el => [el.getAttribute('aria-pressed'),getComputedStyle(el).backgroundColor,el.textContent]);
  const green = ['true','rgb(23, 105, 78)','Layers'];
  assert.deepEqual(await look(), green);
  await shown.click();
  assert.deepEqual(await line(), [0,0,255,255]);
  assert.equal((await look())[0], 'false');
  assert.notEqual((await look())[1], green[1]);
  assert.equal((await look())[2], green[2]);
  assert.equal(await page.locator('#caption').textContent(), 'Aerial example');
  await shown.click();
  assert(near(await line(),[255,255,255,255]), String(await line()));
  assert.deepEqual(await look(), green);
  // With every switch off there is nothing to hide, and a press brings back what starts on.
  await layerPanel(page);
  const switches = page.locator('#layers .row:not([hidden]) [role=switch]');
  const starts = await switches.evaluateAll(all => all.map(box => box.defaultChecked));
  assert(starts.includes(true) && starts.includes(false));
  for (const box of await switches.all()) await box.uncheck();
  await line();
  assert.equal((await look())[0], 'false');
  await shown.click();
  await line();
  assert.deepEqual(await look(), green);
  assert.deepEqual(await switches.evaluateAll(all => all.map(box => box.checked)), starts);
  // A layer that is on but faded out can't be seen, so it doesn't count either.
  const on = await switches.evaluateAll(all => all.filter(box => box.checked).map(box => box.id));
  for (const id of on) await slide(page,id,100);
  await line();
  assert.equal((await look())[0], 'false');
  await shown.click();
  await line();
  assert.deepEqual(await look(), green);
  for (const id of on) assert.equal(await page.locator('#' + id).isChecked(), true);
});

test('names of owners stay apart as painted, go with their switch and carry their source into print', async t => {
  const names = ['Ash Example & Birch Example-Sample', 'Cedar Example', 'Cedar Example', 'Elm Example Holdings Of Meadow Road', 'Fir Example', 'Gum Example'];
  const parcels = {
    label: 'Example parcels', caption: 'Example lines, not a survey', source: 'Fictional lines.',
    rings: [[5,5],[205,5],[5,137],[205,137],[5,270]].map(([x,y]) => [[x,y],[x+190,y],[x+190,y+125],[x,y+125]]),
    owners: { caption: 'Example names of July 2031', source: 'Fictional names of July 2031.', names: names.map((name, i) => ({ ring: Math.min(i,4), name })) },
  };
  const contours = [[340,[[20,20],[380,20]]],[350,[[20,152],[380,152]]]];
  const page = await fixturePage(t, { width: 390, height: 844 }, (route, pathname) => pathname === '/map/access' ? route.fulfill({ status: 204 }) :
    route.fulfill({ json: { ...layered, features: [], properties: { meadow: { ...layered.properties.meadow, contours } }, parcels } }));
  await photoLine(page,'Aerial example');
  // Every label with the box that was really painted, its white edge included.
  await page.evaluate(() => {
    const { prototype } = CanvasRenderingContext2D, { clearRect, fillText, strokeText } = prototype;
    window.painted = [];
    prototype.clearRect = function (...area) { if (this.canvas.isConnected) window.painted = []; return clearRect.apply(this,area); };
    const note = edge => function (text, x, y) {
      const m = this.measureText(text), k = this.getTransform(), ratio = this.canvas.width/document.querySelector('canvas').clientWidth, e = edge ? this.lineWidth/2 : 0;
      const corners = [[-m.actualBoundingBoxLeft-e,-m.actualBoundingBoxAscent-e],[m.actualBoundingBoxRight+e,m.actualBoundingBoxDescent+e]]
        .flatMap(([a,b], i, all) => [[a,b],[a,all[1-i][1]]]).map(([a,b]) => k.transformPoint(new DOMPoint(x+a,y+b)));
      window.painted.push({ text, box: [Math.min(...corners.map(c => c.x))/ratio,Math.min(...corners.map(c => c.y))/ratio,Math.max(...corners.map(c => c.x))/ratio,Math.max(...corners.map(c => c.y))/ratio] });
      return (edge ? strokeText : fillText).call(this,text,x,y);
    };
    prototype.fillText = note(false); prototype.strokeText = note(true);
  });
  const painted = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(window.painted)))));
  await layerPanel(page);
  await page.locator('#contour').check();
  await page.keyboard.press('Escape');
  const seen = async () => (await painted()).filter(({ text }) => !/^\d+$/.test(text));
  const lines = await seen(), heights = (await painted()).filter(({ text }) => /^\d+$/.test(text));
  assert(heights.length, 'no contour height to keep clear of');
  const words = lines.map(({ text }) => text).join(' ');
  for (const word of ['Example-Sample','Cedar Example','Holdings','Fir Example','Gum Example']) assert(words.includes(word), word + ' of ' + words);
  const apart = (a, b) => a[2] <= b[0] || b[2] <= a[0] || a[3] <= b[1] || b[3] <= a[1];
  const controls = await page.evaluate(() => ['#bar','#zoom','#pick','#foot','#open'].map(s => document.querySelector(s).getBoundingClientRect()).filter(r => r.width).map(r => [r.left,r.top,r.right,r.bottom]));
  lines.forEach(({ text, box }, i) => {
    assert(box[0] >= 0 && box[2] <= 390, text + ' ' + box);
    for (const other of [...lines.slice(i+1),...heights]) assert(apart(box,other.box), text + ' on ' + other.text);
    for (const other of controls) assert(apart(box,other), text + ' under a control');
  });
  const caption = () => page.locator('#caption').textContent();
  assert.match(await caption(), /Example lines, not a survey · Example names of July 2031$/);

  // Fading the lines leaves the names.  Invisible names have no caption and no text.
  await slide(page,'parcels',100);
  assert.equal((await seen()).length, lines.length);
  assert.doesNotMatch(await caption(), /Example lines/);
  assert.match(await caption(), /Example names of July 2031/);
  await slide(page,'names',100);
  assert.deepEqual(await seen(), []);
  assert.doesNotMatch(await caption(), /Example names/);
  await slide(page,'names',0);
  assert.equal((await seen()).length, lines.length);
  // The size has a slider of its own and stays in the browser with the others.
  await layerPanel(page);
  const letters = page.getByRole('slider', { name: 'size of owner names' });
  const height = async () => Math.max(...(await seen()).map(({ box }) => box[3]-box[1])), usual = await height();
  await letters.fill('60');
  const small = await height();
  assert(small < usual*.75, `${small} of ${usual}`);
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('property-map-layers')).size), 60);
  await page.getByRole('button', { name: 'reset size of owner names, now 60%' }).click();
  assert.equal(await height(), usual);
  await page.getByRole('button', { name: 'Map Key', exact: true }).click();
  assert.match(await page.locator('#name-note').textContent(), /Fictional names of July 2031\./);
  await page.keyboard.press('Escape');

  // A printout has the names, and their date below the map.  On the screen every name
  // is back in its place afterwards, also where a new map would put it elsewhere.
  await page.mouse.move(195,420);
  await page.mouse.wheel(0,-400);
  await page.mouse.down(); await page.mouse.move(120,330,{ steps: 12 }); await page.mouse.up();
  await page.mouse.move(250,500);
  await page.mouse.down(); await page.mouse.move(190,410,{ steps: 12 }); await page.mouse.up();
  const standing = await seen();
  assert(standing.length);
  await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')));
  await page.emulateMedia({ media: 'print' });
  assert((await seen()).length);
  assert.equal(await page.locator('#caption').isVisible(), true);
  assert.match(await caption(), /Example names of July 2031/);
  await page.emulateMedia({ media: 'screen' });
  await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
  assert.deepEqual(await seen(), standing);

  // Without property lines there are no names either.
  await layerPanel(page);
  await page.locator('#parcels').uncheck();
  assert.deepEqual(await seen(), []);
  assert.doesNotMatch(await caption(), /Example names/);
  assert.equal(await page.locator('#name-note').evaluate(note => note.hidden), true);
});

test('with covered ground no zoom, drag, turn or resize shows anything beside it', async t => {
  const covered = [-600,-900,1600,2200], errors = [];
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 390, height: 780 }, serviceWorkers: 'block' });
  page.setDefaultTimeout(5000);
  page.on('pageerror', e => errors.push(e.message));
  const color = fill => ({ contentType: 'image/svg+xml', body: `<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8" fill="${fill}"/></svg>` });
  await page.route('**/*', route => {
    const { origin, pathname } = new URL(route.request().url()), key = pathname.slice(5);
    if (origin !== 'https://map.invalid') return route.abort();
    if (pathname === '/map/access') return route.fulfill({ status: 204 });
    // The surroundings are pieces below the picture of the property.
    if (key === 'map.json') return route.fulfill({ json: { ...layered, features: [], covered, rasters: [['base.webp',[0,0,400,400]]],
      tiles: [{ name: 'around-1', area: covered, under: true, levels: [{ size: 1100, from: .001 }] }] } });
    if (key === 'base.webp') return route.fulfill(color('#00f'));
    if (key.startsWith('tiles/around-1/0/')) return route.fulfill(color('#0f0'));
    if (assets.has(key)) return route.fulfill({ contentType: mime[key.split('.').pop()], body: assets.get(key) });
    return route.fulfill({ contentType: 'text/html', body: assets.get('index.html') });
  });
  await page.goto('https://map.invalid/meadow');
  await photoLine(page,'Aerial example');
  // Every part of the screen has a picture, also where two pieces meet.
  const filled = async what => {
    await photoLine(page,'Aerial example');
    const bare = await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => {
      const c = document.querySelector('canvas'), { data } = c.getContext('2d').getImageData(0,0,c.width,c.height), bad = [];
      for (let i = 3; i < data.length; i += 4) if (data[i] < 250) bad.push([(i>>2)%c.width,Math.floor((i>>2)/c.width),data[i]]);
      resolve(bad.filter((_, i) => !(i % Math.ceil(bad.length/8))));
    }))));
    assert.deepEqual(bare, [], what);
  };
  await filled('first view');
  const middle = await page.evaluate(() => { const c = document.querySelector('canvas'); return [...c.getContext('2d').getImageData(c.width>>1,c.height>>1,1,1).data]; });
  assert.deepEqual(middle, [0,0,255,255]);
  for (let i = 0; i < 12; i++) await page.locator('#minus').click();
  await filled('zoomed out');
  await page.locator('#north').click();
  const canvas = page.locator('canvas');
  await canvas.focus();
  for (const [key, times] of [['ArrowLeft',60],['ArrowUp',60],['ArrowRight',90],['ArrowDown',90]]) {
    for (let i = 0; i < times; i++) await page.keyboard.press(key);
    await filled(key);
  }
  await canvas.evaluate(element => {
    const send = (type, id, x, y) => element.dispatchEvent(new PointerEvent(type,{ pointerId: id, clientX: x, clientY: y, button: 0, bubbles: true, pointerType: 'touch' }));
    element.setPointerCapture = () => {};
    send('pointerdown',21,100,400); send('pointerdown',22,300,400);
    send('pointermove',22,240,540); send('pointermove',21,160,260);
    send('pointerup',21,160,260); send('pointerup',22,240,540);
  });
  await filled('turned');
  assert.match(await page.locator('#north svg').evaluate(el => el.style.transform), /rotate/);
  await page.setViewportSize({ width: 780, height: 390 });
  await filled('on its side');
  assert.deepEqual(errors, []);
});

test('only photo pieces on the screen are loaded, sharper ones closer up, and a missing one is said', async t => {
  const asked = [], errors = [];
  let gone = true;
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 900, height: 700 }, serviceWorkers: 'block' });
  page.setDefaultTimeout(5000);
  page.on('pageerror', e => errors.push(e.message));
  const color = fill => ({ contentType: 'image/svg+xml', body: `<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8" fill="${fill}"/></svg>` });
  const tiles = [{ name: 'field-1', area: [0,0,400,300], levels: [{ size: 200, from: 1, missing: ['1_1'] },{ size: 100, from: 3 }] },
    // Turned by a quarter on its own grid of half metres.
    { name: 'field-2', area: [0,0,200,200], matrix: [0,.5,-.5,0,400,300], levels: [{ size: 200, from: 1 }] }];
  await page.route('**/*', route => {
    const { origin, pathname } = new URL(route.request().url()), key = pathname.slice(5);
    if (origin !== 'https://map.invalid') return route.abort();
    if (pathname === '/map/access') return route.fulfill({ status: 204 });
    if (key === 'map.json') return route.fulfill({ json: { ...layered, tiles } });
    if (key.startsWith('tiles/')) {
      asked.push(key.slice(6));
      if (gone && key === 'tiles/field-1/1/1_1.webp') return route.fulfill({ status: 404 });
      return route.fulfill(color(key.includes('field-2') ? '#f0f' : key.includes('/1/') ? '#0f0' : '#f00'));
    }
    if (assets.has(key)) return route.fulfill({ contentType: mime[key.split('.').pop()], body: assets.get(key) });
    return route.fulfill({ contentType: 'text/html', body: assets.get('index.html') });
  });
  await page.goto('https://map.invalid/meadow');
  await page.locator('main').waitFor();
  const shows = (x, y, rgba) => page.waitForFunction(async ([x, y, rgba]) => {
    const { fitView } = await import('/map/shared-map.mjs');
    const c = document.querySelector('canvas'), right = document.querySelector('#tools').getBoundingClientRect().left;
    const v = fitView(new Map([['m',[[[0,0],[400,0],[400,400],[0,400]]]]]),'m',{ width: right, height: c.clientHeight });
    return [...c.getContext('2d').getImageData(v.ox+x*v.scale,v.oy+y*v.scale,1,1).data].join() === rgba.join();
  }, [x, y, rgba]);
  await shows(150,50,[255,0,0,255]);
  await shows(350,250,[255,0,255,255]);
  // The empty piece was never asked for, and the ground there stays clear.
  await shows(250,280,[0,0,0,0]);
  assert.deepEqual([...asked].sort(), ['field-1/0/0_0.webp','field-1/0/0_1.webp','field-1/0/1_0.webp','field-2/0/0_0.webp']);
  asked.length = 0;
  for (let i = 0; i < 3; i++) await page.locator('#plus').click();
  await photoLine(page,'Some photo detail is missing');
  assert.match(await page.locator('#lack').textContent(), /photo detail is missing/);
  // Around the middle, from the second step on.  Nothing of the first row is in view.
  assert.deepEqual([...asked].sort(), ['1_1','1_2','2_1','2_2','3_1','3_2'].map(key => 'field-1/1/' + key + '.webp'));
  // The coarser piece below fills in.
  const middle = () => page.evaluate(() => {
    const c = document.querySelector('canvas');
    return [-200,60].map(dx => [...c.getContext('2d').getImageData(c.width/2+dx,c.height/2-80,1,1).data].join());
  });
  assert.deepEqual(await middle(), ['255,0,0,255','0,255,0,255']);
  gone = false;
  asked.length = 0;
  // Any change of layers asks again, and only for what is missing.
  await layerPanel(page);
  const again = page.waitForRequest(/1\/1_1\.webp$/);
  await page.locator('#contour').check();
  await again;
  await photoLine(page,'Aerial example');
  assert.deepEqual(asked, ['field-1/1/1_1.webp']);
  assert.equal(await page.locator('#lack').textContent(), '');
  assert.deepEqual(errors, []);
});

// A public map on a connection that the test controls.  The clock is the test's own.
async function outdoors(t, files = {}) {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
  page.setDefaultTimeout(5000);
  const signal = { on: true, maps: 0, pictures: 0 };
  const data = { ...map, entrances: Object.keys(map.properties).map(property => ({ path: property, property })), rasters: [['sky.webp',[-300,-300,900,900]]] };
  await page.route('**/*', async route => {
    const { origin, pathname } = new URL(route.request().url()), key = pathname.slice(5);
    if (origin !== 'https://map.invalid') return route.abort();
    if (key === 'map.json') {
      signal.maps++;
      await signal.slow;
      return signal.on ? route.fulfill({ json: data }) : route.abort();
    }
    if (key === 'sky.webp') {
      signal.pictures++;
      return signal.on ? route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"><rect width="9" height="9" fill="red"/></svg>' }) : route.abort();
    }
    if (files[key] === null) return route.abort();
    if (assets.has(key)) return route.fulfill({ contentType: mime[key.split('.').pop()], body: assets.get(key) });
    return route.fulfill({ contentType: 'text/html', body: String(assets.get('index.html')).replace('<html','<html data-public-map data-report-path="/report/"') });
  });
  await page.clock.install();
  return { page, signal, asked: (what, count) => assert.equal(signal[what],count), until: async (what, count) => { for (let i = 0; signal[what] < count && i < 200; i++) await new Promise(resolve => { setTimeout(resolve,20); }); assert.equal(signal[what],count); } };
}

test('on a weak signal the map says so, and comes by itself when the signal is back', async t => {
  const { page, signal, asked, until } = await outdoors(t), status = page.locator('#status');
  let release;
  signal.slow = new Promise(resolve => { release = resolve; });
  await page.goto('https://map.invalid/meadow');
  await until('maps',1);
  assert.equal(await status.textContent(),'Loading map…');
  await page.clock.runFor(8500);
  assert.match(await status.textContent(),/^Still loading\.\u00a0 The signal may be weak\.$/);
  // Nothing was stopped or asked for twice.
  asked('maps',1);
  signal.on = false;
  release();
  const button = page.getByRole('button', { name: 'Try Again' });
  await button.waitFor();
  assert.match(await status.textContent(),/^The map didn’t load\.\u00a0 It tries again by itself\./);
  await page.clock.runFor(5500);
  await until('maps',2);
  // The words and the button stay while it tries.
  assert.equal(await button.isVisible(),true);
  await page.clock.runFor(12000);
  asked('maps',2);
  await page.clock.runFor(4000);
  await until('maps',3);
  await button.click();
  await until('maps',4);
  await button.waitFor();
  signal.on = true;
  await page.evaluate(() => { window.dispatchEvent(new Event('online')); });
  await inView(page,'Meadow','');
  asked('maps',5);
  // A map that is there is never thrown away.
  await page.evaluate(() => { window.dispatchEvent(new Event('online')); });
  await page.clock.runFor(120000);
  assert.equal(await page.locator('main').isVisible(),true);
  asked('maps',5);
});

test('a picture that didn’t come is asked for again by itself', async t => {
  const { page, signal, asked, until } = await outdoors(t);
  await page.addInitScript(() => { window.read = []; new MutationObserver(() => { const words = document.querySelector('#lack')?.textContent; if (words !== undefined && window.read.at(-1) !== words) window.read.push(words); }).observe(document,{ childList: true, subtree: true, characterData: true }); });
  let release;
  signal.slow = new Promise(resolve => { release = resolve; });
  await page.goto('https://map.invalid/meadow');
  await until('maps',1);
  release();
  await page.route('**/sky.webp',route => { signal.pictures++; return route.abort(); });
  await photoLine(page,'A picture is missing.\u00a0 Trying again…');
  const before = signal.pictures;
  await page.clock.runFor(10500);
  await until('pictures',before+1);
  await photoLine(page,'A picture is missing.\u00a0 Trying again…');
  // The next pause is longer, but a signal that comes back ends it.
  await page.clock.runFor(12000);
  asked('pictures',before+1);
  await page.unroute('**/sky.webp');
  await page.evaluate(() => { window.dispatchEvent(new Event('online')); });
  await photoLine(page,'Aerial example');
  const said = (await page.evaluate(() => window.read)).filter(Boolean);
  assert.deepEqual(said,['A picture is missing.\u00a0 Trying again…']);
  const all = signal.pictures;
  await page.clock.runFor(120000);
  asked('pictures',all);
});

test('a picture that hangs is given up after three minutes and asked for again', async t => {
  const { page, signal, asked, until } = await outdoors(t);
  let hung = false;
  await page.route('**/sky.webp',route => { if (hung) return route.fallback(); hung = true; signal.pictures++; });
  await page.goto('https://map.invalid/meadow');
  await photoLine(page,'Loading pictures…');
  await until('pictures',1);
  await page.clock.runFor(170000);
  await photoLine(page,'Loading pictures…');
  await page.clock.runFor(11000);
  await photoLine(page,'A picture is missing.\u00a0 Trying again…');
  await page.clock.runFor(10500);
  await photoLine(page,'Aerial example');
  asked('pictures',2);
});

test('a picture that takes four minutes comes with the second try, which has twice the time', async t => {
  const { page, signal, asked, until } = await outdoors(t), arrive = [];
  await page.route('**/sky.webp',async route => {
    signal.pictures++;
    await new Promise(resolve => { arrive.push(resolve); });
    return route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"/>' }).catch(() => {});
  });
  await page.goto('https://map.invalid/meadow');
  await until('pictures',1);
  await page.clock.runFor(181000);
  await photoLine(page,'A picture is missing.\u00a0 Trying again…');
  await page.clock.runFor(10500);
  await until('pictures',2);
  await page.clock.runFor(240000);
  arrive.forEach(resolve => resolve());
  await photoLine(page,'Aerial example');
  asked('pictures',2);
});

test('an unknown address asks for no picture, now or later', async t => {
  const { page, asked } = await outdoors(t);
  await page.goto('https://map.invalid/nowhere');
  await page.getByText(/This link doesn’t lead to a map/).waitFor();
  await page.clock.runFor(120000);
  asked('maps',1);
  asked('pictures',0);
});

test('a page that lacks its style sheet says one thing at a time', async t => {
  const files = { 'map.css': null }, { page, signal, until } = await outdoors(t,files), failed = page.getByText(/The map didn’t load/);
  let release;
  signal.slow = new Promise(resolve => { release = resolve; });
  await page.goto('https://map.invalid/meadow');
  await until('maps',1);
  assert.equal(await page.locator('#status').isVisible(),true);
  assert.equal(await failed.isVisible(),false);
  release();
  files['tools.mjs'] = null;
  await page.goto('https://map.invalid/meadow');
  await failed.waitFor();
  assert.equal(await page.locator('#status').isVisible(),false);
});

test('a page that lacks one of its scripts says so and can be loaded again', async t => {
  const files = { 'tools.mjs': null }, { page } = await outdoors(t,files);
  await page.goto('https://map.invalid/meadow');
  await page.getByText(/The map didn’t load/).waitFor();
  assert.equal(await page.locator('#status').isVisible(),false);
  delete files['tools.mjs'];
  await page.getByRole('button', { name: 'Try Again' }).click();
  await inView(page,'Meadow','');
  assert.equal(await page.getByText(/The map didn’t load/).isVisible(),false);
});

test('the closest look has 48 screen pixels a metre on every screen, and a move between screens keeps the view', async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  for (const [deviceScaleFactor, limit] of [[1,48],[1.5,32],[2,24],[3,24]]) {
    const errors = [], page = await browser.newPage({ viewport: { width: 900, height: 700 }, deviceScaleFactor, serviceWorkers: 'block' });
    page.setDefaultTimeout(5000);
    page.on('pageerror', e => errors.push(e.message));
    await page.route('**/*', route => {
      const { origin, pathname } = new URL(route.request().url()), key = pathname.slice(5);
      if (origin !== 'https://map.invalid') return route.abort();
      if (pathname === '/map/access') return route.fulfill({ status: 204 });
      if (key === 'map.json') return route.fulfill({ json: layered });
      if (assets.has(key)) return route.fulfill({ contentType: mime[key.split('.').pop()], body: assets.get(key) });
      return route.fulfill({ contentType: 'text/html', body: assets.get('index.html') });
    });
    await page.goto('https://map.invalid/meadow');
    await page.locator('main').waitFor();
    // The scale bar says how many pixels a length takes, like 1,000 ft or 0.5 mi.
    const scale = async () => {
      const [width, label] = await page.evaluate(async () => {
        await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
        const bar = document.querySelector('#scale');
        return [parseFloat(bar.style.width),bar.textContent];
      });
      const [, length, unit] = label.match(/^([\d.,]+) (ft|mi)$/);
      return width / (Number(length.replaceAll(',','')) * (unit === 'mi' ? 1609.344 : .3048));
    };
    const close = async value => assert(Math.abs(await scale() - value) < .01, `${deviceScaleFactor}: ${await scale()} instead of ${value}`);
    const first = await scale();
    for (let i = 0; i < 12; i++) await page.locator('#plus').click();
    await close(limit);
    await page.locator('canvas').hover({ position: { x: 300, y: 300 } });
    await page.mouse.wheel(0,-900);
    await close(limit);
    const drag = async () => {
      await page.mouse.down();
      await page.mouse.move(340,330,{ steps: 3 });
      await page.mouse.up();
    };
    await drag();
    await close(limit);
    if (deviceScaleFactor === 1) {
      // The window goes to a screen with twice the pixels.  A drag doesn't change the scale there.
      const device = await page.context().newCDPSession(page);
      await device.send('Emulation.setDeviceMetricsOverride',{ width: 900, height: 700, deviceScaleFactor: 2, mobile: false });
      assert.equal(await page.evaluate(() => devicePixelRatio), 2);
      await drag();
      await close(48);
      await page.locator('#plus').click();
      await close(48);
      for (let i = 0; i < 2; i++) await page.locator('#minus').click();
      await close(48/1.6/1.6);
      for (let i = 0; i < 3; i++) await page.locator('#plus').click();
      await close(24);
    }
    await page.locator('#fit').click();
    await close(first);
    assert.deepEqual(errors, []);
    await page.close();
  }
});

test('a photo that fades out at its edge fades the same on every level', async t => {
  const errors = [];
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 900, height: 700 }, serviceWorkers: 'block' });
  page.setDefaultTimeout(5000);
  page.on('pageerror', e => errors.push(e.message));
  // The photo is solid in the west and lets half of the ground through in the east, in
  // the picture and in both levels of its pieces.
  const half = (x, y, size) => ({ contentType: 'image/svg+xml', body: `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="${x} ${y} ${size} ${size}">
    <rect width="200" height="400" fill="#f00"/><rect x="200" width="200" height="400" fill="#f00" opacity=".5"/></svg>` });
  const set = { name: 'field-1', base: 'base.webp', area: [0,0,400,400], levels: [{ size: 200, from: .1 },{ size: 100, from: 1.5 }] };
  let tiles = [set], gone = false;
  await page.route('**/*', route => {
    const { origin, pathname } = new URL(route.request().url()), key = pathname.slice(5);
    if (origin !== 'https://map.invalid') return route.abort();
    if (pathname === '/map/access') return route.fulfill({ status: 204 });
    if (key === 'map.json') return route.fulfill({ json: { ...layered, features: [], rasters: [['base.webp',[0,0,400,400]]], tiles } });
    if (key === 'base.webp') return gone ? route.fulfill({ status: 404 }) : route.fulfill(half(0,0,400));
    const piece = /^tiles\/field-1\/(\d)\/(\d)_(\d)/.exec(key);
    if (piece) return route.fulfill(half(piece[2]*(200>>piece[1]),piece[3]*(200>>piece[1]),200>>piece[1]));
    if (assets.has(key)) return route.fulfill({ contentType: mime[key.split('.').pop()], body: assets.get(key) });
    return route.fulfill({ contentType: 'text/html', body: assets.get('index.html') });
  });
  // How solid the photo is on both sides of the middle, where joints of every level
  // meet.  Only the line between the halves is left out.
  const solid = async clicks => {
    await page.goto('https://map.invalid/meadow');
    await photoLine(page,'Aerial example');
    await page.locator('#shown').click();
    for (let i = 0; i < clicks; i++) await page.locator('#plus').click();
    await page.waitForLoadState('networkidle');
    await photoLine(page,'Aerial example');
    return page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => {
      const c = document.querySelector('canvas'), g = c.getContext('2d'), y = c.height >> 1;
      const alpha = (...part) => [...g.getImageData(...part).data].filter((_, i) => i % 4 === 3);
      const row = alpha(0,y,c.width,1), x = row.findIndex((a, i) => i > 150 && row[i-5] === 255 && row[i+5] < 250);
      const range = left => {
        const all = alpha(left,y-140,140,280);
        return [Math.min(...all),Math.max(...all)];
      };
      resolve([range(x-150),range(x+10)]);
    }))));
  };
  for (const clicks of [0,3]) {
    const [west, east] = await solid(clicks);
    assert.deepEqual(west, [255,255], clicks + ' steps closer');
    assert(east[0] >= 126 && east[1] <= 130, clicks + ' steps closer: ' + east);
  }
  // Pieces that don’t say which picture they refine lie on top of it instead.
  tiles = [{ ...set, base: undefined }];
  assert((await solid(3))[1][0] > 180);
  // Without its picture a photo doesn’t show at all.
  tiles = [set]; gone = true;
  await page.goto('https://map.invalid/meadow');
  await page.locator('main').waitFor();
  await page.locator('#shown').click();
  await page.waitForLoadState('networkidle');
  await photoLine(page,'A picture is missing');
  assert.equal(await page.evaluate(() => {
    const c = document.querySelector('canvas');
    return c.getContext('2d').getImageData(c.width/2-140,c.height/2-140,280,280).data.some(v => v);
  }), false);
  assert.deepEqual(errors, []);
});

test('the ruler and the location stay on the page', async t => {
  const outside = [];
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block', permissions: ['geolocation'],
    geolocation: { latitude: 39.998, longitude: -89.998, accuracy: 5 } });
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  const data = { ...layered, latlon: [40,0,-1e-5,-90,1e-5,0] };
  await page.route('**/*', route => {
    const { origin, pathname, search } = new URL(route.request().url()), key = pathname.slice(5);
    if (origin !== 'https://map.invalid' || search) { outside.push(route.request().url()); return route.abort(); }
    if (pathname === '/map/access') return route.fulfill({ status: 204 });
    if (key === 'map.json') return route.fulfill({ json: data });
    if (assets.has(key)) return route.fulfill({ contentType: mime[key.split('.').pop()], body: assets.get(key) });
    return route.fulfill({ contentType: 'text/html', body: assets.get('index.html') });
  });
  await page.goto('https://map.invalid/meadow');
  await inView(page,'Meadow','');
  const message = page.locator('#message p');
  await page.getByRole('button', { name: 'Measure', exact: true }).click();
  await page.getByText('Tap the map to measure.').waitFor();
  const meters = await page.evaluate(() => {
    // 100 screen pixels on the ground, from the scale bar.
    const bar = document.querySelector('#scale');
    return 100/parseFloat(bar.style.width)*parseFloat(bar.textContent)*.3048;
  });
  for (const point of [[100,400],[200,400],[200,500]]) await page.mouse.click(...point);
  const [, feet, acres] = /^([\d,]+) ft · ([\d.]+) acres inside$/.exec(await message.textContent());
  assert(Math.abs(Number(feet.replace(',','')) - 2*meters/.3048) < 12, feet);
  assert(Math.abs(Number(acres) - meters*meters/2/4046.86) < .03, acres);
  await page.getByRole('button', { name: 'Undo' }).click();
  assert.match(await message.textContent(), /^[\d,]+ ft$/);
  await page.getByRole('button', { name: 'Done' }).click();
  assert.equal(await page.locator('#message').isVisible(), false);

  // The dot comes to the middle of the screen.  A second press forgets it.
  const locate = page.getByRole('button', { name: 'My location' });
  await locate.click();
  const blue = () => page.evaluate(() => {
    const c = document.querySelector('canvas');
    return [...c.getContext('2d').getImageData(c.width/2,c.height/2,1,1).data].join() === '31,107,255,255';
  });
  await page.waitForFunction(() => {
    const c = document.querySelector('canvas');
    return [...c.getContext('2d').getImageData(c.width/2,c.height/2,1,1).data].join() === '31,107,255,255';
  });
  await locate.click();
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.equal(await blue(), false);
  await context.setGeolocation({ latitude: 41, longitude: -90 });
  await locate.click();
  await page.getByText(/You are about [\d.]+ mi from this map/).waitFor();
  assert.equal(await locate.getAttribute('aria-pressed'), 'false');
  // With covered ground the map reaches beyond the outlines, and so does the dot.
  data.covered = [-1000,-1000,4000,4000];
  await page.reload();
  await inView(page,'Meadow','');
  await context.setGeolocation({ latitude: 39.975, longitude: -89.975, accuracy: 5 });
  await locate.click();
  await page.waitForFunction(() => {
    const c = document.querySelector('canvas');
    return [...c.getContext('2d').getImageData(c.width/2,c.height/2,1,1).data].join() === '31,107,255,255';
  });
  delete data.covered;
  assert.deepEqual(outside, []);
  // Without the map's place on earth there is no such button.
  delete data.latlon;
  await page.reload();
  await inView(page,'Meadow','');
  assert.equal(await locate.count(), 0);
});

test('the PIN page keeps the address, sends the PIN only in its header and explains a refusal', async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 320, height: 568 }, serviceWorkers: 'block' });
  page.setDefaultTimeout(5000);
  const entry = readFileSync(join(__dirname,'..','viewer','entry.html'));
  const answers = [[403,''],[429,''],[503,''],[200,'<title>Login</title>'],[200,'ok\n']], sent = [];
  let open = false;
  await page.route('**/*', route => {
    const request = route.request(), { origin, pathname } = new URL(request.url());
    if (origin !== 'https://map.invalid') return route.abort();
    if (pathname === '/_tt/unlock') {
      sent.push([request.method(),request.url(),request.postData(),request.headers().authorization]);
      const [status, body] = answers.shift();
      open = body === 'ok\n';
      return route.fulfill({ status, body, contentType: 'text/plain' });
    }
    return route.fulfill({ contentType: 'text/html', body: open ? '<h1>Example Report</h1>' : entry });
  });
  const address = 'https://map.invalid/meadow/report/?photo=2022#tract=3';
  await page.goto(address);
  const pin = page.getByLabel('4-Digit PIN');
  for (const told of [/didn’t match/,/Too many tries/,/unavailable/,/unavailable/]) {
    await pin.fill('0123');
    await page.getByRole('button',{ name: 'Open Report' }).click();
    await page.getByRole('alert').filter({ hasText: told }).waitFor();
    assert.equal(await pin.inputValue(),'');
  }
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth),320);
  assert.equal(await page.getByRole('link',{ name: 'Return to the map' }).getAttribute('href'),'/');
  await pin.fill('0123');
  await pin.press('Enter');
  await page.getByRole('heading',{ name: 'Example Report' }).waitFor();
  assert.equal(page.url(),address);
  const basic = 'Basic ' + Buffer.from('map:0123').toString('base64');
  assert.deepEqual(sent,Array(5).fill(['GET','https://map.invalid/_tt/unlock',null,basic]));
});

test('a wrong address shows a page that stands alone and leads to the map', async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const missing = readFileSync(join(__dirname,'..','viewer','missing.html'),'utf8');
  assert.doesNotMatch(missing,/<script|\son\w+=/i);
  for (const viewport of [{ width: 320, height: 568 },{ width: 844, height: 390 },{ width: 1280, height: 800 }]) {
    const page = await browser.newPage({ viewport, serviceWorkers: 'block' });
    page.setDefaultTimeout(5000);
    const asked = [];
    await page.route('**/*', route => {
      const { pathname } = new URL(route.request().url());
      asked.push(pathname);
      return pathname === '/'
        ? route.fulfill({ contentType: 'text/html', body: '<h1>Example Map</h1>' })
        : route.fulfill({ status: 404, contentType: 'text/html', body: missing });
    });
    const answer = await page.goto('https://map.invalid/meadow/nowhere/at-all?x=1#y');
    assert.equal(answer.status(),404);
    await page.getByRole('heading',{ name: 'Page Not Found' }).waitFor();
    assert.equal(await page.locator('body').evaluate(body => body.scrollWidth <= innerWidth && body.scrollHeight <= innerHeight),true);
    const link = page.getByRole('link',{ name: 'Open the Map' });
    assert.ok((await link.boundingBox()).height >= 44);
    await link.click();
    await page.getByRole('heading',{ name: 'Example Map' }).waitFor();
    assert.deepEqual(asked,['/meadow/nowhere/at-all','/']);
    await page.close();
  }
});
