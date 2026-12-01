import { h, icon } from '../dom.js';
import { api } from '../api.js';
import { toast } from '../ui.js';
import { enableDnd } from '../dnd.js';
import {
  state, run, rerender, tasksIn, isFull, bucketById, moveTask, reorderBuckets, activeTagFilter, hasTag, parseHashtags,
} from '../app.js';
import { taskCard, openBucketEditor, openTagEditor, pointsPicker, tagChip, ROLE_INFO } from '../components.js';
import { fmtEstimate, minutesFor } from '../time.js';

// Remember scroll positions across re-renders.
const scroll = { board: 0, lists: new Map() };

/** Tasks of a bucket that pass the current tag filter. */
const visibleTasks = (bucketId, filter) => (filter ? tasksIn(bucketId).filter((t) => hasTag(t, filter.id)) : tasksIn(bucketId));

export function renderBoard() {
  const { buckets } = state.board;
  const filter = activeTagFilter();

  const board = h('div.board', { onScroll: (e) => (scroll.board = e.target.scrollLeft) },
    buckets.map((b) => bucketColumn(b, filter)),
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
    onDrop: ({ item, toList, index }) => {
      const taskId = Number(item.dataset.id);
      const bucketId = Number(toList.dataset.bucket);
      moveTask(taskId, bucketId, filter ? realIndex(bucketId, taskId, index, filter) : index);
    },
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

  return h('div.board-wrap', tagBar(filter), board);
}

/**
 * With a filter on, the drop index counts only visible cards.
 * Translate it into a position among all cards in that bucket.
 */
function realIndex(bucketId, taskId, visibleIndex, filter) {
  const all = tasksIn(bucketId).map((t) => t.id).filter((id) => id !== taskId);
  const visible = visibleTasks(bucketId, filter).map((t) => t.id).filter((id) => id !== taskId);
  if (visibleIndex < visible.length) return all.indexOf(visible[visibleIndex]);
  if (visible.length) return all.indexOf(visible.at(-1)) + 1;
  return all.length;
}

// ---------- tag filter bar ----------

function tagBar(filter) {
  const tags = state.board.tags.filter((t) => t.active > 0 || t.id === filter?.id);
  if (!tags.length) return null;

  const pick = (id) => {
    state.ui.tagFilter = state.ui.tagFilter === id ? null : id;
    rerender();
  };

  const bar = h('div.tagbar', { role: 'toolbar', 'aria-label': 'Filter by tag' },
    h('span.tagbar-label', icon('flag', { size: 13 }), 'Tags'),
    h(`button.tag-filter${filter ? '' : '.active'}`, { type: 'button', onClick: () => pick(null) }, 'All'),
    tags.map((t) => h(`button.tag-filter${filter?.id === t.id ? '.active' : ''}`, {
      type: 'button', style: { '--tc': t.color }, 'aria-pressed': String(filter?.id === t.id),
      onClick: () => pick(t.id),
    }, h('span.tag-dot'), t.name, h('span.tag-count', String(t.active)))));

  return filter ? h('div.tagbar-wrap', bar, tagProgress(filter)) : h('div.tagbar-wrap', bar);
}

/** "3 of 8 done · ≈ 6h left" for the selected tag, counting the archive too. */
function tagProgress(tag) {
  const { settings } = state.board;
  const roleOf = (t) => bucketById(t.bucket_id)?.role;
  const tasks = state.board.tasks.filter((t) => hasTag(t, tag.id));
  const doneOnBoard = tasks.filter((t) => roleOf(t) === 'done').length;
  const open = tasks.filter((t) => roleOf(t) !== 'done');
  const blocked = open.filter((t) => roleOf(t) === 'blocked').length;
  const unestimated = open.filter((t) => !t.points).length;
  const leftMin = open.reduce((sum, t) => sum + minutesFor(t.points, settings), 0);
  const total = tasks.length + tag.archived;
  const done = doneOnBoard + tag.archived;
  const ratio = total ? done / total : 0;

  return h('div.tag-progress', { style: { '--tc': tag.color } },
    tagChip(tag),
    h('div.tp-main',
      h('div.tp-line',
        h('b', `${done} of ${total} done`),
        open.length ? h('span', `${open.length} open`) : h('span.tp-good', 'all done 🎉'),
        leftMin ? h('span', icon('clock', { size: 12 }), `≈ ${fmtEstimate(leftMin, settings.dayHours)} left`) : null,
        unestimated ? h('span.muted', `${unestimated} without estimate`) : null,
        blocked ? h('span.tp-blocked', icon('ban', { size: 12 }), `${blocked} blocked`) : null),
      h('div.tp-bar', h('span', { style: { '--fill': String(ratio) } }))),
    h('span.tp-hint', 'New tasks get this tag'),
    h('button.icon-btn', { type: 'button', title: 'Edit tag', 'aria-label': 'Edit tag', onClick: () => openTagEditor(tag) }, icon('edit', { size: 16 })),
    h('button.icon-btn', {
      type: 'button', title: 'Show all tasks', 'aria-label': 'Clear filter',
      onClick: () => {
        state.ui.tagFilter = null;
        rerender();
      },
    }, icon('x', { size: 16 })));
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

function bucketColumn(bucket, filter) {
  const tasks = tasksIn(bucket.id);
  const shown = visibleTasks(bucket.id, filter);
  const full = isFull(bucket);
  const over = bucket.wip_limit != null && tasks.length > bucket.wip_limit;
  const totalMin = shown.reduce((sum, t) => sum + minutesFor(t.points, state.board.settings), 0);
  const role = ROLE_INFO[bucket.role];

  const list = h('div.task-list', {
    dataset: { bucket: bucket.id },
    onScroll: (e) => scroll.lists.set(String(bucket.id), e.target.scrollTop),
  },
  shown.length
    ? shown.map((t) => taskCard(t, bucket))
    : h('div.empty-hint', filter ? `No #${filter.name} tasks here` : bucket.role === 'done' ? 'Finished tasks land here' : 'Drop tasks here'));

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
    totalMin ? h('span', icon('clock', { size: 12 }), `≈ ${fmtEstimate(totalMin, state.board.settings.dayHours)}`) : h('span.muted', 'No estimates'),
    filter && shown.length !== tasks.length ? h('span.muted', `${shown.length} of ${tasks.length} shown`) : null,
    bucket.role === 'done' ? h('span', icon('archive', { size: 12 }), `auto-archive ${state.board.settings.archiveAfterHours}h`) : null,
    bucket.role === 'today' ? h('a.link', { href: '#/today' }, icon('sun', { size: 12 }), 'Plan my day') : null),
  list,
  composer(bucket, full, filter));
}

