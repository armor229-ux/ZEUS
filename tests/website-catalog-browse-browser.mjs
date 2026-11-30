// Additive catalogue/studio browser regressions. TMDB and artwork are
// fixtures; these tests do not establish live playback or provider availability.
// LD_LIBRARY_PATH=/path/to/libs ZEUS_PLAYWRIGHT_MODULE=/path/to/playwright-core/index.mjs \
// ZEUS_CHROMIUM_PATH=/path/to/chromium node tests/website-catalog-browse-browser.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const { chromium } = await import(process.env.ZEUS_PLAYWRIGHT_MODULE || 'playwright-core');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const artwork = '<svg xmlns="http://www.w3.org/2000/svg" width="500" height="300"><rect width="500" height="300" fill="#452c48"/><circle cx="330" cy="120" r="85" fill="#b87e73"/></svg>';
const film = (id, title, extra = {}) => ({ id, title, release_date: '2022-04-12', adult: false,
  poster_path: `/poster-${id}.jpg`, backdrop_path: `/backdrop-${id}.jpg`, vote_average: 7.2,
  genre_ids: [28], original_language: 'en', ...extra });
const series = (id, name, extra = {}) => ({ id, name, first_air_date: '2021-03-04', adult: false,
  poster_path: `/series-${id}.jpg`, backdrop_path: `/series-backdrop-${id}.jpg`, vote_average: 7.4,
  genre_ids: [18], original_language: 'en', ...extra });
const sharedFilm = film(101, 'The Shared Film');
const soloFilm = film(102, 'The Standalone Film');
const animeFilm = film(301, 'The Anime Film', { original_language: 'ja', genre_ids: [16] });
// Deliberately overlap the film ID to verify distinct movie/TV namespaces.
const sharedSeries = series(101, 'The Shared Series');
const animeSeries = series(301, 'The Anime Series', { original_language: 'ja', genre_ids: [16] });
const adultFilm = film(999, 'Adult fixture', { adult: true });
const adultSeries = series(999, 'Adult fixture series', { adult: true });
const alpha = { id: 700, name: 'Fixture Pictures & Company', logo_path: '/fixture-logo.png', origin_country: 'US' };
const beta = { id: 701, name: 'Fixture Productions with a Very Long Original Company Name', logo_path: null, origin_country: 'JP' };
const gamma = { id: 702, name: 'Fixture Animation Studio', logo_path: '/animation.png' };
const networks = [{ id: 213, name: 'Netflix' }, { id: 2739, name: 'Disney+' },
  { id: 888, name: 'A Different Verified Network' }];
const collection = { id: 800, name: 'The Official Fixture Collection', backdrop_path: '/fixture-collection.jpg' };
const moreCollection = { id: 801, name: 'Empty Fixture Collection', poster_path: '/empty.jpg' };
const thirdCollection = { id: 802, name: 'Another Fixture Collection' };
const collectionParts = [sharedFilm, ...Array.from({ length: 22 }, (_, index) => film(110 + index, `Official Film ${index + 2}`))];
const result = (items, page = 1, total = 1) => ({ page, total_pages: total, total_results: items.length, results: items });

