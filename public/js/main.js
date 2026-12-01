import { h, icon, logo } from './dom.js';
import { api, setUnauthorizedHandler } from './api.js';
import { toast } from './ui.js';
import { isDragging } from './dnd.js';
import { state, setRenderer, refreshBoard, todayTasks } from './app.js';
import { renderBoard, afterBoardMount } from './views/board.js';
import { renderToday } from './views/today.js';
import { renderArchive, loadArchive } from './views/archive.js';
import { renderSettings } from './views/settings.js';
import './theme.js';

const root = document.getElementById('app');

const ROUTES = {
  board: { label: 'Board', icon: 'board', render: renderBoard, after: afterBoardMount },
  today: { label: 'Today', icon: 'sun', render: renderToday },
  archive: { label: 'Archive', icon: 'archive', render: renderArchive },
  settings: { label: 'Settings', icon: 'settings', render: () => renderSettings({ onLogout: logout }) },
};

const routeFromHash = () => {
  const r = location.hash.replace(/^#\/?/, '').split('/')[0];
  return ROUTES[r] ? r : 'board';
};

// ---------- auth screens ----------

function renderAuth(mode) {
  const setup = mode === 'setup';
  const username = h('input.input', { name: 'username', autocomplete: 'username', required: true, maxlength: 40, autofocus: true, placeholder: 'Username' });
  const password = h('input.input', {
    name: 'password', type: 'password', required: true, minlength: setup ? 8 : undefined,
    autocomplete: setup ? 'new-password' : 'current-password', placeholder: setup ? 'Password (min. 8 characters)' : 'Password',
  });
  const confirm = setup ? h('input.input', { type: 'password', required: true, autocomplete: 'new-password', placeholder: 'Repeat password' }) : null;
  const error = h('p.auth-error', { role: 'alert' });
  const submit = h('button.btn.btn-primary.btn-block', { type: 'submit' }, setup ? 'Create account' : 'Log in');

  const form = h('form.auth-form', {
    onSubmit: async (e) => {
      e.preventDefault();
      error.textContent = '';
      if (setup && password.value !== confirm.value) {
        error.textContent = 'The passwords don’t match.';
        return;
      }
      submit.disabled = true;
      try {
        const res = setup ? await api.setup(username.value, password.value) : await api.login(username.value, password.value);
        state.user = res.user;
        await enterApp();
      } catch (err) {
        error.textContent = err.message;
        form.classList.remove('shake');
        void form.offsetWidth;
        form.classList.add('shake');
      } finally {
        submit.disabled = false;
      }
    },
  },
  h('label.field', h('span.field-label', 'Username'), username),
  h('label.field', h('span.field-label', 'Password'), password),
  confirm ? h('label.field', h('span.field-label', 'Repeat password'), confirm) : null,
  error,
  submit);

  root.replaceChildren(h('main.auth',
    h('div.auth-moon', { 'aria-hidden': 'true' }),
    h('div.auth-card.panel',
      h('div.auth-brand', logo(44), h('span.brand-name', 'Moon Kanban')),
      h('h1.auth-title', setup ? 'Welcome! Let’s set you up.' : 'Welcome back'),
      h('p.auth-sub', setup
        ? 'Create the one account for this board. Only you will be able to see your tasks.'
        : 'Log in to see your board.'),
      form,
      h('p.auth-foot', icon('lock', { size: 12 }), 'Private & self-hosted on your own server'))));
  setTimeout(() => username.focus(), 50);
}

// ---------- app shell ----------

function navLinks(cls) {
  const n = state.board ? todayTasks().length : 0;
  return Object.entries(ROUTES).map(([key, r]) => h(`a.${cls}${state.route === key ? '.active' : ''}`, {
    href: `#/${key}`,
    'aria-current': state.route === key ? 'page' : undefined,
  },
  icon(r.icon, { size: 18 }),
  h('span.nav-label', r.label),
  key === 'today' && n ? h('span.nav-badge', String(n)) : null));
}

function renderShell() {
  if (!state.user || !state.board) return;
  const route = ROUTES[state.route];

  const view = h('main.view', { id: 'view', class: `view-${state.route}` }, route.render());

  root.replaceChildren(
    h('header.topbar',
      h('a.brand', { href: '#/board' }, logo(30), h('span.brand-name', 'Moon Kanban')),
      h('nav.topnav', { 'aria-label': 'Main' }, navLinks('topnav-link')),
      h('div.topbar-right', h('span.user-chip', icon('user', { size: 14 }), state.user.username))),
    view,
    h('nav.tabbar', { 'aria-label': 'Main' }, navLinks('tab')));

  route.after?.(root);
  document.title = `${route.label} · Moon Kanban`;
}

function render() {
  // Don't yank the DOM away mid-drag; the drop will trigger a render anyway.
  if (isDragging()) return;
  renderShell();
}

async function enterApp() {
  state.route = routeFromHash();
  await refreshBoard();
}

async function logout() {
  await api.logout().catch(() => {});
  state.user = null;
  state.board = null;
  state.ui.archive = { q: '', tag: null, tasks: null, total: 0 };
  state.ui.tagFilter = null;
  renderAuth('login');
}

setUnauthorizedHandler(() => {
  if (!state.user) return;
  state.user = null;
  state.board = null;
  toast('Your session ended. Please log in again.', 'warn');
  renderAuth('login');
});

window.addEventListener('hashchange', () => {
  state.route = routeFromHash();
  if (state.route === 'archive') loadArchive();
  window.scrollTo(0, 0);
  render();
});

// Keep things fresh: tasks auto-archive, the "now" line moves, other devices make changes.
async function backgroundRefresh() {
  if (!state.user || !state.board || document.hidden) return;
  if (!['board', 'today'].includes(state.route)) return;
  const active = document.activeElement;
  if (document.body.classList.contains('has-modal') || isDragging()) return;
  if (active && active.matches('input, textarea, select') && active.closest('#view')) return;
  await refreshBoard().catch(() => {});
}
setInterval(backgroundRefresh, 60_000);
document.addEventListener('visibilitychange', () => !document.hidden && backgroundRefresh());

// ---------- boot ----------

setRenderer(render);

(async function boot() {
  try {
    const status = await api.status();
    if (status.needsSetup) return renderAuth('setup');
    if (!status.user) return renderAuth('login');
    state.user = status.user;
    await enterApp();
  } catch (err) {
    root.replaceChildren(h('main.auth', h('div.auth-card.panel',
      h('div.auth-brand', logo(44), h('span.brand-name', 'Moon Kanban')),
      h('h1.auth-title', 'Can’t reach the server'),
      h('p.auth-sub', err.message),
      h('button.btn.btn-primary.btn-block', { type: 'button', onClick: () => location.reload() }, 'Try again'))));
  }
})();
