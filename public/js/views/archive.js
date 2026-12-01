import { h, icon } from '../dom.js';
import { api } from '../api.js';
import { openModal, confirmDialog, toastError, toast } from '../ui.js';
import { state, run, rerender, tasksIn, isFull } from '../app.js';
import { pointsChip } from '../components.js';
import { fmtDate, fmtTime } from '../time.js';

let searchTimer = 0;
let loading = false;

export async function loadArchive() {
  const a = state.ui.archive;
  if (loading) return;
  loading = true;
  try {
    const res = await api.archive(a.q);
    a.tasks = res.tasks;
    a.total = res.total;
  } catch (err) {
    toastError(err);
    a.tasks = a.tasks ?? [];
  } finally {
    loading = false;
  }
  if (state.route === 'archive') rerender();
}

export function renderArchive() {
  const a = state.ui.archive;
  if (a.tasks === null) loadArchive();

  const search = h('input.input.search-input', {
    type: 'search', placeholder: 'Search the archive…', value: a.q, 'aria-label': 'Search archive',
    onInput: (e) => {
      a.q = e.target.value;
      clearTimeout(searchTimer);
      searchTimer = setTimeout(loadArchive, 220);
    },
  });

  const clearBtn = h('button.btn.btn-ghost.btn-danger-text', { type: 'button', disabled: !a.total }, icon('trash', { size: 16 }), 'Empty archive');
  clearBtn.addEventListener('click', async () => {
    const ok = await confirmDialog({
      title: 'Empty the archive?',
      message: `This permanently deletes all ${state.board.archivedCount} archived tasks.`,
      confirmText: 'Delete all', danger: true,
    });
    if (!ok) return;
    await run(api.clearArchive()).catch(() => {});
    loadArchive();
  });

  const root = h('div.page.archive',
    h('header.page-head',
      h('div',
        h('h1.page-title', icon('archive', { size: 22 }), 'Archive'),
        h('p.page-sub', `Completed tasks move here ${state.board.settings.archiveAfterHours} hours after they land in a Completed bucket.`)),
      clearBtn),
    h('div.search-row', h('span.search-icon', icon('search', { size: 16 })), search));

  if (a.tasks === null) {
    root.append(h('div.loading', h('span.spinner'), 'Loading…'));
    return root;
  }
  if (!a.tasks.length) {
    root.append(h('div.panel.empty-state',
      h('div.empty-moon', '🌑'),
      h('h3', a.q ? 'Nothing found' : 'The archive is empty'),
      h('p', a.q ? 'Try a different search.' : 'Finished tasks will drift in here over time.')));
    return root;
  }

  // group by archive day
  const groups = new Map();
  for (const t of a.tasks) {
    const key = new Date(t.archived_at).toDateString();
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(t);
  }

  root.append(h('p.result-count', a.q ? `${a.total} match${a.total === 1 ? '' : 'es'}` : `${a.total} archived task${a.total === 1 ? '' : 's'}`));
  for (const [, tasks] of groups) {
    root.append(h('section.archive-group',
      h('h2.archive-day', fmtDate(tasks[0].archived_at, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })),
      h('ul.archive-list', tasks.map(archiveRow))));
  }
  if (a.total > a.tasks.length) root.append(h('p.muted.center', `Showing the latest ${a.tasks.length}. Use search to find older tasks.`));
  return root;
}

function archiveRow(task) {
  const restoreBtn = h('button.btn.btn-ghost.btn-sm', { type: 'button' }, icon('restore', { size: 14 }), 'Restore');
  restoreBtn.addEventListener('click', () => openRestore(task));
  const delBtn = h('button.icon-btn', { type: 'button', title: 'Delete forever', 'aria-label': 'Delete forever' }, icon('trash', { size: 16 }));
  delBtn.addEventListener('click', async () => {
    const ok = await confirmDialog({ title: 'Delete forever?', message: `“${task.title}” will be permanently deleted.`, confirmText: 'Delete', danger: true });
    if (!ok) return;
    await run(api.deleteTask(task.id)).catch(() => {});
    loadArchive();
  });

  return h('li.archive-item',
    h('span.done-check', icon('check', { size: 12 })),
    h('div.archive-body',
      h('div.archive-title', task.title),
      task.notes ? h('p.task-notes', task.notes) : null,
      h('div.task-meta',
        pointsChip(task.points),
        task.completed_at ? h('span.chip.chip-muted', `done ${fmtDate(task.completed_at)} ${fmtTime(task.completed_at)}`) : null,
        task.last_bucket_name ? h('span.chip.chip-muted', `from ${task.last_bucket_name}`) : null)),
    h('div.archive-actions', restoreBtn, delBtn));
}

function openRestore(task) {
  const m = openModal({
    title: 'Restore task',
    subtitle: `Put “${task.title}” back into a bucket:`,
    className: 'modal-small',
    body: h('div.restore-list', state.board.buckets.map((b) => {
      const full = isFull(b);
      const n = tasksIn(b.id).length;
      const btn = h('button.restore-opt', { type: 'button', disabled: full, style: { '--c': b.color } },
        h('span.bucket-icon', b.icon || '•'),
        h('span.restore-name', b.name),
        h('span.count', b.wip_limit ? `${n} / ${b.wip_limit}` : String(n)),
        full ? h('span.muted', 'full') : null);
      btn.addEventListener('click', async () => {
        try {
          await run(api.restore(task.id, b.id), { silent: true });
          toast(`Restored to “${b.name}”.`, 'success');
          m.close();
          loadArchive();
        } catch (err) {
          toastError(err);
        }
      });
      return btn;
    })),
  });
}
