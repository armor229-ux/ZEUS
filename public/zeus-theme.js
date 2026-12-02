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
    seasonalEffect: ['auto', 'snow', 'leaves', 'off']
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

  // One transparent, non-interactive canvas adds seasonal particles above the
  // existing background layers. It never paints or edits the site's backdrop.
  function initSeasonalEffect() {
    var root = document.documentElement;
    var motionQuery = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
    var canvas = null, context = null, particles = [];
    var mode = 'off', frameId = 0, lastFrameAt = 0, elapsed = 0;
    var width = 0, height = 0, pixelRatio = 1;

    function selectedMode() {
      var setting = current ? current.seasonalEffect : defaults.seasonalEffect;
      if (setting !== 'auto') return setting;
      var month = new Date().getMonth();
      if (month === 11 || month <= 1) return 'snow';
      if (month >= 8 && month <= 10) return 'leaves';
      return 'off';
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
      var minimum = lowPower ? 10 : 18;
      var maximum = lowPower ? 30 : 68;
      var divisor = lowPower ? 24000 : 18000;
      return Math.max(minimum, Math.min(maximum, Math.ceil(area / divisor)));
    }
    function resetParticles() {
      particles = [];
      var count = particleLimit();
      for (var i = 0; i < count; i++) {
        var leaf = mode === 'leaves';
        particles.push({
          x: Math.random() * width,
          y: Math.random() * height,
          size: leaf ? 2.2 + Math.random() * 1.6 : 0.65 + Math.random() * 0.85,
          speed: leaf ? 9 + Math.random() * 11 : 10 + Math.random() * 12,
          drift: (Math.random() - 0.5) * (leaf ? 11 : 7),
          sway: leaf ? 2 + Math.random() * 5 : 2 + Math.random() * 4,
          phase: Math.random() * Math.PI * 2,
          rate: 0.35 + Math.random() * 0.7,
          angle: Math.random() * Math.PI * 2,
          spin: (Math.random() - 0.5) * 0.7,
          alpha: leaf ? 0.13 + Math.random() * 0.09 : 0.13 + Math.random() * 0.17,
          color: ['#d6a574', '#c98b70', '#b6bd8b'][Math.floor(Math.random() * 3)]
        });
      }
    }
    function resizeCanvas() {
      if (!canvas || !context) return false;
      var nextWidth = Math.max(1, window.innerWidth || root.clientWidth || 1);
      var nextHeight = Math.max(1, window.innerHeight || root.clientHeight || 1);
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
    function draw() {
      if (!context) return;
      context.clearRect(0, 0, width, height);
      for (var i = 0; i < particles.length; i++) {
        var particle = particles[i];
        if (mode === 'snow') {
          context.globalAlpha = particle.alpha;
          context.fillStyle = '#f0f4fb';
          context.beginPath();
          context.arc(particle.x, particle.y, particle.size, 0, Math.PI * 2);
          context.fill();
        } else {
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
      }
      context.globalAlpha = 1;
    }
    function update(delta) {
      elapsed += delta;
      for (var i = 0; i < particles.length; i++) {
        var particle = particles[i];
        particle.y += particle.speed * delta;
        particle.x += (particle.drift + Math.sin(elapsed * particle.rate + particle.phase) * particle.sway) * delta;
        if (mode === 'leaves') {
          particle.angle += particle.spin * delta;
          if (particle.angle > Math.PI * 2) particle.angle -= Math.PI * 2;
          if (particle.angle < -Math.PI * 2) particle.angle += Math.PI * 2;
        }
        if (particle.y > height + particle.size * 2) {
          particle.y = -particle.size * 2;
          particle.x = Math.random() * width;
        }
        if (particle.x < -10) particle.x = width + 10;
        else if (particle.x > width + 10) particle.x = -10;
      }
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
      if (canvas && canvas.parentNode) canvas.parentNode.removeChild(canvas);
      canvas = null;
      context = null;
      particles = [];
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
      document.body.appendChild(canvas);
      return true;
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
      if (document.hidden) { stopAnimation(); return; }
      var created = ensureCanvas();
      if (!canvas) { mode = 'off'; return; }
      canvas.setAttribute('data-seasonal-mode', mode);
      var resized = resizeCanvas();
      if (modeChanged && !resized) resetParticles();
      if (created || resized || modeChanged) draw();
      if (!frameId) frameId = window.requestAnimationFrame(animate);
    }
    function onVisibilityChange() {
      if (document.hidden) stopAnimation();
      else configure();
    }

    window.addEventListener('zeus-theme-change', configure);
    window.addEventListener('resize', configure, { passive: true });
    window.addEventListener('pagehide', stopAnimation);
    window.addEventListener('pageshow', onVisibilityChange);
    document.addEventListener('visibilitychange', onVisibilityChange);
    if (motionQuery) {
      if (motionQuery.addEventListener) motionQuery.addEventListener('change', configure);
      else if (motionQuery.addListener) motionQuery.addListener(configure);
    }
    configure();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initSeasonalEffect, { once: true });
  else initSeasonalEffect();
})();
