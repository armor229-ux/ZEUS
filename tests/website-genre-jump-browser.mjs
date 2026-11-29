// Genre navigation regressions with deliberately delayed catalog responses.
// All TMDB/art requests are fixtures; no external service or player is tested.
// ZEUS_PLAYWRIGHT_MODULE=/path/to/playwright-core/index.mjs \
// ZEUS_CHROMIUM_PATH=/path/to/chromium node tests/website-genre-jump-browser.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const { chromium } = await import(process.env.ZEUS_PLAYWRIGHT_MODULE || 'playwright-core');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const image = '<svg xmlns="http://www.w3.org/2000/svg" width="500" height="300"><rect width="500" height="300" fill="#342b42"/></svg>';
let server, browser;

try {
  server = http.createServer((request, response) => {
    let pathname = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
    if (pathname === '/') pathname = '/index.html';
    const file = path.resolve(root, '.' + pathname);
    if (!file.startsWith(root + path.sep) || pathname.startsWith('/media/')) { response.writeHead(404).end(); return; }
    fs.readFile(file, (error, data) => {
      if (error) { response.writeHead(404).end(); return; }
      const type = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8',
        '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml' }[path.extname(file)] || 'application/octet-stream';
      response.writeHead(200, { 'content-type': type, 'cache-control': 'no-store' });
      response.end(data);
    });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = 'http://127.0.0.1:' + server.address().port;
  browser = await chromium.launch({ executablePath: process.env.ZEUS_CHROMIUM_PATH || undefined,
    headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });

  async function setup({ width = 1280, reducedMotion = 'no-preference', fallback = false } = {}) {
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    const context = await browser.newContext({ viewport: { width, height: 800 }, reducedMotion, serviceWorkers: 'block' });
    await context.addInitScript(({ fallback }) => {
      localStorage.setItem('zeus_intro_seen_v1', '1');
      if (fallback) delete Document.prototype.onscrollend;
    }, { fallback });
    await context.route('**/*', async route => {
      const url = route.request().url();
      if (url.startsWith(base + '/')) return route.continue();
      if (url.startsWith('https://api.themoviedb.org/')) {
        const parsed = new URL(url);
        const genre = parsed.pathname.endsWith('/discover/movie') && parsed.searchParams.has('with_genres');
        if (!genre) await gate; // Genre options arrive while other rails are still loading.
        const genreId = Number(parsed.searchParams.get('with_genres'));
        const films = Array.from({ length: 12 }, (_, index) => ({
          id: index + 1, media_type: 'movie', title: `Fixture Film ${index + 1}`,
          poster_path: `/poster-${index + 1}.jpg`, backdrop_path: `/backdrop-${index + 1}.jpg`,
          overview: 'Fixture', release_date: '2024-02-03', vote_average: 7.5,
          genre_ids: [genreId || 28],
          ...(index === 1 ? { production_companies: [{ name: 'Fixture Studio' }] } : {})
        }));
        let data = { page: 1, total_pages: 1, results: films };
        if (/\/videos$/.test(parsed.pathname)) data = { results: [] };
        else if (/\/genre\/.*\/list$/.test(parsed.pathname)) data = { genres: [] };
        else if (/\/(movie|tv)\/\d+$/.test(parsed.pathname)) data = { ...films[0], credits: { cast: [] }, similar: { results: [] } };
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(data) });
      }
      if (url.startsWith('https://image.tmdb.org/')) return route.fulfill({ status: 200, contentType: 'image/svg+xml', body: image });
      return route.abort();
    });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(base + '/');
    await page.waitForFunction(() => document.querySelectorAll('#genre-jump option').length === 9);
    return { context, page, release, errors };
  }

  async function state(page, id = 'genre-on-page-28') {
    return page.evaluate(id => {
      const section = document.getElementById(id);
      return { top: section.getBoundingClientRect().top,
        margin: parseFloat(getComputedStyle(section).scrollMarginTop),
        header: document.querySelector('.zeus-navpill').getBoundingClientRect().bottom,
        skeletons: document.querySelectorAll('.home-main .skeleton-card').length,
        measuring: document.querySelector('.home-main').classList.contains('zeus-measure-rails'),
        visibility: getComputedStyle(document.querySelector('#popular-row')).contentVisibility };
    }, id);
  }

  async function assertLanded(page, label, id = 'genre-on-page-28') {
    await page.waitForFunction(id => {
      const section = document.getElementById(id);
      return !document.querySelector('.home-main .skeleton-card') &&
        Math.abs(section.getBoundingClientRect().top - parseFloat(getComputedStyle(section).scrollMarginTop)) <= 2;
    }, id, { timeout: 9000 });
    await page.waitForTimeout(300); // Check the final position, not a passing animation frame.
    const result = await state(page, id);
    assert.ok(Math.abs(result.top - result.margin) <= 2, label + ': ' + JSON.stringify(result));
    assert.ok(result.top > result.header, label + ': heading is clear of the fixed navigation');
    assert.equal(result.skeletons, 0, label + ': delayed rails finished');
    assert.equal(result.measuring, false, label + ': temporary measurement was removed');
    assert.equal(result.visibility, 'auto', label + ': ordinary scroll optimization remains enabled');
  }

  // Cover changes while a smooth scroll is underway and after it has finished,
  // including mobile and browsers that need the scroll-idle fallback.
  for (const options of [
    { width: 1280, delay: 350 }, { width: 1280, delay: 1600 },
    { width: 375, delay: 350 }, { width: 375, delay: 1600 },
    { width: 1000, delay: 350, fallback: true }
  ]) {
    const { context, page, release, errors } = await setup(options);
    assert.ok((await state(page)).skeletons > 20, 'the jump is available before the other rails finish');
    await page.locator('#genre-jump').selectOption('genre-on-page-28');
    await page.waitForTimeout(options.delay);
    release();
    await assertLanded(page, JSON.stringify(options));
    assert.deepEqual(errors, []);
    await context.close();
  }

  // A real wheel gesture cancels any pending corrective jump. Set an explicit
  // scroll position afterwards to model taking over the scrollbar: Chromium
  // can otherwise continue its original native smooth animation after a wheel.
  {
    const { context, page, release, errors } = await setup();
    await page.evaluate(() => {
      window.__genreScrollCalls = [];
      const original = Element.prototype.scrollIntoView;
      Element.prototype.scrollIntoView = function (options) {
        if (this.id === 'genre-on-page-28') window.__genreScrollCalls.push(options.behavior);
        return original.call(this, options);
      };
    });
    await page.locator('#genre-jump').selectOption('genre-on-page-28');
    await page.waitForFunction(() => window.scrollY > 200);
    await page.mouse.move(4, 400);
    await page.mouse.wheel(0, -700);
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
    release();
    await page.waitForFunction(() => !document.querySelector('.home-main .skeleton-card'));
    await page.waitForTimeout(1800);
    assert.ok((await state(page)).top > 1000, 'manual scrolling is not overridden by the correction');
    assert.deepEqual(await page.evaluate(() => window.__genreScrollCalls), ['smooth'], 'no correction follows user input');
    assert.deepEqual(errors, []);
    await context.close();
  }

  // Rapid consecutive selections and reduced motion use the latest target.
  for (const reducedMotion of ['no-preference', 'reduce']) {
    const { context, page, release, errors } = await setup({ reducedMotion });
    release();
    await page.waitForFunction(() => !document.querySelector('.home-main .skeleton-card'));
    await page.locator('#genre-jump').selectOption('genre-on-page-28');
    await page.locator('#genre-jump').selectOption('genre-on-page-35');
    await assertLanded(page, reducedMotion + ': latest selection', 'genre-on-page-35');
    assert.deepEqual(errors, []);
    await context.close();
  }
  console.log('PASS: genre jumps stay aligned through delayed rails, fallback, interruption, rapid selection and reduced motion (fixtures only).');
} finally {
  if (browser) await browser.close();
  if (server) await new Promise(resolve => server.close(resolve));
}
