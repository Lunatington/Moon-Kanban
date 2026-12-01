import { h, icon } from '../dom.js';
import { api } from '../api.js';
import { toast, toastError, confirmDialog, busy } from '../ui.js';
import { state, run } from '../app.js';
import { tagChip, openTagEditor } from '../components.js';
import { POINTS, fmtDuration, fmtWorkdays, parseHm, fmtHm } from '../time.js';
import { getTheme, setTheme } from '../theme.js';

export function renderSettings({ onLogout }) {
  const s = structuredClone(state.board.settings);

  // ----- story points -----
  const pointRows = POINTS.map((p) => {
    const label = (min) => {
      const days = fmtWorkdays(min, s.dayHours);
      return days ? `${fmtDuration(min)} · ${days.replace('about ', '')}` : fmtDuration(min);
    };
    const out = h('span.pt-out', label(s.pointsMap[p]));
    const input = h('input.input.input-num', {
      type: 'number', min: 1, max: 10080, step: 5, inputmode: 'numeric', value: s.pointsMap[p], 'aria-label': `Minutes for ${p} story points`,
      onInput: (e) => {
        s.pointsMap[p] = Number(e.target.value);
        out.textContent = e.target.value ? label(Number(e.target.value)) : '—';
      },
    });
    return h('div.pt-row', h('span.pt-badge', p, h('small', 'SP')), input, h('span.pt-unit', 'min'), h('span.pt-eq', '='), out);
  });

  const dayStart = h('input.input', { type: 'time', value: s.dayStart, onInput: (e) => (s.dayStart = e.target.value), 'aria-label': 'Day starts at' });
  const dayHours = h('input.input.input-num', {
    type: 'number', min: 0.5, max: 24, step: 0.5, value: s.dayHours, 'aria-label': 'Hours per day',
    onInput: (e) => (s.dayHours = Number(e.target.value)),
  });
  const archiveHours = h('input.input.input-num', {
    type: 'number', min: 1, max: 720, step: 1, value: s.archiveAfterHours, 'aria-label': 'Archive after hours',
    onInput: (e) => (s.archiveAfterHours = Number(e.target.value)),
  });

  const saveBtn = h('button.btn.btn-primary', { type: 'button' }, icon('check', { size: 16 }), 'Save planning settings');
  saveBtn.addEventListener('click', busy(saveBtn, async () => {
    await run(api.saveSettings(s)).then(() => toast('Settings saved.', 'success')).catch(() => {});
  }));

  // ----- theme -----
  const themes = [['night', 'Night', 'moon'], ['day', 'Daybreak', 'sun'], ['auto', 'Auto', 'eye']];
  const themeSeg = h('div.segmented');
  const renderTheme = () => themeSeg.replaceChildren(...themes.map(([key, label, ic]) => h(`button.seg-opt${getTheme() === key ? '.selected' : ''}`, {
    type: 'button',
    onClick: () => {
      setTheme(key);
      renderTheme();
    },
  }, icon(ic, { size: 14 }), label)));
  renderTheme();

  // ----- account -----
  const username = h('input.input', { value: state.user.username, autocomplete: 'username', maxlength: 40 });
  const userBtn = h('button.btn.btn-ghost', { type: 'button' }, 'Change username');
  userBtn.addEventListener('click', busy(userBtn, async () => {
    try {
      const res = await api.changeUsername(username.value);
      state.user = res.user;
      toast('Username updated.', 'success');
    } catch (err) {
      toastError(err);
    }
  }));

  const pwCurrent = h('input.input', { type: 'password', autocomplete: 'current-password', placeholder: 'Current password' });
  const pwNext = h('input.input', { type: 'password', autocomplete: 'new-password', placeholder: 'New password (min. 8 characters)' });
  const pwBtn = h('button.btn.btn-ghost', { type: 'button' }, icon('lock', { size: 16 }), 'Change password');
  pwBtn.addEventListener('click', busy(pwBtn, async () => {
    try {
      await api.changePassword(pwCurrent.value, pwNext.value);
      pwCurrent.value = '';
      pwNext.value = '';
      toast('Password changed. Other devices were logged out.', 'success');
    } catch (err) {
      toastError(err);
    }
  }));

  const logoutBtn = h('button.btn.btn-ghost', { type: 'button', onClick: onLogout }, icon('logout', { size: 16 }), 'Log out');

  // ----- backup -----
  const fileInput = h('input', { type: 'file', accept: 'application/json,.json', hidden: true });
  fileInput.addEventListener('change', async () => {
    const file = fileInput.files?.[0];
    fileInput.value = '';
    if (!file) return;
    let data;
    try {
      data = JSON.parse(await file.text());
    } catch {
      return toast('That file is not valid JSON.', 'error');
    }
    const ok = await confirmDialog({
      title: 'Import backup?',
      message: `This replaces ALL current buckets, tasks and archive with the backup (${data?.buckets?.length ?? 0} buckets, ${data?.tasks?.length ?? 0} tasks). Your login stays the same.`,
      confirmText: 'Replace everything', danger: true,
    });
    if (!ok) return;
    state.ui.archive.tasks = null;
    await run(api.importData(data)).then(() => toast('Backup imported.', 'success')).catch(() => {});
  });

  const preview = () => {
    const start = parseHm(s.dayStart || '09:00');
    return `${fmtHm(start)} – ${fmtHm(start + (s.dayHours || 0) * 60)}`;
  };
  const dayPreview = h('span.hint', preview());
  dayStart.addEventListener('input', () => (dayPreview.textContent = preview()));
  dayHours.addEventListener('input', () => (dayPreview.textContent = preview()));

  return h('div.page.settings',
    h('header.page-head', h('div', h('h1.page-title', icon('settings', { size: 22 }), 'Settings'))),

    h('div.settings-grid',
      h('section.panel.settings-card',
        h('h2.card-title', icon('clock', { size: 18 }), 'Story points → time'),
        h('p.card-sub', 'How long one task of each size takes you. Used for the time shown on cards and to plan your day.'),
        h('div.pt-table', pointRows)),

      h('section.panel.settings-card',
        h('h2.card-title', icon('sunrise', { size: 18 }), 'Your day'),
        h('p.card-sub', 'Your Today page lays tasks out on a timeline starting at this time.'),
        h('label.field', h('span.field-label', 'Day starts at'), dayStart),
        h('label.field', h('span.field-label', 'Hours of work per day'), h('div.inline', dayHours, dayPreview)),
        h('h2.card-title.mt', icon('archive', { size: 18 }), 'Auto-archive'),
        h('label.field', h('span.field-label', 'Archive completed tasks after'), h('div.inline', archiveHours, h('span.hint', 'hours')))),
    ),
    h('div.save-row', saveBtn),

    h('div.settings-grid',
      h('section.panel.settings-card',
        h('h2.card-title', icon('palette', { size: 18 }), 'Appearance'),
        h('p.card-sub', 'Saved on this device.'),
        themeSeg),

      h('section.panel.settings-card',
        h('h2.card-title', icon('user', { size: 18 }), 'Account'),
        h('label.field', h('span.field-label', 'Username'), h('div.inline', username, userBtn)),
        h('div.field', h('span.field-label', 'Password'), pwCurrent, pwNext, h('div.inline', pwBtn)),
        h('div.divider'),
        logoutBtn),

      h('section.panel.settings-card',
        h('h2.card-title', icon('flag', { size: 18 }), 'Tags'),
        h('p.card-sub', 'Tags group tasks that belong together, like everything for a paper. Add them in a task, or type #tag when adding one.'),
        state.board.tags.length
          ? h('ul.tag-admin', state.board.tags.map((t) => h('li',
            tagChip(t),
            h('span.muted', `${t.active} on board · ${t.archived} archived`),
            h('button.icon-btn', { type: 'button', title: 'Edit tag', 'aria-label': `Edit tag ${t.name}`, onClick: () => openTagEditor(t) }, icon('edit', { size: 15 })))))
          : h('p.muted', 'No tags yet.')),

      h('section.panel.settings-card',
        h('h2.card-title', icon('database', { size: 18 }), 'Backup'),
        h('p.card-sub', 'Download everything as a JSON file, or restore from one. Good to do before reinstalling.'),
        h('div.inline.wrap',
          h('a.btn.btn-ghost', { href: '/api/export', download: '' }, icon('download', { size: 16 }), 'Export backup'),
          h('button.btn.btn-ghost', { type: 'button', onClick: () => fileInput.click() }, icon('upload', { size: 16 }), 'Import backup')),
        fileInput)),

    h('p.muted.center.about', 'Moon Kanban · made for calm, focused days 🌙'));
}
