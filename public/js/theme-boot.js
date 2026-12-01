// Classic (non-module) script loaded in <head> so the theme is applied before first paint.
(function () {
  var theme = 'night';
  try { theme = localStorage.getItem('moon-theme') || 'night'; } catch (e) { /* private mode */ }
  var dark = theme === 'night' || (theme === 'auto' && !window.matchMedia('(prefers-color-scheme: light)').matches);
  document.documentElement.setAttribute('data-theme', dark ? 'night' : 'day');
})();
