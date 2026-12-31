export function keyboardOverlayFocus(dialog: HTMLElement, shouldRestore?: () => boolean) {
  const document = dialog.ownerDocument;
  const previous = document.activeElement;

  function controls() {
    const elements = dialog.querySelectorAll<HTMLElement>('input, button, select, textarea, a[href], [tabindex]');
    return Array.from(elements).filter((el) =>
      el.tabIndex >= 0 && !el.matches(':disabled') && el.getClientRects().length > 0
    );
  }

  function handleTab(event: KeyboardEvent) {
    if (event.key !== 'Tab' || event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;

    // A follow-up editor can temporarily cover an existing deal drawer.
    if (dialog.closest('[inert]')) return;

    const items = controls();
    const current = items.findIndex((item) => item === document.activeElement);
    const direction = event.shiftKey ? -1 : 1;
    const start = event.shiftKey ? items.length - 1 : 0;
    const next = current === -1 ? start : (current + direction + items.length) % items.length;
    event.preventDefault();
    (items[next] ?? dialog).focus();
  }

  document.addEventListener('keydown', handleTab);
  (controls()[0] ?? dialog).focus({ preventScroll: true });

  return {
    destroy() {
      document.removeEventListener('keydown', handleTab);
      const focused = document.activeElement;
      if (
        (focused === document.body || dialog.contains(focused)) &&
        previous instanceof HTMLElement && previous.isConnected &&
        (shouldRestore?.() ?? true)
      ) {
        previous.focus({ preventScroll: true });
      }
    },
  };
}
