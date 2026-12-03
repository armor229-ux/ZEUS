// Browser regression for the shared ZEUS seasonal canvas. All pages and
// settings are local; third-party requests are blocked by the test harness.
// ZEUS_PLAYWRIGHT_MODULE=/path/to/playwright-core/index.mjs \
//   ZEUS_CHROMIUM_PATH=/path/to/chromium node tests/seasonal-effect-browser.mjs
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { fileURLToPath } from 'node:url';

const { chromium } = await import(process.env.ZEUS_PLAYWRIGHT_MODULE || 'playwright-core');
const publicRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
let server;
let browser;
let base;
let desktopParticleCount = 0;
let desktopMedianFrameMs = 0;
let mobileParticleCount = 0;

function mime(file) {
  return ({ '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml' })[path.extname(file)] || 'application/octet-stream';
}
async function makePage({ width = 1280, height = 800, deviceScaleFactor = 1, seasonalEffect = 'snow', reducedMotion = 'no-preference', reduceMotion = false, route = '/settings.html' } = {}) {
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor });
  const externalRequests = [];
  await context.addInitScript(({ seasonalEffect, reduceMotion }) => {
    try { localStorage.setItem('zeus_settings', JSON.stringify({ seasonalEffect, reduceMotion })); } catch (error) { /* storage optional */ }
    try { sessionStorage.setItem('zeus_brand_intro_seen_v1', '1'); } catch (error) { /* storage optional */ }
    window.__seasonalFrameCount = 0;
    window.__seasonalFrameTimes = [];
    window.__seasonalParticleCounts = [];
    window.__seasonalCapTarget = null;
    window.__seasonalCapSeen = { left: false, right: false };
    window.__seasonalLayoutReads = 0;
    let shapes = 0;
    const prototype = window.CanvasRenderingContext2D && window.CanvasRenderingContext2D.prototype;
    if (!prototype) return;
    const curve = prototype.quadraticCurveTo;
    prototype.quadraticCurveTo = function (...args) {
      const target = window.__seasonalCapTarget;
      if (this.canvas && this.canvas.id === 'zeus-seasonal-canvas' && target &&
          Math.abs(args[1] - target.top) < 2.2) {
        if (args[0] < target.half - 2) window.__seasonalCapSeen.left = true;
        else if (args[0] > target.half + 2) window.__seasonalCapSeen.right = true;
      }
      return curve.apply(this, args);
    };
    const getBoundingClientRect = Element.prototype.getBoundingClientRect;
    Element.prototype.getBoundingClientRect = function (...args) {
      if (this.matches && this.matches('button, input[type="button"], input[type="submit"], [role="button"], a.btn, a.button, a.nav-link, nav a, .zeus-nav-item, .zeus-action-btn, .nav-item')) {
        window.__seasonalLayoutReads++;
      }
      return getBoundingClientRect.apply(this, args);
    };
    const clearRect = prototype.clearRect;
    prototype.clearRect = function (...args) {
      if (this.canvas && this.canvas.id === 'zeus-seasonal-canvas') {
        window.__seasonalFrameCount++;
        window.__seasonalFrameTimes.push(performance.now());
        if (window.__seasonalFrameTimes.length > 500) window.__seasonalFrameTimes.shift();
        if (shapes) {
          window.__seasonalParticleCounts.push(shapes);
          if (window.__seasonalParticleCounts.length > 100) window.__seasonalParticleCounts.shift();
        }
        shapes = 0;
      }
      return clearRect.apply(this, args);
    };
    ['arc', 'ellipse'].forEach(name => {
      const drawShape = prototype[name];
      prototype[name] = function (...args) {
        if (this.canvas && this.canvas.id === 'zeus-seasonal-canvas') shapes++;
        return drawShape.apply(this, args);
      };
    });
  }, { seasonalEffect, reduceMotion });
  await context.route('**/*', async route => {
    const url = route.request().url();
    if (url.startsWith(base)) await route.continue();
    else { externalRequests.push(url); await route.abort(); }
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.emulateMedia({ reducedMotion });
  await page.goto(base + route);
  if (route === '/settings.html') await page.locator('#appearance-seasonal-effect').waitFor();
  return { context, page, errors, externalRequests };
}
async function waitForCanvas(page, mode) {
  await page.waitForFunction(expected => document.querySelector('#zeus-seasonal-canvas')?.dataset.seasonalMode === expected, mode);
  await page.waitForFunction(() => window.__seasonalFrameCount > 10);
}
async function backgroundSignature(page) {
  return page.evaluate(() => {
    const body = getComputedStyle(document.body);
    const layer = getComputedStyle(document.querySelector('.zeus-bg-blur'));
    const ambient = document.querySelector('#ambient-bg');
    const vignette = document.querySelector('#ambient-vignette');
    const before = getComputedStyle(document.body, '::before');
    const after = getComputedStyle(document.body, '::after');
    const signature = style => ({ backgroundColor: style.backgroundColor, backgroundImage: style.backgroundImage,
      backgroundSize: style.backgroundSize, filter: style.filter, opacity: style.opacity, transform: style.transform });
    return { body: signature(body), mainBackground: signature(layer),
      ambient: ambient ? signature(getComputedStyle(ambient)) : null,
      vignette: vignette ? signature(getComputedStyle(vignette)) : null,
      bodyBefore: signature(before), bodyAfter: signature(after) };
  });
}
async function seasonalCanvasState(page, targetSelector = '#appearance-seasonal-effect') {
  return page.evaluate(selector => {
    const canvas = document.querySelector('#zeus-seasonal-canvas');
    if (!canvas) return null;
    const style = getComputedStyle(canvas);
    const target = selector ? document.querySelector(selector) : null;
    const rect = target && target.getBoundingClientRect();
    const hit = rect && document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
    const box = canvas.getBoundingClientRect();
    return { mode: canvas.dataset.seasonalMode, position: style.position, zIndex: style.zIndex,
      pointerEvents: style.pointerEvents, tabIndex: canvas.tabIndex,
      box: [box.left, box.top, box.width, box.height],
      backingWidth: canvas.width, viewportWidth: innerWidth, viewportHeight: innerHeight,
      contentHit: target ? hit === target || target.contains(hit) : null };
  }, targetSelector);
}
async function snowCapEdgePixels(page, { top, half }) {
  return page.evaluate(({ top, half }) => {
    const canvas = document.querySelector('#zeus-seasonal-canvas');
    if (!canvas) return { left: 0, right: 0 };
    const scale = canvas.width / innerWidth;
    const startY = Math.max(0, Math.floor((top - 3) * scale));
    const endY = Math.min(canvas.height, Math.ceil((top + 2) * scale));
    const { data, width } = canvas.getContext('2d').getImageData(0, startY, canvas.width, endY - startY);
    const split = Math.floor(half * scale);
    let left = 0, right = 0;
    for (let y = 0; y < endY - startY; y++) {
      for (let x = 0; x < width; x++) {
        if (data[(y * width + x) * 4 + 3] <= 12) continue;
        if (x < split) left++;
        else right++;
      }
    }
    return { left, right };
  }, { top, half });
}
async function assertSeasonalPaintsOverBackground(page) {
  const point = await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    document.dispatchEvent(new Event('visibilitychange'));
    const canvas = document.querySelector('#zeus-seasonal-canvas');
    const context = canvas.getContext('2d');
    const ratio = canvas.width / innerWidth;
    context.save();
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.globalAlpha = 1;
    context.fillStyle = 'rgb(0, 255, 0)';
    context.fillRect(5, 400, 12, 12);
    context.restore();
    return { x: 8, y: 403, width: innerWidth, height: innerHeight };
  });
  const image = await page.screenshot();
  const { data, info } = await sharp(image).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const x = Math.round(point.x * info.width / point.width);
  const y = Math.round(point.y * info.height / point.height);
  const offset = (y * info.width + x) * info.channels;
  assert.ok(data[offset] < 40 && data[offset + 1] > 220 && data[offset + 2] < 40,
    'canvas pixels composite visibly above the existing background paint');
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: false });
    document.dispatchEvent(new Event('visibilitychange'));
  });
}

