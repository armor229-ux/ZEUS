/* Shared, local-only appearance preferences. No authentication or player state. */
(function () {
  'use strict';

  var key = 'zeus_settings';
  var choices = {
    accent: ['violet', 'gold', 'crimson', 'emerald', 'custom'],
    theme: ['dark', 'bright'],
    ambient: ['off', 'subtle', 'medium'],
    ambientTint: ['accent', 'violet', 'blue', 'rose', 'custom'],
    glass: ['soft', 'clear', 'solid'],
    logo: ['original', 'monochrome']
  };
  var defaults = { accent: 'violet', theme: 'dark', ambient: 'subtle', ambientTint: 'accent', glass: 'soft', logo: 'original', reduceMotion: false };
  var accentColors = { violet: '#beaaff', gold: '#f2d782', crimson: '#ff9da8', emerald: '#83e1c0' };
  var tintColors = { violet: '#ae94ff', blue: '#70a5eb', rose: '#e580b0' };
  var colorDefaults = {
    primary: '#beaaff', secondary: '#bfb0eb', ambient: '#ae94ff',
    surface: '#181a1e', text: '#f5f5f7', muted: '#b9bdc3',
    border: '#e1e4e8', button: '#d2c2f1', logo: '#b59af4'
  };
  var colorNames = Object.keys(colorDefaults);
  var current = null;
  var unsaved = null;

  // Both Settings surfaces share an in-memory fallback if storage is blocked.
  function rememberUnsaved(settings) {
    unsaved = settings ? Object.assign({}, settings, { colors: Object.assign({}, settings.colors) }) : null;
  }
  function pendingSettings() {
    return unsaved ? Object.assign({}, unsaved, { colors: Object.assign({}, unsaved.colors) }) : null;
  }

  function validHex(value, fallback) {
    return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value) ? value.toLowerCase() : fallback;
  }
  function channels(color) {
    return [parseInt(color.slice(1, 3), 16), parseInt(color.slice(3, 5), 16), parseInt(color.slice(5, 7), 16)];
  }
  function hexFromChannels(rgb) {
    return '#' + rgb.map(function (n) { return Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0'); }).join('');
  }
  function mix(first, second, amount) {
    var a = channels(first), b = channels(second);
    return hexFromChannels(a.map(function (n, i) { return n + (b[i] - n) * amount; }));
  }
  function luminance(color) {
    var rgb = channels(color).map(function (n) {
      var v = n / 255;
      return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
  }
  function contrast(first, second) {
    var a = luminance(first), b = luminance(second);
    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  }
  // Find the smallest adjustment toward a safe endpoint. The colour controls
  // remain expressive, while text cannot become unreadable on dark glass.
  function toward(color, endpoint, predicate) {
    if (predicate(color)) return color;
    var low = 0, high = 1;
    for (var i = 0; i < 22; i++) {
      var middle = (low + high) / 2;
      if (predicate(mix(color, endpoint, middle))) high = middle;
      else low = middle;
    }
    return mix(color, endpoint, Math.min(1, high + 0.002));
  }
  function readableOn(color, background, minimum) {
    return toward(color, '#ffffff', function (candidate) {
      return luminance(candidate) > luminance(background) && contrast(candidate, background) >= minimum;
    });
  }
  function safeSurface(color) {
    return toward(color, '#000000', function (candidate) { return contrast(candidate, '#ffffff') >= 10.5; });
  }
  // Bright lifts the same tinted glass, while preserving the saved custom
  // surface. Clamp only the rendered surface so opaque text stays legible
  // even when a translucent control overlays bright artwork.
  function glassSurface(color, theme) {
    var chosen = theme === 'bright' ? mix(color, '#4b495a', 0.55) : color;
    return toward(chosen, '#000000', function (candidate) {
      return contrast(mix(candidate, '#ffffff', 0.32), '#ffffff') >= 4.9;
    });
  }
  function safeButton(color) {
    var dark = '#17141e', light = '#ffffff';
    if (Math.max(contrast(color, dark), contrast(color, light)) >= 6) return color;
    var endpoint = contrast(color, dark) >= contrast(color, light) ? '#ffffff' : '#000000';
    return toward(color, endpoint, function (candidate) {
      return Math.max(contrast(candidate, dark), contrast(candidate, light)) >= 6;
    });
  }
  function onColor(background) {
    return contrast(background, '#17141e') >= contrast(background, '#ffffff') ? '#17141e' : '#ffffff';
  }

  function normalize(settings) {
    var input = settings && typeof settings === 'object' && !Array.isArray(settings) ? settings : {};
    var result = {};
    Object.keys(choices).forEach(function (name) {
      result[name] = choices[name].indexOf(input[name]) !== -1 ? input[name] : defaults[name];
    });
    result.reduceMotion = input.reduceMotion === true;
    var incoming = input.colors && typeof input.colors === 'object' && !Array.isArray(input.colors) ? input.colors : {};
    var colors = {};
    colorNames.forEach(function (name) {
      var fallback = name === 'primary' ? (accentColors[result.accent] || colorDefaults.primary) : colorDefaults[name];
      colors[name] = validHex(incoming[name], fallback);
    });
    colors.surface = safeSurface(colors.surface);
    // Preserve the existing palette contract for the underlying solid surface.
    // Actual translucent glass receives a separate contrast-safe rendering below.
    var lightestGlass = mix(colors.surface, '#ffffff', 0.18);
    colors.primary = readableOn(colors.primary, lightestGlass, 4.6);
    colors.secondary = readableOn(colors.secondary, lightestGlass, 4.6);
    colors.text = readableOn(colors.text, lightestGlass, 5);
    colors.muted = readableOn(colors.muted, lightestGlass, 4.6);
    colors.border = readableOn(colors.border, colors.surface, 3);
    colors.button = safeButton(colors.button);
    colors.logo = readableOn(colors.logo, lightestGlass, 3);
    result.colors = colors;
    return result;
  }

  function read() {
    // Storage can be readable but unwritable (for example, a full quota).
    // Keep the current preview consistent until a save or another tab wins.
    if (unsaved) return normalize(unsaved);
    try { return normalize(JSON.parse(localStorage.getItem(key) || '{}')); }
    catch (error) { return current ? normalize(current) : normalize({}); }
  }
  function ambientColor(value) {
    if (value.ambientTint === 'accent') return value.colors.primary;
    if (value.ambientTint === 'custom') return value.colors.ambient;
    return tintColors[value.ambientTint] || value.colors.primary;
  }
  function apply(settings) {
    var value = normalize(settings);
    var root = document.documentElement;
    var colors = value.colors;
    var glass = glassSurface(colors.surface, value.theme);
    // Clear is the least opaque choice (68%); use white artwork as the
    // conservative backdrop without changing the saved custom colours.
    var lightestGlass = mix(glass, '#ffffff', 0.32);
    current = value;
    root.setAttribute('data-accent', value.accent);
    root.setAttribute('data-theme', value.theme);
    root.setAttribute('data-ambient', value.ambient);
    root.setAttribute('data-ambient-tint', value.ambientTint);
    root.setAttribute('data-glass', value.glass);
    root.setAttribute('data-logo', value.logo);
    if (value.reduceMotion) root.setAttribute('data-reduce-motion', '1');
    else root.removeAttribute('data-reduce-motion');

    // Only validated hex colours and numeric channels are written to CSS.
    var properties = {
      '--zeus-accent': colors.primary,
      '--zeus-accent-core': mix(colors.primary, '#ffffff', 0.28),
      '--zeus-accent-rgb': channels(colors.primary).join(', '),
      '--zeus-on-accent': onColor(colors.primary),
      '--zeus-secondary': colors.secondary,
      '--zeus-secondary-rgb': channels(colors.secondary).join(', '),
      '--zeus-ambient-rgb': channels(ambientColor(value)).join(', '),
      '--zeus-surface': colors.surface,
      '--zeus-surface-rgb': channels(colors.surface).join(', '),
      '--zeus-glass-rgb': channels(glass).join(', '),
      '--zeus-glass-text': readableOn(colors.text, lightestGlass, 4.6),
      '--zeus-glass-muted': readableOn(colors.muted, lightestGlass, 4.6),
      '--zeus-text': colors.text,
      '--zeus-muted': colors.muted,
      '--zeus-border-rgb': channels(colors.border).join(', '),
      '--zeus-button': colors.button,
      '--zeus-on-button': onColor(colors.button),
      '--zeus-logo-mark': value.logo === 'monochrome' ? '#d6d3dc' : colors.logo
    };
    Object.keys(properties).forEach(function (name) { root.style.setProperty(name, properties[name]); });
    window.dispatchEvent(new CustomEvent('zeus-theme-change', { detail: value }));
    return value;
  }

  function selectAccent(settings, name) {
    if (!accentColors[name]) return settings;
    var value = normalize(settings);
    value.accent = name;
    value.colors.primary = accentColors[name];
    return Object.assign(settings, normalize(value));
  }
  function setColor(settings, name, color) {
    if (colorNames.indexOf(name) === -1) return settings;
    var value = normalize(settings);
    value.colors[name] = validHex(color, value.colors[name]);
    if (name === 'primary') value.accent = 'custom';
    if (name === 'ambient') value.ambientTint = 'custom';
    if (name === 'logo') value.logo = 'original';
    return Object.assign(settings, normalize(value));
  }
  function resetAppearance(settings) {
    var value = normalize({ reduceMotion: settings.reduceMotion });
    return Object.assign(settings, value);
  }
  function syncColors(container, settings) {
    if (!container) return;
    var value = normalize(settings);
    container.querySelectorAll('[data-theme-color]').forEach(function (input) {
      var name = input.dataset.themeColor;
      var color = name === 'ambient' ? ambientColor(value) : value.colors[name];
      if (!color) return;
      input.value = color;
      var label = container.querySelector('[data-color-value="' + name + '"]');
      if (label) label.textContent = color.toUpperCase();
    });
  }
  function syncAppearance(container, settings) {
    if (!container) return;
    var value = normalize(settings);
    container.querySelectorAll('.zeus-segment[data-setting], .zeus-swatches[data-setting]').forEach(function (group) {
      var name = group.dataset.setting;
      if (!Object.prototype.hasOwnProperty.call(choices, name)) return;
      group.querySelectorAll('input[type="radio"]').forEach(function (radio) { radio.checked = radio.value === value[name]; });
    });
    container.querySelectorAll('select[data-setting]').forEach(function (select) {
      if (Object.prototype.hasOwnProperty.call(choices, select.dataset.setting)) select.value = value[select.dataset.setting];
    });
    var motion = container.querySelector('input[type="checkbox"][data-setting="reduceMotion"]');
    if (motion) motion.checked = value.reduceMotion;
    syncColors(container, value);
  }
  function bindColors(container, handlers) {
    if (!container) return;
    var status = container.querySelector('[data-theme-status]');
    container.querySelectorAll('[data-theme-color]').forEach(function (input) {
      input.addEventListener('input', function () {
        var settings = setColor(handlers.load(), input.dataset.themeColor, input.value);
        var saved = handlers.save(settings);
        handlers.apply(settings);
        handlers.sync(settings);
        if (status) status.textContent = saved ? 'Appearance saved in this browser.' : 'Preview only: browser storage is unavailable.';
      });
    });
    var reset = container.querySelector('[data-theme-reset]');
    if (reset) reset.addEventListener('click', function () {
      var settings = resetAppearance(handlers.load());
      var saved = handlers.save(settings);
      handlers.apply(settings);
      handlers.sync(settings);
      if (status) status.textContent = saved ? 'Appearance reset to defaults.' : 'Defaults previewed; browser storage is unavailable.';
    });
  }

  window.ZeusTheme = { read: read, normalize: normalize, apply: apply, selectAccent: selectAccent,
    setColor: setColor, resetAppearance: resetAppearance, syncColors: syncColors, syncAppearance: syncAppearance,
    bindColors: bindColors, rememberUnsaved: rememberUnsaved, pendingSettings: pendingSettings,
    current: function () { return current ? normalize(current) : normalize({}); } };
  apply(read());

  // Mark the first page in a tab before the body is painted. If storage is
  // unavailable, fail open: show the logo normally instead of replaying it.
  (function startBrandIntro() {
    var root = document.documentElement;
    var seenKey = 'zeus_brand_intro_seen_v1';
    try {
      if (sessionStorage.getItem(seenKey) === '1') return;
      sessionStorage.setItem(seenKey, '1');
      if (sessionStorage.getItem(seenKey) !== '1') return;
    } catch (error) { return; }
    if (root.hasAttribute('data-reduce-motion') ||
        (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches)) return;
    root.classList.add('zeus-brand-intro');
    function cleanup() { root.classList.remove('zeus-brand-intro'); }
    function scheduleCleanup() { window.setTimeout(cleanup, 650); }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', scheduleCleanup, { once: true });
    else scheduleCleanup();
    window.addEventListener('pageshow', function (event) { if (event.persisted) cleanup(); });
  })();

  window.addEventListener('storage', function (event) {
    if (event.key === key || event.key === null) {
      rememberUnsaved(null);
      apply(read());
    }
  });
})();
