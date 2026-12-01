import { h, icon } from './dom.js';
import { api } from './api.js';
import { openModal, confirmDialog, busy, toast } from './ui.js';
import { state, run, bucketById, tasksIn, isFull, reorderBuckets } from './app.js';
import { POINTS, fmtDuration, fmtDurationLong, minutesFor, fmtRemaining, fmtRelative } from './time.js';

export const COLORS = ['#8b8cf8', '#a78bfa', '#e879f9', '#f472b6', '#f43f5e', '#fb923c', '#fbbf24', '#a3e635', '#34d399', '#2dd4bf', '#38bdf8', '#94a3b8'];
export const EMOJIS = ['🌌', '🚀', '☀️', '⛔', '🌕', '🌙', '⭐', '🪐', '☄️', '🔥', '💡', '📌', '🎯', '📚', '🏠', '💼', '🛒', '🧘', '🎨', '💪', '🧹', '✉️', '🗓️', '🌱'];

export const ROLE_INFO = {
  normal: { label: 'Normal', hint: 'A regular bucket.', icon: 'board' },
  today: { label: 'Today', hint: 'Its tasks appear on your Today page.', icon: 'sun' },
  blocked: { label: 'Blocked', hint: 'Cards turn red so blockers stand out.', icon: 'ban' },
  done: { label: 'Completed', hint: 'Tasks are archived automatically after a while.', icon: 'check' },
};

export function inferRole(name) {
  const n = String(name || '').trim().toLowerCase();
  if (['today', 'heute'].includes(n)) return 'today';
  if (['blocked', 'blockiert', 'waiting'].includes(n)) return 'blocked';
  if (['completed', 'complete', 'done', 'finished', 'erledigt', 'fertig'].includes(n)) return 'done';
  return 'normal';
}

// ---------- small pieces ----------

export function pointsChip(points, { showNone = false } = {}) {
  if (!points) return showNone ? h('span.chip.chip-muted', 'No estimate') : null;
  const min = minutesFor(points, state.board.settings);
  return h('span.chip.chip-points', { title: `${points} story points ≈ ${fmtDurationLong(min)}` },
    h('b', points), h('span.chip-unit', 'SP'), h('span.chip-sep'), icon('clock', { size: 12 }), fmtDuration(min));
}

export function archiveCountdown(task) {
  if (!task.completed_at) return null;
  const ms = task.completed_at + state.board.settings.archiveAfterHours * 3600_000 - Date.now();
  return h('span.chip.chip-archive', { title: 'Moves to the archive automatically' }, icon('archive', { size: 12 }), `archives in ${fmtRemaining(ms)}`);
}

export function taskCard(task, bucket, { onOpen = () => openTaskEditor(task) } = {}) {
  const role = bucket?.role;
  return h(`article.task${role === 'blocked' ? '.is-blocked' : ''}${role === 'done' ? '.is-done' : ''}`, {
    dataset: { id: task.id },
    tabindex: '0',
    'aria-label': task.title,
    onClick: onOpen,
    onKeydown: (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        onOpen();
      }
    },
  },
  role === 'blocked' ? h('div.task-flag', icon('ban', { size: 12 }), 'Blocked') : null,
  h('div.task-title', role === 'done' ? h('span.done-check', icon('check', { size: 12 })) : null, task.title),
  task.notes ? h('p.task-notes', task.notes) : null,
  h('div.task-meta', pointsChip(task.points), role === 'done' ? archiveCountdown(task) : null));
}

// ---------- story point picker ----------

