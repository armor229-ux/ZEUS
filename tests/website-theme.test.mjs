// Local theme and asset-contract regressions; no service access is required.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const read = name => fs.readFileSync(path.join(root, name), 'utf8');
const source = read('zeus-theme.js');
const css = read('zeus-theme.css');

function boot(raw, blocked = false) {
  const attributes = new Map(), properties = new Map(), listeners = new Map(), events = [];
  let stored = raw;
  const document = { readyState: 'loading', addEventListener() {}, documentElement: {
    setAttribute(name, value) { attributes.set(name, value); },
    removeAttribute(name) { attributes.delete(name); },
    hasAttribute(name) { return attributes.has(name); },
    style: { setProperty(name, value) { properties.set(name, value); } }
  } };
  const window = {
    dispatchEvent(event) { events.push(event); },
    addEventListener(type, fn) { listeners.set(type, fn); }
  };
  const localStorage = { getItem() { if (blocked) throw Error('blocked'); return stored; } };
  class CustomEvent { constructor(type, options) { this.type = type; this.detail = options.detail; } }
  vm.runInNewContext(source, { document, window, localStorage, CustomEvent });
  return { window, attributes, properties, listeners, events, getStored: () => stored, setStored: value => { stored = value; } };
}
const plain = value => JSON.parse(JSON.stringify(value));
const defaults = {
  accent: 'violet', theme: 'dark', ambient: 'subtle', ambientTint: 'accent',
  glass: 'soft', logo: 'original', seasonalEffect: 'auto', reduceMotion: false,
  colors: { primary: '#beaaff', secondary: '#bfb0eb', ambient: '#ae94ff', surface: '#181a1e',
    text: '#f5f5f7', muted: '#b9bdc3', border: '#e1e4e8', button: '#d2c2f1', logo: '#b59af4' }
};
const channels = color => [1, 3, 5].map(index => parseInt(color.slice(index, index + 2), 16));
function contrast(first, second) {
  const luminance = color => {
    const [r, g, b] = channels(color).map(n => {
      const value = n / 255;
      return value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4;
    });
    return .2126 * r + .7152 * g + .0722 * b;
  };
  const a = luminance(first), b = luminance(second);
  return (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
}
function overWhite(color, amount) {
  return '#' + channels(color).map(n => Math.round(n + (255 - n) * amount).toString(16).padStart(2, '0')).join('');
}

test('appearance has safe neutral defaults, including when storage is blocked or corrupt', () => {
  for (const [raw, blocked] of [[null, false], ['{broken', false], [null, true], ['[]', false]]) {
    const env = boot(raw, blocked);
    assert.deepEqual(plain(env.window.ZeusTheme.read()), defaults);
    assert.equal(env.attributes.get('data-accent'), 'violet');
    assert.equal(env.attributes.get('data-logo'), 'original');
    assert.equal(env.attributes.get('data-seasonal-effect'), 'auto');
    assert.equal(env.properties.get('--zeus-logo-mark'), defaults.colors.logo);
    assert.equal(env.getStored(), raw, 'reading does not migrate or rewrite data');
  }
});

test('only enumerated settings and validated hex colours reach the document', () => {
  const raw = JSON.stringify({ accent: 'url(unsafe)', theme: 'unexpected', ambient: -1, ambientTint: '<svg>',
    glass: 'bad', logo: 'replacement', seasonalEffect: 'url(unsafe)', reduceMotion: 'true', colors: { primary: 'red; background:url(evil)', surface: '#fff' } });
  const env = boot(raw);
  assert.deepEqual(plain(env.window.ZeusTheme.read()), defaults);
  assert.equal(env.getStored(), raw);
  for (const [key, value] of env.properties) {
    assert.match(value, key.endsWith('-rgb') ? /^\d{1,3}, \d{1,3}, \d{1,3}$/ : /^#[0-9a-f]{6}$/);
  }
  env.setStored(JSON.stringify({ accent: 'emerald', theme: 'amoled', ambient: 'off', ambientTint: 'blue',
    glass: 'solid', logo: 'monochrome', seasonalEffect: 'leaves', reduceMotion: true }));
  env.listeners.get('storage')({ key: 'zeus_settings' });
  assert.equal(env.attributes.get('data-accent'), 'emerald');
  assert.equal(env.attributes.get('data-theme'), 'dark', 'legacy AMOLED resolves to Dark without rewriting storage');
  assert.equal(env.attributes.get('data-ambient'), 'off');
  assert.equal(env.attributes.get('data-ambient-tint'), 'blue');
  assert.equal(env.attributes.get('data-glass'), 'solid');
  assert.equal(env.attributes.get('data-logo'), 'monochrome');
  assert.equal(env.attributes.get('data-seasonal-effect'), 'leaves');
  assert.equal(env.attributes.get('data-reduce-motion'), '1');
  assert.equal(env.properties.get('--zeus-logo-mark'), '#d6d3dc');
  assert.equal(env.events.at(-1).type, 'zeus-theme-change');
  env.window.ZeusTheme.apply({ theme: 'bright', reduceMotion: false });
  assert.equal(env.attributes.get('data-theme'), 'bright');
  assert.equal(env.attributes.has('data-reduce-motion'), false);
});

test('custom palette values remain legible even over the lightest supported glass', () => {
  const env = boot(null), theme = env.window.ZeusTheme;
  const colors = ['#000000', '#ffffff', '#ff0000', '#00ff00', '#0000ff', '#777777', '#f4b54a', '#258ab7'];
  for (const surface of colors) for (const selected of colors) {
    const value = theme.apply({ colors: { primary: selected, secondary: selected, surface,
      text: selected, muted: selected, border: selected, button: selected, logo: selected } });
    const c = value.colors, lightest = overWhite(c.surface, .18);
    assert.ok(contrast(c.surface, '#ffffff') >= 10.5, surface + ': dark surface');
    for (const name of ['primary', 'secondary', 'muted']) {
      assert.ok(contrast(c[name], lightest) >= 4.6, `${surface} ${selected}: ${name}`);
    }
    assert.ok(contrast(c.text, lightest) >= 5, `${surface} ${selected}: text`);
    assert.ok(contrast(c.border, c.surface) >= 3, `${surface} ${selected}: border`);
    assert.ok(contrast(c.logo, lightest) >= 3, `${surface} ${selected}: logo`);
    assert.ok(contrast(c.button, env.properties.get('--zeus-on-button')) >= 6, `${surface} ${selected}: button`);
    assert.ok(contrast(c.primary, env.properties.get('--zeus-on-accent')) >= 4.5, `${surface} ${selected}: navigation`);
    assert.deepEqual(plain(theme.normalize(value)), plain(value), 'normalization is stable on reload');
  }
});

test('Dark and Bright glass text remains readable on the clearest glass over white artwork', () => {
  const env = boot(null), theme = env.window.ZeusTheme;
  const colors = ['#000000', '#ffffff', '#ff0000', '#00ff00', '#0000ff', '#777777', '#f4b54a', '#258ab7'];
  for (const mode of ['dark', 'bright']) for (const surface of colors) for (const selected of colors) {
    theme.apply({ theme: mode, glass: 'clear', colors: { surface, text: selected, muted: selected } });
    const glass = '#' + env.properties.get('--zeus-glass-rgb').split(', ').map(n => Number(n).toString(16).padStart(2, '0')).join('');
    const background = overWhite(glass, .32); // Clear is 68% opaque.
    for (const name of ['--zeus-glass-text', '--zeus-glass-muted']) {
      const ratio = contrast(env.properties.get(name), background);
      assert.ok(ratio >= 4.5, `${mode} ${surface} ${selected} ${name}: ${ratio}`);
    }
  }
});

test('custom controls, reset and in-memory fallback preserve non-appearance settings', () => {
  const env = boot(null), theme = env.window.ZeusTheme;
  const settings = { ...defaults, colors: { ...defaults.colors }, quality: '720p', autoplayNext: true, reduceMotion: true };
  theme.setColor(settings, 'primary', '#83e1c0');
  assert.equal(settings.accent, 'custom');
  assert.equal(settings.colors.primary, '#83e1c0');
  theme.setColor(settings, 'ambient', '#341234');
  assert.equal(settings.ambientTint, 'custom');
  assert.equal(settings.colors.ambient, '#341234');
  theme.selectAccent(settings, 'violet');
  assert.equal(settings.accent, 'violet');
  assert.equal(settings.colors.primary, defaults.colors.primary);
  theme.rememberUnsaved(settings);
  assert.equal(theme.read().colors.ambient, '#341234', 'an unwritable but readable storage still previews the latest value');
  const pending = theme.pendingSettings();
  pending.colors.ambient = '#000000';
  assert.equal(theme.pendingSettings().colors.ambient, '#341234', 'pending state is copied');
  theme.resetAppearance(settings);
  assert.equal(settings.quality, '720p');
  assert.equal(settings.autoplayNext, true);
  assert.equal(settings.reduceMotion, true);
  assert.deepEqual(plain(settings.colors), defaults.colors);
  env.setStored(JSON.stringify({ accent: 'gold' }));
  env.listeners.get('storage')({ key: 'zeus_settings' });
  assert.equal(theme.pendingSettings(), null);
  assert.equal(theme.read().accent, 'gold', 'cross-tab update supersedes an unsaved preview');
});

test('every shipped HTML route loads a versioned local theme before body content', () => {
  const pages = ['account.html', 'anime.html', 'browse.html', 'collections.html', 'dmca.html', 'genre.html', 'index.html',
    'login.html', 'movie.html', 'party.html', 'privacy.html', 'search.html', 'settings.html',
    'terms.html', 'tv.html', 'watch.html', 'watchlist.html'];
  for (const name of pages) {
    const page = read(name), end = page.indexOf('</head>');
    // The shared appearance also powers Settings on the separate party page.
    for (const asset of ['zeus-theme.css?v=10', 'zeus-theme.js?v=7']) {
      assert.ok(page.indexOf(asset) >= 0 && page.indexOf(asset) < end, name + ': ' + asset);
    }
    assert.ok(page.includes('logo.svg?v=2'), name + ': versioned official logo');
  }
  const settings = read('settings.html');
  assert.match(settings, /id="appearance-seasonal-effect" data-setting="seasonalEffect"/);
  for (const option of ['auto', 'snow', 'leaves', 'off']) assert.match(settings, new RegExp('option value="' + option + '"'));
});

test('seasonal effects use one viewport overlay with cached control collisions and safe animation guards', () => {
  const effect = source.slice(source.indexOf('// One transparent, non-interactive viewport canvas'));
  assert.ok(effect.includes('requestAnimationFrame'));
  assert.ok(effect.includes('cancelAnimationFrame'));
  assert.ok(effect.includes('IntersectionObserver'));
  assert.ok(effect.includes('ResizeObserver'));
  assert.ok(effect.includes('recordSnowCap'));
  assert.ok(effect.includes("document.hidden"));
  assert.ok(effect.includes("prefers-reduced-motion: reduce"));
  assert.doesNotMatch(effect, /\b(?:fetch|XMLHttpRequest|WebSocket|Image)\b/);
  assert.match(css, /#zeus-seasonal-canvas[\s\S]*?pointer-events:\s*none/);
  assert.match(css, /#zeus-seasonal-canvas[\s\S]*?z-index:\s*2147483000/);
  assert.match(css, /#zeus-seasonal-canvas[\s\S]*?height:\s*100dvh/);
});

test('official mark geometry and white wordmark are preserved, with a purple fallback and solid glass fallback', () => {
  const logo = read('logo.svg'), icon = read('favicon.svg');
  const mark = 'M40 4 14 46h17.5L24 80l34-46H39.5L48.5 4z';
  const iconMark = 'M56 12 26 56h17L38 88l36-44H56.5L64 12z';
  assert.match(logo, /viewBox="0 0 360 84" width="360" height="84"/);
  assert.ok(logo.includes(`d="${mark}"`));
  assert.match(logo, /<text x="72" y="60"[\s\S]*?font-size="52"[\s\S]*?font-weight="900"[\s\S]*?letter-spacing="1\.5"[\s\S]*?>ZEUS<\/text>/);
  assert.match(logo, /id="textGrad"[\s\S]*?stop-color="#FFFFFF"[\s\S]*?stop-color="#F4F0DC"/);
  // Only the bolt is recoloured: preserve the original wordmark's text,
  // gradient and filter byte-for-byte, including its font and proportions.
  const wordmark = [logo.match(/<linearGradient id="textGrad"[\s\S]*?<\/linearGradient>/)[0],
    logo.match(/<filter id="textGlow"[\s\S]*?<\/filter>/)[0],
    logo.match(/<text x="72" y="60"[\s\S]*?<\/text>/)[0]].join('\n');
  assert.equal(crypto.createHash('sha256').update(wordmark).digest('hex'),
    'a5b0bce420893241d3fa47eff1bdf80cb421d4fc9fe44c7fed0a8dbffd518847');
  assert.match(logo, /id="boltGrad"[\s\S]*?stop-color="#B59AF4"/);
  assert.match(icon, /viewBox="0 0 100 100"/);
  assert.ok(icon.includes(`d="${iconMark}"`));
  assert.ok(css.includes(mark) && css.includes(iconMark), 'the mask uses the original paths');
  assert.match(css, /@supports not \(\(backdrop-filter: blur\(1px\)\)/);
  assert.match(css, /--zeus-glass-solid/);
  assert.match(css, /data-logo="monochrome"/);
  assert.doesNotMatch(read('api.js'), /getImageData\s*\(/, 'art lighting does not sample cross-origin pixels');
});

test('homepage replaces the provider promotion with catalog-backed movie shelves without changing Vidora playback', () => {
  const html = read('index.html'), script = read('index.js');
  assert.doesNotMatch(html, /Only on\s*(?:<[^>]+>\s*)?Vidora/i);
  assert.doesNotMatch(html, /id="provider-(?:section|tabs|row)"/);
  for (const id of ['tonight-picks-row', 'worth-watch-row', 'keep-exploring-row']) assert.ok(html.includes(`id="${id}"`));
  assert.match(script, /fetcher: getPopularMovies/);
  assert.match(script, /fetcher: getTopRatedMovies/);
  assert.match(script, /fetcher: \(\) => discoverByGenre\(12\)/);
  assert.match(script, /createMovieCard|loadSection/);
  assert.match(read('watch.js'), /https:\/\/vidora\.ac\/movie\/\$\{id\}/);
  assert.match(read('watch.js'), /https:\/\/vidora\.ac\/tv\/\$\{id\}\/\$\{s\}\/\$\{e\}/);
  assert.doesNotMatch(html, /id="section-(?:arabic|turkish)"/);
  assert.doesNotMatch(html, /id="hero-(?:dots|prev|next)"/);
  assert.doesNotMatch(html, /Recently added in 4K/i);
  assert.match(html, /aria-label="Featured movies and TV shows"/);
  assert.doesNotMatch(html, /id="genre-jump"|genre-subsection|href="\/genre"/);
  assert.match(html, /id="section-genres"/);
  assert.match(html, /id="genre-row"/);
  assert.match(html, /id="more-films-row"/);
  assert.match(script, /MORE_FILM_SOURCES = \[35, 28, 18, 27, 10749, 12, 878, 53\]/);
  assert.match(script, /HERO_BACKDROP_SIZE = 'original'/);
  assert.match(read('api.js'), /function discoverMoviesByLanguage/);
});
