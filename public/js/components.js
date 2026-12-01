import { h, icon } from './dom.js';
import { api } from './api.js';
import { openModal, confirmDialog, busy, toast } from './ui.js';
import { state, run, bucketById, tasksIn, isFull, reorderBuckets, tagById, tagNames, canonicalTagName } from './app.js';
import { POINTS, fmtDurationLong, fmtEstimate, fmtWorkdays, minutesFor, fmtRemaining, fmtRelative } from './time.js';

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
  const { settings } = state.board;
  const min = minutesFor(points, settings);
  const days = fmtWorkdays(min, settings.dayHours);
  return h(`span.chip.chip-points${days ? '.multi-day' : ''}`, { title: `${points} story points ≈ ${fmtDurationLong(min)}${days ? ` (${days})` : ''}` },
    h('b', points), h('span.chip-unit', 'SP'), h('span.chip-sep'), icon('clock', { size: 12 }), fmtEstimate(min, settings.dayHours));
}

export function archiveCountdown(task) {
  if (!task.completed_at) return null;
  const ms = task.completed_at + state.board.settings.archiveAfterHours * 3600_000 - Date.now();
  return h('span.chip.chip-archive', { title: 'Moves to the archive automatically' }, icon('archive', { size: 12 }), `archives in ${fmtRemaining(ms)}`);
}

export function tagChip(tag, { onRemove, onClick, active = false } = {}) {
  const el = h(`${onClick ? 'button' : 'span'}.tag${active ? '.active' : ''}`, {
    style: { '--tc': tag.color },
    type: onClick ? 'button' : undefined,
    title: onClick ? `Show #${tag.name}` : `#${tag.name}`,
    onClick: onClick ? (e) => {
      e.stopPropagation();
      onClick(tag);
    } : undefined,
  }, h('span.tag-name', tag.name));
  if (onRemove) {
    el.append(h('button.tag-x', {
      type: 'button', 'aria-label': `Remove tag ${tag.name}`,
      onMousedown: (e) => e.preventDefault(),
      onClick: (e) => {
        e.stopPropagation();
        onRemove(tag);
      },
    }, icon('x', { size: 11 })));
  }
  return el;
}

export function taskTags(task) {
  const tags = (task.tags || []).map(tagById).filter(Boolean);
  return tags.length ? h('div.task-tags', tags.map((t) => tagChip(t))) : null;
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
  taskTags(task),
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
    compact ? null : h('span.pp-time', p ? fmtEstimate(settings.pointsMap[p], settings.dayHours) : 'none'))));
  };
  render();
  return wrap;
}

// ---------- tag input (task editor) ----------

