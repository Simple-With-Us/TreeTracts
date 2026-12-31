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
const assets = new Map(['index.html','map.css','map.mjs','shared-map.mjs','render.mjs','ponds.mjs']
  .map(name => [name,readFileSync(join(__dirname,'..','viewer',name))]));
const mime = { html: 'text/html', css: 'text/css', mjs: 'text/javascript' };

// Wait for a view.  The page names only a tract, the label for screen readers every view.
const tracts = new Set(['Tract 1','Tract 2']);
function inView(page, title) {
  return page.waitForFunction(([title, name]) => {
    const label = document.querySelector('#selection');
    return !document.querySelector('main').hidden && label.textContent === name && label.hidden === !name &&
      document.querySelector('canvas').getAttribute('aria-label').startsWith(title + ' map.') &&
      document.title === (name || 'Property Map') + ' · TreeTracts';
  }, [title === 'Show All' ? 'Property' : title, tracts.has(title) ? title : '']);
}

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
    await inView(page,title);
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
    await draw.load({ photo:true });
    if (draw.status({ photo:true })) throw new Error('No picture');
    draw({scale:1,angle:0,ox:0,oy:0},{ photo:true },850,640);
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
    draw(view,{lows:true,water:true},200,120);
    const lows = row();
    draw(view,{flow:true},200,120);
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
      renderer(c,{ properties:{}, parcels:{ rings, area } })({scale:1,angle:0,ox:0,oy:0},{parcels:true},200,120);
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
      const before = draw.status({ photo:true });
      await draw.load({ photo:true });
      return [before,draw.status({ photo:true }),draw.status({ relief:true })].map(state => state ?? '');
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
  await unavailable.waitFor();
  await restore();
  await unavailable.waitFor();
  assert.equal(await page.locator('main').isVisible(), false);
  assert.equal(maps, 1);
  await restore();
  await inView(page,'Meadow');
  assert.deepEqual(requests, ['/map/access', '/map/map.json', '/map/access', '/map/access', '/map/map.json']);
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
  const caption = text => page.waitForFunction(value => document.querySelector('#caption').textContent.startsWith(value), text);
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
  // Another layer doesn't ask again for a picture on its way.
  await page.locator('#contour').check();
  await page.locator('#contour').uncheck();
  assert.equal(await page.evaluate(() => window.tries), 4);
  held['over.webp']();
  await seen(green,none);
  // It is told while another picture is still on its way.
  held['gone.webp']();
  await caption('A picture is missing');
  // The one that comes late still goes below.
  held['under.webp']();
  await seen(green,red);
  await inView(page,'Meadow');

  // A layer that is off has no missing picture, and coming back leaves it alone.
  const back = async () => {
    await page.evaluate(() => { window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })); });
    await page.locator('main').waitFor();
  };
  await page.locator('#photo').uncheck();
  await caption('Example terrain');
  await back();
  await caption('Example terrain');
  assert.equal(asked, 1);
  await page.locator('#photo').check();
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
  async function shows(title, caption) {
    await inView(page,title);
    await page.waitForFunction(text => document.querySelector('#caption').textContent.startsWith(text), caption);
  }
  await page.goto('https://map.invalid/West');
  await shows('Tract 1','A picture is missing');
  await page.evaluate(() => { history.pushState(null,'','/Creek'); dispatchEvent(new PopStateEvent('popstate')); });
  await shows('Creek','A picture is missing');
  asked.length = 0;
  asked.push('/map/map.json');
  await page.goBack();
  await shows('Tract 1','A picture is missing');
  assert.deepEqual(asked,['/map/map.json','/map/gone.webp']);
  // The browser kept the page while another one was open.
  await Promise.all([page.waitForRequest('**/map/gone.webp'),page.evaluate(() => {
    window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
  })]);
  await shows('Tract 1','A picture is missing');
  missing = false;
  await page.goForward();
  await shows('Creek','Aerial example');
  assert.deepEqual(asked.slice(2),['/map/gone.webp','/map/gone.webp']);
  await page.goBack();
  await shows('Tract 1','Aerial example');
  assert.equal(asked.length,4);
  assert.deepEqual(errors,[]);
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
    const labels = [...document.querySelectorAll('header button, #layers label, #layers button, footer > *')]
      .filter(el => el.getClientRects().length).map(el => {
        const r = el.getBoundingClientRect(), p = el.parentElement.getBoundingClientRect();
        return { left:Math.max(p.left,r.left), right:Math.min(p.right,r.right), top:r.top, bottom:r.bottom };
      }).filter(r => r.right > r.left);
    const overlaps = labels.some((a, i) => labels.slice(i + 1).some(b =>
      a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom));
    return { width: root.scrollWidth, height: root.scrollHeight, overlaps };
  });
  assert.deepEqual(layout, { width: 320, height: 440, overlaps: false });
  for (const id of ['photo', 'relief', 'flow', 'lows', 'water']) await page.locator('#' + id).uncheck();
  await page.locator('#contour').check();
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
  await page.getByRole('button', { name: 'Fit selection' }).click();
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
  const angle = () => page.locator('#north span').evaluate(el => {
    const transform = getComputedStyle(el).transform;
    return transform === 'none' ? 0 : new DOMMatrix(transform).b;
  });
  await touch('touchStart', 30, 0);
  await touch('touchMove', 24, 18);
  await touch('touchEnd');
  await marker();
  assert(Math.abs(await angle()) > 0.1);
  await page.getByRole('button', { name: 'Face north' }).click();
  const north = await marker();
  assert.equal(await angle(), 0);
  near(north.width, resized.width);
  near(north.height, resized.height);
  near(north.x, resized.x);
  near(north.y, resized.y);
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
  // The browser keeps its own shortcuts.  None of them moves the map.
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
  const data = { ...map, features: [{ kind: 'portal', ring: [[154,60]], note: 'Example culvert, seen in 2026' }] };
  const page = await fixturePage(t, { width: 390, height: 844 }, (route, pathname) =>
    pathname === '/map/access' ? route.fulfill({ status: 204 }) : route.fulfill({ json: data }));
  await page.locator('main').waitFor();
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
  await page.mouse.click(bounds.x + bounds.width - 20, bounds.y + bounds.height - 20);
  assert.equal(await page.locator('#key').isVisible(), false);
  assert.equal(await info.getAttribute('aria-expanded'), 'false');
});

