// Pointer-based drag & drop that works with mouse, touch and pen.
// Mouse: drag after moving 5px. Touch: press and hold ~250ms, then drag.

import { h } from './dom.js';

const HOLD_MS = 250;
const EDGE = 64;

/**
 * enableDnd(container, {
 *   item: '.task',              // draggable elements
 *   list: '.task-list',         // drop lists (direct parents of items)
 *   zone: '.bucket',            // optional: larger area that maps to its list
 *   handle: '.head',            // optional: only start dragging from inside this element
 *   axis: 'y',                  // list direction ('y' vertical, 'x' horizontal)
 *   canEnter(listEl, itemEl)    // return false to forbid dropping into a list
 *   onDrop({ item, fromList, toList, index, fromIndex })
 *   onDenied(listEl, itemEl)    // released over a list that canEnter() refused
 *   scrollers: () => [elements] // elements to auto-scroll while dragging
 * })
 */
export function enableDnd(container, opts) {
  const axis = opts.axis || 'y';
  let pending = null;
  let drag = null;

  container.addEventListener('pointerdown', onDown);
  // Must be registered up front (non-passive) so we can stop the page from scrolling on touch drag.
  container.addEventListener('touchmove', (e) => drag && e.cancelable && e.preventDefault(), { passive: false });
  container.addEventListener('contextmenu', (e) => (pending || drag) && e.preventDefault());

  function onDown(e) {
    if (pending || drag) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const item = e.target.closest(opts.item);
    if (!item || !container.contains(item) || item.dataset.dragDisabled) return;
    if (opts.handle && !e.target.closest(opts.handle)) return;
    if (e.target.closest('button, a, input, textarea, select, label, [data-no-drag]')) return;

    if (e.target.hasPointerCapture?.(e.pointerId)) e.target.releasePointerCapture(e.pointerId);

    pending = { item, id: e.pointerId, type: e.pointerType, x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, timer: 0 };
    if (e.pointerType !== 'mouse') {
      item.classList.add('is-pressing');
      pending.timer = setTimeout(() => pending && begin(), HOLD_MS);
    }
    window.addEventListener('pointermove', onMove, { passive: false });
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
    window.addEventListener('keydown', onKey);
  }

  function onMove(e) {
    const p = drag || pending;
    if (!p || e.pointerId !== p.id) return;
    p.x = e.clientX;
    p.y = e.clientY;
    if (!drag) {
      const dist = Math.hypot(p.x - p.x0, p.y - p.y0);
      if (p.type === 'mouse' && dist > 5) begin();
      else if (p.type !== 'mouse' && dist > 10) reset(); // the user is scrolling, not dragging
      return;
    }
    e.preventDefault();
    moveGhost();
    retarget();
  }

  function begin() {
    const { item, x, y, x0, y0, id, type } = pending;
    clearTimeout(pending.timer);
    item.classList.remove('is-pressing');
    pending = null;

    const rect = item.getBoundingClientRect();
    const fromList = item.closest(opts.list);
    const ghost = item.cloneNode(true);
    ghost.classList.add('drag-ghost');
    ghost.removeAttribute('id');
    ghost.style.width = `${rect.width}px`;
    ghost.style.height = `${rect.height}px`;
    document.body.append(ghost);

    const placeholder = h(`div.drop-placeholder.drop-placeholder-${axis}`);
    placeholder.style.height = `${rect.height}px`;
    if (axis === 'x') placeholder.style.width = `${rect.width}px`;
    item.before(placeholder);
    item.classList.add('drag-source');

    drag = {
      item, id, type, x, y, ghost, placeholder, fromList,
      fromIndex: indexIn(fromList, placeholder, item, opts.item),
      dx: x0 - rect.left, dy: y0 - rect.top,
      raf: 0,
    };
    document.body.classList.add('is-dragging');
    if (type !== 'mouse') navigator.vibrate?.(10);
    moveGhost();
    drag.raf = requestAnimationFrame(tick);
  }

  function moveGhost() {
    drag.ghost.style.transform = `translate3d(${drag.x - drag.dx}px, ${drag.y - drag.dy}px, 0) rotate(${axis === 'y' ? 2 : 1.5}deg)`;
  }

  function retarget() {
    const el = document.elementFromPoint(drag.x, drag.y);
    let list = el?.closest(opts.list);
    if (!list && opts.zone) list = el?.closest(opts.zone)?.querySelector(opts.list);
    if (!list && opts.zone && axis === 'y') {
      // Pointer is in the empty space below a short column: use the column under it.
      for (const z of container.querySelectorAll(opts.zone)) {
        const r = z.getBoundingClientRect();
        if (drag.x >= r.left && drag.x <= r.right && drag.y >= r.top) {
          list = z.querySelector(opts.list);
          break;
        }
      }
    }
    if (!list || !container.contains(list)) return;

    const allowed = list === drag.fromList || opts.canEnter?.(list, drag.item) !== false;
    for (const d of container.querySelectorAll('.drop-denied')) d.classList.remove('drop-denied');
    for (const d of container.querySelectorAll('.drop-active')) d.classList.remove('drop-active');
    const zone = opts.zone ? list.closest(opts.zone) : list;
    drag.denied = allowed ? null : list;
    if (!allowed) {
      zone?.classList.add('drop-denied');
      return;
    }
    zone?.classList.add('drop-active');

    const items = [...list.children].filter((n) => n.matches(opts.item) && n !== drag.item);
    let before = null;
    for (const it of items) {
      const r = it.getBoundingClientRect();
      const mid = axis === 'y' ? r.top + r.height / 2 : r.left + r.width / 2;
      if ((axis === 'y' ? drag.y : drag.x) < mid) {
        before = it;
        break;
      }
    }
    if (before) {
      if (drag.placeholder.nextElementSibling !== before) list.insertBefore(drag.placeholder, before);
    } else {
      const lastItem = items.at(-1);
      const anchor = lastItem ? lastItem.nextElementSibling : list.firstElementChild;
      if (lastItem) {
        if (drag.placeholder.previousElementSibling !== lastItem) lastItem.after(drag.placeholder);
      } else if (drag.placeholder.parentElement !== list) {
        list.insertBefore(drag.placeholder, anchor);
      }
    }
  }

  function tick() {
    if (!drag) return;
    let scrolled = false;
    const scrollers = [...(opts.scrollers?.() || []), document.scrollingElement];
    for (const s of scrollers) {
      if (!s) continue;
      const isDoc = s === document.scrollingElement;
      const r = isDoc ? { left: 0, top: 0, right: innerWidth, bottom: innerHeight } : s.getBoundingClientRect();
      if (drag.x < r.left - 20 || drag.x > r.right + 20 || drag.y < r.top - 20 || drag.y > r.bottom + 20) continue;
      const speed = (d) => Math.ceil(((EDGE - d) / EDGE) * 18);
      if (s.scrollWidth > s.clientWidth) {
        if (drag.x < r.left + EDGE) { s.scrollLeft -= speed(drag.x - r.left); scrolled = true; }
        else if (drag.x > r.right - EDGE) { s.scrollLeft += speed(r.right - drag.x); scrolled = true; }
      }
      if (s.scrollHeight > s.clientHeight) {
        if (drag.y < r.top + EDGE) { s.scrollTop -= speed(drag.y - r.top); scrolled = true; }
        else if (drag.y > r.bottom - EDGE) { s.scrollTop += speed(r.bottom - drag.y); scrolled = true; }
      }
    }
    if (scrolled) retarget();
    drag.raf = requestAnimationFrame(tick);
  }

  function onUp(e) {
    const p = drag || pending;
    if (!p || e.pointerId !== p.id) return;
    if (!drag) return reset();
    const { item, fromList, fromIndex, placeholder, denied } = drag;
    const toList = placeholder.parentElement;
    const index = indexIn(toList, placeholder, item, opts.item);
    finish();
    suppressNextClick();
    if (denied) {
      opts.onDenied?.(denied, item);
      return;
    }
    if (toList && (toList !== fromList || index !== fromIndex)) {
      opts.onDrop({ item, fromList, toList, index, fromIndex });
    }
  }

  function onCancel(e) {
    const p = drag || pending;
    if (!p || e.pointerId !== p.id) return;
    if (drag) finish();
    else reset();
  }

  function onKey(e) {
    if (e.key === 'Escape' && drag) finish();
  }

  function finish() {
    cancelAnimationFrame(drag.raf);
    drag.ghost.remove();
    drag.placeholder.remove();
    drag.item.classList.remove('drag-source');
    for (const d of container.querySelectorAll('.drop-denied, .drop-active')) d.classList.remove('drop-denied', 'drop-active');
    document.body.classList.remove('is-dragging');
    drag = null;
    reset();
  }

  function reset() {
    if (pending) {
      clearTimeout(pending.timer);
      pending.item.classList.remove('is-pressing');
      pending = null;
    }
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onCancel);
    window.removeEventListener('keydown', onKey);
  }
}

function indexIn(list, placeholder, exclude, itemSelector) {
  if (!list) return -1;
  let i = 0;
  for (const child of list.children) {
    if (child === placeholder) return i;
    if (child !== exclude && child.matches(itemSelector)) i++;
  }
  return i;
}

function suppressNextClick() {
  const stop = (e) => {
    e.stopPropagation();
    e.preventDefault();
  };
  window.addEventListener('click', stop, { capture: true, once: true });
  setTimeout(() => window.removeEventListener('click', stop, { capture: true }), 50);
}

export const isDragging = () => document.body.classList.contains('is-dragging');