try {
  server = http.createServer((request, response) => {
    const pathname = decodeURIComponent(new URL(request.url, 'http://local.test').pathname);
    const relative = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
    const file = path.resolve(publicRoot, relative);
    if (!file.startsWith(publicRoot + path.sep)) { response.writeHead(404).end(); return; }
    fs.readFile(file, (error, data) => {
      if (error) { response.writeHead(404).end(); return; }
      response.writeHead(200, { 'content-type': mime(file), 'cache-control': 'no-store' });
      response.end(data);
    });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  base = 'http://127.0.0.1:' + server.address().port;
  browser = await chromium.launch({ executablePath: process.env.ZEUS_CHROMIUM_PATH || undefined,
    headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });

  const backgroundBaselinePage = await makePage({ width: 1280, height: 800, deviceScaleFactor: 2, seasonalEffect: 'off' });
  let backgroundBaseline;
  try {
    await backgroundBaselinePage.page.locator('#appearance-seasonal-effect').scrollIntoViewIfNeeded();
    await backgroundBaselinePage.page.waitForTimeout(400);
    backgroundBaseline = await backgroundSignature(backgroundBaselinePage.page);
    assert.equal(await backgroundBaselinePage.page.locator('#zeus-seasonal-canvas').count(), 0);
    assert.deepEqual(backgroundBaselinePage.errors, []);
  } finally {
    await backgroundBaselinePage.context.close();
  }

  const desktop = await makePage({ width: 1280, height: 800, deviceScaleFactor: 2, seasonalEffect: 'snow' });
  try {
    await waitForCanvas(desktop.page, 'snow');
    await desktop.page.locator('#appearance-seasonal-effect').scrollIntoViewIfNeeded();
    await desktop.page.waitForTimeout(400);
    const desktopCanvas = await seasonalCanvasState(desktop.page);
    const desktopMeasurements = await desktop.page.evaluate(() => {
      const intervals = window.__seasonalFrameTimes.slice(1).map((time, index) => time - window.__seasonalFrameTimes[index])
        .filter(interval => interval > 0).sort((a, b) => a - b);
      return { particles: window.__seasonalParticleCounts.at(-1), intervals,
        frames: window.__seasonalFrameCount };
    });
    desktopParticleCount = desktopMeasurements.particles;
    assert.ok(desktopParticleCount > 0);
    desktopMedianFrameMs = desktopMeasurements.intervals[Math.floor(desktopMeasurements.intervals.length / 2)] || 0;
    assert.ok(desktopMedianFrameMs > 0 && desktopMedianFrameMs < 200,
      'requestAnimationFrame samples should show a live, variable refresh-driven loop');
    assert.equal(desktopCanvas.mode, 'snow');
    assert.equal(desktopCanvas.position, 'fixed');
    assert.ok(Number(desktopCanvas.zIndex) > 0, 'canvas paints above page content and navigation');
    assert.equal(desktopCanvas.pointerEvents, 'none');
    assert.equal(desktopCanvas.tabIndex, -1, 'canvas is not a keyboard stop');
    assert.deepEqual(desktopCanvas.box, [0, 0, desktopCanvas.viewportWidth, 800], 'canvas covers only the viewport');
    assert.equal(desktopCanvas.contentHit, true, 'content remains the hit-test target above the canvas');
    assert.deepEqual(await backgroundSignature(desktop.page), backgroundBaseline,
      'enabling the canvas preserves the original computed background');
    await assertSeasonalPaintsOverBackground(desktop.page);

    const collisionTarget = await desktop.page.evaluate(() => {
      const top = Math.round(innerHeight * 0.38);
      const nav = document.createElement('nav');
      nav.id = 'seasonal-collision-nav';
      nav.style.cssText = `position:fixed;top:${top}px;left:0;width:50vw;height:44px;display:block`;
      const navLink = document.createElement('a');
      navLink.id = 'seasonal-collision-nav-link';
      navLink.className = 'zeus-nav-item';
      navLink.href = '#seasonal-nav-test';
      navLink.textContent = 'Snow navigation target';
      navLink.style.cssText = 'display:block;width:100%;height:44px;line-height:44px;color:#fff;background:rgba(24,26,32,.82)';
      navLink.addEventListener('click', event => { event.preventDefault(); window.__seasonalNavClicked = true; });
      nav.appendChild(navLink);
      const button = document.createElement('button');
      button.id = 'seasonal-collision-button';
      button.type = 'button';
      button.textContent = 'Snow button target';
      button.style.cssText = `position:fixed;top:${top}px;left:50vw;width:50vw;height:44px;color:#fff;background:rgba(24,26,32,.82);z-index:auto`;
      button.addEventListener('click', () => { window.__seasonalButtonClicked = true; });
      document.body.append(nav, button);
      const target = { top, half: innerWidth / 2 };
      window.__seasonalCapTarget = target;
      window.__seasonalCapSeen = { left: false, right: false };
      return target;
    });
    await desktop.page.waitForFunction(() => window.__seasonalCapSeen.left && window.__seasonalCapSeen.right,
      null, { timeout: 15000 });
    const initialCapPixels = await snowCapEdgePixels(desktop.page, collisionTarget);
    assert.ok(initialCapPixels.left > 0 && initialCapPixels.right > 0,
      `canvas pixels show brief caps on both control edges (${JSON.stringify(initialCapPixels)})`);
    const clickBoxes = await Promise.all([
      desktop.page.locator('#seasonal-collision-nav-link').boundingBox(),
      desktop.page.locator('#seasonal-collision-button').boundingBox()
    ]);
    await desktop.page.mouse.click(clickBoxes[0].x + clickBoxes[0].width / 2, clickBoxes[0].y + clickBoxes[0].height / 2);
    await desktop.page.mouse.click(clickBoxes[1].x + clickBoxes[1].width / 2, clickBoxes[1].y + clickBoxes[1].height / 2);
    assert.deepEqual(await desktop.page.evaluate(() => ({ nav: window.__seasonalNavClicked, button: window.__seasonalButtonClicked })),
      { nav: true, button: true }, 'the overlay and snow caps do not block navigation or button clicks');
    const geometryReads = await desktop.page.evaluate(() => ({ frames: window.__seasonalFrameCount, reads: window.__seasonalLayoutReads,
      controls: document.querySelectorAll('button, input[type="button"], input[type="submit"], [role="button"], a.btn, a.button, a.nav-link, nav a, .zeus-nav-item, .zeus-action-btn, .nav-item').length }));
    await desktop.page.waitForTimeout(700);
    const geometryReadsAfter = await desktop.page.evaluate(() => ({ frames: window.__seasonalFrameCount, reads: window.__seasonalLayoutReads }));
    const frameDelta = geometryReadsAfter.frames - geometryReads.frames;
    const layoutReadDelta = geometryReadsAfter.reads - geometryReads.reads;
    assert.ok(geometryReads.controls > 0 && frameDelta > 0,
      `the canvas keeps rendering while layout work is cached (${JSON.stringify({ controls: geometryReads.controls, frameDelta, layoutReadDelta })})`);
    assert.ok(layoutReadDelta < frameDelta * geometryReads.controls / 2,
      'cached button geometry is refreshed in batches, not read on every animation frame');
    const retainedCapPixels = await snowCapEdgePixels(desktop.page, collisionTarget);
    assert.ok(retainedCapPixels.left > 0 && retainedCapPixels.right > 0,
      `edge caps remain visible briefly after landing (${JSON.stringify(retainedCapPixels)})`);
    await desktop.page.evaluate(() => {
      document.querySelector('#seasonal-collision-nav')?.remove();
      document.querySelector('#seasonal-collision-button')?.remove();
    });

    const backgroundBefore = await backgroundSignature(desktop.page);
    await desktop.page.locator('#appearance-seasonal-effect').selectOption('leaves');
    await desktop.page.waitForFunction(() => document.querySelector('#zeus-seasonal-canvas')?.dataset.seasonalMode === 'leaves');
    assert.equal(await desktop.page.evaluate(() => JSON.parse(localStorage.getItem('zeus_settings')).seasonalEffect), 'leaves',
      'seasonal choice saves in the existing local settings object');
    assert.deepEqual(await backgroundSignature(desktop.page), backgroundBefore,
      'seasonal selection leaves existing background layers and their computed colors unchanged');

    const beforeHidden = await desktop.page.evaluate(() => window.__seasonalFrameCount);
    await desktop.page.evaluate(() => {
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await desktop.page.waitForTimeout(180);
    assert.equal(await desktop.page.evaluate(() => window.__seasonalFrameCount), beforeHidden,
      'hidden pages stop scheduling seasonal canvas frames');
    await desktop.page.evaluate(() => {
      Object.defineProperty(document, 'hidden', { configurable: true, value: false });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await desktop.page.waitForFunction(count => window.__seasonalFrameCount > count, beforeHidden);

    await desktop.page.locator('#appearance-seasonal-effect').selectOption('auto');
    const expectedAuto = await desktop.page.evaluate(() => {
      const month = new Date().getMonth();
      return month === 11 || month <= 1 ? 'snow' : month >= 8 && month <= 10 ? 'leaves' : 'off';
    });
    if (expectedAuto === 'off') {
      await desktop.page.waitForFunction(() => !document.querySelector('#zeus-seasonal-canvas'));
    } else await waitForCanvas(desktop.page, expectedAuto);

    await desktop.page.locator('#appearance-seasonal-effect').selectOption('off');
    await desktop.page.waitForFunction(() => !document.querySelector('#zeus-seasonal-canvas'));
    const afterOff = await desktop.page.evaluate(() => window.__seasonalFrameCount);
    await desktop.page.waitForTimeout(180);
    assert.equal(await desktop.page.evaluate(() => window.__seasonalFrameCount), afterOff,
      'Off removes the canvas and stops its animation loop');
    assert.deepEqual(await backgroundSignature(desktop.page), backgroundBefore,
      'Off also leaves the original background unchanged');
    assert.deepEqual(desktop.errors, []);
    assert.deepEqual(desktop.externalRequests, [], 'the seasonal effect adds no external requests');
  } finally {
    await desktop.context.close();
  }

  const mobile = await makePage({ width: 375, height: 812, deviceScaleFactor: 2, seasonalEffect: 'snow' });
  let mobileCanvas;
  try {
    await waitForCanvas(mobile.page, 'snow');
    await mobile.page.locator('#appearance-seasonal-effect').scrollIntoViewIfNeeded();
    mobileCanvas = await seasonalCanvasState(mobile.page);
    assert.equal(mobileCanvas.pointerEvents, 'none');
    assert.ok(Number(mobileCanvas.zIndex) > 0);
    assert.equal(mobileCanvas.contentHit, true);
    assert.ok(mobileCanvas.backingWidth <= mobileCanvas.viewportWidth * 1.01,
      'mobile rendering resolution is capped to the CSS viewport');
    mobileParticleCount = await mobile.page.evaluate(() => window.__seasonalParticleCounts.at(-1));
    assert.ok(mobileParticleCount > 0);
    assert.ok(mobileParticleCount < desktopParticleCount,
      'mobile viewport uses fewer particles than the desktop viewport');
    assert.deepEqual(mobile.errors, []);
    assert.deepEqual(mobile.externalRequests, []);
  } finally {
    await mobile.context.close();
  }

  const sharedHtmlPages = fs.readdirSync(publicRoot).filter(name => name.endsWith('.html') &&
    fs.readFileSync(path.join(publicRoot, name), 'utf8').includes('zeus-theme.js?v=7')).sort();
  assert.equal(sharedHtmlPages.length, 17, 'the shared seasonal script remains included on every shipped HTML page');
  for (const name of sharedHtmlPages) {
    const routePage = await makePage({ route: '/' + name, width: 1280, height: 800, seasonalEffect: 'snow' });
    try {
      await waitForCanvas(routePage.page, 'snow');
      const state = await seasonalCanvasState(routePage.page, null);
      assert.equal(await routePage.page.locator('#zeus-seasonal-canvas').count(), 1, name + ': one shared canvas');
      assert.equal(state.position, 'fixed', name + ': the canvas stays attached to the viewport');
      assert.ok(Number(state.zIndex) > 0, name + ': the overlay stays above content');
      assert.equal(state.pointerEvents, 'none', name + ': controls remain interactive');
      assert.deepEqual(state.box, [0, 0, state.viewportWidth, state.viewportHeight], name + ': canvas spans the viewport');
    } finally {
      await routePage.context.close();
    }
  }

  const longDesktop = await makePage({ width: 1280, height: 800, seasonalEffect: 'snow', route: '/terms.html' });
  try {
    await waitForCanvas(longDesktop.page, 'snow');
    const fullHeight = await longDesktop.page.evaluate(() => document.documentElement.scrollHeight);
    assert.ok(fullHeight > 800, 'the legal page exercises a long scroll surface');
    await longDesktop.page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await longDesktop.page.waitForTimeout(120);
    const atBottom = await seasonalCanvasState(longDesktop.page, '.zeus-nav-item');
    assert.equal(atBottom.position, 'fixed');
    assert.deepEqual(atBottom.box, [0, 0, 1280, 800], 'snow remains viewport-fixed at the bottom of a long page');
    assert.equal(atBottom.contentHit, true, 'the visible navigation remains the click target at a scrolled position');
  } finally {
    await longDesktop.context.close();
  }

  const mobileLongPage = await makePage({ width: 375, height: 812, deviceScaleFactor: 2, seasonalEffect: 'snow', route: '/terms.html' });
  try {
    await waitForCanvas(mobileLongPage.page, 'snow');
    await mobileLongPage.page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await mobileLongPage.page.waitForTimeout(120);
    const atBottom = await seasonalCanvasState(mobileLongPage.page, null);
    assert.deepEqual(atBottom.box, [0, 0, 375, 812], 'mobile snow stays attached to the visible viewport while scrolling');
    assert.equal(atBottom.pointerEvents, 'none');
  } finally {
    await mobileLongPage.context.close();
  }

  const reduced = await makePage({ width: 1280, height: 800, seasonalEffect: 'snow', reducedMotion: 'reduce' });
  try {
    await reduced.page.waitForTimeout(180);
    assert.equal(await reduced.page.locator('#zeus-seasonal-canvas').count(), 0,
      'prefers-reduced-motion prevents the seasonal canvas from starting');
    assert.equal(await reduced.page.evaluate(() => window.__seasonalFrameCount), 0);
    assert.deepEqual(reduced.errors, []);
  } finally {
    await reduced.context.close();
  }

  const reducedBySetting = await makePage({ width: 1280, height: 800, seasonalEffect: 'snow', reduceMotion: true });
  try {
    await reducedBySetting.page.waitForTimeout(180);
    assert.equal(await reducedBySetting.page.evaluate(() => document.documentElement.dataset.reduceMotion), '1');
    assert.equal(await reducedBySetting.page.locator('#zeus-seasonal-canvas').count(), 0,
      'the saved Reduce motion setting prevents the seasonal canvas from starting');
    assert.equal(await reducedBySetting.page.evaluate(() => window.__seasonalFrameCount), 0);
    assert.deepEqual(reducedBySetting.errors, []);
  } finally {
    await reducedBySetting.context.close();
  }

  console.log(`PASS: seasonal settings, background invariance, button/nav snow caps and clicks, all ${sharedHtmlPages.length} themed pages, long-page scrolling, desktop/mobile, Off, reduced motion and hidden-page pause. ` +
    `Headless RAF median interval ${desktopMedianFrameMs.toFixed(2)} ms (${desktopParticleCount} desktop / ${mobileParticleCount} mobile particles); no hardware refresh-rate claim.`);
} finally {
  if (browser) await browser.close();
  if (server) await new Promise(resolve => server.close(resolve));
}