function composer(bucket, full, filter) {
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
    if (!draft.title.trim()) return close();
    const { title, tags } = parseHashtags(draft.title);
    if (!title) return toast('Add a title as well as the #tags.', 'warn');
    if (filter && !tags.some((t) => t.toLowerCase() === filter.name.toLowerCase())) tags.push(filter.name);
    try {
      await run(api.createTask({ bucket_id: bucket.id, title, points: draft.points, tags }));
      state.ui.drafts[bucket.id] = { title: '', points: draft.points };
      rerender();
      const list = document.querySelector(`.task-list[data-bucket="${bucket.id}"]`);
      if (list) list.scrollTop = list.scrollHeight;
    } catch {
      /* toast already shown */
    }
  };

  const input = h('textarea.input.composer-input', {
    rows: 2, maxlength: 240, placeholder: 'Task title… add #tags, Enter to save', value: draft.title,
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
    filter ? h('div.composer-tag', 'Will be tagged ', tagChip(filter)) : null,
    h('div.composer-row',
      pointsPicker(draft.points, (p) => (draft.points = p), { compact: true }),
      h('div.composer-actions',
        h('button.icon-btn', { type: 'button', 'aria-label': 'Cancel', onClick: close }, icon('x', { size: 16 })),
        h('button.btn.btn-primary.btn-sm', { type: 'button', onClick: submit }, 'Add'))));
}
