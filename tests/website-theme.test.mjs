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
  const attributes = new Map();
  const listeners = new Map();
  const events = [];
  let stored = raw;
  const document = { documentElement: {
    setAttribute(name, value) { attributes.set(name, value); },
    removeAttribute(name) { attributes.delete(name); }
  } };
  const window = {
    dispatchEvent(event) { events.push(event); },
    addEventListener(type, fn) { listeners.set(type, fn); }
  };
  const localStorage = { getItem() { if (blocked) throw Error('blocked'); return stored; } };
  class CustomEvent { constructor(type, options) { this.type = type; this.detail = options.detail; } }
  vm.runInNewContext(source, { document, window, localStorage, CustomEvent });
  return { window, attributes, listeners, events, getStored: () => stored, setStored: value => { stored = value; } };
}
const plain = value => JSON.parse(JSON.stringify(value));

test('purple appearance has safe defaults, including when storage is blocked or corrupt', () => {
  for (const [raw, blocked] of [[null, false], ['{broken', false], [null, true], ['[]', false]]) {
    const env = boot(raw, blocked);
    assert.deepEqual(plain(env.window.ZeusTheme.read()), {
      accent: 'violet', theme: 'dark', ambient: 'subtle', ambientTint: 'accent',
      glass: 'soft', logo: 'original', reduceMotion: false
    });
    assert.equal(env.attributes.get('data-accent'), 'violet');
    assert.equal(env.attributes.get('data-logo'), 'original');
    assert.equal(env.getStored(), raw, 'reading does not migrate or rewrite data');
  }
});

test('only enumerated theme values and the boolean motion setting are applied', () => {
  const raw = JSON.stringify({ accent: 'url(unsafe)', theme: 'unexpected', ambient: -1, ambientTint: '<svg>',
    glass: 'bad', logo: 'replacement', reduceMotion: 'true' });
  const env = boot(raw);
  assert.deepEqual(plain(env.window.ZeusTheme.read()), {
    accent: 'violet', theme: 'dark', ambient: 'subtle', ambientTint: 'accent',
    glass: 'soft', logo: 'original', reduceMotion: false
  });
  assert.equal(env.getStored(), raw);
  env.setStored(JSON.stringify({ accent: 'emerald', theme: 'amoled', ambient: 'off', ambientTint: 'blue',
    glass: 'solid', logo: 'monochrome', reduceMotion: true }));
  env.listeners.get('storage')({ key: 'zeus_settings' });
  assert.equal(env.attributes.get('data-accent'), 'emerald');
  assert.equal(env.attributes.get('data-theme'), 'amoled');
  assert.equal(env.attributes.get('data-ambient'), 'off');
  assert.equal(env.attributes.get('data-ambient-tint'), 'blue');
  assert.equal(env.attributes.get('data-glass'), 'solid');
  assert.equal(env.attributes.get('data-logo'), 'monochrome');
  assert.equal(env.attributes.get('data-reduce-motion'), '1');
  assert.equal(env.events.at(-1).type, 'zeus-theme-change');
  env.window.ZeusTheme.apply({ reduceMotion: false });
  assert.equal(env.attributes.has('data-reduce-motion'), false);
});

test('every shipped HTML route loads the same local theme before body content', () => {
  const pages = ['account.html', 'anime.html', 'browse.html', 'dmca.html', 'genre.html', 'index.html',
    'login.html', 'movie.html', 'party.html', 'privacy.html', 'search.html', 'settings.html',
    'terms.html', 'tv.html', 'watch.html', 'watchlist.html'];
  for (const name of pages) {
    const page = read(name);
    assert.ok(page.indexOf('zeus-theme.css?v=1') < page.indexOf('</head>'), name);
    assert.ok(page.indexOf('zeus-theme.js?v=1') < page.indexOf('</head>'), name);
  }
});

test('the official wordmark remains byte-for-byte unchanged and glass has a solid fallback', () => {
  const digest = crypto.createHash('sha256').update(fs.readFileSync(path.join(root, 'logo.svg'))).digest('hex');
  assert.equal(digest, '8360c79703ea7f28b36a125aa818ac37c0a4261e90a436cbe9da821b67431a03');
  assert.match(css, /@supports not \(\(backdrop-filter: blur\(1px\)\)/);
  assert.match(css, /--zeus-glass-solid/);
  assert.match(css, /data-logo="monochrome"/);
  assert.doesNotMatch(read('api.js'), /getImageData\s*\(/, 'art lighting does not sample cross-origin pixels');
});

test('homepage removes only the identified language rails and unsupported quality claim', () => {
  const html = read('index.html');
  assert.doesNotMatch(html, /id="section-(?:arabic|turkish)"/);
  assert.doesNotMatch(html, /id="hero-(?:dots|prev|next)"/);
  assert.doesNotMatch(html, /Recently added in 4K/i);
  assert.match(html, /aria-label="Featured movies and TV shows"/);
  assert.match(html, /id="genre-jump"/);
  assert.match(read('index.js'), /HERO_BACKDROP_SIZE = 'original'/);
  assert.match(read('api.js'), /function discoverMoviesByLanguage/); // catalog/data behavior is retained
});
