// Local-only browser regression. All external services and media are intercepted;
// card entrances are initial-viewport only, and the fixtures do not prove real
// Vidora playback or Watch Party synchronization.
// LD_LIBRARY_PATH=/path/to/libs ZEUS_PLAYWRIGHT_MODULE=/path/to/playwright-core/index.mjs \
//   ZEUS_CHROMIUM_PATH=/path/to/chromium node tests/website-motion-browser.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const { chromium } = await import(process.env.ZEUS_PLAYWRIGHT_MODULE || 'playwright-core');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const items = Array.from({ length: 120 }, (_, index) => ({
  id: index + 1, title: `Fixture Film ${index + 1}`, name: `Fixture Film ${index + 1}`,
  poster_path: '/poster.jpg', backdrop_path: '/backdrop.jpg', release_date: '2020-01-01',
  first_air_date: '2020-01-01', media_type: 'movie', vote_average: 7.2, genre_ids: [28]
}));
let server, browser;

try {
  server = http.createServer((request, response) => {
    const pathname = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
    const file = path.resolve(root, '.' + pathname);
    if (!file.startsWith(root + path.sep) || pathname.startsWith('/media/') || pathname.includes('direct-party')) {
      response.writeHead(404).end(); return;
    }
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

  async function setup({ width = 1280, reducedMotion = 'no-preference', javaScriptEnabled = true,
    noIntersection = false, delayed = false, continueWatching = false } = {}) {
    const context = await browser.newContext({ viewport: { width, height: 800 }, reducedMotion, javaScriptEnabled,
      serviceWorkers: 'block' });
    await context.route('**/*', async (route) => {
      const url = route.request().url();
      if (url.startsWith(base + '/')) return route.continue();
      if (url.startsWith('https://api.themoviedb.org/')) {
        if (delayed) await new Promise(resolve => setTimeout(resolve, 900)); // keep the fixture's real loading state visible
        const pathname = new URL(url).pathname;
        let payload = { page: 1, total_pages: 1, results: items };
        if (/\/videos$/.test(pathname)) payload = { results: [] };
        if (/\/genre\/.*\/list$/.test(pathname)) payload = { genres: [] };
        if (/\/(movie|tv)\/\d+$/.test(pathname)) payload = { ...items[0], credits: { cast: [] }, similar: { results: [] } };
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(payload) });
      }
      if (url.startsWith('https://image.tmdb.org/')) {
        return route.fulfill({ status: 200, contentType: 'image/svg+xml',
          body: '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="300"><rect width="200" height="300" fill="#333"/></svg>' });
      }
      return route.abort(); // never contact ads, fonts, providers, Supabase, or any other service
    });
    if (javaScriptEnabled) {
      await context.addInitScript(({ noIntersection, continueWatching }) => {
        if (noIntersection) window.IntersectionObserver = undefined;
        if (continueWatching) {
          localStorage.setItem('zeus_continue_watching_v1', JSON.stringify(Array.from({ length: 8 }, (_, index) => ({
            id: index + 1, type: 'movie', title: `Resume ${index + 1}`, posterPath: '/poster.jpg',
            watchedSec: 600, runtimeSec: 6000, updatedAt: 1000 - index
          }))));
        }
        window.__motionEvents = [];
        document.addEventListener('animationstart', (event) => {
          if (event.animationName !== 'zeusCardEnter') return;
          const card = event.target;
          window.__motionEvents.push({
            surface: card.parentElement.id,
            index: Array.prototype.indexOf.call(card.parentElement.children, card),
            scrollY: window.scrollY,
            top: card.getBoundingClientRect().top,
            fromTop: card.classList.contains('zeus-card-from-top')
          });
        });
      }, { noIntersection, continueWatching });
    }
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    return { context, page, errors };
  }

  // First-visit/no-JS pages must not be hidden by either old splash.
  for (const route of ['/browse.html', '/watch.html?id=1&type=movie', '/index.html']) {
    const { context, page } = await setup({ javaScriptEnabled: false });
    await page.goto(base + route);
    const state = await page.evaluate(() => {
      const loader = document.getElementById('page-loader');
      const overlay = document.getElementById('cine-overlay');
      const main = document.querySelector('main');
      const front = document.elementFromPoint(innerWidth / 2, innerHeight / 2);
      return { loader: loader && getComputedStyle(loader).display,
        overlay: overlay && getComputedStyle(overlay).display,
        main: main && getComputedStyle(main).opacity,
        blocked: !!front?.closest('#page-loader, #cine-overlay'),
        logo: document.querySelector('.nav-logo img')?.getAttribute('src') };
    });
    assert.equal(state.loader, 'none', route + ': old splash hidden without JavaScript');
    if (state.overlay !== null) assert.equal(state.overlay, 'none', route + ': watch entrance hidden without JavaScript');
    assert.equal(state.blocked, false, route + ': page is not covered');
    assert.ok(Number(state.main) >= 0.95, route + ': main content is not faded to invisibility');
    assert.equal(state.logo, 'logo.svg?v=2', route + ': the normal official asset is still used');
    await context.close();
  }

  // Skeleton feedback reflects actual pending requests, without a page-covering loader.
  {
    const { context, page, errors } = await setup({ delayed: true });
    await page.goto(base + '/browse.html');
    const skeleton = page.locator('#browse-grid .skeleton-poster.shimmer').first();
    await skeleton.waitFor();
    const state = await skeleton.evaluate(element => {
      const style = getComputedStyle(element, '::after');
      return { name: style.animationName, duration: style.animationDuration, count: style.animationIterationCount,
        loader: document.getElementById('page-loader') && getComputedStyle(document.getElementById('page-loader')).display };
    });
    assert.equal(state.name, 'shimmerSweep');
    assert.equal(state.duration, '1.4s');
    assert.equal(state.count, '2');
    assert.ok(state.loader === null || state.loader === 'none');
    await page.waitForSelector('#browse-grid .movie-card:nth-child(120)');
    assert.deepEqual(errors, []);
    await context.close();
  }

  // Initial grid reveals are limited to the first viewport on desktop and mobile;
  // later page and rail scrolling must not re-run card entrances.
  for (const width of [320, 375, 768, 1280]) {
    const { context, page, errors } = await setup({ width });
    await page.goto(base + '/browse.html');
    await page.waitForSelector('#browse-grid .movie-card:nth-child(120)');
    await page.waitForTimeout(900);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, width + ': no horizontal page overflow');
    assert.equal(await page.locator('#browse-grid .movie-card').count(), 120);
    assert.equal(await page.locator('#browse-grid .movie-card').first().locator('.card-caption-title').textContent(), 'Fixture Film 1');
    const initial = await page.evaluate(() => window.__motionEvents.filter(event => event.surface === 'browse-grid'));
    assert.ok(initial.length > 0 && initial.length < 35, width + ': only viewport cards animate initially');

    // Toggling the existing fast-scroll guard must not restart every card.
    await page.evaluate(() => { window.__motionEvents = []; document.body.dataset.scrollFast = '1'; });
    await page.waitForTimeout(100);
    await page.evaluate(() => { delete document.body.dataset.scrollFast; });
    await page.waitForTimeout(350);
    assert.equal(await page.evaluate(() => window.__motionEvents.length), 0, width + ': no all-card restart after scrolling');

    await page.evaluate(() => { document.documentElement.style.scrollBehavior = 'auto'; window.__motionEvents = []; window.scrollTo({ top: 1800, behavior: 'instant' }); });
    await page.waitForTimeout(900);
    const down = await page.evaluate(() => window.__motionEvents.filter(event => event.surface === 'browse-grid'));
    assert.equal(down.length, 0, width + ': scrolling does not animate cards outside the initial viewport');
    await page.evaluate(() => { window.scrollTo({ top: 2200, behavior: 'instant' }); });
    await page.waitForTimeout(900);
    await page.evaluate(() => { window.__motionEvents = []; window.scrollTo({ top: 1800, behavior: 'instant' }); });
    await page.waitForTimeout(900);
    const up = await page.evaluate(() => window.__motionEvents.filter(event => event.surface === 'browse-grid'));
    assert.equal(up.length, 0, width + ': scrolling back up does not replay card entrances');

    // Focus remains visible and is never displaced by a reveal.
    const card = page.locator('#browse-grid .movie-card').nth(10);
    await card.locator('.card-link').focus();
    const focused = await card.evaluate(element => {
      const link = element.querySelector('.card-link');
      const cardStyle = getComputedStyle(element), linkStyle = getComputedStyle(link);
      return { active: document.activeElement === link, animation: cardStyle.animationName,
        outline: linkStyle.outlineStyle, outlineWidth: parseFloat(linkStyle.outlineWidth),
        before: { top: element.offsetTop, height: element.offsetHeight, width: element.offsetWidth } };
    });
    assert.equal(focused.active, true, width + ': card remains keyboard-focusable');
    assert.equal(focused.animation, 'none', width + ': focused card does not animate');
    assert.notEqual(focused.outline, 'none', width + ': focused link has an outline');
    assert.ok(focused.outlineWidth >= 2);
    await page.waitForTimeout(300);
    const after = await card.evaluate(element => ({ top: element.offsetTop, height: element.offsetHeight, width: element.offsetWidth }));
    assert.deepEqual(after, focused.before, width + ': animation does not alter layout metrics');
    if (width === 1280) {
      await page.evaluate(() => { document.activeElement.blur(); window.__motionEvents = []; });
      await page.mouse.move(4, 400);
      for (let i = 0; i < 8; i++) { await page.mouse.wheel(0, 120); await page.waitForTimeout(140); }
      assert.equal(await page.evaluate(() => window.__motionEvents.length), 0, 'wheel scrolling down does not replay entrances');
      await page.evaluate(() => { window.__motionEvents = []; });
      for (let i = 0; i < 8; i++) { await page.mouse.wheel(0, -120); await page.waitForTimeout(140); }
      assert.equal(await page.evaluate(() => window.__motionEvents.length), 0, 'wheel scrolling up does not replay entrances');
    }
    assert.deepEqual(errors, [], width + ': no page errors');
    await context.close();
  }

  // The initial-only gate also closes for page and horizontal rail scrolling.
  {
    const { context, page, errors } = await setup({ continueWatching: true });
    await page.goto(base + '/index.html');
    await page.waitForSelector('#top10-row .movie-card:nth-child(10)');
    await page.waitForSelector('#cw-row .movie-card:nth-child(8)');
    await page.evaluate(() => { document.documentElement.style.scrollBehavior = 'auto'; window.scrollTo({ top: 2000, behavior: 'instant' }); });
    await page.waitForTimeout(900);
    await page.evaluate(() => { window.__motionEvents = []; });
    await page.locator('#section-continue').scrollIntoViewIfNeeded();
    await page.waitForTimeout(900);
    assert.equal((await page.evaluate(() => window.__motionEvents)).some(event => event.surface === 'cw-row'), false,
      'Continue Watching cards do not animate after page scrolling starts');
    await page.locator('#top10-row').scrollIntoViewIfNeeded();
    await page.waitForTimeout(900);
    await page.evaluate(() => { window.__motionEvents = []; const row = document.querySelector('#top10-row'); row.style.scrollBehavior = 'auto'; row.scrollLeft = row.scrollWidth; });
    await page.waitForTimeout(900);
    assert.equal((await page.evaluate(() => window.__motionEvents)).some(event => event.surface === 'top10-row'), false,
      'horizontal scrolling does not replay card entrances');
    await page.evaluate(() => { window.__motionEvents = []; document.querySelector('#top10-row').scrollLeft = 0; });
    await page.waitForTimeout(900);
    assert.equal((await page.evaluate(() => window.__motionEvents)).some(event => event.surface === 'top10-row'), false,
      'horizontal cards do not re-enter in the reverse direction');
    assert.deepEqual(errors, []);
    await context.close();
  }

  // Reduced motion can change while the page is open.
  {
    const { context, page, errors } = await setup({ reducedMotion: 'reduce' });
    await page.goto(base + '/browse.html');
    await page.waitForSelector('#browse-grid .movie-card:nth-child(120)');
    await page.evaluate(() => { document.documentElement.style.scrollBehavior = 'auto'; window.scrollTo({ top: 1800, behavior: 'instant' }); });
    await page.waitForTimeout(600);
    assert.equal(await page.evaluate(() => window.__motionEvents.length), 0, 'reduced motion suppresses card reveals');
    assert.equal(await page.locator('#browse-grid .movie-card').nth(30).evaluate(element => getComputedStyle(element).animationName), 'none');
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.evaluate(() => window.scrollTo({ top: 2400, behavior: 'instant' }));
    await page.waitForTimeout(600);
    assert.equal(await page.evaluate(() => window.__motionEvents.length), 0,
      'changing the preference does not reopen entrances after scrolling begins');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.evaluate(() => { window.__motionEvents = []; window.scrollTo({ top: 3000, behavior: 'instant' }); });
    await page.waitForTimeout(600);
    assert.equal(await page.evaluate(() => window.__motionEvents.length), 0, 'reduced motion can be re-enabled');
    assert.deepEqual(errors, []);
    await context.close();
  }

  // No IntersectionObserver: dynamic cards are still visible and usable.
  {
    const { context, page, errors } = await setup({ noIntersection: true });
    await page.goto(base + '/browse.html');
    await page.waitForSelector('#browse-grid .movie-card:nth-child(120)');
    const state = await page.locator('#browse-grid .movie-card').first().evaluate(element => ({
      opacity: getComputedStyle(element).opacity, animation: getComputedStyle(element).animationName,
      href: element.querySelector('.card-link').getAttribute('href')
    }));
    assert.equal(state.opacity, '1');
    assert.equal(state.animation, 'none');
    assert.ok(state.href);
    assert.deepEqual(errors, []);
    await context.close();
  }

  console.log('PASS: nonblocking loading, initial-only grid/rail entrances, dynamic cards, focus, layout and reduced-motion fallbacks (fixtures only).');
} finally {
  if (browser) await browser.close();
  if (server) await new Promise(resolve => server.close(resolve));
}
