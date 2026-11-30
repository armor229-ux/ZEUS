/* Accessible enhancement of the existing episode select. Playback, season
   changes and Next remain owned by watch.js; the native select is the source
   of truth and remains available if enhancement cannot be installed. */
(function () {
  'use strict';

  document.addEventListener('DOMContentLoaded', () => {
    const wrap = document.getElementById('episode-picker');
    const select = document.getElementById('watch-episode-select');
    const trigger = document.getElementById('episode-trigger');
    const label = document.getElementById('episode-trigger-label');
    const list = document.getElementById('episode-listbox');
    if (!wrap || !select || !trigger || !label || !list || !window.MutationObserver) return;

    let isOpen = false;
    let active = -1;
    let typeahead = '';
    let typeTimer = 0;
    const options = () => Array.from(select.options);
    const usable = (option) => option && !option.disabled && !(option.parentElement && option.parentElement.disabled);
    const selectedIndex = () => Math.max(0, select.selectedIndex);

    function update() {
      const selected = select.options[select.selectedIndex];
      const text = selected ? selected.textContent.trim() : 'Select episode';
      label.textContent = text;
      trigger.setAttribute('aria-label', `Select episode: ${text}`);
      trigger.disabled = select.disabled || !select.options.length;
      if (trigger.disabled && isOpen) close(false);
      if (isOpen) render();
    }

    function syncFromUrl() {
      // Next updates the URL and subtitle without replacing options when it
      // stays in a season. Reflect that existing selection without dispatching
      // a change or triggering a second player navigation.
      const params = new URLSearchParams(window.location.search);
      const episode = params.get('episode');
      const season = params.get('season');
      const seasonSelect = document.getElementById('watch-season-select');
      if (episode && (!season || !seasonSelect || seasonSelect.value === season) &&
          options().some((option) => option.value === episode)) select.value = episode;
      update();
    }

    function render() {
      const fragment = document.createDocumentFragment();
      options().forEach((option, index) => {
        const item = document.createElement('div');
        item.className = 'episode-option' + (index === active ? ' is-active' : '');
        item.id = `episode-option-${index}`;
        item.setAttribute('role', 'option');
        item.setAttribute('aria-selected', index === select.selectedIndex ? 'true' : 'false');
        if (!usable(option)) item.setAttribute('aria-disabled', 'true');
        item.dataset.index = String(index);
        const text = document.createElement('span');
        text.textContent = option.textContent.trim();
        item.appendChild(text);
        if (index === select.selectedIndex) {
          const check = document.createElement('span');
          check.className = 'episode-check';
          check.setAttribute('aria-hidden', 'true');
          check.textContent = '✓';
          item.appendChild(check);
        }
        fragment.appendChild(item);
      });
      list.replaceChildren(fragment);
      const focusedOption = list.children[active];
      if (focusedOption) {
        trigger.setAttribute('aria-activedescendant', focusedOption.id);
        const top = focusedOption.offsetTop, bottom = top + focusedOption.offsetHeight;
        if (top < list.scrollTop) list.scrollTop = top;
        else if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight;
      } else trigger.removeAttribute('aria-activedescendant');
    }

    function position() {
      const box = trigger.getBoundingClientRect();
      const below = window.innerHeight - box.bottom - 12;
      const above = box.top - 12;
      const up = below < 220 && above > below;
      wrap.classList.toggle('episode-picker--up', up);
      const available = Math.max(88, (up ? above : below) - 8);
      list.style.maxHeight = `${Math.min(288, available, window.innerHeight * 0.45)}px`;
    }

    function open() {
      if (trigger.disabled || isOpen) return;
      isOpen = true;
      wrap.parentElement.classList.add('episode-menu-open');
      active = selectedIndex();
      if (!usable(options()[active])) active = options().findIndex(usable);
      list.hidden = false;
      trigger.setAttribute('aria-expanded', 'true');
      position();
      render();
    }

    function close(restore) {
      if (!isOpen) return;
      isOpen = false;
      wrap.parentElement.classList.remove('episode-menu-open');
      list.hidden = true;
      trigger.setAttribute('aria-expanded', 'false');
      trigger.removeAttribute('aria-activedescendant');
      if (restore && !trigger.disabled) trigger.focus();
    }

    function move(delta) {
      const values = options();
      let index = active;
      while (index + delta >= 0 && index + delta < values.length) {
        index += delta;
        if (usable(values[index])) { active = index; render(); return; }
      }
    }

    function choose(index) {
      const option = options()[index];
      if (!usable(option)) return;
      if (select.selectedIndex !== index) {
        select.selectedIndex = index;
        select.dispatchEvent(new Event('change', { bubbles: true }));
      }
      update();
      close(true);
    }

    trigger.addEventListener('click', () => isOpen ? close(false) : open());
    trigger.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && isOpen) { event.preventDefault(); event.stopPropagation(); close(true); return; }
      if (event.key === 'Tab') { close(false); return; }
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        if (!isOpen) open();
        else move(event.key === 'ArrowDown' ? 1 : -1);
        return;
      }
      if (event.key === 'Home' || event.key === 'End') {
        event.preventDefault();
        if (!isOpen) open();
        const values = options();
        const index = event.key === 'Home' ? values.findIndex(usable) : values.length - 1 - values.slice().reverse().findIndex(usable);
        if (index >= 0 && index < values.length && usable(values[index])) { active = index; render(); }
        return;
      }
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        if (isOpen) choose(active); else open();
        return;
      }
      if (event.key.length === 1 && !event.ctrlKey && !event.altKey && !event.metaKey) {
        typeahead += event.key.toLocaleLowerCase();
        clearTimeout(typeTimer);
        typeTimer = window.setTimeout(() => { typeahead = ''; }, 700);
        if (!isOpen) open();
        const index = options().findIndex((option) => usable(option) && option.textContent.trim().toLocaleLowerCase().startsWith(typeahead));
        if (index >= 0) { active = index; render(); }
      }
    });
    list.addEventListener('pointermove', (event) => {
      if (event.pointerType === 'touch') return;
      const item = event.target.closest('[role="option"]');
      const index = item ? Number(item.dataset.index) : -1;
      if (index >= 0 && index !== active && usable(options()[index])) { active = index; render(); }
    });
    list.addEventListener('click', (event) => {
      const item = event.target.closest('[role="option"]');
      if (item) choose(Number(item.dataset.index));
    });
    document.addEventListener('pointerdown', (event) => { if (isOpen && !wrap.contains(event.target)) close(false); });
    window.addEventListener('resize', () => { if (isOpen) position(); }, { passive: true });
    select.addEventListener('change', update);
    new MutationObserver(update).observe(select, { childList: true, subtree: true, attributes: true, characterData: true });
    const subtitle = document.getElementById('watch-subtitle');
    if (subtitle) new MutationObserver(syncFromUrl).observe(subtitle, { childList: true, subtree: true, characterData: true });

    // Only hide the working native control after the replacement is ready.
    select.hidden = true;
    trigger.hidden = false;
    update();
  });
})();
