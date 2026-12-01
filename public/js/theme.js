// Theme preference (per device). theme-boot.js applies it before first paint.
const KEY = 'moon-theme';

function read() {
  try {
    return localStorage.getItem(KEY) || 'night';
  } catch {
    return 'night';
  }
}

function apply(theme) {
  const dark = theme === 'night' || (theme === 'auto' && !matchMedia('(prefers-color-scheme: light)').matches);
  document.documentElement.dataset.theme = dark ? 'night' : 'day';
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#070a1a' : '#f4f3fb');
}

apply(read());
matchMedia('(prefers-color-scheme: light)').addEventListener?.('change', () => read() === 'auto' && apply('auto'));

export const getTheme = read;
export function setTheme(theme) {
  try {
    localStorage.setItem(KEY, theme);
  } catch {
    /* private mode */
  }
  apply(theme);
}
