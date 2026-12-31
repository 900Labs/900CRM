/**
 * Keyboard helpers for workspace shortcuts.
 */

export function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  if (target instanceof HTMLElement && target.isContentEditable) return true;
  return Boolean(target.closest(
    'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="combobox"], [role="searchbox"]'
  ));
}

export function isModKey(event: KeyboardEvent): boolean {
  return event.metaKey || event.ctrlKey;
}

export const WORKSPACE_NAV_SHORTCUTS: ReadonlyArray<{ key: string; href: string }> = [
  { key: '1', href: '/' },
  { key: '2', href: '/leads' },
  { key: '3', href: '/contacts' },
  { key: '4', href: '/organizations' },
  { key: '5', href: '/pipeline' },
  { key: '6', href: '/activities' },
  { key: '7', href: '/reports' },
];

export function workspaceHrefForDigit(key: string): string | null {
  const digit = /^[١-٧]$/.test(key) ? String(key.charCodeAt(0) - '٠'.charCodeAt(0)) : key;
  return WORKSPACE_NAV_SHORTCUTS.find((item) => item.key === digit)?.href ?? null;
}

export type WorkspaceShortcut =
  | { action: 'palette' | 'shortcuts' | 'search' }
  | { action: 'navigate'; href: string };

export function workspaceShortcut(event: KeyboardEvent): WorkspaceShortcut | null {
  if (event.defaultPrevented || event.isComposing || event.altKey) return null;
  if (isModKey(event)) {
    const palette = event.ctrlKey !== event.metaKey && !event.shiftKey && event.key.toLowerCase() === 'k';
    return palette ? { action: 'palette' } : null;
  }
  if (isTypingTarget(event.target)) return null;
  if (event.key === '?' || event.key === '؟') return { action: 'shortcuts' };
  if (event.key === '/') return { action: 'search' };
  const href = workspaceHrefForDigit(event.key);
  if (!href) return null;
  if (event.target instanceof Element && event.target.ownerDocument.querySelector('[data-workspace-draft]')) {
    return null;
  }
  return { action: 'navigate', href };
}

export function focusGlobalSearch(): boolean {
  const input = document.getElementById('global-search');
  if (!(input instanceof HTMLInputElement)) {
    return false;
  }
  input.focus();
  input.select();
  return true;
}
