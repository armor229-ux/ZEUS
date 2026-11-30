// Movie detail and Collections regressions. All catalog, artwork and player
// responses are fixtures; this suite does not prove live streaming works.
// LD_LIBRARY_PATH=/path/to/libs ZEUS_PLAYWRIGHT_MODULE=/path/to/playwright-core/index.mjs \
// ZEUS_CHROMIUM_PATH=/path/to/chromium node tests/website-movie-collections-browser.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const { chromium } = await import(process.env.ZEUS_PLAYWRIGHT_MODULE || 'playwright-core');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const image = `<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="900"><defs><linearGradient id="g"><stop stop-color="#d7c4d1"/><stop offset=".55" stop-color="#aa728c"/><stop offset="1" stop-color="#606c88"/></linearGradient></defs><rect width="1600" height="900" fill="url(#g)"/><circle cx="1120" cy="350" r="280" fill="#e8be98" opacity=".65"/><path d="M0 850 450 360 740 700 1000 400 1600 900Z" fill="#202230" opacity=".5"/></svg>`;
const card = (id, title, date = '2020-01-01') => ({ id, title, release_date: date,
  poster_path: `/poster-${id}.jpg`, backdrop_path: `/backdrop-${id}.jpg`, vote_average: 7.3, genre_ids: [28] });
const selected = { ...card(101, 'The Fixture Film', '2023-10-05'), overview: 'A long fixture overview, supplied by the catalog.',
  original_title: 'The Original Fixture', tagline: 'Every story has a beginning.', runtime: 135, vote_average: 7.7, vote_count: 474,
  status: 'Released', original_language: 'en', budget: 100000, revenue: 300000,
  production_companies: [{ name: 'Fixture Pictures' }], genres: [{ id: 28, name: 'Action' }, { id: 12, name: 'Adventure' }],
  credits: { cast: [{ id: 1, name: 'Actor One', character: 'Hero', profile_path: '/actor.jpg' },
    { id: 2, name: 'Actor Two', character: 'Guide', profile_path: null }],
    crew: [{ job: 'Director', name: 'Director One' }] },
  belongs_to_collection: { id: 900, name: 'Fixture Collection' },
  recommendations: { results: [card(101, 'The Fixture Film'), card(201, 'Recommended One'), card(201, 'Duplicate'),
    { ...card(202, 'Not a Movie'), media_type: 'tv' }, { ...card(203, 'Adult title'), adult: true }, card(204, 'Recommended Two')] } };
const collections = {
  avengers: [{ id: 86311, name: 'Avengers Collection', backdrop_path: '/c-avengers.jpg' },
    { id: 531241, name: 'Spider-Man Collection', backdrop_path: '/c-spider.jpg' }],
  star: [{ id: 10, name: 'Star Wars Collection', backdrop_path: '/c-star.jpg' },
    { id: 115575, name: 'Star Trek Collection', backdrop_path: '/c-trek.jpg' }],
  harry: [{ id: 1241, name: 'Harry Potter Collection', backdrop_path: '/c-harry.jpg' }],
  batman: [{ id: 263, name: 'Dark Knight Collection', backdrop_path: '/c-knight.jpg' },
    { id: 120794, name: 'Batman Collection', backdrop_path: '/c-batman.jpg' },
    { id: 948485, name: 'The Batman Collection', backdrop_path: '/c-the-batman.jpg' },
    { id: 10, name: 'Duplicate', backdrop_path: '/duplicate.jpg' },
    { id: 999999, name: 'Not curated', backdrop_path: '/other.jpg' }]
};
let server, browser;

