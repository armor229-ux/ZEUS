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
async function makePage({ width = 1280, height = 800, deviceScaleFactor = 1, seasonalEffect = 'snow', reducedMotion = 'no-preference', reduceMotion = false } = {}) {
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor });
  const externalRequests = [];
  await context.addInitScript(({ seasonalEffect, reduceMotion }) => {
    try { localStorage.setItem('zeus_settings', JSON.stringify({ seasonalEffect, reduceMotion })); } catch (error) { /* storage optional */ }
    try { sessionStorage.setItem('zeus_brand_intro_seen_v1', '1'); } catch (error) { /* storage optional */ }
    window.__seasonalFrameCount = 0;
    window.__seasonalFrameTimes = [];
    window.__seasonalParticleCounts = [];
    let shapes = 0;
    const prototype = window.CanvasRenderingContext2D && window.CanvasRenderingContext2D.prototype;
    if (!prototype) return;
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
  await page.goto(base + '/settings.html');
  await page.locator('#appearance-seasonal-effect').waitFor();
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
async function seasonalCanvasState(page) {
  return page.evaluate(() => {
    const canvas = document.querySelector('#zeus-seasonal-canvas');
    if (!canvas) return null;
    const style = getComputedStyle(canvas);
    const content = document.querySelector('#appearance-seasonal-effect');
    const rect = content.getBoundingClientRect();
    const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
    return { mode: canvas.dataset.seasonalMode, position: style.position, zIndex: style.zIndex,
      pointerEvents: style.pointerEvents, tabIndex: canvas.tabIndex,
      box: [canvas.getBoundingClientRect().left, canvas.getBoundingClientRect().top,
        canvas.getBoundingClientRect().width, canvas.getBoundingClientRect().height],
      backingWidth: canvas.width, viewportWidth: innerWidth,
      contentHit: hit === content || content.contains(hit) };
  });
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
    assert.equal(desktopCanvas.zIndex, '-1', 'canvas paints behind page content');
    assert.equal(desktopCanvas.pointerEvents, 'none');
    assert.equal(desktopCanvas.tabIndex, -1, 'canvas is not a keyboard stop');
    assert.deepEqual(desktopCanvas.box, [0, 0, desktopCanvas.viewportWidth, 800], 'canvas covers only the viewport');
    assert.equal(desktopCanvas.contentHit, true, 'content remains the hit-test target above the canvas');
    assert.deepEqual(await backgroundSignature(desktop.page), backgroundBaseline,
      'enabling the canvas preserves the original computed background');
    await assertSeasonalPaintsOverBackground(desktop.page);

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
    assert.equal(mobileCanvas.zIndex, '-1');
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

  console.log(`PASS: seasonal selection, background invariance, desktop/mobile stacking, Off, reduced motion and hidden-page pause. ` +
    `Headless RAF median interval ${desktopMedianFrameMs.toFixed(2)} ms (${desktopParticleCount} desktop / ${mobileParticleCount} mobile particles); no hardware refresh-rate claim.`);
} finally {
  if (browser) await browser.close();
  if (server) await new Promise(resolve => server.close(resolve));
}
