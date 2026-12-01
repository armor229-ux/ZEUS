// Source-backed studios, curated collections and responsive theme regressions.
// All TMDB responses and player/network resources are fixtures; no live
// streaming, external authentication or Watch Party sync is asserted here.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const { chromium } = await import(process.env.ZEUS_PLAYWRIGHT_MODULE || 'playwright-core');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const artwork = '<svg xmlns="http://www.w3.org/2000/svg" width="500" height="300"><rect width="500" height="300" fill="#452c48"/><circle cx="330" cy="120" r="85" fill="#b87e73"/></svg>';
const film = (id, name, extra = {}) => ({ id, title: name, release_date: '2022-04-12', adult: false,
  poster_path: `/poster-${id}.jpg`, backdrop_path: `/backdrop-${id}.jpg`, vote_average: 7.2,
  genre_ids: [28], original_language: 'en', ...extra });
const series = (id, name, extra = {}) => ({ id, name, first_air_date: '2021-03-04', adult: false,
  poster_path: `/series-${id}.jpg`, backdrop_path: `/series-backdrop-${id}.jpg`, vote_average: 7.4,
  genre_ids: [18], original_language: 'en', ...extra });
const collectionIds = [86311, 10, 1241, 531241, 263, 115575, 120794, 948485];
const collections = {
  avengers: [{ id: 86311, name: 'Avengers Collection', backdrop_path: '/c-avengers.jpg' },
    { id: 531241, name: 'Spider-Man Collection', backdrop_path: '/c-spider.jpg' }],
  star: [{ id: 10, name: 'Star Wars Collection', backdrop_path: '/c-star.jpg' },
    { id: 115575, name: 'Star Trek Collection', backdrop_path: '/c-trek.jpg' }],
  harry: [{ id: 1241, name: 'Harry Potter Collection', backdrop_path: '/c-harry.jpg' }],
  batman: [{ id: 263, name: 'Dark Knight Collection', backdrop_path: '/c-knight.jpg' },
    { id: 120794, name: 'Batman Collection', backdrop_path: '/c-batman.jpg' },
    { id: 948485, name: 'The Batman Collection', backdrop_path: '/c-the-batman.jpg' }]
};
const result = (items, page = 1, total = 1) => ({ page, total_pages: total, results: items });
const generic = Array.from({ length: 12 }, (_, i) => film(500 + i, `Catalog ${i + 1}`));
function fixture(url) {
  const endpoint = url.pathname.replace(/^\/3/, '');
  const page = Number(url.searchParams.get('page') || 1);
  const company = url.searchParams.get('with_companies');
  const network = url.searchParams.get('with_networks');
  const anime = url.searchParams.get('with_original_language') === 'ja';
  if (endpoint === '/search/collection') return result(collections[url.searchParams.get('query')] || []);
  const collection = endpoint.match(/^\/collection\/(\d+)$/);
  if (collection) {
    const id = Number(collection[1]);
    return { id, name: `Collection ${id}`, parts: [film(id * 10 + 2, `Part ${id} later`, { release_date: '2022-01-01' }),
      film(id * 10 + 1, `Part ${id} first`, { release_date: '2020-01-01' }),
      film(id * 10 + 1, 'Duplicate'), film(999999, 'Adult fixture', { adult: true })] };
  }
  if (endpoint === '/discover/tv' && network) {
    const base = Number(network) * 10;
    if (anime) return result([series(base + 5, `Anime ${network}`, { original_language: 'ja', genre_ids: [16] }),
      series(base + 6, 'Not anime')]);
    return page === 1 ? result([series(base + 1, `Network ${network} One`), series(base + 2, `Network ${network} Two`),
      series(base + 2, 'Duplicate'), series(base + 9, 'Adult', { adult: true })], 1, 2)
      : result([series(base + 2, 'Duplicate'), series(base + 3, `Network ${network} Three`)], 2, 2);
  }
  if ((endpoint === '/discover/movie' || endpoint === '/discover/tv') && company) {
    const base = Number(company) * 100;
    const maker = endpoint.endsWith('/tv') ? series : film;
    if (anime) return result([maker(base + 5, `Anime ${company}`, { original_language: 'ja', genre_ids: [16] }),
      maker(base + 6, 'Not anime')]);
    return page === 1 ? result([maker(base + 1, `Company ${company} One`), maker(base + 2, `Company ${company} Two`),
      maker(base + 2, 'Duplicate'), maker(base + 9, 'Adult', { adult: true })], 1, 2)
      : result([maker(base + 2, 'Duplicate'), maker(base + 3, `Company ${company} Three`)], 2, 2);
  }
  if (/\/videos$/.test(endpoint)) return { results: [] };
  if (/\/genre\/.*\/list$/.test(endpoint)) return { genres: [] };
  if (/^\/(movie|tv)\/\d+$/.test(endpoint)) return { ...generic[0], credits: { cast: [] }, similar: { results: [] } };
  return result(generic);
}
let server, browser;
try {
  server = http.createServer((request, response) => {
    let pathname = decodeURIComponent(new URL(request.url, 'http://local').pathname);
    if (pathname === '/') pathname = '/index.html';
    const clean = { '/collections': '/collections.html', '/settings': '/settings.html', '/discover': '/browse.html' };
    pathname = clean[pathname] || pathname;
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

  // Optional audit uses an existing local axe-core installation, not a runtime dependency.
  async function audit(page, selector) {
    if (!process.env.ZEUS_AXE_PATH) return;
    if (!await page.evaluate(() => !!window.axe)) await page.addScriptTag({ path: process.env.ZEUS_AXE_PATH });
    const violations = await page.evaluate(async target => {
      const result = await window.axe.run(target, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] } });
      return result.violations.map(item => ({ id: item.id, nodes: item.nodes.map(node => node.target) }));
    }, selector);
    assert.deepEqual(violations, [], `accessibility audit: ${selector}`);
  }

  async function setup({ width = 1280, touch = false, resume = false, seed, failOnce = [], delayed = [], javascript = true } = {}) {
    const context = await browser.newContext({ viewport: { width, height: 800 }, hasTouch: touch, isMobile: touch,
      reducedMotion: 'reduce', javaScriptEnabled: javascript, serviceWorkers: 'block' });
    const requests = [], errors = [], hits = new Map();
    const gates = delayed.map(match => {
      let release;
      const promise = new Promise(resolve => { release = resolve; });
      return { match, promise, release };
    });
    if (javascript) await context.addInitScript(({ resume, seed }) => {
      localStorage.setItem('zeus_intro_seen_v1', '1');
      localStorage.setItem('streamverse_disclaimer_dismissed', '1');
      if (resume) localStorage.setItem('zeus_continue_watching_v1', JSON.stringify([
        { id: 8, type: 'movie', title: 'Resume fixture', watchedSec: 120, runtimeSec: 6000, updatedAt: 10 }
      ]));
      if (seed && !localStorage.getItem('zeus_settings')) localStorage.setItem('zeus_settings', JSON.stringify(seed));
    }, { resume, seed });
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
  const network = id => url => url.pathname.endsWith('/discover/tv') && url.searchParams.get('with_networks') === String(id);
  const company = id => url => /\/discover\/(?:movie|tv)$/.test(url.pathname) && url.searchParams.get('with_companies') === String(id);
  const ids = (page, selector) => page.locator(selector).evaluateAll(nodes => nodes.map(node => Number(node.dataset.titleId)));
  async function home(page) {
    await page.goto(base + '/');
    await page.waitForSelector('#studio-featured .studio-card');
    await page.waitForFunction(() => document.querySelectorAll('#collections-row .collection-card').length === 8);
  }
  async function waitStatus(page, text) {
    await page.waitForFunction(value => document.querySelector('#studio-panel-status')?.textContent.includes(value), text);
  }
  function rgbComponents(value) { return value.match(/[\d.]+/g).slice(0, 3).map(Number); }
  function contrast(a, b) {
    const lum = rgb => rgb.map(x => x / 255).map(x => x <= .04045 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4)
      .reduce((sum, value, index) => sum + value * [.2126, .7152, .0722][index], 0);
    const x = lum(a), y = lum(b);
    return (Math.max(x, y) + .05) / (Math.min(x, y) + .05);
  }

  // The conditional Continue Watching rail changes which two sections precede
  // Studios, without changing any other shelf's relative order.
  for (const resume of [false, true]) {
    const { context, page, requests, errors } = await setup({ resume });
    await home(page);
    const order = await page.locator('main.home-main > section').evaluateAll(nodes => nodes.filter(node => !node.hidden)
      .map(node => node.querySelector('h2')?.textContent.trim()));
    assert.deepEqual(order.slice(0, 3), resume ? ['Continue Watching', 'TOP 10 Today', 'Studios & Networks']
      : ['TOP 10 Today', 'Trending Now', 'Studios & Networks']);
    assert.equal(order.at(-1), 'Genres');
    const otherOrder = order.filter(name => name !== 'Studios & Networks' && name !== 'Continue Watching');
    await page.locator('#section-continue').evaluate(node => { node.hidden = !node.hidden; });
    await page.waitForFunction(() => {
      const sections = Array.from(document.querySelectorAll('main.home-main > section')).filter(node => !node.hidden);
      return sections[2]?.id === 'section-studios';
    });
    const reordered = await page.locator('main.home-main > section').evaluateAll(nodes => nodes.filter(node => !node.hidden)
      .map(node => node.querySelector('h2')?.textContent.trim()));
    assert.deepEqual(reordered.filter(name => name !== 'Studios & Networks' && name !== 'Continue Watching'), otherOrder,
      'dynamically showing or hiding Continue Watching preserves every other section order');
    assert.equal(await page.locator('#catalogue-explorer').count(), 1);
    assert.equal(await page.locator('#studio-search-form, #studio-query').count(), 0);
    const cards = page.locator('#studio-featured .studio-card');
    assert.equal(await cards.count(), 15);
    assert.deepEqual(await cards.evaluateAll(nodes => nodes.map(node => [node.dataset.studioKind, Number(node.dataset.studioId)])),
      [['network', 213], ['network', 2739], ['network', 1024], ['network', 2552], ['network', 3186], ['network', 4330],
        ['network', 453], ['company', 2], ['company', 174], ['company', 33], ['company', 420], ['company', 3],
        ['company', 5542], ['company', 10342], ['company', 4]]);
    assert.deepEqual(await cards.first().locator(':scope > span').evaluateAll(nodes => nodes.map(node => node.className)),
      ['studio-logo-box', 'studio-card-name']);
    assert.equal(await cards.first().innerText(), 'Netflix');
    const logo = cards.first().locator('img');
    assert.equal(await logo.getAttribute('src'), 'https://image.tmdb.org/t/p/w185/wwemzKWzjKYJFfCeiB57q3r4Bcm.png');
    assert.equal(await logo.evaluate(node => getComputedStyle(node).filter), 'none');
    assert.equal(await logo.evaluate(node => getComputedStyle(node).opacity), '1');
    assert.equal(requests.some(url => url.searchParams.has('with_companies') || url.searchParams.has('with_networks')), false,
      'no per-brand title prefetch');
    assert.deepEqual(errors, []);
    await context.close();
  }
  console.log('ok - visible section order and original source logos');

  // Debounced hover, cache reuse, pinning, keyboard and exact network filters.
  {
    const { context, page, requests, errors } = await setup();
    await home(page);
    const netflix = page.locator('[data-studio-kind="network"][data-studio-id="213"]');
    const disney = page.locator('[data-studio-kind="network"][data-studio-id="2739"]');
    await netflix.hover();
    await page.waitForTimeout(80);
    await disney.hover();
    await waitStatus(page, 'Page 1 of 2');
    assert.equal(requests.filter(network(213)).length, 0, 'a brief hover is debounced');
    assert.equal(requests.filter(network(2739)).length, 1);
    assert.equal(await page.locator('#studio-panel-title').textContent(), 'Disney+');
    await audit(page, '#section-studios');
    assert.deepEqual(await ids(page, '#studio-titles .movie-card'), [27391, 27392]);
    assert.match(await page.locator('#studio-panel-note').textContent(), /not a streaming availability list/i);
    await page.mouse.move(0, 0);
    await page.waitForTimeout(550);
    assert.equal(await page.locator('#studio-panel').isHidden(), true);
    await disney.hover();
    await waitStatus(page, 'Page 1 of 2');
    assert.equal(requests.filter(network(2739)).length, 1, 'reopening uses the in-session cache');
    await disney.click();
    await page.mouse.move(0, 0);
    await page.waitForTimeout(550);
    assert.equal(await page.locator('#studio-panel').isVisible(), true, 'click pins the preview');
    await netflix.hover();
    await page.waitForTimeout(300);
    assert.equal(await page.locator('#studio-panel-title').textContent(), 'Disney+', 'a pinned selection survives incidental hover');
    await page.locator('#studio-titles-more').click();
    await waitStatus(page, 'Page 2 of 2');
    assert.deepEqual(await ids(page, '#studio-titles .movie-card'), [27391, 27392, 27393]);
    await page.locator('#studio-media-filter').selectOption('anime-tv');
    await page.waitForFunction(() => document.querySelectorAll('#studio-titles .movie-card').length === 1 &&
      document.querySelector('#studio-titles .movie-card').dataset.titleId === '27395');
    const animeRequest = requests.filter(network(2739)).at(-1);
    assert.equal(animeRequest.searchParams.get('with_genres'), '16');
    assert.equal(animeRequest.searchParams.get('with_original_language'), 'ja');
    assert.equal(animeRequest.searchParams.has('with_watch_providers'), false);
    await page.locator('#studio-panel-close').click();
    assert.equal(await disney.evaluate(node => document.activeElement === node), true);
    // Do not leave the simulated pointer over a card while testing keyboard focus.
    await page.mouse.move(0, 0);
    await netflix.focus();
    await page.waitForFunction(() => document.querySelector('#studio-panel-title').textContent === 'Netflix');
    await page.keyboard.press('Enter');
    assert.equal(await page.locator('#studio-panel-title').evaluate(node => document.activeElement === node), true);
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('#studio-panel').isHidden(), true);
    assert.equal(await netflix.evaluate(node => document.activeElement === node), true);
    assert.notEqual(await netflix.evaluate(node => getComputedStyle(node).outlineStyle), 'none');
    assert.deepEqual(errors, []);
    await context.close();
  }
  console.log('ok - hover debounce, cached network credits, pagination, pin and keyboard');

  // Company queries use the company namespace, never network/provider IDs.
  {
    const { context, page, requests, errors } = await setup();
    await home(page);
    const brand = page.locator('[data-studio-kind="company"][data-studio-id="2"]');
    await brand.click();
    await waitStatus(page, 'Page 1 of 2');
    assert.equal(await page.locator('#studio-panel-title').textContent(), 'Walt Disney Pictures');
    assert.deepEqual(await ids(page, '#studio-titles .movie-card'), [201, 202]);
    assert.equal(requests.filter(company(2)).at(-1).pathname.endsWith('/discover/movie'), true);
    assert.equal(requests.filter(company(2)).at(-1).searchParams.has('with_networks'), false);
    await page.locator('#studio-titles-more').click();
    await waitStatus(page, 'Page 2 of 2');
    assert.deepEqual(await ids(page, '#studio-titles .movie-card'), [201, 202, 203]);
    await page.locator('#studio-media-filter').selectOption('tv');
    await waitStatus(page, 'Page 1 of 2');
    assert.equal(requests.filter(company(2)).at(-1).pathname.endsWith('/discover/tv'), true);
    await page.locator('#studio-media-filter').selectOption('anime-movie');
    await page.waitForFunction(() => document.querySelectorAll('#studio-titles .movie-card').length === 1 &&
      document.querySelector('#studio-titles .movie-card').dataset.titleId === '205');
    assert.equal(requests.filter(company(2)).at(-1).searchParams.get('with_genres'), '16');
    await page.locator('#studio-media-filter').selectOption('movie');
    assert.deepEqual(await ids(page, '#studio-titles .movie-card'), [201, 202, 203], 'loaded pages are retained in cache');
    assert.equal(requests.filter(company(2)).filter(url => url.pathname.endsWith('/discover/movie') && !url.searchParams.has('with_genres')).length, 2);
    assert.deepEqual(errors, []);
    await context.close();
  }
  console.log('ok - source company credits, type filters and cached pages');

  // Failures are retryable and delayed responses cannot overwrite a new brand.
  {
    const { context, page, errors } = await setup({ failOnce: [network(1024)] });
    await home(page);
    await page.locator('[data-studio-kind="network"][data-studio-id="1024"]').click();
    await waitStatus(page, 'could not be loaded');
    await page.locator('#studio-panel-status .studio-retry').click();
    await waitStatus(page, 'Page 1 of 2');
    assert.deepEqual(await ids(page, '#studio-titles .movie-card'), [10241, 10242]);
    assert.deepEqual(errors, []);
    await context.close();
  }
  {
    const { context, page, errors, release } = await setup({ delayed: [network(213)] });
    await home(page);
    await page.locator('[data-studio-id="213"]').click();
    await waitStatus(page, 'Loading productions');
    await page.locator('[data-studio-id="2739"]').click();
    await waitStatus(page, 'Page 1 of 2');
    release();
    await page.waitForTimeout(300);
    assert.equal(await page.locator('#studio-panel-title').textContent(), 'Disney+');
    assert.deepEqual(await ids(page, '#studio-titles .movie-card'), [27391, 27392]);
    assert.deepEqual(errors, []);
    await context.close();
  }
  console.log('ok - clear errors, retry and late-response isolation');

  // The dedicated grid executes the unchanged renderer and reproduces all
  // collection cards, artwork, ordering and their actual fixture members.
  for (const width of [320, 375, 1280]) {
    const { context, page, errors } = await setup({ width, touch: width === 320 });
    await home(page);
    const capture = () => page.locator('#collections-row .collection-card').evaluateAll(nodes => nodes.map(node => ({
      id: Number(node.dataset.collectionId), name: node.querySelector('.collection-card-name').textContent,
      art: node.querySelector('img').getAttribute('src')
    })));
    const original = await capture();
    assert.deepEqual(original.map(item => item.id), collectionIds);
    await Promise.all([page.waitForURL('**/collections.html'), page.locator('#section-collections a', { hasText: 'See More' }).click()]);
    await page.waitForFunction(() => document.querySelectorAll('#collections-row .collection-card').length === 8);
    assert.deepEqual(await capture(), original, 'all names, ids, artwork and order come from the same renderer');
    assert.equal(await page.locator('#collections-row').evaluate(node => getComputedStyle(node).display), 'grid');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `${width}: page fits`);
    const card = page.locator('[data-collection-id="86311"]');
    await card.click();
    await page.waitForFunction(() => document.querySelectorAll('#collection-movies .movie-card').length === 2);
    assert.equal(await page.locator('#collection-panel-title').textContent(), 'Avengers Collection');
    await audit(page, 'main.collections-page');
    assert.deepEqual(await page.locator('#collection-movies .card-caption-title').allTextContents(),
      ['Part 86311 first', 'Part 86311 later']);
    assert.deepEqual(errors, []);
    if (width === 1280 && process.env.ZEUS_GLASS_SHOTS) await page.screenshot({ path: '/tmp/zeus-glass-collections.png', fullPage: true });
    await context.close();
  }
  console.log('ok - See More grid, original collection metadata and members on desktop/mobile');

  // Touch opens/pins the preview; long rails, page and controls fit narrow viewports.
  for (const width of [320, 375, 768]) {
    const { context, page, errors } = await setup({ width, touch: width < 500 });
    await home(page);
    const brand = page.locator('[data-studio-kind="company"][data-studio-id="5542"]');
    if (width < 500) await brand.tap(); else await brand.click();
    await waitStatus(page, 'Page 1 of 2');
    assert.equal(await page.locator('#studio-panel-title').textContent(), 'Toei Animation');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `${width}: no horizontal page overflow`);
    const dims = await page.locator('#studio-panel').boundingBox();
    assert.ok(dims.x >= 0 && dims.x + dims.width <= width + 1, `${width}: preview in viewport`);
    assert.equal(await page.locator('#studio-panel-note').evaluate(node => getComputedStyle(node).opacity), '1');
    if (process.env.ZEUS_GLASS_SHOTS) await page.locator('#section-studios').screenshot({ path: `/tmp/zeus-glass-studio-${width}.png` });
    assert.deepEqual(errors, []);
    await context.close();
  }
  console.log('ok - touch previews and narrow viewport geometry');

  // Both settings surfaces offer just Dark/Bright; saved custom colours and
  // unrelated settings survive switches. Glass alpha and text are independent.
  {
    const seed = { theme: 'dark', quality: '720p', autoplayNext: true,
      colors: { primary: '#a3e1cd', surface: '#292139', text: '#fef6da', muted: '#d1cbdd' } };
    const { context, page, errors } = await setup({ seed });
    await page.goto(base + '/settings.html');
    const radios = page.locator('main.settings-page [data-setting="theme"] input');
    assert.deepEqual(await radios.evaluateAll(nodes => nodes.map(node => node.value)), ['dark', 'bright']);
    assert.equal(await page.locator('main.settings-page [data-theme-color]').count(), 9);
    const before = await page.evaluate(() => ({ stored: JSON.parse(localStorage.getItem('zeus_settings')),
      glass: getComputedStyle(document.documentElement).getPropertyValue('--zeus-glass-rgb').trim() }));
    await page.locator('main.settings-page label:has(input[name="theme"][value="bright"])').click();
    assert.equal(await page.locator('html').getAttribute('data-theme'), 'bright');
    // Clicking a theme control can scroll this long page. The fast-scroll
    // guard temporarily makes the navbar solid, so capture only after its
    // normal gradient has stayed active beyond the 140ms settle interval.
    const afterHandle = await page.waitForFunction(() => {
      const navImage = getComputedStyle(document.querySelector('.zeus-navpill')).backgroundImage;
      const settled = document.body.dataset.scrollFast !== '1' && navImage.includes('linear-gradient');

      if (!settled) {
        window.__zeusGlassStableSince = null;
        return false;
      }

      const now = performance.now();
      if (window.__zeusGlassStableSince == null) {
        window.__zeusGlassStableSince = now;
        return false;
      }
      if (now - window.__zeusGlassStableSince < 180) return false;

      return {
        stored: JSON.parse(localStorage.getItem('zeus_settings')),
        glass: getComputedStyle(document.documentElement).getPropertyValue('--zeus-glass-rgb').trim(),
        surface: getComputedStyle(document.documentElement).getPropertyValue('--zeus-surface').trim(),
        bodyOpacity: getComputedStyle(document.body).opacity,
        navImage,
        navText: getComputedStyle(document.querySelector('.zeus-nav-search')).color,
        cardBackground: getComputedStyle(document.querySelector('.settings-card')).backgroundColor,
        cardText: getComputedStyle(document.querySelector('.settings-card-title')).color,
        cardMuted: getComputedStyle(document.querySelector('.settings-card-sub')).color,
        cardOpacity: getComputedStyle(document.querySelector('.settings-card-title')).opacity
      };
    }, null, { polling: 'raf' });
    const after = await afterHandle.jsonValue();
    await afterHandle.dispose();
    assert.notEqual(after.glass, before.glass, 'Bright raises the glass tone');
    assert.equal(after.surface, '#292139', 'custom surface setting is preserved');
    assert.equal(after.stored.quality, '720p'); assert.equal(after.stored.autoplayNext, true);
    for (const [name, value] of Object.entries(seed.colors)) assert.equal(after.stored.colors[name], value, name + ' is retained');
    assert.equal(after.bodyOpacity, '1'); assert.equal(after.cardOpacity, '1');
    await audit(page, 'main.settings-page');
    assert.match(after.cardBackground, /0\.7\)/);
    const cardSurface = rgbComponents(after.cardBackground).map(value => value * .7 + 255 * .3);
    for (const color of [after.cardText, after.cardMuted]) {
      assert.ok(contrast(rgbComponents(color), cardSurface) >= 4.5, 'settings text over bright artwork');
    }
    const stops = [...after.navImage.matchAll(/rgba\((\d+),\s*(\d+),\s*(\d+),\s*([\d.]+)\)/g)];
    assert.ok(stops.length >= 2, `expected both neutral-glass gradient stops: ${after.navImage}`);
    for (const stop of stops) {
      const alpha = Number(stop[4]);
      assert.ok(alpha >= .68 && alpha <= .73, `glass alpha ${alpha}`);
      const composite = [1, 2, 3].map(index => Number(stop[index]) * alpha + 255 * (1 - alpha));
      assert.ok(contrast(rgbComponents(after.navText), composite) >= 4.5, 'nav text over bright artwork');
    }
    await page.locator('.zeus-header-actions a[href="settings.html"]').click();
    const dialog = page.locator('#zeus-settings-modal');
    await dialog.waitFor({ state: 'visible' });
    assert.deepEqual(await dialog.locator('[data-setting="theme"] input').evaluateAll(nodes => nodes.map(node => node.value)), ['dark', 'bright']);
    assert.equal(await dialog.locator('[value="bright"]').isChecked(), true);
    await audit(page, '#zeus-settings-modal');
    await page.keyboard.press('Escape');
    await page.locator('main.settings-page label:has(input[name="theme"][value="dark"])').click();
    assert.equal(await page.locator('html').getAttribute('data-theme'), 'dark');
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('zeus_settings')).colors.surface), '#292139');
    if (process.env.ZEUS_GLASS_SHOTS) await page.screenshot({ path: '/tmp/zeus-glass-settings.png', fullPage: true });
    assert.deepEqual(errors, []);
    await context.close();
  }
  console.log('ok - Dark/Bright, opacity, contrast and custom preference preservation');

  // Native fragment navigation still reaches the last Genres section.
  {
    const { context, page, errors } = await setup({ width: 375 });
    await home(page);
    await page.locator('.zeus-navpill a[href="#section-genres"]').click();
    await page.waitForFunction(() => location.hash === '#section-genres' && !document.querySelector('.zeus-measure-rails'));
    assert.equal(await page.locator('#genre-row .genre-card').count(), 18);
    assert.equal(await page.locator('#genre-row .genre-card').first().getAttribute('href'), '/discover?genre=35');
    assert.deepEqual(errors, []);
    await context.close();
  }
  console.log('ok - last-position genre cards and navigation');
} finally {
  if (browser) await browser.close();
  if (server) await new Promise(resolve => server.close(resolve));
}
