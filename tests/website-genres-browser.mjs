// Genre-card, sticky-header and fragment-navigation regressions.
// All catalogue, artwork and player traffic is intercepted: this is not a
// live streaming or Watch Party synchronization test.
// LD_LIBRARY_PATH=/path/to/libs ZEUS_PLAYWRIGHT_MODULE=/path/to/playwright-core/index.mjs \
// ZEUS_CHROMIUM_PATH=/path/to/chromium node tests/website-genres-browser.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const { chromium } = await import(process.env.ZEUS_PLAYWRIGHT_MODULE || 'playwright-core');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const ids = [28, 12, 16, 35, 80, 99, 18, 10751, 14, 36, 27, 10402, 9648, 10749, 878, 53, 10752, 37];
const sourceIds = [35, 28, 18, 27, 10749, 12, 878, 53];
const image = '<svg xmlns="http://www.w3.org/2000/svg" width="700" height="500"><rect width="700" height="500" fill="#302d42"/><circle cx="350" cy="220" r="150" fill="#a47791"/></svg>';
const film = (genre, index) => ({
  id: genre * 100 + index + 1, title: `Film ${genre}-${index + 1}`, media_type: 'movie',
  poster_path: `/poster-${genre}-${index}.jpg`, backdrop_path: `/backdrop-${genre}-${index}.jpg`,
  release_date: '2023-01-01', vote_average: 7.2, overview: 'A fixture film.',
  genre_ids: genre === 35 ? [35] : [genre, 35]
});
let server, browser;

