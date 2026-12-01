import { h, icon } from '../dom.js';
import { api } from '../api.js';
import { toast } from '../ui.js';
import { enableDnd } from '../dnd.js';
import { state, run, rerender, tasksIn, isFull, bucketById, moveTask, reorderBuckets } from '../app.js';
import { taskCard, openBucketEditor, pointsPicker, ROLE_INFO } from '../components.js';
import { fmtDuration, minutesFor } from '../time.js';

// Remember scroll positions across re-renders.
const scroll = { board: 0, lists: new Map() };

export function renderBoard() {
  const { buckets } = state.board;

  const board = h('div.board', { onScroll: (e) => (scroll.board = e.target.scrollLeft) },
    buckets.map(bucketColumn),
    h('button.add-bucket', { type: 'button', onClick: () => openBucketEditor(null) },
      h('span.add-bucket-icon', icon('plus', { size: 22 })),
      h('span.add-bucket-label', 'Add bucket')));

  if (!buckets.length) {
    board.prepend(h('div.board-empty',
      h('div.empty-moon', '🌑'),
      h('h3', 'No buckets yet'),
      h('p', 'Create your first bucket to start planning.')));
  }

  // Drag tasks between buckets
  enableDnd(board, {
    item: '.task',
    list: '.task-list',
    zone: '.bucket',
    canEnter: (list) => !isFull(bucketById(Number(list.dataset.bucket))),
    scrollers: () => [board, ...board.querySelectorAll('.task-list')],
    onDrop: ({ item, toList, index }) => moveTask(Number(item.dataset.id), Number(toList.dataset.bucket), index),
    onDenied: (list) => {
      const b = bucketById(Number(list.dataset.bucket));
      toast(`“${b.name}” is full (${b.wip_limit} max). Finish or move a task first.`, 'warn');
    },
  });

  // Drag buckets by their header to reorder them
  enableDnd(board, {
    item: '.bucket',
    list: '.board',
    handle: '.bucket-head',
    axis: 'x',
    scrollers: () => [board],
    onDrop: ({ item, index }) => {
      const ids = state.board.buckets.map((b) => b.id).filter((id) => id !== Number(item.dataset.id));
      ids.splice(index, 0, Number(item.dataset.id));
      reorderBuckets(ids);
    },
  });

  return board;
}

/** Called after the board is in the DOM. */
export function afterBoardMount(root) {
  const board = root.querySelector('.board');
  if (!board) return;
  board.scrollLeft = scroll.board;
  for (const list of board.querySelectorAll('.task-list')) {
    const top = scroll.lists.get(list.dataset.bucket);
    if (top) list.scrollTop = top;
  }
  const composer = board.querySelector('.composer-input');
  if (composer && !document.querySelector('.overlay')) {
    composer.focus({ preventScroll: true });
    composer.setSelectionRange(composer.value.length, composer.value.length);
  }
}

function bucketColumn(bucket) {
  const tasks = tasksIn(bucket.id);
  const full = isFull(bucket);
  const over = bucket.wip_limit != null && tasks.length > bucket.wip_limit;
  const totalMin = tasks.reduce((sum, t) => sum + minutesFor(t.points, state.board.settings), 0);
  const role = ROLE_INFO[bucket.role];

  const list = h('div.task-list', {
    dataset: { bucket: bucket.id },
    onScroll: (e) => scroll.lists.set(String(bucket.id), e.target.scrollTop),
  },
  tasks.length
    ? tasks.map((t) => taskCard(t, bucket))
    : h('div.empty-hint', bucket.role === 'done' ? 'Finished tasks land here' : 'Drop tasks here'));

  return h(`section.bucket.role-${bucket.role}${full ? '.is-full' : ''}`, {
    dataset: { id: bucket.id },
    style: { '--c': bucket.color },
  },
  h('header.bucket-head', { title: 'Drag to reorder' },
    h('span.bucket-icon', bucket.icon || '•'),
    h('h2.bucket-name', bucket.name),
    bucket.role !== 'normal' ? h('span.role-dot', { title: `${role.label}: ${role.hint}` }, icon(role.icon, { size: 13 })) : null,
    h(`span.count${over ? '.is-over' : full ? '.is-full' : ''}`, {
      title: bucket.wip_limit ? `${tasks.length} of max. ${bucket.wip_limit} tasks` : `${tasks.length} tasks`,
    }, bucket.wip_limit ? `${tasks.length} / ${bucket.wip_limit}` : String(tasks.length)),
    h('button.icon-btn.bucket-menu', {
      type: 'button', 'aria-label': `Edit bucket ${bucket.name}`, title: 'Edit bucket',
      onClick: () => openBucketEditor(bucket),
    }, icon('more'))),
  bucket.wip_limit ? h('div.wip-bar', h('span', { style: { '--fill': `${Math.min(1, tasks.length / bucket.wip_limit)}` } })) : null,
  h('div.bucket-stats',
    totalMin ? h('span', icon('clock', { size: 12 }), `≈ ${fmtDuration(totalMin)}`) : h('span.muted', 'No estimates'),
    bucket.role === 'done' ? h('span', icon('archive', { size: 12 }), `auto-archive ${state.board.settings.archiveAfterHours}h`) : null,
    bucket.role === 'today' ? h('a.link', { href: '#/today' }, icon('sun', { size: 12 }), 'Plan my day') : null),
  list,
  composer(bucket, full));
}

function composer(bucket, full) {
  if (full) {
    return h('div.bucket-full-note', icon('gauge', { size: 14 }), 'Bucket is full — finish something first');
  }
  if (state.ui.composer !== bucket.id) {
    return h('button.add-task', {
      type: 'button',
      onClick: () => {
        state.ui.composer = bucket.id;
        rerender();
      },
    }, icon('plus', { size: 16 }), 'Add task');
  }

  const draft = (state.ui.drafts[bucket.id] ??= { title: '', points: null });
  const close = () => {
    state.ui.composer = null;
    rerender();
  };
  const submit = async () => {
    const title = draft.title.trim();
    if (!title) return close();
    try {
      await run(api.createTask({ bucket_id: bucket.id, title, points: draft.points }));
      state.ui.drafts[bucket.id] = { title: '', points: draft.points };
      rerender();
      const list = document.querySelector(`.task-list[data-bucket="${bucket.id}"]`);
      if (list) list.scrollTop = list.scrollHeight;
    } catch {
      /* toast already shown */
    }
  };

  const input = h('textarea.input.composer-input', {
    rows: 2, maxlength: 200, placeholder: 'Task title… (Enter to add)', value: draft.title,
    onInput: (e) => (draft.title = e.target.value),
    onKeydown: (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        submit();
      } else if (e.key === 'Escape') {
        e.stopPropagation();
        close();
      }
    },
  });

  return h('div.composer',
    input,
    h('div.composer-row',
      pointsPicker(draft.points, (p) => (draft.points = p), { compact: true }),
      h('div.composer-actions',
        h('button.icon-btn', { type: 'button', 'aria-label': 'Cancel', onClick: close }, icon('x', { size: 16 })),
        h('button.btn.btn-primary.btn-sm', { type: 'button', onClick: submit }, 'Add'))));
}