function fixture(url) {
  const endpoint = url.pathname.replace(/^\/3/, '');
  const query = url.searchParams.get('query') || '';
  const page = Number(url.searchParams.get('page') || 1);
  const anime = url.searchParams.get('with_original_language') === 'ja';
  const company = url.searchParams.get('with_companies');
  const network = url.searchParams.get('with_networks');
  if (endpoint === '/search/collection') {
    if (query === 'fixture') return page === 1 ? result([collection, collection, moreCollection], 1, 2)
      : result([collection, thirdCollection], 2, 2);
    if (query === 'retry') return result([collection]);
    return result([]);
  }
  if (endpoint === '/search/company') {
    if (query === 'fixture') return page === 1 ? result([alpha, alpha, beta], 1, 2)
      : result([beta, gamma], 2, 2);
    if (query === 'retry') return result([alpha]);
    if (query === 'slow-company') return result([{ id: 777, name: 'Obsolete Company' }]);
    if (query === 'new-company') return result([beta]);
    if (query === 'huge') return result([alpha], 1, 700);
    if (query === 'same-name') return result([
      { id: 710, name: 'Identical Company', origin_country: 'US' },
      { id: 711, name: 'Identical Company', origin_country: 'JP' }
    ]);
    if (query === 'unsafe') return result([{ id: 703, name: '<img src=x onerror=window.__xss=1>', logo_path: '/bad" onerror="x.png' }]);
    return result([]);
  }
  if (endpoint === '/search/movie' || endpoint === '/search/tv') {
    const isTV = endpoint.endsWith('/tv');
    const first = isTV ? sharedSeries : sharedFilm;
    const second = isTV ? animeSeries : animeFilm;
    if (query === 'mixed') return page === 1 ? result([first, second, first, isTV ? adultSeries : adultFilm], 1, 2)
      : result([first, isTV ? series(103, 'Another Series') : soloFilm, second], 2, 2);
    if (query === 'retry') return result([soloFilm]);
    if (query === 'anime-later') return page === 1 ? result([sharedFilm], 1, 2) : result([animeFilm, animeFilm], 2, 2);
    if (query === 'slow-catalog') return result([film(777, 'Obsolete Film')]);
    if (query === 'new-catalog') return result([soloFilm]);
    if (query === 'standalone') return result([soloFilm]);
    if (query === 'unsafe') return result([film(707, '<img src=x onerror=window.__xss=1>', {
      poster_path: '/bad" onerror="window.__xss=1.jpg', backdrop_path: null
    })]);
    return result([]);
  }
  if (endpoint === '/discover/movie') {
    if (company === '700') {
      if (anime) return result([animeFilm, sharedFilm, animeFilm]); // client-side defence against a bad page
      return page === 1 ? result([sharedFilm, sharedFilm, soloFilm, adultFilm], 1, 2)
        : result([sharedFilm, film(103, 'Second Page Film')], 2, 2);
    }
    if (company === '701' || company === '710') return result([sharedFilm]);
    if (company === '702') return result([animeFilm]);
    if (company === '711') return result([soloFilm]);
    return result(anime ? [animeFilm, sharedFilm] : [sharedFilm, animeFilm]);
  }
  if (endpoint === '/discover/tv') {
    if (network === '213') {
      if (anime) return result([animeSeries, sharedSeries, animeSeries]);
      return page === 1 ? result([sharedSeries, sharedSeries, animeSeries, adultSeries], 1, 2)
        : result([sharedSeries, series(103, 'Second Page Series')], 2, 2);
    }
    if (network === '2739') return result([sharedSeries]);
    if (network === '1024') return result([series(104, 'Prime Network Series')]);
    if (network === '2552') return result([]);
    if (network === '888') return result([sharedSeries]);
    if (company === '700') return result(anime ? [animeSeries, sharedSeries] : [sharedSeries, animeSeries]);
    if (company === '701') return result([sharedSeries]);
    return result(anime ? [animeSeries, sharedSeries] : [sharedSeries, animeSeries]);
  }
  if (endpoint === '/collection/800') return { ...collection, parts: [
    ...collectionParts, sharedFilm, adultFilm, { id: null, title: 'Invalid fixture' }
  ] };
  if (endpoint === '/collection/801') return { ...moreCollection, parts: [] };
  if (endpoint === '/collection/802') return { ...thirdCollection, parts: [soloFilm] };
  if (endpoint === '/movie/101') return { ...sharedFilm, belongs_to_collection: collection,
    production_companies: [alpha, beta, alpha] };
  if (endpoint === '/movie/102') return { ...soloFilm, belongs_to_collection: null, production_companies: [] };
  if (endpoint === '/movie/301') return { ...animeFilm, belongs_to_collection: collection, production_companies: [gamma, alpha] };
  if (endpoint === '/tv/101') return { ...sharedSeries, seasons: [
    { season_number: 0, name: 'Specials', episode_count: 2 },
    { season_number: 1, name: 'The First Season', episode_count: 8 },
    { season_number: 1, name: 'Duplicate', episode_count: 8 },
    { season_number: null, name: 'Invalid', episode_count: null }
  ], production_companies: [alpha, beta, alpha], networks: [...networks, networks[0]] };
  if (endpoint === '/tv/301') return { ...animeSeries, seasons: [{ season_number: 1, name: 'Season One', episode_count: 12 }],
    production_companies: [gamma, alpha], networks: [networks[0]] };
  if (/\/videos$/.test(endpoint)) return { results: [] };
  if (/\/genre\/.*\/list$/.test(endpoint)) return { genres: [] };
  if (/^\/(movie|tv)\/\d+$/.test(endpoint)) return { ...sharedFilm, credits: { cast: [] }, recommendations: { results: [] } };
  return result(Array.from({ length: 8 }, (_, index) => film(500 + index, `Homepage Film ${index + 1}`)));
}

