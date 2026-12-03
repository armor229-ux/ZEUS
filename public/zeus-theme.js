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
    logo: ['original', 'monochrome'],
    seasonalEffect: ['auto', 'snow', 'leaves', 'off', 'christmas', 'halloween', 'spring', 'summer', 'autumn']
  };
  var defaults = { accent: 'violet', theme: 'dark', ambient: 'subtle', ambientTint: 'accent', glass: 'soft', logo: 'original', seasonalEffect: 'auto', reduceMotion: false };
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
    root.setAttribute('data-seasonal-effect', value.seasonalEffect);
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

  // One transparent, non-interactive viewport canvas adds seasonal particles
  // above the existing page paint. Snow collision geometry is cached and only
  // refreshed in batches as controls enter, move through, or leave the viewport.
  function initSeasonalEffect() {
    var root = document.documentElement;
    var motionQuery = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
    var canvas = null, context = null, particles = [];
    var mode = 'off', frameId = 0, lastFrameAt = 0, elapsed = 0;
    var width = 0, height = 0, pixelRatio = 1;
    var controls = [], visibleControls = new Set(), targetControls = new Set();
    var controlRects = [], controlByElement = new Map(), collisionGrid = Object.create(null);
    var snowCaps = [], collisionPass = 0;
    var bats = [], sparkles = [], lastSparkleAt = 0;
    var sleigh = { active: false, x: -260, y: 80, next: 14 + Math.random() * 12 };
    /* Logo Santa (Christmas only, same engine as the sleigh): a small
       Santa who pops up above the ZEUS logo once in a while, peeks for
       a few seconds, then ducks back up. Occasional, never constant:
       first peek ~26-44s after snow mode starts, then every ~45-70s.
       Drawn on this same canvas, so no new layer, no new loop, and it
       only ever runs while mode is 'snow' (Dec-Jan auto, or Christmas
       setting) — off / reduced-motion / other seasons never see it. */
    var logoSanta = { active: false, t: 0, next: 26 + Math.random() * 18 };
    var geometryTimer = 0, geometryFrame = 0, lastGeometryAt = 0;
    var intersectionObserver = null, resizeObserver = null, mutationObserver = null;
    var observedControls = new Set(), hasIntersectionSnapshot = false, geometryTracking = false;
    var collisionCellSize = 112, geometryIntervalMs = 72;
    var controlSelector = 'button, input[type="button"], input[type="submit"], [role="button"], ' +
      'a.btn, a.button, a.nav-link, nav a, .zeus-nav-item, .zeus-action-btn, .nav-item';

    function selectedMode() {
      var setting = current ? current.seasonalEffect : defaults.seasonalEffect;
      if (setting === 'christmas' || setting === 'snow') return 'snow';
      if (setting === 'autumn' || setting === 'leaves') return 'leaves';
      if (setting === 'halloween' || setting === 'spring' || setting === 'summer') return setting;
      if (setting === 'off') return 'off';
      var month = new Date().getMonth();
      if (month === 9) return 'halloween';
      if (month === 11 || month <= 1) return 'snow';
      if (month >= 2 && month <= 4) return 'spring';
      if (month >= 5 && month <= 7) return 'summer';
      return 'leaves';
    }
    function motionIsReduced() {
      return root.hasAttribute('data-reduce-motion') || !!(motionQuery && motionQuery.matches);
    }
    function lowPowerDevice() {
      var memory = Number(navigator.deviceMemory) || 0;
      var cores = Number(navigator.hardwareConcurrency) || 0;
      var connection = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
      return window.innerWidth <= 640 || (memory > 0 && memory <= 4) || (cores > 0 && cores <= 4) ||
        !!(connection && connection.saveData);
    }
    function particleLimit() {
      var lowPower = lowPowerDevice();
      var area = width * height;
      if (mode === 'snow') {
        return Math.max(lowPower ? 12 : 20, Math.min(lowPower ? 32 : 88,
          Math.ceil(area / (lowPower ? 19000 : 16000))));
      }
      if (mode === 'summer') {
        return Math.max(lowPower ? 8 : 14, Math.min(lowPower ? 22 : 40,
          Math.ceil(area / 32000)));
      }
      var minimum = lowPower ? 10 : 18;
      var maximum = lowPower ? 30 : 68;
      var divisor = lowPower ? 24000 : 18000;
      return Math.max(minimum, Math.min(maximum, Math.ceil(area / divisor)));
    }
    function createParticle() {
      var leaf = mode === 'leaves' || mode === 'spring' || mode === 'halloween';
      var depth = leaf ? 0 : Math.random();
      var palette = mode === 'spring' ? ['#f7c6d9', '#f9e3ec', '#ffffff', '#f2b8c6']
        : mode === 'halloween' ? ['#ff8c1a', '#e86a10', '#7a4a9e', '#3a2b4d']
        : ['#d6a574', '#c98b70', '#b6bd8b'];
      var snowSize = 0.72 + depth * 1.72;
      return {
        x: Math.random() * width,
        y: leaf ? Math.random() * height : Math.random() * (height * 1.18) - height * 0.18,
        size: leaf ? 2.2 + Math.random() * 1.6 : (mode === 'summer' ? 0.9 + Math.random() * 1.2 : snowSize),
        speed: leaf ? 9 + Math.random() * 11 : (mode === 'summer' ? 4 + Math.random() * 6 : 17 + depth * 42),
        drift: (Math.random() - 0.5) * (leaf ? 11 : 7),
        sway: leaf ? 2 + Math.random() * 5 : 1.2 + Math.random() * 3.8,
        phase: Math.random() * Math.PI * 2,
        rate: 0.35 + Math.random() * 0.7,
        angle: Math.random() * Math.PI * 2,
        spin: (Math.random() - 0.5) * 0.7,
        alpha: leaf ? 0.13 + Math.random() * 0.09 : 0.19 + depth * 0.25,
        color: palette[Math.floor(Math.random() * palette.length)],
        depth: depth,
        crystal: !leaf && depth > 0.72 && Math.random() < 0.17,
        resting: 0,
        slide: 0
      };
    }
    function resetParticles() {
      particles = [];
      var count = particleLimit();
      for (var i = 0; i < count; i++) particles.push(createParticle());
      snowCaps = [];
      bats = [];
      if (mode === 'halloween') {
        for (var b = 0; b < 3; b++) bats.push({ x: Math.random() * width,
          baseY: 40 + Math.random() * 90, speed: 55 + Math.random() * 45,
          phase: Math.random() * Math.PI * 2, size: 7 + Math.random() * 4 });
      }
    }
    function resizeCanvas() {
      if (!canvas || !context) return false;
      var viewport = window.visualViewport;
      var nextWidth = Math.max(1, Math.round(window.innerWidth || root.clientWidth || 1));
      var nextHeight = Math.max(1, Math.round((viewport && viewport.height) || window.innerHeight || root.clientHeight || 1));
      var dpr = Number(window.devicePixelRatio) || 1;
      var nextRatio = Math.min(dpr, lowPowerDevice() ? 1 : 1.5);
      if (nextWidth === width && nextHeight === height && nextRatio === pixelRatio && canvas.width > 0) return false;
      width = nextWidth;
      height = nextHeight;
      pixelRatio = nextRatio;
      canvas.width = Math.max(1, Math.round(width * pixelRatio));
      canvas.height = Math.max(1, Math.round(height * pixelRatio));
      context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
      resetParticles();
      return true;
    }
    function visibleControl(element) {
      if (!element || !element.isConnected || element === canvas || element.disabled ||
          element.getAttribute('aria-hidden') === 'true') return false;
      var style = window.getComputedStyle(element);
      return style.display !== 'none' && style.visibility !== 'hidden' && style.pointerEvents !== 'none' &&
        Number(style.opacity || 1) > 0.02;
    }
    function clearPendingGeometry() {
      if (geometryTimer) window.clearTimeout(geometryTimer);
      if (geometryFrame) window.cancelAnimationFrame(geometryFrame);
      geometryTimer = geometryFrame = 0;
    }
    function scheduleGeometryRefresh() {
      if (!canvas || mode !== 'snow' || document.hidden || !geometryTracking || geometryTimer || geometryFrame) return;
      var remaining = Math.max(0, geometryIntervalMs - (performance.now() - lastGeometryAt));
      if (remaining > 0) {
        geometryTimer = window.setTimeout(function () {
          geometryTimer = 0;
          if (canvas && mode === 'snow' && !document.hidden) {
            geometryFrame = window.requestAnimationFrame(refreshControlGeometry);
          }
        }, remaining);
      } else geometryFrame = window.requestAnimationFrame(refreshControlGeometry);
    }
    function syncControlTargets() {
      if (!document.body || !geometryTracking) return;
      var matches = document.querySelectorAll(controlSelector);
      var next = new Set(matches);
      targetControls.forEach(function (element) {
        if (next.has(element)) return;
        if (intersectionObserver) intersectionObserver.unobserve(element);
        if (resizeObserver) resizeObserver.unobserve(element);
        observedControls.delete(element);
        visibleControls.delete(element);
      });
      next.forEach(function (element) {
        if (targetControls.has(element)) return;
        if (intersectionObserver) intersectionObserver.observe(element);
        else visibleControls.add(element);
      });
      targetControls = next;
      controls = Array.from(next);
      scheduleGeometryRefresh();
    }
    function updateObservedSizes(nextVisible) {
      if (!resizeObserver) return;
      observedControls.forEach(function (element) {
        if (nextVisible.has(element)) return;
        resizeObserver.unobserve(element);
        observedControls.delete(element);
      });
      nextVisible.forEach(function (element) {
        if (observedControls.has(element)) return;
        resizeObserver.observe(element);
        observedControls.add(element);
      });
    }
    function refreshControlGeometry() {
      geometryFrame = 0;
      geometryTimer = 0;
      if (!canvas || mode !== 'snow' || document.hidden || !geometryTracking) return;
      lastGeometryAt = performance.now();
      var candidates = intersectionObserver && hasIntersectionSnapshot ? Array.from(visibleControls) : controls;
      var nextRects = [], nextVisible = new Set(), nextMap = new Map();
      for (var i = 0; i < candidates.length; i++) {
        var element = candidates[i];
        if (!visibleControl(element)) continue;
        var rect = element.getBoundingClientRect();
        if (rect.width < 10 || rect.height < 6 || rect.width > width * 0.985 || rect.height > 180 ||
            rect.right <= 0 || rect.left >= width || rect.top < -2 || rect.top > height) continue;
        var control = { element: element, left: rect.left, right: rect.right, top: rect.top,
          bottom: rect.bottom, width: rect.width, height: rect.height, stamp: 0 };
        nextRects.push(control);
        nextVisible.add(element);
        nextMap.set(element, control);
      }
      controlRects = nextRects;
      controlByElement = nextMap;
      updateObservedSizes(nextVisible);
      var buckets = Object.create(null);
      for (var j = 0; j < controlRects.length; j++) {
        var item = controlRects[j];
        var first = Math.floor(item.left / collisionCellSize);
        var last = Math.floor((item.right - 0.01) / collisionCellSize);
        for (var cell = first; cell <= last; cell++) {
          var key = String(cell);
          if (!buckets[key]) buckets[key] = [];
          buckets[key].push(item);
        }
      }
      collisionGrid = buckets;
    }
    function startGeometryTracking() {
      if (geometryTracking || !document.body) return;
      geometryTracking = true;
      if (window.IntersectionObserver) {
        intersectionObserver = new IntersectionObserver(function (entries) {
          hasIntersectionSnapshot = true;
          entries.forEach(function (entry) {
            if (entry.isIntersecting && entry.intersectionRatio > 0) visibleControls.add(entry.target);
            else visibleControls.delete(entry.target);
          });
          scheduleGeometryRefresh();
        }, { root: null, threshold: [0, 0.01], rootMargin: '0px' });
      }
      if (window.ResizeObserver) {
        resizeObserver = new ResizeObserver(function () { scheduleGeometryRefresh(); });
        resizeObserver.observe(root);
        resizeObserver.observe(document.body);
      }
      if (window.MutationObserver) {
        mutationObserver = new MutationObserver(function (records) {
          var relevant = records.filter(function (record) {
            return record.target !== canvas && !(canvas && canvas.contains(record.target));
          });
          if (!relevant.length) return;
          var targetsMayHaveChanged = relevant.some(function (record) {
            return record.type === 'childList' || (record.type === 'attributes' &&
              ['class', 'hidden', 'aria-hidden', 'disabled', 'aria-expanded'].indexOf(record.attributeName) !== -1);
          });
          if (targetsMayHaveChanged) syncControlTargets();
          else scheduleGeometryRefresh();
        });
        mutationObserver.observe(document.body, { childList: true, subtree: true, attributes: true,
          attributeFilter: ['class', 'style', 'hidden', 'aria-hidden', 'disabled', 'aria-expanded'] });
      }
      syncControlTargets();
      clearPendingGeometry();
      refreshControlGeometry();
    }
    function stopGeometryTracking() {
      clearPendingGeometry();
      if (intersectionObserver) intersectionObserver.disconnect();
      if (resizeObserver) resizeObserver.disconnect();
      if (mutationObserver) mutationObserver.disconnect();
      intersectionObserver = resizeObserver = mutationObserver = null;
      controls = [];
      targetControls = new Set();
      visibleControls = new Set();
      observedControls = new Set();
      controlRects = [];
      controlByElement = new Map();
      collisionGrid = Object.create(null);
      hasIntersectionSnapshot = false;
      geometryTracking = false;
    }
    function recordSnowCap(control, particle) {
      var maxWidth = Math.min(58, control.width);
      var minimumWidth = Math.min(14, maxWidth);
      var capWidth = Math.min(maxWidth, Math.max(minimumWidth, 9 + particle.size * 8));
      var center = Math.max(capWidth * 0.5, Math.min(control.width - capWidth * 0.5, particle.x - control.left));
      var offset = center - capWidth * 0.5;
      for (var i = snowCaps.length - 1; i >= 0; i--) {
        var existing = snowCaps[i];
        if (existing.element !== control.element || existing.life <= 0) continue;
        if (Math.abs(existing.offset + existing.width * 0.5 - center) > Math.max(7, existing.width * 0.58)) continue;
        var left = Math.min(existing.offset, offset);
        var right = Math.max(existing.offset + existing.width, offset + capWidth);
        existing.offset = Math.max(0, Math.min(control.width - maxWidth, left));
        existing.width = Math.min(maxWidth, right - existing.offset);
        existing.thickness = Math.min(1.8, existing.thickness + 0.16);
        existing.life = existing.duration;
        existing.slide = (Math.random() - 0.5) * 5;
        return;
      }
      var duration = 2.8 + Math.random() * 1.6;
      snowCaps.push({ element: control.element, offset: offset, width: capWidth,
        thickness: 0.78 + particle.depth * 0.72, alpha: 0.52, life: duration,
        duration: duration, slide: (Math.random() - 0.5) * 5 });
      if (snowCaps.length > 180) snowCaps.shift();
    }
    function drawSnowCaps() {
      for (var i = 0; i < snowCaps.length; i++) {
        var cap = snowCaps[i];
        var control = controlByElement.get(cap.element);
        if (!control || cap.life <= 0) continue;
        var progress = Math.max(0, Math.min(1, 1 - cap.life / cap.duration));
        var fade = Math.min(1, cap.life / (cap.duration * 0.32));
        var widthNow = cap.width * (1 - progress * 0.14);
        var left = control.left + Math.max(0, Math.min(control.width - widthNow,
          cap.offset + cap.slide * progress * cap.duration));
        var top = control.top + 0.2;
        var thickness = cap.thickness * (1 - progress * 0.25);
        var right = left + widthNow;
        context.globalAlpha = cap.alpha * fade;
        context.fillStyle = '#edf4ff';
        context.beginPath();
        context.moveTo(left, top + 0.5);
        context.quadraticCurveTo(left + widthNow * 0.15, top - thickness, left + widthNow * 0.38, top - thickness * 0.9);
        context.lineTo(left + widthNow * 0.7, top - thickness * 0.82);
        context.quadraticCurveTo(left + widthNow * 0.91, top - thickness * 0.52, right, top + 0.35);
        context.lineTo(right, top + 0.7);
        context.quadraticCurveTo(left + widthNow * 0.55, top + 0.82, left, top + 0.5);
        context.closePath();
        context.fill();
      }
      context.globalAlpha = 1;
    }
    function drawSnowParticle(particle) {
      if (particle.resting > 0) return;
      context.globalAlpha = particle.alpha;
      context.fillStyle = '#f0f4fb';
      if (particle.crystal) {
        context.save();
        context.translate(particle.x, particle.y);
        context.rotate(particle.angle + elapsed * 0.08);
        context.strokeStyle = '#f4f7ff';
        context.lineWidth = 0.42 + particle.depth * 0.18;
        context.lineCap = 'round';
        var arm = particle.size * 1.45;
        var branch = arm * 0.42;
        context.beginPath();
        for (var axis = 0; axis < 3; axis++) {
          var angle = axis * Math.PI / 3;
          var dx = Math.cos(angle) * arm, dy = Math.sin(angle) * arm;
          var bx = Math.cos(angle + Math.PI / 3) * branch, by = Math.sin(angle + Math.PI / 3) * branch;
          context.moveTo(-dx, -dy); context.lineTo(dx, dy);
          context.moveTo(-dx * 0.48, -dy * 0.48); context.lineTo(-dx * 0.48 + bx, -dy * 0.48 + by);
          context.moveTo(-dx * 0.48, -dy * 0.48); context.lineTo(-dx * 0.48 - bx, -dy * 0.48 - by);
          context.moveTo(dx * 0.48, dy * 0.48); context.lineTo(dx * 0.48 + bx, dy * 0.48 + by);
          context.moveTo(dx * 0.48, dy * 0.48); context.lineTo(dx * 0.48 - bx, dy * 0.48 - by);
        }
        context.stroke();
        context.restore();
      } else {
        context.beginPath();
        context.ellipse(particle.x, particle.y, particle.size, particle.size * (0.72 + particle.depth * 0.24),
          particle.angle * 0.18, 0, Math.PI * 2);
        context.fill();
      }
    }
    function drawBat(bat) {
      var flap = Math.sin(elapsed * 9 + bat.phase) * 0.55;
      var y = bat.baseY + Math.sin(elapsed * 1.3 + bat.phase) * 18;
      context.save();
      context.translate(bat.x, y);
      context.globalAlpha = 0.85;
      context.fillStyle = '#241a30';
      context.beginPath();
      context.moveTo(0, 0);
      context.quadraticCurveTo(-bat.size * 0.7, -bat.size * (0.9 + flap), -bat.size * 1.5, -bat.size * 0.2);
      context.quadraticCurveTo(-bat.size * 0.8, bat.size * 0.25, -bat.size * 0.5, 0);
      context.quadraticCurveTo(0, bat.size * 0.45, bat.size * 0.5, 0);
      context.quadraticCurveTo(bat.size * 0.8, bat.size * 0.25, bat.size * 1.5, -bat.size * 0.2);
      context.quadraticCurveTo(bat.size * 0.7, -bat.size * (0.9 + flap), 0, 0);
      context.fill();
      context.restore();
    }
    function drawSleigh() {
      if (!sleigh.active) return;
      var x = sleigh.x, y = sleigh.y;
      context.save();
      context.globalAlpha = 0.95;
      context.strokeStyle = '#2b1d16';
      context.lineWidth = 2;
      context.lineCap = 'round';
      for (var r = 0; r < 2; r++) {
        var rx = x + 52 + r * 26, ry = y - 2;
        context.fillStyle = '#2b1d16';
        context.beginPath();
        context.ellipse(rx, ry, 7, 4.5, 0, 0, Math.PI * 2);
        context.fill();
        context.beginPath();
        context.moveTo(rx - 3, ry - 4); context.lineTo(rx - 6, ry - 10);
        context.moveTo(rx + 2, ry - 4); context.lineTo(rx + 5, ry - 10);
        context.stroke();
      }
      context.fillStyle = '#b02a2a';
      context.beginPath();
      context.moveTo(x, y - 6);
      context.lineTo(x + 34, y - 6);
      context.lineTo(x + 30, y + 8);
      context.quadraticCurveTo(x + 15, y + 13, x + 2, y + 8);
      context.closePath();
      context.fill();
      context.fillStyle = '#d23b3b';
      context.beginPath();
      context.arc(x + 12, y - 10, 5, 0, Math.PI * 2);
      context.fill();
      context.fillStyle = '#ffffff';
      context.beginPath();
      context.arc(x + 12, y - 6, 3, 0, Math.PI * 2);
      context.fill();
      context.restore();
    }
    /* Small Santa above the ZEUS logo. Canvas-drawn, same palette as
       the sleigh's Santa (red suit/hat, white beard). He slides down
       from above the logo, bobs gently while peeking, then slides
       back up. Position is read from the live logo button each
       frame, so banner/resize shifts are followed automatically. */
    function drawLogoSanta() {
      if (!logoSanta.active) return;
      var logo = document.querySelector('.zeus-logo-btn');
      if (!logo) return;
      var rect = logo.getBoundingClientRect();
      if (!rect || rect.width <= 0) return;
      var cx = rect.left + rect.width / 2;
      var top = rect.top;
      /* t: 0-0.7s slide in, 0.7-4.8s peek, 4.8-5.5s slide out. */
      var lift;
      if (logoSanta.t < 0.7) lift = 46 * (1 - logoSanta.t / 0.7);
      else if (logoSanta.t <= 4.8) lift = 0;
      else lift = 46 * ((logoSanta.t - 4.8) / 0.7);
      var bob = logoSanta.t > 0.7 && logoSanta.t <= 4.8
        ? Math.sin(elapsed * 2.6) * 1.5 : 0;
      var x = cx, y = top + 4 - lift + bob;
      context.save();
      context.globalAlpha = 0.97;
      /* Shoulders / red suit, just peeking over the logo's top edge. */
      context.fillStyle = '#b02a2a';
      context.beginPath();
      context.ellipse(x, y + 16, 17, 12, 0, Math.PI, 0);
      context.fill();
      context.fillStyle = '#ffffff';
      context.beginPath();
      context.ellipse(x, y + 10, 15, 4, 0, 0, Math.PI * 2);
      context.fill();
      /* Face. */
      context.fillStyle = '#f2c9a0';
      context.beginPath();
      context.arc(x, y - 2, 10, 0, Math.PI * 2);
      context.fill();
      /* White beard. */
      context.fillStyle = '#ffffff';
      context.beginPath();
      context.arc(x, y + 5, 8, 0, Math.PI);
      context.fill();
      /* Eyes. */
      context.fillStyle = '#2b1d16';
      context.beginPath();
      context.arc(x - 3.5, y - 3, 1.1, 0, Math.PI * 2);
      context.arc(x + 3.5, y - 3, 1.1, 0, Math.PI * 2);
      context.fill();
      /* Red hat with white brim and pompom. */
      context.fillStyle = '#b02a2a';
      context.beginPath();
      context.moveTo(x - 10, y - 8);
      context.quadraticCurveTo(x - 2, y - 22, x + 9, y - 16);
      context.lineTo(x + 6, y - 8);
      context.closePath();
      context.fill();
      context.fillStyle = '#ffffff';
      context.fillRect(x - 10, y - 10, 19, 4);
      context.beginPath();
      context.arc(x + 10, y - 16, 2.6, 0, Math.PI * 2);
      context.fill();
      context.restore();
    }
    function drawSparkles() {
      for (var i = 0; i < sparkles.length; i++) {
        var sparkle = sparkles[i];
        var fade = Math.max(0, sparkle.life / sparkle.duration);
        var arm = sparkle.size * (0.6 + fade * 0.6);
        context.save();
        context.translate(sparkle.x, sparkle.y);
        context.globalAlpha = fade;
        context.strokeStyle = sparkle.color;
        context.lineWidth = 1.1;
        context.lineCap = 'round';
        context.beginPath();
        context.moveTo(-arm, 0); context.lineTo(arm, 0);
        context.moveTo(0, -arm); context.lineTo(0, arm);
        context.stroke();
        context.restore();
      }
      context.globalAlpha = 1;
    }
    function draw() {
      if (!context) return;
      context.clearRect(0, 0, width, height);
      if (mode === 'snow') {
        for (var i = 0; i < particles.length; i++) drawSnowParticle(particles[i]);
        drawSnowCaps();
        drawSleigh();
        drawLogoSanta();
      } else if (mode === 'summer') {
        for (var k = 0; k < particles.length; k++) {
          var firefly = particles[k];
          var glow = 0.25 + 0.55 * (0.5 + 0.5 * Math.sin(elapsed * firefly.rate * 2 + firefly.phase));
          context.globalAlpha = Math.min(0.9, firefly.alpha + glow * 0.5);
          context.fillStyle = '#ffe066';
          context.beginPath();
          context.arc(firefly.x, firefly.y, firefly.size, 0, Math.PI * 2);
          context.fill();
          context.globalAlpha = glow * 0.22;
          context.beginPath();
          context.arc(firefly.x, firefly.y, firefly.size * 3, 0, Math.PI * 2);
          context.fill();
        }
      } else {
        for (var j = 0; j < particles.length; j++) {
          var particle = particles[j];
          context.save();
          context.translate(particle.x, particle.y);
          context.rotate(particle.angle);
          context.globalAlpha = particle.alpha;
          context.fillStyle = particle.color;
          context.beginPath();
          context.ellipse(0, 0, particle.size * 1.65, particle.size * 0.72, 0, 0, Math.PI * 2);
          context.fill();
          context.restore();
        }
        if (mode === 'halloween') for (var b = 0; b < bats.length; b++) drawBat(bats[b]);
      }
      drawSparkles();
      context.globalAlpha = 1;
    }
    function respawnSnowParticle(particle, fromTop) {
      particle.x = Math.random() * width;
      particle.y = fromTop ? -particle.size - Math.random() * Math.min(110, height * 0.16) : Math.random() * height;
      particle.resting = 0;
      particle.slide = 0;
    }
    function findSnowCollision(particle, previousX, previousY) {
      if (!controlRects.length) return null;
      var left = Math.min(previousX, particle.x) - particle.size;
      var right = Math.max(previousX, particle.x) + particle.size;
      var firstCell = Math.floor(left / collisionCellSize);
      var lastCell = Math.floor(right / collisionCellSize);
      var pass = ++collisionPass;
      for (var cell = firstCell; cell <= lastCell; cell++) {
        var bucket = collisionGrid[String(cell)];
        if (!bucket) continue;
        for (var i = 0; i < bucket.length; i++) {
          var control = bucket[i];
          if (control.stamp === pass) continue;
          control.stamp = pass;
          var wasAbove = previousY + particle.size <= control.top + 0.45;
          var reachedTop = particle.y + particle.size >= control.top - 0.45;
          var overlapsHorizontally = right >= control.left && left <= control.right;
          var entersControl = particle.y < control.bottom;
          if (wasAbove && reachedTop && overlapsHorizontally && entersControl) return control;
        }
      }
      return null;
    }
    function updateSnow(delta) {
      var wind = Math.sin(elapsed * 0.19) * 3.5 + Math.sin(elapsed * 0.43) * 1.25;
      for (var i = 0; i < particles.length; i++) {
        var particle = particles[i];
        if (particle.resting > 0) {
          particle.resting -= delta;
          particle.x += particle.slide * delta;
          if (particle.resting <= 0) respawnSnowParticle(particle, true);
          continue;
        }
        var previousX = particle.x, previousY = particle.y;
        var turbulence = Math.sin(elapsed * particle.rate + particle.phase) * particle.sway +
          Math.sin(elapsed * particle.rate * 0.61 + particle.phase * 1.7) * particle.sway * 0.24;
        particle.x += (particle.drift + wind * (0.35 + particle.depth * 0.72) + turbulence) * delta;
        particle.y += particle.speed * (1 + Math.sin(elapsed * 0.31 + particle.phase) * 0.035) * delta;
        particle.angle += particle.spin * delta * 0.32;
        if (particle.angle > Math.PI * 2) particle.angle -= Math.PI * 2;
        if (particle.angle < -Math.PI * 2) particle.angle += Math.PI * 2;
        var hit = findSnowCollision(particle, previousX, previousY);
        if (hit) {
          recordSnowCap(hit, particle);
          particle.x = Math.max(hit.left + particle.size, Math.min(hit.right - particle.size, particle.x));
          particle.y = hit.top - particle.size;
          particle.resting = 0.16 + particle.depth * 0.2;
          particle.slide = Math.sign(particle.drift + wind || 1) * (3 + particle.depth * 5);
        } else if (particle.y > height + particle.size * 2) respawnSnowParticle(particle, true);
        if (particle.x < -12) particle.x = width + 12;
        else if (particle.x > width + 12) particle.x = -12;
      }
      for (var capIndex = snowCaps.length - 1; capIndex >= 0; capIndex--) {
        var cap = snowCaps[capIndex];
        cap.life -= delta;
        if (cap.life <= 0) snowCaps.splice(capIndex, 1);
      }
    }
    function updateLeaves(delta) {
      for (var i = 0; i < particles.length; i++) {
        var particle = particles[i];
        particle.y += particle.speed * delta;
        particle.x += (particle.drift + Math.sin(elapsed * particle.rate + particle.phase) * particle.sway) * delta;
        particle.angle += particle.spin * delta;
        if (particle.angle > Math.PI * 2) particle.angle -= Math.PI * 2;
        if (particle.angle < -Math.PI * 2) particle.angle += Math.PI * 2;
        if (particle.y > height + particle.size * 2) {
          particle.y = -particle.size * 2;
          particle.x = Math.random() * width;
        }
        if (particle.x < -10) particle.x = width + 10;
        else if (particle.x > width + 10) particle.x = -10;
      }
    }
    function updateSummer(delta) {
      for (var i = 0; i < particles.length; i++) {
        var particle = particles[i];
        particle.x += (particle.drift * 0.4 + Math.sin(elapsed * particle.rate + particle.phase) * 6) * delta;
        particle.y += Math.cos(elapsed * particle.rate * 0.7 + particle.phase) * 5 * delta - 2 * delta;
        if (particle.y < -8) particle.y = height + 8;
        if (particle.x < -10) particle.x = width + 10;
        else if (particle.x > width + 10) particle.x = -10;
      }
    }
    function updateBats(delta) {
      for (var i = 0; i < bats.length; i++) {
        var bat = bats[i];
        bat.x += bat.speed * delta;
        if (bat.x > width + 60) { bat.x = -60; bat.baseY = 40 + Math.random() * 90; }
      }
    }
    function updateSleigh(delta) {
      if (!sleigh.active) {
        sleigh.next -= delta;
        if (sleigh.next <= 0) { sleigh.active = true; sleigh.x = -260; sleigh.y = 54 + Math.random() * 70; }
        return;
      }
      sleigh.x += 190 * delta;
      if (sleigh.x > width + 280) { sleigh.active = false; sleigh.next = 24 + Math.random() * 18; }
    }
    function updateLogoSanta(delta) {
      if (!logoSanta.active) {
        logoSanta.next -= delta;
        if (logoSanta.next <= 0) { logoSanta.active = true; logoSanta.t = 0; }
        return;
      }
      logoSanta.t += delta;
      if (logoSanta.t > 5.5) { logoSanta.active = false; logoSanta.next = 45 + Math.random() * 25; }
    }
    function updateSparkles(delta) {
      for (var i = sparkles.length - 1; i >= 0; i--) {
        var sparkle = sparkles[i];
        sparkle.life -= delta;
        sparkle.x += sparkle.vx * delta;
        sparkle.y += sparkle.vy * delta;
        sparkle.vy += 10 * delta;
        if (sparkle.life <= 0) sparkles.splice(i, 1);
      }
    }
    function spawnButtonSparkles(element) {
      if (!canvas || !context || mode === 'off') return;
      var now = performance.now();
      if (now - lastSparkleAt < 320) return;
      lastSparkleAt = now;
      var rect = element.getBoundingClientRect();
      for (var i = 0; i < 8; i++) sparkles.push({ x: rect.left + Math.random() * rect.width,
        y: rect.top + Math.random() * Math.min(rect.height, 10),
        vx: (Math.random() - 0.5) * 14, vy: -8 - Math.random() * 16,
        life: 0.7, duration: 0.7, size: 1.2 + Math.random() * 1.8,
        color: mode === 'halloween' ? '#ffb347' : '#ffe9a8' });
      if (sparkles.length > 120) sparkles.splice(0, sparkles.length - 120);
    }
    function update(delta) {
      elapsed += delta;
      updateSparkles(delta);
      if (mode === 'snow') { updateSnow(delta); updateSleigh(delta); updateLogoSanta(delta); }
      else if (mode === 'summer') updateSummer(delta);
      else updateLeaves(delta);
      if (mode !== 'snow') logoSanta.active = false;
      if (mode === 'halloween') updateBats(delta);
    }
    function animate(timestamp) {
      frameId = 0;
      if (!canvas || document.hidden || motionIsReduced() || mode === 'off') {
        lastFrameAt = 0;
        return;
      }
      var delta = lastFrameAt ? Math.min(0.05, Math.max(0, (timestamp - lastFrameAt) / 1000)) : 0;
      lastFrameAt = timestamp;
      update(delta);
      draw();
      frameId = window.requestAnimationFrame(animate);
    }
    function stopAnimation() {
      if (frameId) window.cancelAnimationFrame(frameId);
      frameId = 0;
      lastFrameAt = 0;
    }
    function removeCanvas() {
      stopAnimation();
      stopGeometryTracking();
      if (canvas && canvas.parentNode) canvas.parentNode.removeChild(canvas);
      canvas = null;
      context = null;
      particles = [];
      snowCaps = [];
      width = height = 0;
    }
    function ensureCanvas() {
      if (canvas) return false;
      var element = document.createElement('canvas');
      element.id = 'zeus-seasonal-canvas';
      element.className = 'zeus-seasonal-canvas';
      element.setAttribute('aria-hidden', 'true');
      element.setAttribute('role', 'presentation');
      element.setAttribute('tabindex', '-1');
      try { context = element.getContext('2d', { alpha: true }); }
      catch (error) { context = null; }
      if (!context) return false;
      canvas = element;
      root.appendChild(canvas);
      return true;
    }
    function onScroll() { scheduleGeometryRefresh(); }
    function onLayoutHint() {
      if (!canvas) return;
      var resized = resizeCanvas();
      if (resized) draw();
      scheduleGeometryRefresh();
    }
    function configure() {
      var nextMode = selectedMode();
      if (nextMode === 'off' || motionIsReduced()) {
        mode = 'off';
        removeCanvas();
        return;
      }
      var modeChanged = mode !== nextMode;
      mode = nextMode;
      if (document.hidden) {
        stopAnimation();
        stopGeometryTracking();
        return;
      }
      var created = ensureCanvas();
      if (!canvas) { mode = 'off'; return; }
      canvas.setAttribute('data-seasonal-mode', mode);
      var resized = resizeCanvas();
      if (modeChanged && !resized) resetParticles();
      if (mode === 'snow') startGeometryTracking();
      else stopGeometryTracking();
      if (created || resized || modeChanged) draw();
      if (!frameId) frameId = window.requestAnimationFrame(animate);
    }
    function onVisibilityChange() {
      if (document.hidden) {
        stopAnimation();
        stopGeometryTracking();
      } else configure();
    }

    document.addEventListener('mouseover', function (event) {
      var target = event.target && event.target.closest ? event.target.closest(controlSelector) : null;
      if (target) spawnButtonSparkles(target);
    }, { passive: true });
    window.addEventListener('zeus-theme-change', configure);
    window.addEventListener('resize', onLayoutHint, { passive: true });
    window.addEventListener('orientationchange', onLayoutHint, { passive: true });
    window.addEventListener('pagehide', function () { stopAnimation(); stopGeometryTracking(); });
    window.addEventListener('pageshow', onVisibilityChange);
    document.addEventListener('visibilitychange', onVisibilityChange);
    document.addEventListener('scroll', onScroll, { passive: true, capture: true });
    document.addEventListener('load', onScroll, { passive: true, capture: true });
    if (window.visualViewport) {
      window.visualViewport.addEventListener('resize', onLayoutHint, { passive: true });
      window.visualViewport.addEventListener('scroll', onScroll, { passive: true });
    }
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(onScroll);
    if (motionQuery) {
      if (motionQuery.addEventListener) motionQuery.addEventListener('change', configure);
      else if (motionQuery.addListener) motionQuery.addListener(configure);
    }
    configure();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initSeasonalEffect, { once: true });
  else initSeasonalEffect();

  // Season toggle: cycles Auto -> Christmas -> Halloween -> Spring -> Summer
  // -> Autumn -> Off. Added only; no existing markup is edited.
  var SEASON_CYCLE = ['auto', 'christmas', 'halloween', 'spring', 'summer', 'autumn', 'off'];
  var SEASON_LABEL = { auto: ['\u2728', 'Auto'], christmas: ['\u{1F385}', 'Christmas'],
    halloween: ['\u{1F383}', 'Halloween'], spring: ['\u{1F338}', 'Spring'],
    summer: ['\u2600\uFE0F', 'Summer'], autumn: ['\u{1F342}', 'Autumn'], off: ['\u{1F6AB}', 'Off'] };
  function initSeasonToggle() {
    var actions = document.querySelector('.zeus-header-actions');
    if (!actions || actions.querySelector('.zeus-season-toggle')) return;
    var button = document.createElement('button');
    button.type = 'button';
    button.className = 'zeus-season-toggle zeus-action-btn zeus-glass';
    button.setAttribute('aria-label', 'Seasonal effect: change season');
    var label = document.createElement('span');
    button.appendChild(label);
    function sync() {
      var value = 'auto';
      try { value = (window.ZeusTheme ? window.ZeusTheme.current().seasonalEffect : 'auto') || 'auto'; } catch (error) {}
      if (value === 'snow') value = 'christmas';
      if (value === 'leaves') value = 'autumn';
      var item = SEASON_LABEL[value] || SEASON_LABEL.auto;
      label.textContent = item[0] + ' ' + item[1];
      button.title = 'Season: ' + item[1] + ' — tap to change';
    }
    button.addEventListener('click', function () {
      var settings = window.ZeusTheme ? window.ZeusTheme.read() : { seasonalEffect: 'auto' };
      var index = SEASON_CYCLE.indexOf(settings.seasonalEffect);
      settings.seasonalEffect = SEASON_CYCLE[(index + 1) % SEASON_CYCLE.length];
      try { localStorage.setItem('zeus_settings', JSON.stringify(settings)); } catch (error) {}
      if (window.ZeusTheme) window.ZeusTheme.apply(settings);
      sync();
    });
    window.addEventListener('zeus-theme-change', sync);
    window.addEventListener('storage', sync);
    actions.appendChild(button);
    sync();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initSeasonToggle, { once: true });
  else initSeasonToggle();
})();
