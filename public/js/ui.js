import { h, icon } from './dom.js';

// ---------- toasts ----------

let toastRoot;
export function toast(message, type = 'info', ms = 3800) {
  toastRoot ??= document.body.appendChild(h('div.toasts', { role: 'status', 'aria-live': 'polite' }));
  const glyph = { info: 'moon', success: 'check', error: 'ban', warn: 'gauge' }[type] || 'moon';
  const el = h(`div.toast.toast-${type}`, icon(glyph, { size: 16 }), h('span', message));
  toastRoot.append(el);
  const close = () => {
    el.classList.add('leaving');
    setTimeout(() => el.remove(), 250);
  };
  el.addEventListener('click', close);
  setTimeout(close, ms);
}

export const toastError = (err) => toast(err?.message || String(err), 'error', 5000);

// ---------- modals ----------

const stack = [];

document.addEventListener('keydown', (e) => {
  const top = stack.at(-1);
  if (!top) return;
  if (e.key === 'Escape') {
    e.preventDefault();
    top.close();
  } else if (e.key === 'Tab') {
    trapFocus(e, top.panel);
  }
});

function trapFocus(e, panel) {
  const focusables = [...panel.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])')]
    .filter((el) => !el.disabled && el.offsetParent !== null);
  if (!focusables.length) return;
  const first = focusables[0];
  const last = focusables.at(-1);
  if (e.shiftKey && document.activeElement === first) {
    e.preventDefault();
    last.focus();
  } else if (!e.shiftKey && document.activeElement === last) {
    e.preventDefault();
    first.focus();
  }
}

/**
 * openModal({ title, body, footer, className, onClose }) → { close, panel }
 * body/footer are elements (or arrays of elements).
 */
export function openModal({ title, subtitle, body, footer, className = '', onClose, accent }) {
  const previouslyFocused = document.activeElement;
  let closed = false;

  const panel = h(`div.modal.${className || 'modal-default'}`, {
    role: 'dialog', 'aria-modal': 'true', 'aria-label': title,
    style: accent ? { '--accent-c': accent } : undefined,
  },
  h('header.modal-head',
    h('div',
      h('h2.modal-title', title),
      subtitle ? h('p.modal-sub', subtitle) : null),
    h('button.icon-btn.modal-close', { type: 'button', 'aria-label': 'Close', onClick: () => close() }, icon('x'))),
  h('div.modal-body', body),
  footer ? h('footer.modal-foot', footer) : null);

  const overlay = h('div.overlay', {
    onPointerdown: (e) => {
      if (e.target === overlay) overlay.dataset.downOutside = '1';
    },
    onClick: (e) => {
      if (e.target === overlay && overlay.dataset.downOutside) close();
      delete overlay.dataset.downOutside;
    },
  }, panel);

  document.body.append(overlay);
  document.body.classList.add('has-modal');
  requestAnimationFrame(() => overlay.classList.add('open'));

  const entry = { close, panel };
  stack.push(entry);

  const autofocus = panel.querySelector('[autofocus]') || panel.querySelector('input, textarea, select') || panel.querySelector('.modal-close');
  setTimeout(() => autofocus?.focus({ preventScroll: true }), 30);

  function close(result) {
    if (closed) return;
    closed = true;
    stack.splice(stack.indexOf(entry), 1);
    overlay.classList.remove('open');
    overlay.classList.add('closing');
    setTimeout(() => {
      overlay.remove();
      if (!stack.length) document.body.classList.remove('has-modal');
    }, 180);
    previouslyFocused?.focus?.({ preventScroll: true });
    onClose?.(result);
  }

  return entry;
}

export function confirmDialog({ title, message, confirmText = 'Confirm', danger = false }) {
  return new Promise((resolve) => {
    let result = false;
    const ok = h(`button.btn.${danger ? 'btn-danger' : 'btn-primary'}`, {
      type: 'button', autofocus: true,
      onClick: () => {
        result = true;
        m.close();
      },
    }, confirmText);
    const m = openModal({
      title,
      className: 'modal-small',
      body: h('p.confirm-text', message),
      footer: [h('button.btn.btn-ghost', { type: 'button', onClick: () => m.close() }, 'Cancel'), ok],
      onClose: () => resolve(result),
    });
  });
}

/** Wrap an async click handler: disables the button while the promise runs. */
export function busy(button, fn) {
  return async (...args) => {
    if (button.disabled) return;
    button.disabled = true;
    button.classList.add('is-busy');
    try {
      return await fn(...args);
    } finally {
      button.disabled = false;
      button.classList.remove('is-busy');
    }
  };
}
