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
  terrainLabel: 'Modeled paths', waterLabel: 'Example shorelines',
};
const assets = new Map(['index.html','map.css','map.mjs','shared-map.mjs','render.mjs','ponds.mjs']
  .map(name => [name,readFileSync(join(__dirname,'..','viewer',name))]));
const mime = { html: 'text/html', css: 'text/css', mjs: 'text/javascript' };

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
    await page.waitForFunction(value => !document.querySelector('main').hidden &&
      document.querySelector('#selection').textContent === value, title);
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
  await click('Creek');
  release();
  await ready('Creek');
  await page.goBack();
  await ready('Meadow');
  await page.goForward();
  await ready('Creek');
  assert.equal(calls,1);
  await click('Meadow');
  await click('Open Report');
  await page.getByText('Example result').waitFor();
  await click('Show All');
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
    const draw = await renderer(c,{ properties:{}, rasters:[['grid.png',null,grid]], features:[], ponds:[] });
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
    return { valid, missing, blended, leaked };
  });
  assert(result.valid > 400000 && result.missing > 10000);
  assert.equal(result.leaked,0);
  assert.equal(result.blended,0);
});
