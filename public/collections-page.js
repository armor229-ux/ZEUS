/* Keep the original renderer/data intact; reveal its selected panel on this grid. */
document.addEventListener('DOMContentLoaded', () => {
  const row = document.getElementById('collections-row');
  const panel = document.getElementById('collection-panel');
  const title = document.getElementById('collection-panel-title');
  if (!row || !panel || !title) return;
  row.addEventListener('click', (event) => {
    if (!event.target.closest('.collection-card')) return;
    // The original card handler has already opened/closed the panel.
    if (!panel.hidden) {
      panel.scrollIntoView({ block: 'nearest', behavior: 'auto' });
      if (event.detail === 0) {
        try { title.focus({ preventScroll: true }); } catch (error) { title.focus(); }
      }
    }
  });
});
