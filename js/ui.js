/**
 * ui.js — small UI primitives: HTML escaping, icons, bottom sheets,
 * confirmation dialogs and toast notifications.
 */

export const esc = (v) =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const P = {
  plus: '<path d="M12 5v14M5 12h14"/>',
  x: '<path d="M18 6L6 18M6 6l12 12"/>',
  check: '<path d="M20 6L9 17l-5-5"/>',
  alert: '<path d="M12 9v4M12 17h.01"/><path d="M10.3 3.9L1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/>',
  info: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4M12 8h.01"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3"/>',
  chevron: '<path d="M9 18l6-6-6-6"/>',
  chevronL: '<path d="M15 18l-6-6 6-6"/>',
  down: '<path d="M6 9l6 6 6-6"/>',
  trash: '<path d="M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/>',
  edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>',
  copy: '<rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
  wallet: '<path d="M20 12V8H6a2 2 0 0 1 0-4h12v4"/><path d="M4 6v12a2 2 0 0 0 2 2h14v-4"/><path d="M18 12a2 2 0 0 0 0 4h4v-4z"/>',
  sparkle: '<path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z"/>',
  // categories / types
  cart: '<circle cx="9" cy="21" r="1"/><circle cx="20" cy="21" r="1"/><path d="M1 1h4l2.7 13.4a2 2 0 0 0 2 1.6h9.7a2 2 0 0 0 2-1.6L23 6H6"/>',
  card: '<rect x="1" y="4" width="22" height="16" rx="2"/><path d="M1 10h22"/>',
  bolt: '<path d="M13 2L3 14h9l-1 8 10-12h-9z"/>',
  arrowDown: '<path d="M12 5v14M19 12l-7 7-7-7"/>',
  arrowUp: '<path d="M12 19V5M5 12l7-7 7 7"/>',
  piggy: '<path d="M19 9.5c1.3.6 2 1.7 2 3s-.7 2-2 2.5V18h-3v-1.5a8 8 0 0 1-6 0V18H7v-2.5A5.5 5.5 0 0 1 4 11c0-3.3 3.1-6 7-6 2.2 0 4.2.8 5.5 2.1L19 6z"/><path d="M15 10h.01"/>',
  shuffle: '<path d="M16 3h5v5M4 20L21 3M21 16v5h-5M15 15l6 6M4 4l5 5"/>',
  minusCircle: '<circle cx="12" cy="12" r="9"/><path d="M8 12h8"/>',
  // misc
  file: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6M9 13h6M9 17h6"/>',
  download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3"/>',
  upload: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12"/>',
  share: '<path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8M16 6l-4-4-4 4M12 2v13"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  coin: '<circle cx="12" cy="12" r="9"/><path d="M14.5 9.5c-.4-.9-1.4-1.5-2.5-1.5-1.5 0-2.5.8-2.5 2s1 1.6 2.5 2 2.5.8 2.5 2-1 2-2.5 2c-1.1 0-2.1-.6-2.5-1.5M12 6.5V8M12 16v1.5"/>',
  gauge: '<path d="M12 14l4-4"/><path d="M3.3 19a10 10 0 1 1 17.4 0"/>',
  phone: '<rect x="6" y="2" width="12" height="20" rx="3"/><path d="M11 18h2"/>',
  shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>',
  calendar: '<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>',
  list: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
  filter: '<path d="M22 3H2l8 9.5V19l4 2v-8.5z"/>',
};

export function icon(name, cls = '') {
  return `<svg viewBox="0 0 24 24" class="icon ${cls}" aria-hidden="true">${P[name] || ''}</svg>`;
}

export const CATEGORY_ICON = { expense: 'cart', debt: 'card', bill: 'bolt', income: 'arrowDown', savings: 'piggy' };
export const TYPE_ICON = { expense: 'cart', income: 'arrowDown', debt: 'card', bill: 'bolt', saving: 'piggy', withdrawal: 'arrowUp', transfer: 'shuffle' };

/* ---------------- Toasts ---------------- */

export function toast(message, { type = 'success', action, onAction, duration = 2800 } = {}) {
  const host = document.getElementById('toasts');
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.innerHTML = `${icon(type === 'error' ? 'alert' : type === 'info' ? 'info' : 'check')}<span>${esc(message)}</span>${
    action ? `<button type="button">${esc(action)}</button>` : ''
  }`;
  host.appendChild(el);
  const remove = () => {
    if (!el.isConnected) return;
    el.classList.add('out');
    setTimeout(() => el.remove(), 260);
  };
  if (action) el.querySelector('button').addEventListener('click', () => (onAction?.(), remove()));
  setTimeout(remove, action ? Math.max(duration, 8000) : duration);
  return remove;
}

/* ---------------- Sheets ---------------- */

const openSheets = [];

/**
 * Open a bottom sheet.
 *   title, body (HTML), footer (HTML, optional)
 *   onMount(el, close)  — wire up events
 *   onClose()           — called after closing
 * Returns { el, close }.
 */