/** Chips for the task's tags + a text field with suggestions. onChange(names) */
export function tagInput(initial, onChange) {
  let names = [...initial];
  let options = []; // current suggestions: tag names, plus the typed text as a new tag
  let highlight = 0;
  const same = (a, b) => a.toLowerCase() === b.toLowerCase();
  const chips = h('div.tag-input-chips');
  const suggestions = h('div.tag-suggest');
  const input = h('input.tag-input-field', {
    placeholder: 'Add a tag, e.g. paper', maxlength: 30, 'aria-label': 'Add tag', enterkeyhint: 'done',
    onInput: () => {
      highlight = 0;
      renderSuggestions();
    },
    onFocus: () => renderSuggestions(),
    onBlur: () => setTimeout(() => {
      if (document.activeElement !== input) suggestions.hidden = true;
    }, 150),
    onKeydown: (e) => {
      if (e.key === 'Enter' && input.value.trim()) {
        // pick the highlighted suggestion (an existing tag if one matches)
        e.preventDefault();
        e.stopPropagation();
        add(options[highlight] ?? input.value);
      } else if (e.key === ',' && input.value.trim()) {
        e.preventDefault();
        add(input.value);
      } else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && input.value.trim() && options.length) {
        e.preventDefault();
        highlight = (highlight + (e.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length;
        renderSuggestions();
      } else if (e.key === 'Enter') {
        e.preventDefault();
      } else if (e.key === 'Backspace' && !input.value && names.length) {
        remove(names.length - 1);
      }
    },
  });
  const wrap = h('div.tag-input', { onClick: (e) => e.target === wrap && input.focus() }, chips, input);

  function add(raw) {
    const name = canonicalTagName(raw);
    input.value = '';
    highlight = 0;
    if (!name || names.some((n) => same(n, name))) return renderSuggestions();
    if (names.length >= 10) return toast('A task can have at most 10 tags.', 'warn');
    names.push(name);
    changed();
  }
  function remove(i) {
    names.splice(i, 1);
    changed();
  }
  function changed() {
    renderChips();
    renderSuggestions();
    onChange([...names]);
  }

  function renderChips() {
    chips.replaceChildren(...names.map((name, i) => {
      const tag = state.board.tags.find((t) => same(t.name, name)) ?? { name, color: '#94a3b8' };
      return tagChip(tag, { onRemove: () => remove(i) });
    }));
  }

  function renderSuggestions() {
    const q = input.value.replace(/^#+/, '').trim();
    const matches = state.board.tags
      .filter((t) => !names.some((n) => same(n, t.name)) && (!q || t.name.toLowerCase().includes(q.toLowerCase())))
      .sort((a, b) => (b.active + b.archived) - (a.active + a.archived) || a.name.localeCompare(b.name))
      .slice(0, 8);
    // an exact match goes first so Enter picks it
    matches.sort((a, b) => Number(same(b.name, q)) - Number(same(a.name, q)));
    const isNew = q && !state.board.tags.some((t) => same(t.name, q)) && !names.some((n) => same(n, q));
    options = [...matches.map((t) => t.name), ...(isNew ? [q] : [])];
    if (highlight >= options.length) highlight = 0;
    const opt = (content, value) => h(`button.tag-suggest-opt${q && options[highlight] === value ? '.highlighted' : ''}`, {
      type: 'button',
      onMousedown: (e) => e.preventDefault(),
      onClick: () => {
        add(value);
        input.focus();
      },
    }, content);
    suggestions.replaceChildren(
      ...matches.map((t) => opt(tagChip(t), t.name)),
      ...(isNew ? [opt([icon('plus', { size: 12 }), `Create “${canonicalTagName(q)}”`], q)] : []),
    );
    suggestions.hidden = document.activeElement !== input || !suggestions.childElementCount;
  }

  renderChips();
  suggestions.hidden = true;
  const field = h('div.tag-field', wrap, suggestions);
  /** Turn any half-typed tag into a real one (used before saving). */
  field.commit = () => input.value.trim() && add(input.value);
  return field;
}

// ---------- task editor ----------

export function openTaskEditor(task, { defaultBucketId } = {}) {
  const isNew = !task?.id;
  const draft = {
    title: task?.title ?? '',
    notes: task?.notes ?? '',
    points: task?.points ?? null,
    tags: task ? tagNames(task) : [],
    bucket_id: task?.bucket_id ?? defaultBucketId ?? state.board.buckets[0]?.id,
  };
  const originalTags = [...draft.tags];
  const tagsField = tagInput(draft.tags, (names) => (draft.tags = names));
  const bucket = () => bucketById(draft.bucket_id);

  const estimate = h('div.estimate');
  const renderEstimate = () => {
    const min = minutesFor(draft.points, state.board.settings);
    estimate.replaceChildren(
      h('div.estimate-icon', icon('clock', { size: 20 })),
      draft.points
        ? h('div',
          h('div.estimate-main', `≈ ${fmtDurationLong(min)}`),
          h('div.estimate-sub', [
            `${draft.points} story point${draft.points === 1 ? '' : 's'}`,
            fmtWorkdays(min, state.board.settings.dayHours),
          ].filter(Boolean).join(' · ')))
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
    tagsField.commit();
    const fields = { title: draft.title, notes: draft.notes, points: draft.points, tags: draft.tags };
    if (isNew) {
      await run(api.createTask({ ...fields, bucket_id: draft.bucket_id }));
    } else {
      const tagsChanged = draft.tags.join('\n') !== originalTags.join('\n');
      const changed = fields.title !== task.title || fields.notes !== task.notes || fields.points !== task.points || tagsChanged;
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
    h('div.field', h('span.field-label', 'Tags'), tagsField),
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

// ---------- tag editor ----------

export function openTagEditor(tag) {
  const draft = { name: tag.name, color: tag.color };
  let m = null;

  const preview = h('div.tag-preview');
  const renderPreview = () => {
    m?.panel.style.setProperty('--accent-c', draft.color);
    preview.replaceChildren(tagChip({ name: draft.name || 'tag', color: draft.color }));
  };

  const nameInput = h('input.input', {
    value: draft.name, maxlength: 30, autofocus: true,
    onInput: (e) => {
      draft.name = e.target.value;
      renderPreview();
    },
    onKeydown: (e) => e.key === 'Enter' && save().catch(() => {}),
  });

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

  const saveBtn = h('button.btn.btn-primary', { type: 'button' }, 'Save');
  const save = busy(saveBtn, async () => {
    await run(api.updateTag(tag.id, { name: draft.name, color: draft.color }));
    m.close();
  });
  saveBtn.addEventListener('click', () => save().catch(() => {}));

  const used = tag.active + tag.archived;
  const del = h('button.btn.btn-ghost.btn-danger-text', { type: 'button' }, icon('trash', { size: 16 }), 'Delete');
  del.addEventListener('click', async () => {
    const ok = await confirmDialog({
      title: `Delete #${tag.name}?`,
      message: used ? `The tag is removed from ${used} task${used === 1 ? '' : 's'}. The tasks themselves stay.` : 'No tasks use this tag.',
      confirmText: 'Delete tag', danger: true,
    });
    if (!ok) return;
    await run(api.deleteTag(tag.id)).catch(() => {});
    m.close();
  });

  m = openModal({
    title: 'Edit tag',
    subtitle: `Used by ${tag.active} task${tag.active === 1 ? '' : 's'} on the board and ${tag.archived} in the archive.`,
    className: 'modal-small',
    accent: draft.color,
    body: h('div.editor',
      preview,
      h('label.field', h('span.field-label', 'Name'), nameInput),
      h('div.field', h('span.field-label', 'Color'), swatches)),
    footer: [del, h('span.spacer'), h('button.btn.btn-ghost', { type: 'button', onClick: () => m.close() }, 'Cancel'), saveBtn],
  });
  renderPreview();
}