try {
  server = http.createServer((request, response) => {
    let pathname = decodeURIComponent(new URL(request.url, 'http://local').pathname);
    if (pathname === '/') pathname = '/index.html';
    const routes = { '/anime': '/anime.html', '/genre': '/genre.html', '/discover': '/browse.html',
      '/search': '/search.html', '/settings': '/settings.html', '/watchlist': '/watchlist.html',
      '/login': '/login.html', '/privacy': '/privacy.html', '/watch': '/watch.html' };
    pathname = routes[pathname] || pathname;
    const file = path.resolve(root, '.' + pathname);
    if (!file.startsWith(root + path.sep) || pathname.startsWith('/media/')) { response.writeHead(404).end(); return; }
    fs.readFile(file, (error, data) => {
      if (error) { response.writeHead(404).end(); return; }
      const type = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8',
        '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml' }[path.extname(file)] || 'application/octet-stream';
      response.writeHead(200, { 'content-type': type, 'cache-control': 'no-store' }).end(data);
    });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch({ executablePath: process.env.ZEUS_CHROMIUM_PATH || undefined,
    headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });

  async function setup({ width = 1280, motion = 'no-preference', appReduced = false, dismissed = false,
    delayed = false, failGenres = false, failCardScript = false, javascript = true } = {}) {
    const context = await browser.newContext({ viewport: { width, height: 800 }, reducedMotion: motion,
      javaScriptEnabled: javascript, serviceWorkers: 'block' });
    const requests = [], errors = [];
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    await context.addInitScript(({ appReduced, dismissed }) => {
      try {
        if (appReduced) localStorage.setItem('zeus_settings', JSON.stringify({ reduceMotion: true }));
        if (dismissed) localStorage.setItem('streamverse_disclaimer_dismissed', '1');
      } catch (error) { /* storage is optional */ }
    }, { appReduced, dismissed });
    await context.route('**/*', async route => {
      const url = route.request().url();
      if (url.startsWith(base + '/')) {
        if (failCardScript && new URL(url).pathname === '/genre-cards.js') return route.fulfill({ status: 503, body: '' });
        return route.continue();
      }
      if (url.startsWith('https://api.themoviedb.org/')) {
        const parsed = new URL(url); requests.push(parsed);
        if (delayed) await gate;
        const isGenre = parsed.pathname.endsWith('/discover/movie') && parsed.searchParams.has('with_genres');
        if (isGenre && failGenres) return route.fulfill({ status: 503, contentType: 'application/json', body: '{}' });
        const id = Number(parsed.searchParams.get('with_genres')) || 28;
        let payload = { page: 1, total_pages: 1, results: Array.from({ length: 10 }, (_, index) => film(id, index)) };
        if (/\/videos$/.test(parsed.pathname) || /\/genre\/.*\/list$/.test(parsed.pathname)) payload = { results: [], genres: [] };
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(payload) });
      }
      if (url.startsWith('https://image.tmdb.org/')) return route.fulfill({ status: 200, contentType: 'image/svg+xml', body: image });
      return route.abort();
    });
    const page = await context.newPage();
    page.on('pageerror', error => errors.push(error.message));
    return { context, page, requests, errors, release };
  }

  async function atGenres(page) {
    await page.waitForFunction(() => {
      const section = document.querySelector('#section-genres');
      const nav = document.querySelector('.zeus-navpill');
      if (!section || !nav || location.hash !== '#section-genres' || document.querySelector('.zeus-measure-rails')) return false;
      const title = document.querySelector('#genres-title').getBoundingClientRect();
      const bar = nav.getBoundingClientRect();
      return title.top >= bar.bottom + 5 && title.bottom < innerHeight;
    }, null, { timeout: 9000 });
  }

  // Every navigation item fits and remains clickable at phone, tablet and
  // desktop breakpoints; the fragment scroll finishes below the fixed header.
  for (const width of [280, 320, 375, 640, 768, 900, 901, 1280]) {
    const { context, page, requests, errors } = await setup({ width });
    await page.goto(base + '/', { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#more-films-row .movie-card');
    assert.equal(await page.locator('.zeus-navpill a').count(), 7);
    assert.equal(await page.locator('.zeus-navpill a[href="#section-genres"]').count(), 1);
    assert.equal(await page.locator('.zeus-navpill select, #genre-jump, .genre-subsection, [id^="genre-on-page-"]').count(), 0);
    assert.equal(await page.locator('#genre-row .genre-card').count(), ids.length);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, width + ': document fits');
    const nav = await page.locator('.zeus-navpill').evaluate(node => {
      const box = node.getBoundingClientRect();
      return { clipped: node.scrollWidth > node.clientWidth + 1,
        items: Array.from(node.querySelectorAll('a'), link => {
          const item = link.getBoundingClientRect(), hit = document.elementFromPoint(item.left + item.width / 2, item.top + item.height / 2);
          return { name: link.getAttribute('aria-label') || link.textContent.trim(),
            within: item.left >= box.left - 1 && item.right <= box.right + 1,
            hit: hit === link || link.contains(hit) };
        }) };
    });
    assert.equal(nav.clipped, false, width + ': nav has no clipped items');
    assert.ok(nav.items.every(item => item.within && item.hit), `${width}: ${JSON.stringify(nav)}`);
    assert.equal(await page.locator('.zeus-navpill').getByRole('link', { name: 'Search', exact: true }).count(), 1);
    const actual = await page.locator('#genre-row .genre-card').evaluateAll(cards => cards.map(card => Number(card.dataset.genreId)));
    assert.deepEqual(actual.slice().sort((a, b) => a - b), ids.slice().sort((a, b) => a - b));
    const palettes = await page.locator('#genre-row .genre-card').evaluateAll(cards => cards.map(card => getComputedStyle(card).getPropertyValue('--g1').trim()));
    assert.ok(new Set(palettes).size >= 8, 'separate genre cards retain distinct colors');
    await page.evaluate(() => {
      window.__genreScrollSamples = [];
      window.addEventListener('scroll', () => window.__genreScrollSamples.push(scrollY), { passive: true });
      document.addEventListener('click', event => {
        if (event.target.closest('.zeus-navpill a[href="#section-genres"]')) window.__genreClickPrevented = event.defaultPrevented;
      });
    });
    await page.locator('.zeus-navpill a[href="#section-genres"]').click();
    await atGenres(page);
    assert.equal(await page.evaluate(() => window.__genreClickPrevented), false, 'the fragment link retains its native default action');
    const genreLocation = await page.locator('.zeus-navpill a[href="#section-genres"]').evaluate(link => ({
      current: link.getAttribute('aria-current'), active: link.classList.contains('active'), hash: location.hash,
      activeLinks: Array.from(document.querySelectorAll('.zeus-navpill a.active'), item => item.getAttribute('href')),
      scrollY, height: document.documentElement.scrollHeight,
      genresTop: document.querySelector('#section-genres').getBoundingClientRect().top,
      genresMargin: getComputedStyle(document.querySelector('#section-genres')).scrollMarginTop,
      collectionsTop: document.querySelector('#section-collections').getBoundingClientRect().top,
      navBottom: document.querySelector('.zeus-navpill').getBoundingClientRect().bottom,
      titleTop: document.querySelector('#genres-title').getBoundingClientRect().top
    }));
    assert.equal(genreLocation.current, 'location', width + ': ' + JSON.stringify(genreLocation));
    assert.equal(await page.evaluate(() => document.activeElement.id), 'section-genres');
    if (width === 1280) {
      assert.ok(new Set(await page.evaluate(() => window.__genreScrollSamples)).size > 3, 'normal motion scrolls through intermediate positions');
      await page.evaluate(() => {
        const section = document.querySelector('#section-collections');
        const margin = parseFloat(getComputedStyle(section).scrollMarginTop) || 0;
        window.scrollTo({ top: window.scrollY + section.getBoundingClientRect().top - margin - 2, behavior: 'instant' });
      });
      await page.waitForFunction(() => document.querySelector('.zeus-navpill a[href="#section-collections"]').classList.contains('active'));
      assert.equal(await page.evaluate(() => location.hash), '#section-genres', 'manual scrolling updates the active section without rewriting the fragment');
      await page.evaluate(() => {
        const section = document.querySelector('#section-genres');
        const margin = parseFloat(getComputedStyle(section).scrollMarginTop) || 0;
        window.scrollTo({ top: window.scrollY + section.getBoundingClientRect().top - margin - 2, behavior: 'instant' });
      });
      await page.waitForFunction(() => document.querySelector('.zeus-navpill a[href="#section-genres"]').classList.contains('active'));
      const art = await page.locator('#genre-row .genre-card').evaluateAll(cards => Object.fromEntries(cards.map(card =>
        [card.dataset.genreId, card.style.getPropertyValue('--genre-art')])));
      assert.match(art['35'], /https:\/\/image\.tmdb\.org\/t\/p\/w780\/backdrop-/);
      assert.match(art['28'], /https:\/\/image\.tmdb\.org\/t\/p\/w780\/backdrop-/);
      assert.equal(art['16'], '', 'categories without art retain their colorful fallback');
      assert.deepEqual(requests.filter(url => url.pathname.endsWith('/discover/movie') && url.searchParams.has('with_genres'))
        .map(url => Number(url.searchParams.get('with_genres'))).sort((a, b) => a - b), sourceIds.slice().sort((a, b) => a - b));
      const next = page.locator('button.next[data-target="#genre-row"]');
      await next.focus();
      await page.keyboard.press('Enter');
      await page.waitForFunction(() => document.querySelector('#genre-row').scrollLeft > 100);
    }
    assert.deepEqual(errors, []);
    await context.close();
  }

  // The standalone grid must fit without cutting tiles off on phones. Other
  // shared pages' headings and player must clear the new second nav row too.
  for (const width of [280, 320, 375, 560, 640, 768, 900]) {
    const { context, page, errors } = await setup({ width, motion: 'reduce' });
    for (const route of ['/genre', '/discover', '/search', '/watchlist', '/settings', '/login', '/privacy', '/watch?id=1']) {
      await page.goto(base + route, { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => {
        const nav = document.querySelector('.zeus-navpill').getBoundingClientRect();
        const content = document.querySelector('#player-shell, main h1').getBoundingClientRect();
        return parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--zeus-safe-top')) > 0 && content.top >= nav.bottom + 8;
      }, null, { timeout: 3000 });
      const geometry = await page.evaluate(() => {
        const nav = document.querySelector('.zeus-navpill').getBoundingClientRect();
        const content = document.querySelector('#player-shell, main h1').getBoundingClientRect();
        return { nav: nav.bottom, content: content.top };
      });
      assert.ok(geometry.content >= geometry.nav + 8, `${width} ${route}: ${JSON.stringify(geometry)}`);
      assert.equal(await page.locator('.zeus-navpill a[href="/#section-genres"]').count(), 1);
      if (route === '/genre') {
        const grid = await page.locator('#genre-cards-grid').evaluate(node => {
          const row = node.getBoundingClientRect(), card = node.querySelector('.genre-card').getBoundingClientRect();
          return { width: row.width, cardWidth: card.width, cardHeight: card.height, left: card.left, right: card.right, overflow: node.scrollWidth > node.clientWidth + 1 };
        });
        assert.equal(grid.overflow, false, `${width}: grid is not clipped`);
        assert.ok(grid.left >= 0 && grid.right <= width && grid.cardWidth <= grid.width + 1, `${width}: ${JSON.stringify(grid)}`);
        assert.ok(Math.abs(grid.cardWidth / grid.cardHeight - 16 / 9) < .05, `${width}: genre tile keeps its landscape aspect ratio`);
      }
    }
    assert.deepEqual(errors, []);
    await context.close();
  }

  // Keyboard activation lands focus at the section. Tabbing through the
  // horizontal cards reveals each one, and Enter preserves the real filter.
  {
    const { context, page, requests, errors } = await setup({ width: 375 });
    await page.goto(base + '/');
    await page.waitForSelector('#more-films-row .movie-card');
    await page.locator('.zeus-navpill a[href="#section-genres"]').focus();
    await page.keyboard.press('Enter');
    await atGenres(page);
    assert.equal(await page.evaluate(() => document.activeElement.id), 'section-genres');
    for (let i = 0; i < 3 && !(await page.evaluate(() => document.activeElement.classList.contains('genre-card'))); i++) await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(() => document.activeElement.dataset.genreId), '35');
    for (let index = 0; index < ids.length; index++) {
      const state = await page.evaluate(() => {
        const card = document.activeElement, row = document.querySelector('#genre-row');
        const box = card.getBoundingClientRect(), rail = row.getBoundingClientRect();
        return { focused: card.classList.contains('genre-card'), visible: box.left >= rail.left - 1 && box.right <= rail.right + 1,
          outline: getComputedStyle(card).outlineStyle, scroll: row.scrollLeft,
          box: [box.left, box.right], rail: [rail.left, rail.right] };
      });
      assert.ok(state.focused && state.visible && state.outline !== 'none', `card ${index}: ${JSON.stringify(state)}`);
      if (index + 1 < ids.length) await page.keyboard.press('Tab');
    }
    assert.ok(await page.locator('#genre-row').evaluate(node => node.scrollLeft) > 100, 'keyboard focus reveals later cards');
    for (let index = 0; index < 4; index++) {
      await page.keyboard.press('Shift+Tab');
      const visible = await page.evaluate(() => {
        const box = document.activeElement.getBoundingClientRect(), rail = document.querySelector('#genre-row').getBoundingClientRect();
        return document.activeElement.classList.contains('genre-card') && box.left >= rail.left - 1 && box.right <= rail.right + 1;
      });
      assert.equal(visible, true, 'reverse tabbing also reveals the focused card');
    }
    const comedy = page.getByRole('link', { name: 'Browse Comedy movies' });
    await comedy.focus();
    await Promise.all([page.waitForURL('**/discover?genre=35'), page.keyboard.press('Enter')]);
    await page.waitForSelector('#browse-grid .movie-card');
    assert.ok(requests.some(url => url.pathname.endsWith('/discover/movie') && url.searchParams.get('with_genres') === '35'));
    await page.goBack();
    await page.waitForURL('**/#section-genres');
    await page.waitForTimeout(250);
    const backState = await page.evaluate(() => ({
      hash: location.hash, current: document.querySelector('.zeus-navpill a[href="#section-genres"]').getAttribute('aria-current'),
      active: Array.from(document.querySelectorAll('.zeus-navpill a.active'), item => item.getAttribute('href')),
      scrollY, sectionTop: document.querySelector('#section-genres').getBoundingClientRect().top,
      margin: getComputedStyle(document.querySelector('#section-genres')).scrollMarginTop
    }));
    assert.equal(backState.current, 'location', JSON.stringify(backState));
    await page.goBack();
    await page.waitForFunction(() => location.hash === '');
    assert.equal(await page.locator('.zeus-navpill a[href="/"]').getAttribute('aria-current'), 'page');
    await page.goForward();
    await page.waitForFunction(() => location.hash === '#section-genres');
    await page.waitForFunction(() => document.querySelector('.zeus-navpill a[href="#section-genres"]').getAttribute('aria-current') === 'location');
    assert.deepEqual(errors, []);
    await context.close();
  }

  // From other pages, the one link returns to the home section. Slow data
  // must not hide the cards, block navigation, or leave the title under chrome.
  for (const width of [320, 1280]) {
    const { context, page, errors, release } = await setup({ width, delayed: true, dismissed: width === 1280 });
    await page.goto(base + '/discover', { waitUntil: 'domcontentloaded' });
    await Promise.all([page.waitForURL('**/#section-genres'), page.locator('.zeus-navpill a[href="/#section-genres"]').click()]);
    await atGenres(page);
    assert.equal(await page.locator('#genre-row .genre-card').count(), 18);
    const focusedCard = page.locator('#genre-row .genre-card').first();
    await focusedCard.focus();
    const focusedNode = await focusedCard.elementHandle();
    release();
    await page.waitForFunction(() => document.querySelectorAll('#more-films-row .movie-card').length === 64);
    assert.equal(await focusedNode.evaluate(node => node.isConnected && document.activeElement === node), true,
      'late artwork never replaces or blurs a focused genre card');
    await page.waitForFunction(() => {
      const title = document.querySelector('#genres-title').getBoundingClientRect();
      const nav = document.querySelector('.zeus-navpill').getBoundingClientRect();
      return title.top >= nav.bottom + 5 && title.bottom < innerHeight;
    }, null, { timeout: 5000 });
    assert.deepEqual(errors, []);
    await context.close();
  }

  // Dismissing a wrapping banner updates the measured offset before the next
  // jump, and an initially dismissed banner also needs no magic fixed height.
  {
    const { context, page, errors } = await setup({ width: 320 });
    await page.goto(base + '/');
    await page.waitForFunction(() => parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--zeus-safe-top')) > 80);
    const before = await page.locator('.zeus-navpill').evaluate(node => node.getBoundingClientRect().bottom);
    await page.locator('#disclaimer-close').click();
    await page.waitForFunction(() => parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--zeus-safe-top')) === 0);
    assert.ok(await page.locator('.zeus-navpill').evaluate(node => node.getBoundingClientRect().bottom) < before - 80);
    await page.locator('.zeus-navpill a[href="#section-genres"]').click();
    await atGenres(page);
    assert.deepEqual(errors, []);
    await context.close();
  }

  // Reject malformed image paths instead of introducing arbitrary CSS URLs.
  {
    const { context, page, errors } = await setup();
    await page.goto(base + '/');
    const art = await page.evaluate(() => {
      const container = document.createElement('div');
      renderGenreCards(container, { featuredFirst: true });
      decorateGenreCards(container, [
        { genre_ids: [28], backdrop_path: '/valid-image.jpg' },
        { genre_ids: [35], backdrop_path: '/bad.jpg\"); background: red; /*' },
        { genre_ids: [18], backdrop_path: 'https://example.invalid/image.jpg' },
        { genre_ids: [27], backdrop_path: null }
      ]);
      return Object.fromEntries(Array.from(container.children, card => [card.dataset.genreId, card.style.getPropertyValue('--genre-art')]));
    });
    assert.match(art['28'], /^url\("https:\/\/image\.tmdb\.org\/t\/p\/w780\/valid-image\.jpg"\)$/);
    assert.equal(art['35'], '');
    assert.equal(art['18'], '');
    assert.equal(art['27'], '');
    assert.deepEqual(errors, []);
    await context.close();
  }

  // System and site reduced-motion preferences avoid animated scrolling.
  for (const options of [{ motion: 'reduce' }, { appReduced: true }]) {
    const { context, page, errors } = await setup(options);
    await page.goto(base + '/');
    await page.waitForSelector('#more-films-row .movie-card');
    assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).scrollBehavior), 'auto');
    assert.equal(await page.locator('#genre-row').evaluate(node => getComputedStyle(node).scrollBehavior), 'auto');
    await page.locator('.zeus-navpill a[href="#section-genres"]').click();
    await atGenres(page);
    await page.locator('button.next[data-target="#genre-row"]').click();
    await page.waitForFunction(() => document.querySelector('#genre-row').scrollLeft > 100);
    assert.deepEqual(errors, []);
    await context.close();
  }

  // When a user interrupts the smooth jump, no later correction steals scroll.
  {
    const { context, page, errors } = await setup();
    await page.goto(base + '/');
    await page.waitForSelector('#more-films-row .movie-card');
    await page.locator('.zeus-navpill a[href="#section-genres"]').click();
    await page.waitForFunction(() => scrollY > 100);
    await page.mouse.move(600, 500);
    await page.mouse.wheel(0, -500);
    await page.waitForFunction(() => !document.querySelector('.zeus-measure-rails'));
    await page.waitForTimeout(600); // Allow the browser's wheel/scroll animation to settle.
    const interrupted = await page.evaluate(() => scrollY);
    await page.waitForTimeout(3000);
    const later = await page.evaluate(() => scrollY);
    assert.ok(Math.abs(later - interrupted) < 10, `no delayed snap after user input: ${interrupted} -> ${later}`);
    assert.deepEqual(errors, []);
    await context.close();
  }

  // The legacy route keeps all genre cards AND the mixed movie results. The
  // decorative script and artwork can fail without removing either catalogue.
  for (const options of [{}, { failCardScript: true }, { failGenres: true }]) {
    const { context, page, requests, errors } = await setup(options);
    await page.goto(base + '/', { waitUntil: 'domcontentloaded' });
    assert.equal(await page.locator('#genre-row .genre-card').count(), 18);
    if (!options.failGenres) await page.waitForFunction(() => document.querySelectorAll('#more-films-row .movie-card').length === 64);
    else await page.waitForSelector('#more-films-row .state-message');
    await page.goto(base + '/genre');
    await page.waitForSelector('#genre-page-grid .movie-card');
    assert.equal(await page.locator('#genre-cards-grid .genre-card').count(), 18);
    assert.equal(await page.locator('.genre-subsection, .zeus-navpill select').count(), 0);
    assert.ok(requests.some(url => url.pathname.endsWith('/movie/popular')));
    assert.deepEqual(errors, []);
    await context.close();
  }

  // Cards are real links in the HTML, even without scripts or network data;
  // the native same-page and cross-page fragments still clear the header.
  for (const width of [320, 1280]) {
    const { context, page } = await setup({ javascript: false, width });
    await page.goto(base + '/');
    assert.equal(await page.locator('#genre-row .genre-card').count(), 18);
    assert.equal(await page.getByRole('link', { name: 'Browse Comedy movies' }).getAttribute('href'), '/discover?genre=35');
    await page.locator('.zeus-navpill a[href="#section-genres"]').click();
    const assertNativeLanding = async () => {
      // Page-side requestAnimationFrame polling is disabled in a no-script
      // context; allow the native smooth scroll to settle before measuring.
      await page.waitForTimeout(2000);
      const state = await page.evaluate(() => ({ hash: location.hash, y: scrollY,
        heading: document.querySelector('#genres-title').getBoundingClientRect().top,
        nav: document.querySelector('.zeus-navpill').getBoundingClientRect().bottom }));
      assert.ok(state.hash === '#section-genres' && state.heading >= state.nav + 5 && state.heading < 800,
        `No-script ${width}px navigation: ${JSON.stringify(state)}`);
    };
    await assertNativeLanding();
    await page.goto(base + '/genre');
    assert.equal(await page.locator('#genre-cards-grid .genre-card').count(), 18);
    await Promise.all([page.waitForURL('**/#section-genres'), page.locator('.zeus-navpill a[href="/#section-genres"]').click()]);
    await assertNativeLanding();
    await context.close();
  }
  console.log('PASS: colorful genres, keyboard/touch layouts, sticky-header scrolling, history, failure fallbacks and reduced motion (mocked services).');
} finally {
  if (browser) await browser.close();
  if (server) await new Promise(resolve => server.close(resolve));
}