export function pointsPicker(value, onChange, { compact = false } = {}) {
  const settings = state.board.settings;
  const wrap = h(`div.points-picker${compact ? '.compact' : ''}`, { role: 'radiogroup', 'aria-label': 'Story points' });
  const options = [null, ...POINTS];
  const render = () => {
    wrap.replaceChildren(...options.map((p) => h(`button.pp-opt${p === value ? '.selected' : ''}`, {
      type: 'button', role: 'radio', 'aria-checked': String(p === value),
      // In quick-add rows keep the cursor in the text field so Enter still adds the task.
      onMousedown: compact ? (e) => e.preventDefault() : undefined,
      title: p ? `${p} SP ≈ ${fmtDurationLong(settings.pointsMap[p])}` : 'No estimate',
      onClick: () => {
        value = p;
        render();
        onChange(p);
      },
    },
    h('span.pp-num', p ?? '–'),
    compact ? null : h('span.pp-time', p ? fmtDuration(settings.pointsMap[p]) : 'none'))));
  };
  render();
  return wrap;
}

// ---------- task editor ----------

export function openTaskEditor(task, { defaultBucketId } = {}) {
  const isNew = !task?.id;
  const draft = {
    title: task?.title ?? '',
    notes: task?.notes ?? '',
    points: task?.points ?? null,
    bucket_id: task?.bucket_id ?? defaultBucketId ?? state.board.buckets[0]?.id,
  };
  const bucket = () => bucketById(draft.bucket_id);

  const estimate = h('div.estimate');
  const renderEstimate = () => {
    const min = minutesFor(draft.points, state.board.settings);
    estimate.replaceChildren(
      h('div.estimate-icon', icon('clock', { size: 20 })),
      draft.points
        ? h('div', h('div.estimate-main', `≈ ${fmtDurationLong(min)}`), h('div.estimate-sub', `${draft.points} story point${draft.points === 1 ? '' : 's'}`))
        : h('div', h('div.estimate-main.muted', 'No estimate yet'), h('div.estimate-sub', 'Pick story points to see how long this takes')),
    );
  };
  renderEstimate();

  const title = h('textarea.input.input-title', {
    rows: 1, maxlength: 200, placeholder: 'What needs doing?', value: draft.title, autofocus: true,
    onInput: (e) => {
      draft.title = e.target.value;
      autoGrow(e.target);
    },
    onKeydown: (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        save();
      }
    },
  });
  const notes = h('textarea.input.input-notes', {
    rows: 4, maxlength: 5000, placeholder: 'Notes, links, details…', value: draft.notes,
    onInput: (e) => {
      draft.notes = e.target.value;
      autoGrow(e.target);
    },
  });

  const bucketSelect = h('select.input.select', {
    onChange: (e) => {
      draft.bucket_id = Number(e.target.value);
      m.panel.style.setProperty('--accent-c', bucket()?.color);
    },
  }, state.board.buckets.map((b) => {
    const count = tasksIn(b.id).length;
    const full = b.id !== task?.bucket_id && isFull(b);
    return h('option', { value: b.id, selected: b.id === draft.bucket_id, disabled: full },
      `${b.icon ? b.icon + '  ' : ''}${b.name}${b.wip_limit ? `  (${count}/${b.wip_limit})` : ''}${full ? ' — full' : ''}`);
  }));

  const saveBtn = h('button.btn.btn-primary', { type: 'button' }, isNew ? 'Add task' : 'Save');
  const save = busy(saveBtn, async () => {
    if (!draft.title.trim()) {
      title.focus();
      toast('Give your task a title first.', 'warn');
      return;
    }
    const fields = { title: draft.title, notes: draft.notes, points: draft.points };
    if (isNew) {
      await run(api.createTask({ ...fields, bucket_id: draft.bucket_id }));
    } else {
      const changed = fields.title !== task.title || fields.notes !== task.notes || fields.points !== task.points;
      if (changed) await run(api.updateTask(task.id, fields));
      if (draft.bucket_id !== task.bucket_id) await run(api.moveTask(task.id, draft.bucket_id, null));
    }
    m.close();
  });
  saveBtn.addEventListener('click', () => save().catch(() => {}));

  const deleteBtn = isNew ? null : h('button.btn.btn-ghost.btn-danger-text', { type: 'button' }, icon('trash', { size: 16 }), 'Delete');
  deleteBtn?.addEventListener('click', async () => {
    const ok = await confirmDialog({ title: 'Delete task?', message: `“${task.title}” will be gone for good.`, confirmText: 'Delete', danger: true });
    if (!ok) return;
    await run(api.deleteTask(task.id)).catch(() => {});
    m.close();
  });

  const body = h('div.editor',
    title,
    h('div.editor-grid',
      h('label.field', h('span.field-label', 'Bucket'), bucketSelect),
      h('div.field', h('span.field-label', 'Story points'), pointsPicker(draft.points, (p) => {
        draft.points = p;
        renderEstimate();
      }))),
    estimate,
    h('label.field', h('span.field-label', 'Notes'), notes),
    isNew ? null : h('p.editor-meta', `Created ${fmtRelative(task.created_at)} · updated ${fmtRelative(task.updated_at)}`));

  body.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      save().catch(() => {});
    }
  });

  const m = openModal({
    title: isNew ? 'New task' : 'Edit task',
    className: 'modal-task',
    accent: bucket()?.color,
    body,
    footer: [deleteBtn, h('span.spacer'), h('button.btn.btn-ghost', { type: 'button', onClick: () => m.close() }, 'Cancel'), saveBtn],
  });
  requestAnimationFrame(() => {
    autoGrow(title);
    autoGrow(notes);
  });
}

