/* Shared, local-only appearance preferences. No authentication or player state. */
(function () {
  'use strict';

  var key = 'zeus_settings';
  var choices = {
    accent: ['violet', 'gold', 'crimson', 'emerald'],
    theme: ['dark', 'dim', 'amoled'],
    ambient: ['off', 'subtle', 'medium'],
    ambientTint: ['accent', 'violet', 'blue', 'rose'],
    glass: ['soft', 'clear', 'solid'],
    logo: ['original', 'monochrome']
  };
  var defaults = { accent: 'violet', theme: 'dark', ambient: 'subtle', ambientTint: 'accent', glass: 'soft', logo: 'original', reduceMotion: false };

  function normalize(settings) {
    var input = settings && typeof settings === 'object' && !Array.isArray(settings) ? settings : {};
    var result = {};
    Object.keys(choices).forEach(function (name) {
      result[name] = choices[name].indexOf(input[name]) !== -1 ? input[name] : defaults[name];
    });
    result.reduceMotion = input.reduceMotion === true;
    return result;
  }

  function read() {
    try { return normalize(JSON.parse(localStorage.getItem(key) || '{}')); }
    catch (error) { return normalize({}); }
  }

  function apply(settings) {
    var value = normalize(settings);
    var root = document.documentElement;
    root.setAttribute('data-accent', value.accent);
    root.setAttribute('data-theme', value.theme);
    root.setAttribute('data-ambient', value.ambient);
    root.setAttribute('data-ambient-tint', value.ambientTint);
    root.setAttribute('data-glass', value.glass);
    root.setAttribute('data-logo', value.logo);
    if (value.reduceMotion) root.setAttribute('data-reduce-motion', '1');
    else root.removeAttribute('data-reduce-motion');
    window.dispatchEvent(new CustomEvent('zeus-theme-change', { detail: value }));
    return value;
  }

  window.ZeusTheme = { read: read, normalize: normalize, apply: apply };
  apply(read());
  window.addEventListener('storage', function (event) {
    if (event.key === key || event.key === null) apply(read());
  });
})();