let server, browser;
try {
  server = http.createServer((request, response) => {
    let pathname = decodeURIComponent(new URL(request.url, 'http://local').pathname);
    if (pathname === '/') pathname = '/index.html';
    const routes = { '/movie': '/movie.html', '/tv': '/tv.html', '/watch': '/watch.html', '/discover': '/browse.html' };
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

  async function setup({ width = 1280, javascript = true, failOnce = [], delayed = [] } = {}) {
    const context = await browser.newContext({ viewport: { width, height: 800 }, reducedMotion: 'reduce',
      javaScriptEnabled: javascript, serviceWorkers: 'block' });
    const requests = [], errors = [], hits = new Map();
    const gates = delayed.map(match => {
      let release;
      const promise = new Promise(resolve => { release = resolve; });
      return { match, promise, release };
    });
    if (javascript) await context.addInitScript(() => {
      localStorage.setItem('zeus_intro_seen_v1', '1');
      localStorage.setItem('streamverse_disclaimer_dismissed', '1');
    });
    await context.route('**/*', async route => {
      const url = route.request().url();
      if (url.startsWith(base + '/')) return route.continue();
      if (url.startsWith('https://api.themoviedb.org/')) {
        const parsed = new URL(url);
        requests.push(parsed);
        const key = parsed.pathname + parsed.search;
        hits.set(key, (hits.get(key) || 0) + 1);
        const gate = gates.find(entry => entry.match(parsed));
        if (gate) await gate.promise;
        if (failOnce.some(match => match(parsed)) && hits.get(key) === 1) {
          return route.fulfill({ status: 503, contentType: 'application/json', body: '{"status_message":"Fixture unavailable"}' });
        }
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(fixture(parsed)) });
      }
      if (url.startsWith('https://image.tmdb.org/')) return route.fulfill({ status: 200, contentType: 'image/svg+xml', body: artwork });
      return route.abort();
    });
    const page = await context.newPage();
    page.on('pageerror', error => errors.push(error.message));
    return { context, page, requests, errors, release: () => gates.forEach(gate => gate.release()) };
  }

  const pathEnds = (end) => url => url.pathname.endsWith(end);
  const queryIs = (end, query) => url => url.pathname.endsWith(end) && url.searchParams.get('query') === query;
  const networkIs = id => url => url.pathname.endsWith('/discover/tv') && url.searchParams.get('with_networks') === String(id);
  const companyPageIs = (id, page) => url => url.pathname.endsWith('/discover/movie') &&
    url.searchParams.get('with_companies') === String(id) && url.searchParams.get('page') === String(page);
  async function openHome(page) {
    await page.goto(base + '/');
    await page.waitForSelector('#studio-featured .studio-card');
  }
  async function waitText(page, selector, text) {
    await page.waitForFunction(([sel, expected]) => document.querySelector(sel)?.textContent.includes(expected), [selector, text]);
  }
  async function openExplorer(page) {
    if (!await page.locator('#catalogue-disclosure').evaluate(el => el.open)) await page.locator('#catalogue-disclosure summary').click();
  }
  async function searchCatalogue(page, mode, query) {
    await openExplorer(page);
    await page.locator('#catalogue-mode').selectOption(mode);
    await page.locator('#catalogue-query').fill(query);
    await page.locator('#catalogue-search-form button[type=submit]').click();
  }
  async function searchCompanies(page, query) {
    await page.locator('#studio-query').fill(query);
    await page.locator('#studio-search-form button[type=submit]').click();
  }
  const ids = (page, selector) => page.locator(selector).evaluateAll(elements => elements.map(el => el.dataset.titleId));
  const lastRequest = (requests, match) => requests.filter(match).at(-1);

  // Logos and network IDs are source records, not watch-provider IDs. Initial
  // rendering does not perform one API request per brand or title.
  {
    const { context, page, requests, errors } = await setup();
    await openHome(page);
    assert.deepEqual(await page.locator('#studio-featured .studio-card-name').allTextContents(),
      ['Netflix', 'Disney+', 'Prime Video', 'Apple TV', 'HBO Max', 'Paramount+', 'Hulu']);
    assert.deepEqual(await page.locator('#studio-featured .studio-card').evaluateAll(els => els.map(el => el.dataset.studioId)),
      ['213', '2739', '1024', '2552', '3186', '4330', '453']);
    assert.equal(requests.some(url => /\/network\/\d+$/.test(url.pathname) || url.pathname.endsWith('/search/company') ||
      url.searchParams.has('with_networks') || url.searchParams.has('with_companies')), false);
    const initialCard = page.locator('#studio-featured [data-studio-id="213"]');
    assert.match(await initialCard.locator('img').getAttribute('src'), /^https:\/\/image\.tmdb\.org\/t\/p\/w185\/wwemzKWzjKYJFfCeiB57q3r4Bcm\.png$/);
    assert.equal(await initialCard.locator('img').getAttribute('loading'), 'lazy');
    assert.equal(await initialCard.evaluate(el => el.style.getPropertyValue('--studio-brand-edge')), '');
    assert.equal(await initialCard.evaluate(el => getComputedStyle(el).borderTopColor), 'rgba(255, 255, 255, 0.16)');

    await initialCard.focus();
    await page.keyboard.press('Enter');
    await waitText(page, '#studio-panel-status', 'Showing 2 titles');
    assert.equal(await page.locator('#studio-panel-title').textContent(), 'Netflix');
    assert.equal(await page.locator('#studio-panel-note').textContent(), 'Series associated with this TV network in TMDB. This is not a streaming availability list.');
    assert.equal(await initialCard.getAttribute('aria-expanded'), 'true');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'studio-panel-title');
    assert.deepEqual(await ids(page, '#studio-titles .catalogue-title-result'), ['101', '301']);
    assert.equal(await page.locator('#studio-titles .card-link').first().getAttribute('href'), 'tv.html?id=101');
    const netflix = lastRequest(requests, networkIs(213));
    assert.equal(netflix.searchParams.get('with_networks'), '213');
    assert.equal(netflix.searchParams.has('with_watch_providers'), false);
    assert.equal(netflix.searchParams.has('with_companies'), false);
    assert.equal(netflix.searchParams.get('include_adult'), 'false');
    await page.locator('#studio-titles-more').click();
    await waitText(page, '#studio-panel-status', 'Showing 3 titles');
    assert.deepEqual(await ids(page, '#studio-titles .catalogue-title-result'), ['101', '301', '103']);
    assert.equal(await page.locator('#studio-titles-more').isHidden(), true);
    await page.locator('#studio-media-filter').selectOption('anime-tv');
    await waitText(page, '#studio-panel-status', 'Showing 1 title');
    assert.deepEqual(await ids(page, '#studio-titles .catalogue-title-result'), ['301']);
    assert.equal(lastRequest(requests, networkIs(213)).searchParams.get('with_genres'), '16');
    assert.equal(lastRequest(requests, networkIs(213)).searchParams.get('with_original_language'), 'ja');
    await page.locator('#studio-featured [data-studio-id="2739"]').click();
    await waitText(page, '#studio-panel-status', 'Showing 1 title');
    assert.deepEqual(await ids(page, '#studio-titles .catalogue-title-result'), ['101'], 'one series can be listed under both verified networks');
    assert.equal(await initialCard.getAttribute('aria-expanded'), 'false');
    assert.equal(lastRequest(requests, networkIs(2739)).searchParams.has('with_watch_providers'), false);
    await page.locator('#studio-featured [data-studio-id="1024"]').click();
    await waitText(page, '#studio-panel-status', 'Showing 1 title');
    assert.deepEqual(await ids(page, '#studio-titles .catalogue-title-result'), ['104']);
    await page.locator('#studio-panel-close').click();
    assert.equal(await page.evaluate(() => document.activeElement.dataset.studioId), '1024');

    await searchCompanies(page, 'fixture');
    await waitText(page, '#studio-search-status', 'Showing 2 companies');
    assert.deepEqual(await page.locator('#studio-search-results .studio-card-name').allTextContents(), [alpha.name, beta.name]);
    await page.locator('#studio-search-more').click();
    await waitText(page, '#studio-search-status', 'Showing 3 companies');
    assert.deepEqual(await page.locator('#studio-search-results .studio-card').evaluateAll(els => els.map(el => el.dataset.studioId)), ['700', '701', '702']);
    const alphaCard = page.locator('#studio-search-results [data-studio-id="700"]');
    await alphaCard.click();
    await waitText(page, '#studio-panel-status', 'Showing 2 titles');
    assert.equal(await page.locator('#studio-panel-kind').textContent(), 'Production company · US · TMDB #700');
    assert.deepEqual(await ids(page, '#studio-titles .catalogue-title-result'), ['101', '102']);
    assert.equal(await page.locator('#studio-titles .card-link').first().getAttribute('href'), 'movie.html?id=101');
    assert.equal(lastRequest(requests, companyPageIs(700, 1)).searchParams.has('with_networks'), false);
    await page.locator('#studio-titles-more').click();
    await waitText(page, '#studio-panel-status', 'Showing 3 titles');
    assert.deepEqual(await ids(page, '#studio-titles .catalogue-title-result'), ['101', '102', '103']);
    for (const [mode, expected, endpoint] of [
      ['tv', ['101', '301'], '/discover/tv'], ['anime-movie', ['301'], '/discover/movie'], ['anime-tv', ['301'], '/discover/tv']
    ]) {
      await page.locator('#studio-media-filter').selectOption(mode);
      await page.waitForFunction(([want]) => {
        const found = [...document.querySelectorAll('#studio-titles .catalogue-title-result')].map(el => el.dataset.titleId);
        return JSON.stringify(found) === JSON.stringify(want);
      }, [expected]);
      const sent = lastRequest(requests, url => url.pathname.endsWith(endpoint) && url.searchParams.get('with_companies') === '700');
      assert.equal(sent.searchParams.has('with_watch_providers'), false);
      assert.equal(sent.searchParams.get('with_original_language'), mode.startsWith('anime') ? 'ja' : null);
      assert.equal(sent.searchParams.get('with_genres'), mode.startsWith('anime') ? '16' : null);
      assert.equal(await page.locator('#studio-titles .catalogue-title-result').first().getAttribute('data-media-type'), mode.endsWith('tv') ? 'tv' : 'movie');
    }
    await page.locator('#studio-search-results [data-studio-id="701"]').click();
    await waitText(page, '#studio-panel-status', 'Showing 1 title');
    assert.deepEqual(await ids(page, '#studio-titles .catalogue-title-result'), ['101'], 'one film can occur under both credited companies');
    await searchCompanies(page, 'same-name');
    await waitText(page, '#studio-search-status', 'Showing 2 companies');
    assert.deepEqual(await page.locator('#studio-search-results .studio-card-name').allTextContents(), ['Identical Company', 'Identical Company']);
    assert.deepEqual(await page.locator('#studio-search-results .studio-card-meta').allTextContents(), ['US · TMDB #710', 'JP · TMDB #711']);
    await page.locator('#studio-search-results [data-studio-id="710"]').click();
    await waitText(page, '#studio-panel-status', 'Showing 1 title');
    assert.deepEqual(await ids(page, '#studio-titles .catalogue-title-result'), ['101']);
    await page.locator('#studio-search-results [data-studio-id="711"]').click();
    await waitText(page, '#studio-panel-status', 'Showing 1 title');
    assert.equal(await page.locator('#studio-panel-kind').textContent(), 'Production company · JP · TMDB #711');
    assert.deepEqual(await ids(page, '#studio-titles .catalogue-title-result'), ['102'], 'same-named source records remain distinct');
    assert.equal(requests.filter(url => url.searchParams.has('with_companies')).every(url => !url.searchParams.has('with_watch_providers')), true);
    assert.deepEqual(errors, []);
    await context.close();
    console.log('ok - network/company associations, all media filters, pagination, duplicates and lazy requests');
  }

  // Film collection search and membership use only TMDB collection records;
  // title credits expose all companies, series seasons and networks exactly once.
  {
    const { context, page, requests, errors } = await setup();
    await openHome(page);
    await searchCatalogue(page, 'collection', '');
    await waitText(page, '#catalogue-status', 'Enter a collection name');
    await searchCatalogue(page, 'collection', 'fixture');
    await waitText(page, '#catalogue-status', 'Showing 2 collections');
    assert.deepEqual(await page.locator('#catalogue-results .catalogue-result-name').allTextContents(), [collection.name, moreCollection.name]);
    await page.locator('#catalogue-more').click();
    await waitText(page, '#catalogue-status', 'Showing 3 collections');
    assert.deepEqual(await page.locator('#catalogue-results .catalogue-result-card').evaluateAll(els => els.map(el => el.dataset.collectionId)), ['800', '801', '802']);
    const first = page.locator('#catalogue-results [data-collection-id="800"]');
    await first.focus();
    await page.keyboard.press('Enter');
    await page.waitForSelector('#catalogue-inspector .catalogue-parts');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'catalogue-inspector-title');
    assert.equal(await page.locator('#catalogue-inspector-title').textContent(), collection.name);
    assert.equal(await page.locator('#catalogue-inspector .catalogue-title-result').count(), 20, 'only one batch of collection cards is rendered initially');
    assert.equal(requests.filter(pathEnds('/collection/800')).length, 1);
    assert.equal(requests.filter(pathEnds('/movie/101')).length, 0, 'member details are not fetched per card');
    await page.locator('#catalogue-inspector .catalogue-more').click();
    assert.equal(await page.locator('#catalogue-inspector .catalogue-title-result').count(), 23);
    assert.equal(await page.locator('#catalogue-inspector .catalogue-more').isHidden(), true);
    assert.deepEqual((await ids(page, '#catalogue-inspector .catalogue-title-result')).slice(0, 2), ['101', '110']);
    await page.locator('#catalogue-inspector .catalogue-title-credits').first().click();
    await waitText(page, '#catalogue-inspector-body', 'Production companies');
    assert.equal(await page.locator('#catalogue-inspector-title').textContent(), sharedFilm.title);
    assert.equal(await page.locator('#catalogue-inspector .catalogue-inspector-link').getAttribute('href'), 'movie.html?id=101');
    assert.deepEqual(await page.locator('#catalogue-inspector [data-studio-kind="company"] .catalogue-credit-name').allTextContents(), [alpha.name, beta.name]);
    assert.equal(await page.locator('#catalogue-inspector [data-collection-id="800"]').textContent(), collection.name);
    await page.locator('#catalogue-inspector [data-studio-id="701"]').click();
    await waitText(page, '#studio-panel-status', 'Showing 1 title');
    assert.equal(await page.locator('#studio-panel-title').textContent(), beta.name);
    assert.deepEqual(await ids(page, '#studio-titles .catalogue-title-result'), ['101']);
    await page.locator('#studio-panel-close').click();
    await page.locator('#catalogue-inspector-close').click();
    assert.equal(await first.evaluate(el => document.activeElement === el), true, 'close returns focus to the original result');

    await searchCatalogue(page, 'tv', 'mixed');
    await waitText(page, '#catalogue-status', 'Showing 2 titles');
    await page.locator('#catalogue-results .catalogue-title-credits').first().click();
    await waitText(page, '#catalogue-inspector-body', 'TV networks');
    assert.equal(await page.locator('#catalogue-inspector .catalogue-inspector-link').getAttribute('href'), 'tv.html?id=101');
    assert.deepEqual(await page.locator('#catalogue-inspector .catalogue-seasons li').allTextContents(), ['Specials · 2 episodes', 'The First Season · 8 episodes']);
    assert.deepEqual(await page.locator('#catalogue-inspector [data-studio-kind="company"] .catalogue-credit-name').allTextContents(), [alpha.name, beta.name]);
    assert.deepEqual(await page.locator('#catalogue-inspector [data-studio-kind="network"] .catalogue-credit-name').allTextContents(), networks.map(n => n.name));
    assert.match(await page.locator('#catalogue-inspector-body').innerText(), /not inferred links to other shows/);
    await page.locator('#catalogue-inspector [data-studio-kind="network"][data-studio-id="888"]').click();
    await waitText(page, '#studio-panel-status', 'Showing 1 title');
    assert.equal(await page.locator('#studio-panel-title').textContent(), networks[2].name);
    assert.equal(lastRequest(requests, networkIs(888)).searchParams.get('with_networks'), '888');
    await page.locator('#studio-panel-close').click();
    await searchCatalogue(page, 'movie', 'standalone');
    await waitText(page, '#catalogue-status', 'Showing 1 title');
    await page.locator('#catalogue-results .catalogue-title-credits').click();
    await waitText(page, '#catalogue-inspector-body', 'No official film collection is listed');
    assert.match(await page.locator('#catalogue-inspector-body').innerText(), /No production companies are listed/);
    assert.deepEqual(errors, []);
    await context.close();
    console.log('ok - official film members, batched rendering, seasons, all credits and no fabricated groups');
  }

  // Search and discover have explicit movie/TV types. Anime is the existing
  // Japanese-language animation filter, including when filtering search pages.
  {
    const { context, page, requests, errors } = await setup();
    await openHome(page);
    for (const [mode, expected, type] of [
      ['movie', ['101', '301'], 'movie'], ['tv', ['101', '301'], 'tv'],
      ['anime-movie', ['301'], 'movie'], ['anime-tv', ['301'], 'tv']
    ]) {
      await searchCatalogue(page, mode, 'mixed');
      await waitText(page, '#catalogue-status', `Showing ${expected.length} ${expected.length === 1 ? 'title' : 'titles'}`);
      assert.deepEqual(await ids(page, '#catalogue-results .catalogue-title-result'), expected);
      assert.equal(await page.locator('#catalogue-results .catalogue-title-result').first().getAttribute('data-media-type'), type);
      assert.equal(await page.locator('#catalogue-results .card-link').first().getAttribute('href'), `${type}.html?id=${expected[0]}`);
      assert.equal(await page.locator('#catalogue-more').isVisible(), true);
      await page.locator('#catalogue-more').click();
      await page.locator('#catalogue-more').waitFor({ state: 'hidden' });
      if (mode.startsWith('anime')) assert.deepEqual(await ids(page, '#catalogue-results .catalogue-title-result'), expected);
      else assert.equal((await ids(page, '#catalogue-results .catalogue-title-result')).length, 3);
      assert.equal(await page.locator('#catalogue-more').isHidden(), true);
    }
    for (const [mode, expected, type] of [
      ['movie', ['101', '301'], 'movie'], ['tv', ['101', '301'], 'tv'],
      ['anime-movie', ['301'], 'movie'], ['anime-tv', ['301'], 'tv']
    ]) {
      await searchCatalogue(page, mode, '');
      await waitText(page, '#catalogue-status', `Showing ${expected.length} ${expected.length === 1 ? 'title' : 'titles'}`);
      assert.deepEqual(await ids(page, '#catalogue-results .catalogue-title-result'), expected);
      const match = url => url.pathname.endsWith(`/discover/${type}`) && !url.searchParams.has('with_companies') &&
        !url.searchParams.has('with_networks') && url.searchParams.get('page') === '1' && url.searchParams.has('include_adult') &&
        (mode.startsWith('anime') ? url.searchParams.get('with_original_language') === 'ja' : !url.searchParams.has('with_original_language'));
      const sent = lastRequest(requests, match);
      assert.ok(sent, `${mode} source request exists`);
      assert.equal(sent.searchParams.get('with_genres'), mode.startsWith('anime') ? '16' : null);
      assert.equal(sent.searchParams.get('sort_by'), 'popularity.desc');
      assert.equal(sent.searchParams.get('include_adult'), 'false');
    }
    await searchCatalogue(page, 'anime-movie', 'anime-later');
    await waitText(page, '#catalogue-status', 'No matching titles on this page');
    assert.equal(await page.locator('#catalogue-results .catalogue-title-result').count(), 0);
    assert.equal(requests.filter(queryIs('/search/movie', 'anime-later')).length, 1, 'filtered searches do not automatically fetch subsequent pages');
    await page.locator('#catalogue-more').click();
    await waitText(page, '#catalogue-status', 'Showing 1 title');
    assert.deepEqual(await ids(page, '#catalogue-results .catalogue-title-result'), ['301']);
    assert.equal(requests.filter(queryIs('/search/movie', 'anime-later')).length, 2);
    await searchCatalogue(page, 'movie', 'unsafe');
    await waitText(page, '#catalogue-status', 'Showing 1 title');
    assert.equal(await page.locator('#catalogue-results .card-caption-title').textContent(), '<img src=x onerror=window.__xss=1>');
    assert.match(await page.locator('#catalogue-results .poster-img').getAttribute('src'), /^data:image\/svg\+xml/);
    await searchCompanies(page, 'unsafe');
    await waitText(page, '#studio-search-status', 'Showing 1 company');
    assert.equal(await page.locator('#studio-search-results .studio-card-name').textContent(), '<img src=x onerror=window.__xss=1>');
    assert.equal(await page.locator('#studio-search-results .studio-logo').count(), 0);
    assert.equal(await page.evaluate(() => window.__xss), undefined);
    assert.deepEqual(errors, []);
    await context.close();
    console.log('ok - four catalogue modes, explicit media IDs, anime filters and untrusted text/art');
  }

  // Loading, retry, empty and the documented page ceiling are observable;
  // retrying a later page preserves earlier cards and deduplicates results.
  {
    const { context, page, errors } = await setup({ failOnce: [queryIs('/search/movie', 'retry'), queryIs('/search/company', 'retry'),
      pathEnds('/collection/801'), pathEnds('/movie/102'), networkIs(213), companyPageIs(700, 2)] });
    await openHome(page);
    await searchCatalogue(page, 'movie', 'retry');
    await waitText(page, '#catalogue-status', 'could not be loaded');
    await page.locator('#catalogue-status button').click();
    await waitText(page, '#catalogue-status', 'Showing 1 title');
    await page.locator('#catalogue-results .catalogue-title-credits').click();
    await waitText(page, '#catalogue-inspector-body', 'Credits could not be loaded');
    await page.locator('#catalogue-inspector-body button').click();
    await waitText(page, '#catalogue-inspector-body', 'No official film collection is listed');
    await searchCatalogue(page, 'movie', 'empty');
    await waitText(page, '#catalogue-status', 'No matching titles found');
    assert.equal(await page.locator('#catalogue-results .catalogue-title-result').count(), 0);
    await searchCatalogue(page, 'collection', 'fixture');
    await waitText(page, '#catalogue-status', 'Showing 2 collections');
    await page.locator('#catalogue-results [data-collection-id="801"]').click();
    await waitText(page, '#catalogue-inspector-body', 'could not be loaded');
    await page.locator('#catalogue-inspector-body button').click();
    await waitText(page, '#catalogue-inspector-body', 'No collection members are available');
    await searchCompanies(page, 'retry');
    await waitText(page, '#studio-search-status', 'could not be loaded');
    await page.locator('#studio-search-status button').click();
    await waitText(page, '#studio-search-status', 'Showing 1 company');
    await searchCompanies(page, 'empty');
    await waitText(page, '#studio-search-status', 'No matching companies found');
    await searchCompanies(page, 'huge');
    await waitText(page, '#studio-search-status', 'TMDB exposes up to 500 pages');
    assert.match(await page.locator('#studio-search-status').textContent(), /page 1 of 500/);
    await page.locator('#studio-featured [data-studio-id="213"]').click();
    await waitText(page, '#studio-panel-status', 'could not be loaded');
    await page.locator('#studio-panel-status button').click();
    await waitText(page, '#studio-panel-status', 'Showing 2 titles');
    await page.locator('#studio-featured [data-studio-id="2552"]').click();
    await waitText(page, '#studio-panel-status', 'No matching titles found');
    assert.equal(await page.locator('#studio-titles .catalogue-title-result').count(), 0);
    await searchCompanies(page, 'fixture');
    await waitText(page, '#studio-search-status', 'Showing 2 companies');
    await page.locator('#studio-search-results [data-studio-id="700"]').click();
    await waitText(page, '#studio-panel-status', 'Showing 2 titles');
    await page.locator('#studio-titles-more').click();
    await waitText(page, '#studio-panel-status', 'could not be loaded');
    assert.deepEqual(await ids(page, '#studio-titles .catalogue-title-result'), ['101', '102']);
    await page.locator('#studio-panel-status button').click();
    await waitText(page, '#studio-panel-status', 'Showing 3 titles');
    assert.deepEqual(await ids(page, '#studio-titles .catalogue-title-result'), ['101', '102', '103']);
    assert.deepEqual(errors, []);
    await context.close();
    console.log('ok - loading, retry, empty, pagination failures and page ceiling');
  }

  // Late searches, title details and network requests cannot overwrite newer
  // selections. These gates hold responses until the newer state is visible.
  {
    const { context, page, errors, release } = await setup({ delayed: [queryIs('/search/movie', 'slow-catalog'),
      queryIs('/search/company', 'slow-company'), pathEnds('/collection/800'), pathEnds('/movie/101'), networkIs(213)] });
    await openHome(page);
    await searchCatalogue(page, 'movie', 'slow-catalog');
    await waitText(page, '#catalogue-status', 'Searching the catalogue');
    await searchCatalogue(page, 'movie', 'new-catalog');
    await waitText(page, '#catalogue-status', 'Showing 1 title');
    await searchCompanies(page, 'slow-company');
    await waitText(page, '#studio-search-status', 'Searching production companies');
    await searchCompanies(page, 'new-company');
    await waitText(page, '#studio-search-status', 'Showing 1 company');
    await page.locator('#studio-featured [data-studio-id="213"]').click();
    await waitText(page, '#studio-panel-status', 'Loading associated titles');
    await page.locator('#studio-featured [data-studio-id="2739"]').click();
    await waitText(page, '#studio-panel-status', 'Showing 1 title');
    await searchCatalogue(page, 'collection', 'fixture');
    await waitText(page, '#catalogue-status', 'Showing 2 collections');
    await page.locator('#catalogue-results [data-collection-id="800"]').click();
    await waitText(page, '#catalogue-inspector-body', 'Loading collection members');
    await page.locator('#catalogue-results [data-collection-id="801"]').click();
    await waitText(page, '#catalogue-inspector-body', 'No collection members are available');
    await searchCatalogue(page, 'movie', 'mixed');
    await waitText(page, '#catalogue-status', 'Showing 2 titles');
    await page.locator('#catalogue-results [data-title-id="101"] .catalogue-title-credits').click();
    await waitText(page, '#catalogue-inspector-body', 'Loading official credits');
    await searchCatalogue(page, 'movie', 'standalone');
    await waitText(page, '#catalogue-status', 'Showing 1 title');
    await page.locator('#catalogue-results .catalogue-title-credits').click();
    await waitText(page, '#catalogue-inspector-body', 'No official film collection is listed');
    const responses = [queryIs('/search/movie', 'slow-catalog'), queryIs('/search/company', 'slow-company'),
      pathEnds('/collection/800'), pathEnds('/movie/101'), networkIs(213)]
      .map(match => page.waitForResponse(response => match(new URL(response.url()))));
    release();
    await Promise.all(responses);
    // Let the gated fetch continuations run before verifying the selected state.
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    assert.equal(await page.locator('#catalogue-inspector-title').textContent(), soloFilm.title);
    assert.equal(await page.locator('#studio-panel-title').textContent(), 'Disney+');
    assert.deepEqual(await ids(page, '#studio-titles .catalogue-title-result'), ['101']);
    assert.deepEqual(await page.locator('#studio-search-results .studio-card-name').allTextContents(), [beta.name]);
    assert.deepEqual(errors, []);
    await context.close();
    console.log('ok - stale searches, title details and studio requests are ignored');
  }

  // Mobile geometry, long names, keyboard focus, contrast, reduced motion and
  // the existing artwork-driven ambient layer all work for dynamically added cards.
  for (const width of [320, 375, 768, 1280]) {
    const { context, page, errors } = await setup({ width });
    await openHome(page);
    await searchCatalogue(page, 'movie', 'mixed');
    await waitText(page, '#catalogue-status', 'Showing 2 titles');
    await searchCompanies(page, 'fixture');
    await waitText(page, '#studio-search-status', 'Showing 2 companies');
    if (process.env.ZEUS_BROWSE_SHOTS && (width === 375 || width === 1280)) {
      await page.locator('#catalogue-explorer').screenshot({ path: `/tmp/zeus-catalogue-${width}.png` });
      await page.locator('#section-studios').screenshot({ path: `/tmp/zeus-studios-${width}.png` });
    }
    const measurements = await page.evaluate(() => {
      const selectors = ['#catalogue-disclosure', '#catalogue-search-form', '#catalogue-results', '#section-studios', '#studio-search-results'];
      return { viewport: innerWidth, document: document.documentElement.scrollWidth,
        rects: selectors.map(selector => { const rect = document.querySelector(selector).getBoundingClientRect(); return [selector, rect.left, rect.right]; }) };
    });
    assert.ok(measurements.document <= measurements.viewport + 1, `${width}: no horizontal page overflow`);
    for (const [selector, left, right] of measurements.rects) {
      assert.ok(left >= -1 && right <= width + 1, `${width}: ${selector} fits`);
    }
    const longName = page.locator('#studio-search-results [data-studio-id="701"] .studio-card-name');
    assert.equal(await longName.textContent(), beta.name);
    assert.equal(await longName.evaluate(el => getComputedStyle(el).whiteSpace), 'normal');
    assert.equal(await longName.evaluate(el => el.scrollWidth <= el.clientWidth + 1), true);
    const button = page.locator('#catalogue-search-form button[type=submit]');
    const sample = await button.evaluate(el => ({ color: getComputedStyle(el).color, background: getComputedStyle(el).backgroundColor,
      transition: getComputedStyle(el).transitionDuration, height: el.getBoundingClientRect().height }));
    const values = str => str.match(/[\d.]+/g).map(Number);
    const foreground = values(sample.color).slice(0, 3), background = values(sample.background);
    const alphaValue = background.length > 3 ? background[3] : 1;
    // Worst case: white artwork underneath plus the brightest 10% white glass highlight.
    const worst = background.slice(0, 3).map(value => .1 * 255 + .9 * (value * alphaValue + 255 * (1 - alphaValue)));
    const luminance = rgb => rgb.map(value => { const s = value / 255; return s <= .04045 ? s / 12.92 : ((s + .055) / 1.055) ** 2.4; })
      .reduce((sum, value, i) => sum + value * [0.2126, 0.7152, 0.0722][i], 0);
    assert.ok((luminance(foreground) + .05) / (luminance(worst) + .05) >= 4.5, `${width}: button text contrast`);
    assert.ok(parseFloat(sample.transition) <= .001, `${width}: reduced motion removes meaningful transitions`);
    assert.ok(sample.height >= 42);
    const card = page.locator('#catalogue-results .movie-card .card-link').first();
    await card.focus();
    await page.waitForFunction(() => !!document.querySelector('.zeus-art-wash.is-active'));
    const art = await card.locator('.poster-img').getAttribute('src');
    assert.ok((await page.locator('.zeus-art-wash.is-active').getAttribute('style')).includes(art), `${width}: focus uses existing artwork`);
    const opener = page.locator('#catalogue-results .catalogue-title-credits').first();
    await opener.focus();
    await page.keyboard.press('Enter');
    await waitText(page, '#catalogue-inspector-body', 'Production companies');
    await page.locator('#catalogue-inspector-close').focus();
    await page.keyboard.press('Enter');
    assert.equal(await opener.evaluate(el => document.activeElement === el), true);
    assert.deepEqual(errors, []);
    await context.close();
  }
  {
    const { context, page } = await setup({ width: 320, javascript: false });
    await page.goto(base + '/');
    assert.equal(await page.locator('#catalogue-js-note').isVisible(), true);
    await context.close();
  }
  console.log('ok - mobile, contrast, keyboard, reduced motion, no-JS and artwork ambient');
} finally {
  if (browser) await browser.close();
  if (server) await new Promise(resolve => server.close(resolve));
}