try {
  server = http.createServer((request, response) => {
    let pathname = decodeURIComponent(new URL(request.url, 'http://local').pathname);
    if (pathname === '/') pathname = '/index.html';
    const routes = { '/movie': '/movie.html', '/watch': '/watch.html', '/discover': '/browse.html', '/tv': '/tv.html' };
    pathname = routes[pathname] || pathname;
    const file = path.resolve(root, '.' + pathname);
    if (!file.startsWith(root + path.sep) || pathname.startsWith('/media/')) return response.writeHead(404).end();
    fs.readFile(file, (error, data) => {
      if (error) return response.writeHead(404).end();
      const type = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8',
        '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml' }[path.extname(file)] || 'application/octet-stream';
      response.writeHead(200, { 'content-type': type, 'cache-control': 'no-store' }).end(data);
    });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch({ executablePath: process.env.ZEUS_CHROMIUM_PATH || undefined,
    headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });

  async function setup({ width = 1280, motion = 'no-preference', dismissed = true, javascript = true,
    slowSearch = '', failSearchOnce = '', slowCollection = 0, failCollectionOnce = 0, failMovieOnce = 0 } = {}) {
    const context = await browser.newContext({ viewport: { width, height: 800 }, reducedMotion: motion,
      javaScriptEnabled: javascript, serviceWorkers: 'block' });
    const requests = [], errors = [], hits = new Map();
    let releaseSearch, releaseCollection;
    const searchGate = new Promise(resolve => { releaseSearch = resolve; });
    const collectionGate = new Promise(resolve => { releaseCollection = resolve; });
    await context.addInitScript(({ dismissed }) => {
      localStorage.setItem('zeus_intro_seen_v1', '1');
      if (dismissed) localStorage.setItem('streamverse_disclaimer_dismissed', '1');
    }, { dismissed });
    await context.route('**/*', async route => {
      const url = route.request().url();
      if (url.startsWith(base + '/')) return route.continue();
      if (url.startsWith('https://api.themoviedb.org/')) {
        const parsed = new URL(url), pathname = parsed.pathname;
        requests.push(parsed);
        const key = pathname + '?' + parsed.searchParams.get('query');
        hits.set(key, (hits.get(key) || 0) + 1);
        const ok = payload => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(payload) });
        const unavailable = () => route.fulfill({ status: 503, contentType: 'application/json', body: '{"status_message":"Fixture unavailable"}' });
        if (pathname.endsWith('/search/collection')) {
          const query = parsed.searchParams.get('query');
          if (query === slowSearch) await searchGate;
          if (query === failSearchOnce && hits.get(key) === 1) return unavailable();
          return ok({ results: collections[query] || [] });
        }
        const collectionMatch = pathname.match(/\/collection\/(\d+)$/);
        if (collectionMatch) {
          const id = Number(collectionMatch[1]);
          if (id === slowCollection) await collectionGate;
          if (id === failCollectionOnce && hits.get(key) === 1) return unavailable();
          if (id === 902) return unavailable();
          if (id === 900) return ok({ id, name: 'Fixture Collection', parts: [
            card(101, 'The Fixture Film', '2023-10-05'), card(103, 'Fixture Part Three', '2025-01-01'),
            { ...card(102, 'Fixture Part Two', '2021-01-01'), poster_path: null, backdrop_path: null },
            card(103, 'Duplicate Part', '2025-01-01'), { ...card(109, 'Adult title'), adult: true }
          ] });
          if (id === 901) return ok({ id, parts: [card(104, 'Only the Current Film')] });
          return ok({ id, parts: [card(id * 10 + 2, `Collection ${id} later`, '2022-01-01'),
            card(id * 10 + 1, `Collection ${id} first`, '2020-01-01'),
            card(id * 10 + 1, 'Duplicate', '2020-01-01')] });
        }
        const movieMatch = pathname.match(/\/movie\/(\d+)$/);
        if (movieMatch) {
          const id = Number(movieMatch[1]);
          if (id === failMovieOnce && hits.get(key) === 1) return unavailable();
          if (id === 101) return ok(selected);
          if (id === 104) return ok({ ...selected, id, title: 'Only the Current Film', belongs_to_collection: { id: 901, name: 'Solo Collection' },
            recommendations: { results: [...selected.recommendations.results, card(id, 'Current Film')] } });
          if (id === 105) return ok({ ...selected, id, title: 'Collection Fails', belongs_to_collection: { id: 902, name: 'Broken Collection' },
            recommendations: { results: [...selected.recommendations.results, card(id, 'Current Film')] } });
          if (id === 108) return ok({ id, title: 'Sparse Film', backdrop_path: null, poster_path: null, credits: { cast: [] }, recommendations: { results: [] } });
          if (id === 109) return ok({ id, title: '', original_title: 'Original-only Fixture', credits: { cast: [] }, recommendations: { results: [] } });
          if (id === 107) return ok({ ...selected, id, title: '<img src=x onerror=alert(1)>', belongs_to_collection: null,
            tagline: '<script>bad()</script>', overview: '<strong>Plain text</strong>', production_companies: [{ name: '<em>Studio</em>' }] });
          return ok({ ...selected, id, title: 'Standalone Fixture', belongs_to_collection: null,
            recommendations: { results: [...selected.recommendations.results, card(id, 'Current Film')] } });
        }
        if (/\/videos$/.test(pathname) || /\/genre\/.*\/list$/.test(pathname)) return ok({ results: [], genres: [] });
        return ok({ page: 1, total_pages: 1, results: Array.from({ length: 10 }, (_, index) => card(400 + index, `Catalog ${index}`)) });
      }
      if (url.startsWith('https://image.tmdb.org/')) return route.fulfill({ status: 200, contentType: 'image/svg+xml', body: image });
      if (url.startsWith('https://vidora.ac/')) return route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><title>Fixture player</title>' });
      return route.abort();
    });
    const page = await context.newPage();
    page.on('pageerror', error => errors.push(error.message));
    return { context, page, requests, errors, releaseSearch, releaseCollection };
  }

  async function waitForCollections(page) {
    await page.waitForFunction(() => {
      const section = document.querySelector('#section-collections'), nav = document.querySelector('.zeus-navpill');
      if (!section || !nav || location.hash !== '#section-collections' || document.querySelector('.zeus-measure-rails')) return false;
      const heading = document.querySelector('#collections-title').getBoundingClientRect(), bar = nav.getBoundingClientRect();
      return heading.top >= bar.bottom + 5 && heading.bottom < innerHeight;
    }, null, { timeout: 10000 });
  }

  // A movie's collection wins, even when one part has no art; its own
  // recommendations and the selected title never get mixed into that list.
  {
    const { context, page, requests, errors } = await setup();
    await page.goto(base + '/movie?id=101');
    await page.waitForFunction(() => document.querySelectorAll('#similar-grid .movie-card').length === 2);
    assert.equal(await page.locator('h1.detail-title').textContent(), 'The Fixture Film');
    assert.equal(await page.locator('#detail-backdrop').getAttribute('src'), 'https://image.tmdb.org/t/p/w1280/backdrop-101.jpg');
    assert.equal(await page.locator('.movie-original-title').textContent(), 'Original title: The Original Fixture');
    assert.match(await page.locator('.movie-genres').innerText(), /Action.*Adventure/);
    assert.match(await page.locator('.movie-director').innerText(), /Director One/);
    assert.match(await page.locator('.movie-facts').innerText(), /Fixture Pictures/);
    assert.equal(await page.locator('#cast-row .cast-card').count(), 2);
    assert.deepEqual(await page.locator('#cast-row .cast-name').allTextContents(), ['Actor One', 'Actor Two']);
    assert.deepEqual(await page.locator('#cast-row .cast-character').allTextContents(), ['Hero', 'Guide']);
    assert.equal(await page.getByRole('heading', { name: 'More Like This', exact: true }).count(), 1);
    assert.deepEqual(await page.locator('#similar-grid .card-caption-title').allTextContents(), ['Fixture Part Two', 'Fixture Part Three']);
    assert.equal(await page.locator('#related-source').textContent(), 'From Fixture Collection');
    assert.match(await page.locator('#similar-grid .poster-img').first().getAttribute('src'), /^data:image\/svg\+xml/);
    assert.equal(await page.locator('.movie-play').getAttribute('href'), 'watch.html?id=101&type=movie');
    const detailRequest = requests.find(url => url.pathname.endsWith('/movie/101'));
    assert.equal(detailRequest.searchParams.get('append_to_response'), 'credits,recommendations');
    assert.equal(requests.filter(url => /\/collection\//.test(url.pathname)).length, 1);
    assert.equal(requests.some(url => /\/trending\/|\/discover\//.test(url.pathname)), false, 'no trending or genre filler');

    const watchlist = page.locator('.detail-actions .watchlist-detail-btn');
    await watchlist.click();
    assert.equal(await watchlist.getAttribute('aria-pressed'), 'true');
    assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('streamverse_watchlist')).map(x => [String(x.id), x.media_type])), [['101', 'movie']]);
    await watchlist.click();
    assert.equal(await watchlist.getAttribute('aria-pressed'), 'false');
    assert.deepEqual(errors, []);
    if (process.env.ZEUS_DETAIL_SHOTS) await page.screenshot({ path: '/tmp/zeus-detail-desktop-new.png', fullPage: true });
    await Promise.all([page.waitForURL('**/watch.html?id=101&type=movie'), page.locator('.movie-play').click()]);
    await page.waitForFunction(() => Array.from(document.querySelectorAll('iframe')).some(frame => frame.src === 'https://vidora.ac/movie/101'));
    assert.deepEqual(errors, []);
    await context.close();
  }

  // No collection, an empty collection, and a failed collection all fall
  // back only to recommendations for this title, with duplicates removed.
  for (const id of [102, 104, 105]) {
    const { context, page, requests, errors } = await setup();
    await page.goto(base + `/movie?id=${id}`);
    await page.waitForFunction(() => document.querySelectorAll('#similar-grid .movie-card').length >= 2);
    const titles = await page.locator('#similar-grid .card-caption-title').allTextContents();
    assert.deepEqual(titles, ['The Fixture Film', 'Recommended One', 'Recommended Two']);
    assert.equal(await page.locator('#related-source').textContent(), 'Recommended for this movie');
    assert.equal(await page.getByRole('heading', { name: 'More Like This', exact: true }).count(), 1);
    assert.equal(requests.some(url => /\/trending\/|\/discover\//.test(url.pathname)), false);
    assert.deepEqual(errors, []);
    await context.close();
  }

  // Sparse metadata stays sparse, artwork can be absent, text is escaped,
  // and a failed detail request exposes the existing retry path.
  {
    const { context, page, errors } = await setup({ failMovieOnce: 106 });
    await page.goto(base + '/movie?id=108');
    await page.waitForSelector('.detail-title');
    assert.equal(await page.locator('#detail-backdrop').isHidden(), true);
    assert.equal(await page.locator('.movie-facts, .movie-score, .movie-director').count(), 0);
    assert.equal(await page.locator('#related-source').textContent(), 'No related movies are available right now.');
    await page.goto(base + '/movie?id=109');
    await page.waitForSelector('.detail-title');
    assert.equal(await page.locator('.detail-title').textContent(), 'Original-only Fixture');
    assert.equal(await page.locator('.movie-original-title').count(), 0);
    await page.goto(base + '/movie?id=107');
    await page.waitForSelector('.detail-title');
    assert.equal(await page.locator('.detail-title').textContent(), '<img src=x onerror=alert(1)>');
    assert.equal(await page.locator('.detail-title img, .movie-tagline script, .detail-overview strong, .movie-facts em').count(), 0);
    await page.goto(base + '/movie?id=106');
    await page.waitForSelector('.state-message .btn-retry');
    await page.locator('.state-message .btn-retry').click();
    await page.waitForSelector('.detail-title');
    assert.equal(await page.locator('.detail-title').textContent(), 'Standalone Fixture');
    await page.goto(base + '/movie?id=bad');
    assert.match(await page.locator('.state-message').innerText(), /invalid movie ID/i);
    assert.deepEqual(errors, []);
    await context.close();
  }

  // Detail and navbar fit at narrow and wide sizes, including a wrapping
  // disclaimer. Controls are not covered, and focus has a visible outline.
  for (const width of [280, 320, 375, 480, 768, 900, 901, 1100, 1151, 1201, 1280, 1600]) {
    const { context, page, errors } = await setup({ width, dismissed: width > 400, motion: 'reduce' });
    await page.goto(base + '/movie?id=101');
    await page.waitForSelector('.movie-play');
    await page.waitForFunction(() => {
      const nav = document.querySelector('.zeus-navpill').getBoundingClientRect();
      const title = document.querySelector('.detail-title').getBoundingClientRect();
      return title.top >= nav.bottom + 5;
    }, null, { timeout: 5000 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `${width}: detail fits`);
    const nav = await page.locator('.zeus-navpill').evaluate(node => {
      const box = node.getBoundingClientRect();
      return { clipped: node.scrollWidth > node.clientWidth + 1, items: [...node.querySelectorAll('a')].map(link => {
        const item = link.getBoundingClientRect(), hit = document.elementFromPoint(item.left + item.width / 2, item.top + item.height / 2);
        return { name: link.textContent.trim(), within: item.left >= box.left - 1 && item.right <= box.right + 1,
          hit: hit === link || link.contains(hit) };
      }) };
    });
    assert.equal(nav.clipped, false, `${width}: ${JSON.stringify(nav)}`);
    assert.ok(nav.items.every(item => item.within && item.hit), `${width}: ${JSON.stringify(nav)}`);
    await page.locator('.movie-play').focus();
    assert.notEqual(await page.locator('.movie-play').evaluate(el => getComputedStyle(el).outlineStyle), 'none');
    if (width === 1280) {
      // Composite each translucent nav gradient stop over the worst-case
      // white artwork; even the purple search label must meet AA contrast.
      const ratios = await page.evaluate(() => {
        const pill = getComputedStyle(document.querySelector('.zeus-navpill'));
        const search = getComputedStyle(document.querySelector('.zeus-nav-search')).color.match(/[\d.]+/g).slice(0, 3).map(Number);
        const luminance = rgb => rgb.map(x => x / 255).map(x => x <= .04045 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4)
          .reduce((sum, value, index) => sum + value * [.2126, .7152, .0722][index], 0);
        const stops = [...pill.backgroundImage.matchAll(/rgba\((\d+),\s*(\d+),\s*(\d+),\s*([\d.]+)\)/g)];
        return stops.map(match => {
          const alpha = Number(match[4]);
          const background = [1, 2, 3].map(index => Number(match[index]) * alpha + 255 * (1 - alpha));
          return (luminance(search) + .05) / (luminance(background) + .05);
        });
      });
      assert.ok(ratios.length >= 2 && ratios.every(ratio => ratio >= 4.5), `nav contrast: ${ratios}`);
    }
    if (width === 320 && process.env.ZEUS_DETAIL_SHOTS) await page.screenshot({ path: '/tmp/zeus-detail-mobile-new.png', fullPage: true });
    assert.deepEqual(errors, []);
    await context.close();
  }

  // Search responses are bounded, progressive and deduplicated. Late sources
  // do not replace a focused card. Collection movies load only on selection.
  {
    const { context, page, requests, errors, releaseSearch } = await setup({ slowSearch: 'harry' });
    await page.goto(base + '/');
    await page.waitForFunction(() => document.querySelectorAll('#collections-row .collection-card').length === 7);
    assert.equal(await page.locator('#collections-row').getAttribute('aria-busy'), 'true');
    assert.equal(requests.filter(url => /\/collection\/\d+$/.test(url.pathname)).length, 0);
    assert.deepEqual(requests.filter(url => url.pathname.endsWith('/search/collection')).map(url => url.searchParams.get('query')).sort(),
      ['avengers', 'batman', 'harry', 'star']);
    const first = page.locator('#collections-row .collection-card').first();
    await first.focus();
    const focusedNode = await first.elementHandle();
    releaseSearch();
    await page.waitForFunction(() => document.querySelectorAll('#collections-row .collection-card').length === 8 &&
      document.querySelector('#collections-row').getAttribute('aria-busy') === 'false');
    assert.equal(await focusedNode.evaluate(node => node.isConnected && document.activeElement === node), true);
    assert.deepEqual(await page.locator('#collections-row .collection-card').evaluateAll(nodes => nodes.map(node => Number(node.dataset.collectionId))),
      [86311, 10, 1241, 531241, 263, 115575, 120794, 948485]);
    await first.click();
    await page.waitForFunction(() => document.querySelectorAll('#collection-movies .movie-card').length === 2);
    assert.equal(await first.getAttribute('aria-expanded'), 'true');
    assert.equal(await page.locator('#collection-panel-title').textContent(), 'Avengers Collection');
    assert.deepEqual(await page.locator('#collection-movies .card-caption-title').allTextContents(),
      ['Collection 86311 first', 'Collection 86311 later']);
    assert.equal(requests.filter(url => /\/collection\/\d+$/.test(url.pathname)).length, 1);
    assert.match(await page.locator('#collection-movies .card-link').first().getAttribute('href'), /^movie\.html\?id=/);
    await page.locator('#collection-close').click();
    assert.equal(await page.locator('#collection-panel').isHidden(), true);
    assert.equal(await first.getAttribute('aria-expanded'), 'false');
    assert.equal(await first.evaluate(el => document.activeElement === el), true);
    await first.click();
    await page.waitForSelector('#collection-movies .movie-card');
    assert.equal(requests.filter(url => /\/collection\/\d+$/.test(url.pathname)).length, 1, 'repeat selection uses the shared cache');
    assert.deepEqual(errors, []);
    await context.close();
  }

  // Partial failure retries without removing an already opened card. Opening a
  // different collection while the first is in flight cannot show stale films.
  {
    const { context, page, errors, releaseCollection } = await setup({ failSearchOnce: 'harry', slowCollection: 86311, failCollectionOnce: 10 });
    await page.goto(base + '/');
    await page.waitForFunction(() => document.querySelector('#collections-row').getAttribute('aria-busy') === 'false');
    assert.equal(await page.locator('#collections-row .collection-card').count(), 7);
    const first = page.locator('[data-collection-id="86311"]');
    await first.click();
    await page.locator('#collections-notice .collection-retry').click();
    await page.waitForFunction(() => document.querySelectorAll('#collections-row .collection-card').length === 8);
    assert.equal(await first.getAttribute('aria-expanded'), 'true');
    await page.locator('[data-collection-id="10"]').click();
    await page.waitForSelector('#collection-panel-status .collection-retry');
    assert.match(await page.locator('#collection-panel-status').innerText(), /could not be loaded/i);
    await page.locator('#collection-panel-status .collection-retry').click();
    await page.waitForFunction(() => document.querySelectorAll('#collection-movies .movie-card').length === 2);
    releaseCollection();
    await page.waitForTimeout(250);
    assert.equal(await page.locator('#collection-panel-title').textContent(), 'Star Wars Collection');
    assert.deepEqual(await page.locator('#collection-movies .card-caption-title').allTextContents(), ['Collection 10 first', 'Collection 10 later']);
    assert.equal(await first.getAttribute('aria-expanded'), 'false');
    assert.deepEqual(errors, []);
    await context.close();
  }

  // A native link from the movie arrives below the fixed header; history and
  // in-page keyboard navigation update the current item on both breakpoints.
  for (const width of [320, 1280]) {
    const { context, page, errors } = await setup({ width, dismissed: width === 1280 });
    await page.goto(base + '/movie?id=101');
    await page.waitForSelector('.movie-play');
    await Promise.all([page.waitForURL('**/#section-collections'), page.locator('.zeus-navpill a[href="/#section-collections"]').click()]);
    await waitForCollections(page);
    assert.equal(await page.locator('.zeus-navpill a[href="#section-collections"]').getAttribute('aria-current'), 'location');
    await page.waitForFunction(() => document.querySelectorAll('#collections-row .collection-card').length === 8);
    const later = page.locator('#collections-row .collection-card').last();
    await later.focus();
    const visible = await later.evaluate(card => {
      const box = card.getBoundingClientRect(), rail = card.parentElement.getBoundingClientRect();
      return { within: box.left >= rail.left && box.right <= rail.right, outline: getComputedStyle(card).outlineStyle };
    });
    assert.equal(visible.within, true, `focused collection is visible: ${JSON.stringify(visible)}`);
    assert.notEqual(visible.outline, 'none');
    await later.click();
    await page.waitForFunction(() => document.querySelectorAll('#collection-movies .movie-card').length === 2);
    const filmLink = page.locator('#collection-movies .card-link').last();
    await filmLink.focus();
    const filmFocus = await filmLink.evaluate(link => {
      const box = link.getBoundingClientRect(), rail = link.closest('.movies-row').getBoundingClientRect();
      return { within: box.left >= rail.left && box.right <= rail.right, outline: getComputedStyle(link).outlineStyle };
    });
    assert.ok(filmFocus.within && filmFocus.outline !== 'none', `focused collection movie: ${JSON.stringify(filmFocus)}`);
    await page.goBack();
    await page.waitForURL('**/movie?id=101');
    await page.goForward();
    await page.waitForURL('**/#section-collections');
    await page.waitForFunction(() => document.querySelector('.zeus-navpill a[href="#section-collections"]').getAttribute('aria-current') === 'location');
    assert.deepEqual(errors, []);
    await context.close();
  }

  // The section is still reachable without JavaScript and clearly says why
  // dynamic collection results are unavailable.
  {
    const { context, page } = await setup({ width: 320, javascript: false });
    await page.goto(base + '/');
    await page.locator('.zeus-navpill a[href="#section-collections"]').click();
    await page.waitForTimeout(2000);
    const state = await page.evaluate(() => ({ hash: location.hash,
      heading: document.querySelector('#collections-title').getBoundingClientRect().top,
      nav: document.querySelector('.zeus-navpill').getBoundingClientRect().bottom }));
    assert.ok(state.hash === '#section-collections' && state.heading >= state.nav + 5 && state.heading < 800, JSON.stringify(state));
    assert.equal(await page.locator('.collections-noscript').isVisible(), true);
    await context.close();
  }
  console.log('PASS: movie details, collection/recommendation accuracy, responsive navigation, accessibility, errors and mocked Vidora route.');
} finally {
  if (browser) await browser.close();
  if (server) await new Promise(resolve => server.close(resolve));
}
