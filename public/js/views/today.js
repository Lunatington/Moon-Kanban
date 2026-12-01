import { h, icon } from '../dom.js';
import { api } from '../api.js';
import { toast } from '../ui.js';
import { enableDnd } from '../dnd.js';
import { state, run, rerender, tasksIn, isFull, bucketById, bucketsOf, firstBucket, moveTask, parseHashtags } from '../app.js';
import { pointsChip, pointsPicker, openTaskEditor, taskTags } from '../components.js';
import {
  fmtDuration, fmtEstimate, fmtHm, parseHm, minutesNow, minutesFor, startOfToday, moonPhase, fmtTime,
} from '../time.js';

const greeting = (hour) => (hour < 5 ? 'Still up' : hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening');

export function renderToday() {
  const { settings } = state.board;
  const todayBuckets = bucketsOf('today');
  const now = new Date();
  const nowMin = minutesNow(now);
  const dayStart = parseHm(settings.dayStart);
  const dayEnd = dayStart + settings.dayHours * 60;
  const fromNow = state.ui.todayFromNow;
  const phase = moonPhase(now);

  // ----- schedule -----
  const startMin = fromNow ? Math.ceil(nowMin / 5) * 5 : dayStart;
  let cursor = startMin;
  let unestimated = 0;
  const groups = todayBuckets.map((bucket) => ({
    bucket,
    slots: tasksIn(bucket.id).map((task) => {
      // A task bigger than one working day only takes up one day of today's plan.
      const total = minutesFor(task.points, settings);
      const dur = Math.min(total, settings.dayHours * 60);
      if (!task.points) unestimated++;
      const slot = { task, start: cursor, end: cursor + dur, dur, total };
      cursor += dur;
      return slot;
    }),
  }));
  const allSlots = groups.flatMap((g) => g.slots);
  const planned = allSlots.reduce((s, x) => s + x.dur, 0);
  const finish = cursor;
  const capacity = fromNow ? Math.max(0, dayEnd - startMin) : settings.dayHours * 60;
  const overBy = Math.max(0, finish - dayEnd);
  const ratio = capacity ? planned / capacity : planned ? 2 : 0;

  // ----- done today -----
  const since = startOfToday();
  const doneToday = bucketsOf('done')
    .flatMap((b) => tasksIn(b.id))
    .filter((t) => t.completed_at && t.completed_at >= since)
    .sort((a, b) => b.completed_at - a.completed_at);
  const doneMin = doneToday.reduce((s, t) => s + minutesFor(t.points, settings), 0);

  const root = h('div.today');

  // ----- hero -----
  root.append(h('header.today-hero',
    h('div.hero-text',
      h('p.hero-eyebrow', icon('sun', { size: 14 }), 'Today'),
      h('h1.hero-title', now.toLocaleDateString(undefined, { weekday: 'long' })),
      h('p.hero-sub', `${now.toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' })} · ${greeting(now.getHours())}, ${state.user.username}`)),
    h('div.moon-card', { title: `${phase.name}, ${Math.round(phase.illumination * 100)}% illuminated` },
      moonSvg(phase.age / 29.530588853),
      h('div.moon-text', h('b', phase.name), h('span', `${Math.round(phase.illumination * 100)}% lit tonight`)))));

  if (!todayBuckets.length) {
    const btn = h('button.btn.btn-primary', { type: 'button' }, icon('plus', { size: 16 }), 'Create a “Today” bucket');
    btn.addEventListener('click', () => run(api.createBucket({ name: 'Today', icon: '☀️', color: '#fbbf24', role: 'today', wip_limit: 6 })).catch(() => {}));
    root.append(h('div.panel.empty-state',
      h('div.empty-moon', '☀️'),
      h('h3', 'No Today bucket yet'),
      h('p', 'Tasks in a bucket of type “Today” show up here as a plan for your day.'),
      btn));
    return root;
  }

  // ----- stats -----
  const capClass = ratio > 1 ? 'is-over' : ratio > 0.85 ? 'is-tight' : '';
  root.append(h('div.stats',
    h(`div.stat.stat-capacity.${capClass || 'is-ok'}`,
      h('span.stat-label', icon('gauge', { size: 14 }), fromNow ? 'Planned vs. time left' : 'Planned'),
      h('span.stat-value', fmtDuration(planned), h('small', ` / ${fmtDuration(capacity)}`)),
      h('div.cap-bar', h('span', { style: { '--fill': String(Math.min(1, ratio)) } })),
      h('span.stat-note', overBy ? `${fmtDuration(overBy)} past your day's end` : capacity - planned > 0 ? `${fmtDuration(capacity - planned)} free` : 'Fully booked')),
    h('div.stat',
      h('span.stat-label', icon('board', { size: 14 }), 'Tasks'),
      h('span.stat-value', String(allSlots.length)),
      h('span.stat-note', unestimated ? `${unestimated} without estimate` : 'all estimated')),
    h('div.stat',
      h('span.stat-label', icon('flag', { size: 14 }), 'Done by'),
      h('span.stat-value', allSlots.length ? fmtHm(finish) : '—'),
      h('span.stat-note', `day ends ${fmtHm(dayEnd)}`)),
    h('div.stat',
      h('span.stat-label', icon('check', { size: 14 }), 'Done today'),
      h('span.stat-value', String(doneToday.length)),
      h('span.stat-note', doneMin ? `≈ ${fmtDuration(doneMin)} of work` : 'let’s go!'))));

  // ----- plan controls -----
  const seg = (label, value) => h(`button.seg-opt${fromNow === value ? '.selected' : ''}`, {
    type: 'button',
    onClick: () => {
      state.ui.todayFromNow = value;
      rerender();
    },
  }, label);
  root.append(h('div.plan-controls',
    h('h2.section-title', 'Your day'),
    h('div.segmented', seg(`From ${settings.dayStart}`, false), seg('From now', true))));

  // ----- timeline -----
  const timeline = h('div.timeline');
  let endMarkerShown = false;
  for (const { bucket, slots } of groups) {
    const list = h('ol.timeline-list', { dataset: { bucket: bucket.id } });
    if (todayBuckets.length > 1) timeline.append(h('h3.timeline-group', { style: { '--c': bucket.color } }, bucket.icon, ' ', bucket.name));
    if (!slots.length) {
      list.append(h('li.timeline-empty',
        h('p', 'Nothing planned here yet.'),
        h('p.muted', 'Drag tasks into “', bucket.name, '” on the board, or add one below.')));
    }
    for (const slot of slots) {
      if (!endMarkerShown && slot.end > dayEnd && slot.dur > 0) {
        endMarkerShown = true;
        list.append(h('li.end-of-day', h('span', icon('moon', { size: 13 }), `Day ends at ${fmtHm(dayEnd)} — everything below is overtime`)));
      }
      list.append(slotItem(slot, { nowMin, fromNow, overtime: slot.end > dayEnd && slot.dur > 0 }));
    }
    timeline.append(list);
  }
  root.append(timeline);

  enableDnd(timeline, {
    item: '.slot',
    list: '.timeline-list',
    canEnter: (list) => !isFull(bucketById(Number(list.dataset.bucket))),
    onDrop: ({ item, toList, index }) => moveTask(Number(item.dataset.id), Number(toList.dataset.bucket), index),
    onDenied: (list) => toast(`“${bucketById(Number(list.dataset.bucket)).name}” is full.`, 'warn'),
  });

  // ----- quick add -----
  root.append(quickAdd(todayBuckets.find((b) => !isFull(b)) || todayBuckets[0]));

  // ----- done today -----
  if (doneToday.length) {
    root.append(h('section.done-today',
      h('h2.section-title', icon('check', { size: 16 }), 'Done today'),
      h('ul.done-list', doneToday.map((t) => h('li.done-item', { onClick: () => openTaskEditor(t) },
        h('span.done-check', icon('check', { size: 12 })),
        h('span.done-title', t.title),
        pointsChip(t.points),
        h('span.done-time', fmtTime(t.completed_at)))))));
  }

  return root;
}

function slotItem({ task, start, end, dur, total }, { nowMin, fromNow, overtime }) {
  const isNow = dur > 0 && nowMin >= start && nowMin < end;
  const isPast = !fromNow && dur > 0 && end <= nowMin;

  const doneBtn = h('button.slot-done', {
    type: 'button', title: 'Mark as done', 'aria-label': `Mark “${task.title}” as done`,
    onClick: (e) => {
      e.stopPropagation();
      const done = firstBucket('done');
      if (!done) return toast('Create a bucket of type “Completed” first.', 'warn');
      moveTask(task.id, done.id, 0);
    },
  }, icon('check', { size: 16 }));

  return h(`li.slot${isNow ? '.is-now' : ''}${isPast ? '.is-past' : ''}${overtime ? '.is-overtime' : ''}`, {
    dataset: { id: task.id },
  },
  h('div.slot-time',
    h('b', fmtHm(start)),
    dur ? h('span', fmtHm(end)) : h('span', '—')),
  h('div.slot-rail', h('span.slot-dot')),
  h('div.slot-card', {
    tabindex: '0',
    onClick: () => openTaskEditor(task),
    onKeydown: (e) => e.key === 'Enter' && openTaskEditor(task),
  },
  doneBtn,
  h('div.slot-body',
    taskTags(task),
    h('div.slot-title', task.title, isNow ? h('span.now-pill', 'Now') : null),
    h('div.task-meta',
      pointsChip(task.points, { showNone: true }),
      total > dur ? h('span.chip.chip-multiday', { title: 'Bigger than one working day — only today’s part is planned' },
        `today’s part: ${fmtDuration(dur)} of ${fmtEstimate(total, state.board.settings.dayHours)}`) : null,
      task.notes ? h('span.chip.chip-icon', { title: 'Has notes' }, icon('notes', { size: 12 })) : null))));
}

function quickAdd(bucket) {
  const full = isFull(bucket);
  const draft = (state.ui.drafts[`today-${bucket.id}`] ??= { title: '', points: null });
  const input = h('input.input', {
    placeholder: full ? `“${bucket.name}” is full (${bucket.wip_limit} max)` : 'Add something to today… (#tags work too)',
    maxlength: 240, value: draft.title, disabled: full,
    onInput: (e) => (draft.title = e.target.value),
    onKeydown: (e) => e.key === 'Enter' && submit(),
  });
  const submit = async () => {
    const { title, tags } = parseHashtags(draft.title);
    if (!title) return input.focus();
    await run(api.createTask({ bucket_id: bucket.id, title, points: draft.points, tags })).catch(() => {});
    draft.title = '';
    rerender();
    document.querySelector('.quick-add input')?.focus();
  };
  return h(`div.quick-add.panel${full ? '.is-full' : ''}`,
    h('div.quick-add-row', icon('plus', { size: 18 }), input),
    h('div.quick-add-row',
      pointsPicker(draft.points, (p) => (draft.points = p), { compact: true }),
      h('button.btn.btn-primary.btn-sm', { type: 'button', disabled: full, onClick: submit }, 'Add to today')));
}

/** A little SVG moon showing the current phase. f = 0 new, 0.5 full. */
function moonSvg(f) {
  const r = 26;
  const c = 32;
  const cos = Math.cos(2 * Math.PI * f);
  const rx = Math.abs(cos) * r;
  const waxing = f < 0.5;
  const limbSweep = waxing ? 1 : 0;
  const termSweep = waxing ? (cos > 0 ? 0 : 1) : (cos > 0 ? 1 : 0);
  const lit = `M ${c} ${c - r} A ${r} ${r} 0 0 ${limbSweep} ${c} ${c + r} A ${rx} ${r} 0 0 ${termSweep} ${c} ${c - r} Z`;

  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 64 64');
  svg.setAttribute('class', 'moon-svg');
  svg.setAttribute('aria-hidden', 'true');
  const mk = (tag, attrs) => {
    const el = document.createElementNS(ns, tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
    svg.append(el);
    return el;
  };
  mk('circle', { cx: c, cy: c, r, class: 'moon-dark' });
  mk('path', { d: lit, class: 'moon-lit' });
  mk('circle', { cx: 24, cy: 26, r: 4, class: 'moon-crater' });
  mk('circle', { cx: 38, cy: 40, r: 5.5, class: 'moon-crater' });
  mk('circle', { cx: 40, cy: 22, r: 2.5, class: 'moon-crater' });
  return svg;
}