export function autoGrow(el) {
  el.style.height = 'auto';
  el.style.height = `${el.scrollHeight + 2}px`;
}

// ---------- bucket editor ----------

export function openBucketEditor(bucket) {
  const isNew = !bucket;
  const draft = {
    name: bucket?.name ?? '',
    icon: bucket?.icon ?? '',
    color: bucket?.color ?? COLORS[(state.board.buckets.length * 5) % COLORS.length],
    role: bucket?.role ?? 'normal',
    wip_limit: bucket?.wip_limit ?? null,
  };
  let roleTouched = !isNew;
  let m = null;
  const count = bucket ? tasksIn(bucket.id).length : 0;

  const preview = h('div.bucket-preview');
  const renderPreview = () => {
    m?.panel.style.setProperty('--accent-c', draft.color);
    preview.style.setProperty('--c', draft.color);
    preview.replaceChildren(...[
      h('span.bucket-icon', draft.icon || '•'),
      h('span.bucket-preview-name', draft.name || 'Bucket name'),
      draft.role !== 'normal' ? h('span.role-pill', icon(ROLE_INFO[draft.role].icon, { size: 12 }), ROLE_INFO[draft.role].label) : null,
      h('span.count', draft.wip_limit ? `${count} / ${draft.wip_limit}` : String(count)),
    ].filter(Boolean));
  };

  const nameInput = h('input.input', {
    value: draft.name, maxlength: 40, placeholder: 'e.g. Today, Errands, Waiting…', autofocus: true,
    onInput: (e) => {
      draft.name = e.target.value;
      if (!roleTouched) {
        draft.role = inferRole(draft.name);
        renderRoles();
      }
      renderPreview();
    },
    onKeydown: (e) => e.key === 'Enter' && save().catch(() => {}),
  });

  const iconInput = h('input.input.input-icon', {
    value: draft.icon, maxlength: 16, placeholder: '🙂', 'aria-label': 'Icon',
    onInput: (e) => {
      draft.icon = e.target.value.trim();
      renderPreview();
    },
  });
  const emojiGrid = h('div.emoji-grid', EMOJIS.map((em) => h('button.emoji-opt', {
    type: 'button',
    onClick: () => {
      draft.icon = em;
      iconInput.value = em;
      renderPreview();
    },
  }, em)));

  const swatches = h('div.swatches');
  const renderSwatches = () => swatches.replaceChildren(...COLORS.map((c) => h(`button.swatch${c === draft.color ? '.selected' : ''}`, {
    type: 'button', style: { '--c': c }, 'aria-label': `Color ${c}`,
    onClick: () => {
      draft.color = c;
      renderSwatches();
      renderPreview();
    },
  })));
  renderSwatches();

  const roles = h('div.role-grid', { role: 'radiogroup' });
  const renderRoles = () => roles.replaceChildren(...Object.entries(ROLE_INFO).map(([key, info]) => h(`button.role-opt${draft.role === key ? '.selected' : ''}`, {
    type: 'button', role: 'radio', 'aria-checked': String(draft.role === key), dataset: { role: key },
    onClick: () => {
      draft.role = key;
      roleTouched = true;
      renderRoles();
      renderPreview();
    },
  },
  h('span.role-icon', icon(info.icon, { size: 16 })),
  h('span.role-text', h('b', info.label), h('small', key === 'done'
    ? `Archived ${state.board.settings.archiveAfterHours}h after landing here.`
    : info.hint)))));
  renderRoles();

  const limitInput = h('input.input.input-limit', {
    type: 'number', min: 1, max: 999, step: 1, inputmode: 'numeric', placeholder: '∞',
    value: draft.wip_limit ?? '',
    onInput: (e) => {
      draft.wip_limit = e.target.value === '' ? null : Number(e.target.value);
      renderPreview();
    },
  });

  const saveBtn = h('button.btn.btn-primary', { type: 'button' }, isNew ? 'Create bucket' : 'Save');
  const save = busy(saveBtn, async () => {
    if (!draft.name.trim()) {
      nameInput.focus();
      toast('Give your bucket a name.', 'warn');
      return;
    }
    const data = { ...draft, wip_limit: draft.wip_limit || null };
    if (isNew) await run(api.createBucket(data));
    else await run(api.updateBucket(bucket.id, data));
    m.close();
  });
  saveBtn.addEventListener('click', () => save().catch(() => {}));

  let footer = [h('span.spacer'), h('button.btn.btn-ghost', { type: 'button', onClick: () => m?.close() }, 'Cancel'), saveBtn];
  if (!isNew) {
    const ids = () => state.board.buckets.map((b) => b.id);
    const shift = (dir) => {
      const list = ids();
      const i = list.indexOf(bucket.id);
      const j = i + dir;
      if (j < 0 || j >= list.length) return;
      [list[i], list[j]] = [list[j], list[i]];
      reorderBuckets(list);
    };
    const del = h('button.btn.btn-ghost.btn-danger-text', { type: 'button' }, icon('trash', { size: 16 }), 'Delete');
    del.addEventListener('click', async () => {
      const ok = await confirmDialog({
        title: `Delete “${bucket.name}”?`,
        message: count ? `Its ${count} task${count === 1 ? '' : 's'} will be moved to the archive, so nothing is lost.` : 'This bucket is empty.',
        confirmText: 'Delete bucket', danger: true,
      });
      if (!ok) return;
      await run(api.deleteBucket(bucket.id)).catch(() => {});
      m.close();
    });
    footer = [
      del,
      h('div.btn-group',
        h('button.icon-btn', { type: 'button', title: 'Move left', 'aria-label': 'Move left', onClick: () => shift(-1) }, icon('left')),
        h('button.icon-btn', { type: 'button', title: 'Move right', 'aria-label': 'Move right', onClick: () => shift(1) }, icon('right'))),
      ...footer,
    ];
  }

  const body = h('div.editor',
    preview,
    h('div.editor-grid.editor-grid-name',
      h('label.field', h('span.field-label', 'Name'), nameInput),
      h('label.field.field-icon', h('span.field-label', 'Icon'), iconInput)),
    emojiGrid,
    h('div.field', h('span.field-label', 'Color'), swatches),
    h('div.field', h('span.field-label', 'Type'), roles),
    h('label.field.field-limit',
      h('span.field-label', 'Task limit'),
      h('div.limit-row', limitInput, h('span.hint', 'Max. tasks allowed in this bucket. Leave empty for no limit.'))));

  m = openModal({
    title: isNew ? 'New bucket' : 'Edit bucket',
    className: 'modal-bucket',
    accent: draft.color,
    body,
    footer,
  });
  renderPreview();
}