test('the header names no property and stays in one row on a phone', async t => {
  const names = { meadow: 'Meadow Farm', creek: 'Orchard Property', hill: 'Hilltop Property' };
  const properties = Object.fromEntries(Object.entries(map.properties).map(([id, item]) => [id,{ ...item, title: names[id] }]));
  const page = await fixturePage(t, { width: 320, height: 568 }, (route, pathname) =>
    pathname === '/map/access' ? route.fulfill({ status: 204 }) : route.fulfill({ json: { ...map, properties } }));
  await page.locator('main').waitFor();
  assert.deepEqual(await page.locator('header > :visible').allTextContents(), ['Property Map','Show All','Open Report','Map Key']);
  // Upright, low, on its side with a notch at both ends, and tablets.
  for (const [width, height, notch] of [[320,700,0],[320,460,0],[412,400,0],[567,400,0],[390,700,0],[430,700,0],[760,700,0],[900,700,0],[901,700,0],
    [568,320,0],[812,375,47],[844,390,47],[768,1024,0],[834,1112,0],[1280,700,0]]) {
    await page.setViewportSize({ width, height });
    await page.locator('main').evaluate((el, px) => { el.style.paddingInline = px + 'px'; }, notch);
    const [room, needed, high] = await page.locator('header').evaluate(el => [el.clientWidth, el.scrollWidth, el.clientHeight]);
    assert(needed <= room, `${needed} of ${room} pixels at ${width}`);
    assert(high <= 56, `${high} pixels high at ${width}`);
    const parts = await page.locator('header > *').evaluateAll(all => all.map(el => el.getBoundingClientRect()).map(r => [r.left, r.right, r.height]));
    assert(parts.every(([left, right, tall], i) => tall && tall <= 40 && right <= width - notch && left >= (parts[i-1]?.[1] ?? notch)),
      `${JSON.stringify(parts)} at ${width}`);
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
  assert(withoutTools > withTools+30);
  assert(Math.abs(withoutTools-(390-48)) <= 8, `unexpected full-width fit: ${withoutTools}`);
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
  async function selected(title, reportVisible) {
    await inView(page,title);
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
    await selected(title, false);
    assert.deepEqual(await page.locator('header button:visible').allTextContents(), ['Show All','Map Key']);
    assert.deepEqual(await visible(), first);
    const start = await bitmap(), steps = await page.evaluate(() => history.length);
    for (let i = 0; i < 12; i++) await page.locator('#minus').click();
    assert.deepEqual(await visible(), ['Meadow','Creek','Hill']);
    await canvas.press('ArrowRight');
    assert.notEqual(await bitmap(), start);
    await click('Show All');
    await selected(title, false);
    assert.equal(await bitmap(), start);
    assert.equal(page.url(), origin + path);
    assert.equal(await page.evaluate(() => history.length), steps);
  }

  // The parcel layer shows or hides every property line, in every view alike.
  const parcels = page.getByRole('checkbox', { name: /ExampleCAD/i });
  async function onlyLines() {
    for (const layer of ['#photo','#relief','#contour','#flow','#lows','#water']) await page.locator(layer).uncheck();
  }
  const empty = () => canvas.evaluate(async c => {
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    return !new Uint32Array(c.getContext('2d').getImageData(0,0,c.width,c.height).data.buffer).some(pixel => pixel);
  });
  for (const [path, title, first] of [['/','Show All',['Meadow','Creek','Hill']],['/Orchard','Meadow',['Meadow','Hill']],
    ['/West','Tract 2',['Meadow']],['/Creek','Creek',['Creek']],['/Hill','Hill',['Meadow','Hill']]]) {
    await page.goto(origin + path);
    await selected(title, title === 'Meadow' || title === 'Tract 2');
    assert.equal(await parcels.isChecked(), true);
    await onlyLines();
    assert.equal(await page.locator('#caption').textContent(), 'ExampleCAD 2026, not a survey');
    assert.deepEqual(await visible(), first, path);
    const lines = await bitmap();
    await parcels.uncheck();
    assert.equal(await empty(), true, path);
    assert.equal(await page.locator('#caption').textContent(), 'All layers are off');
    await click('Show All');
    assert.equal(await empty(), true, path);
    // Coming back by the same link leaves the check marks alone.
    await page.evaluate(() => dispatchEvent(new PopStateEvent('popstate')));
    await selected(title, title === 'Meadow' || title === 'Tract 2');
    await parcels.check();
    assert.equal(await bitmap(), lines, path);
  }
  await page.goto(origin + '/orchard');
  await selected('Meadow', true);
  const wholeMeadow = await bitmap();
  assert.equal(await page.locator('#scale').textContent(), '200 ft');

  await page.goto(origin + '/wEsT/?photo=Old%2FKey#Tab3');
  await selected('Tract 2', true);
  // The tract fills the map, and a printout as well.
  assert.equal(await page.locator('#scale').textContent(), '50 ft');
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
  await selected('Meadow', true);
  assert.equal(await bitmap(), wholeMeadow);
  await canvas.press('ArrowRight');
  await page.locator('#fit').click();
  assert.equal(await bitmap(), wholeMeadow);
  assert.equal(page.url(), link);
  assert.equal(await page.evaluate(() => history.length), steps);
  await page.reload();
  await selected('Tract 2', true);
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
  await selected('Tract 2', true);
  for (let i = 0; i < 12; i++) await page.locator('#minus').click();
  assert.equal(await page.locator('#scale').textContent(), '500 ft');
  delete data.parcels.area;
  await page.goto(origin + '/West');
  await selected('Tract 2', true);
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
  await selected('Tract 2', true);
  await click('Map Key');
  for (const part of ['#parcels','#parcel-note']) assert.equal(await page.locator(part).isVisible(), false);
  // Outlines that no checkbox controls are always there.
  await onlyLines();
  assert.deepEqual(await visible(), ['Meadow']);
  assert.equal(await page.locator('#caption').textContent(), 'Property outlines');
  await page.reload();
  await selected('Tract 2', true);
  const without = await bitmap();
  await page.goto(origin + '/unknown');
  await page.getByText(/Map unavailable/).waitFor();
  assert.equal(await page.locator('main').isVisible(), false);

  // A property's own field cannot take the place of its name in the list.
  data.properties.meadow.id = 'creek';
  await page.goto(origin + '/West');
  await selected('Tract 2', true);
  assert.equal(await bitmap(), without);

  // The browser keeps the first of two equal attributes.
  for (const path of ['','report','//elsewhere.invalid/','/\\elsewhere.invalid/','/\t/elsewhere.invalid/']) {
    forwarding = `data-report-path="${path}" `;
    await page.goto(origin + '/West');
    await page.getByText(/Map unavailable/).waitFor();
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
