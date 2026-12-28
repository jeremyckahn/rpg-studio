export const isTyping = (target: EventTarget | null): boolean =>
  target instanceof HTMLElement &&
  (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))

/**
 * Whether a key press belongs to what has the focus (a field, a dialog, an open menu) rather
 * than to the map behind it.
 */
export const ownsKeys = (target: EventTarget | null): boolean =>
  isTyping(target) ||
  (target instanceof Element &&
    target.closest('[role="dialog"], [role="menu"], [role="listbox"], [role="combobox"]') !== null)