export function openSheet({ title, body, footer = '', onMount, onClose, className = '' }) {
  const prevFocus = document.activeElement;
  const wrap = document.createElement('div');
  wrap.className = `sheet-wrap ${className}`;
  wrap.innerHTML = `
    <div class="sheet-backdrop" data-close></div>
    <section class="sheet" role="dialog" aria-modal="true" aria-label="${esc(title)}">
      <div class="sheet-grab" aria-hidden="true"></div>
      <header class="sheet-head">
        <h2 class="sheet-title">${esc(title)}</h2>
        <button type="button" class="icon-btn" data-close aria-label="Close">${icon('x')}</button>
      </header>
      <div class="sheet-body">${body}</div>
      ${footer ? `<footer class="sheet-foot">${footer}</footer>` : ''}
    </section>`;
  document.body.appendChild(wrap);
  document.body.style.overflow = 'hidden';

  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    wrap.classList.remove('open');
    const i = openSheets.indexOf(api);
    if (i >= 0) openSheets.splice(i, 1);
    setTimeout(() => {
      wrap.remove();
      if (!openSheets.length) document.body.style.overflow = '';
      onClose?.();
      if (prevFocus && prevFocus.isConnected) prevFocus.focus?.({ preventScroll: true });
    }, 300);
  };
  const api = { el: wrap, close };
  openSheets.push(api);
  wrap.addEventListener('click', (e) => {
    if (e.target.closest('[data-close]')) close();
  });

  // Swipe down on the grab handle / header to dismiss
  const sheet = wrap.querySelector('.sheet');
  let startY = null;
  let dy = 0;
  const head = wrap.querySelector('.sheet-head');
  const grab = wrap.querySelector('.sheet-grab');
  for (const h of [head, grab]) {
    h.addEventListener('touchstart', (e) => { startY = e.touches[0].clientY; dy = 0; sheet.style.transition = 'none'; }, { passive: true });
    h.addEventListener('touchmove', (e) => {
      if (startY == null) return;
      dy = Math.max(0, e.touches[0].clientY - startY);
      sheet.style.transform = `translateY(${dy}px)`;
    }, { passive: true });
    h.addEventListener('touchend', () => {
      sheet.style.transition = '';
      sheet.style.transform = '';
      if (dy > 90) close();
      startY = null;
    });
  }

  onMount?.(wrap, close);
  requestAnimationFrame(() => requestAnimationFrame(() => wrap.classList.add('open')));
  // Focus the first field on desktop; on touch devices avoid popping the keyboard unasked.
  if (!matchMedia('(pointer: coarse)').matches) {
    setTimeout(() => wrap.querySelector('[autofocus], input:not([type=radio]):not([type=hidden]), select, button.btn')?.focus({ preventScroll: true }), 320);
  } else {
    setTimeout(() => sheet.focus?.(), 320);
  }
  return api;
}

export function closeTopSheet() {
  const top = openSheets[openSheets.length - 1];
  if (top) { top.close(); return true; }
  return false;
}
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') closeTopSheet();
});

/* ---------------- Confirm ---------------- */

/**
 * Promise-based confirmation. `requireText` makes the user type a word
 * (used for "clear all data").
 */
export function confirmDialog({ title, message, confirmText = 'Confirm', danger = false, requireText = null }) {
  return new Promise((resolve) => {
    let result = false;
    openSheet({
      title,
      body: `<p class="confirm-msg">${message}</p>${
        requireText
          ? `<label class="field confirm-input"><span class="field-label">Type ${esc(requireText)} to confirm</span>
             <input class="input" name="confirm" autocomplete="off" autocapitalize="characters" spellcheck="false"></label>`
          : ''
      }`,
      footer: `<button type="button" class="btn btn-soft" data-close>Cancel</button>
               <button type="button" class="btn ${danger ? 'btn-danger' : 'btn-primary'}" data-ok ${requireText ? 'disabled' : ''}>${esc(confirmText)}</button>`,
      className: 'confirm',
      onMount(el, close) {
        const ok = el.querySelector('[data-ok]');
        const input = el.querySelector('input[name=confirm]');
        input?.addEventListener('input', () => (ok.disabled = input.value.trim().toUpperCase() !== requireText));
        ok.addEventListener('click', () => { result = true; close(); });
      },
      onClose: () => resolve(result),
    });
  });
}

/** Set a form's error message (or clear it with null). */
export function setFormError(form, msg) {
  let box = form.querySelector('.form-error');
  if (!msg) { box?.remove(); return; }
  if (!box) {
    box = document.createElement('div');
    box.className = 'form-error';
    box.setAttribute('role', 'alert');
    form.appendChild(box);
  }
  box.textContent = msg;
  box.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

/** Save a Blob: share sheet when available (iPhone), otherwise a download. */
export async function saveFile(blob, filename, { preferShare = true, title } = {}) {
  const file = new File([blob], filename, { type: blob.type });
  if (preferShare && navigator.canShare && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: title || filename });
      return 'shared';
    } catch (e) {
      if (e && e.name === 'AbortError') return 'cancelled';
      // fall through to download
    }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return 'downloaded';
}
