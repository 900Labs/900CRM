/** @vitest-environment jsdom */
import { describe, expect, it } from 'vitest';

import { isModKey, isTypingTarget, workspaceHrefForDigit, workspaceShortcut } from './keyboard';

describe('keyboard helpers', () => {
  it('maps digits 1-7 to the seven workspace routes', () => {
    expect(workspaceHrefForDigit('1')).toBe('/');
    expect(workspaceHrefForDigit('2')).toBe('/leads');
    expect(workspaceHrefForDigit('3')).toBe('/contacts');
    expect(workspaceHrefForDigit('4')).toBe('/organizations');
    expect(workspaceHrefForDigit('5')).toBe('/pipeline');
    expect(workspaceHrefForDigit('6')).toBe('/activities');
    expect(workspaceHrefForDigit('7')).toBe('/reports');
    expect(workspaceHrefForDigit('8')).toBeNull();
  });

  it('treats form fields as typing targets', () => {
    const input = document.createElement('input');
    const textarea = document.createElement('textarea');
    const button = document.createElement('button');

    expect(isTypingTarget(input)).toBe(true);
    expect(isTypingTarget(textarea)).toBe(true);
    expect(isTypingTarget(button)).toBe(false);
    expect(isTypingTarget(null)).toBe(false);
  });

  it('treats either Ctrl or Meta as the modifier key', () => {
    expect(isModKey({ ctrlKey: true, metaKey: false } as KeyboardEvent)).toBe(true);
    expect(isModKey({ ctrlKey: false, metaKey: true } as KeyboardEvent)).toBe(true);
    expect(isModKey({ ctrlKey: false, metaKey: false } as KeyboardEvent)).toBe(false);
  });
});

describe('workspace shortcuts', () => {
  function shortcut(init: KeyboardEventInit, target: HTMLElement = document.createElement('button')) {
    const event = new KeyboardEvent('keydown', { cancelable: true, ...init });
    target.dispatchEvent(event);
    return workspaceShortcut(event);
  }

  it('maps Arabic-Indic digits and the Arabic question mark outside editors', () => {
    for (const [index, key] of [...'١٢٣٤٥٦٧'].entries()) {
      expect(shortcut({ key })).toEqual(shortcut({ key: String(index + 1) }));
    }
    expect(shortcut({ key: '٨' })).toBeNull();
    expect(shortcut({ key: '؟', shiftKey: true })).toEqual({ action: 'shortcuts' });
    const input = document.createElement('input');
    expect(shortcut({ key: '؟' }, input)).toBeNull();
    expect(shortcut({ key: '٣' }, input)).toBeNull();
  });

  it('distinguishes plain workspace keys from modified and composing keystrokes', () => {
    expect(shortcut({ key: '5' })).toEqual({ action: 'navigate', href: '/pipeline' });
    expect(shortcut({ key: '?', shiftKey: true })).toEqual({ action: 'shortcuts' });
    expect(shortcut({ key: '/' })).toEqual({ action: 'search' });
    for (const modifier of [{ ctrlKey: true }, { metaKey: true }, { altKey: true }, { isComposing: true }]) {
      for (const key of ['1', '/', '?']) expect(shortcut({ key, ...modifier })).toBeNull();
    }
    const handled = document.createElement('button');
    handled.addEventListener('keydown', (event) => event.preventDefault());
    expect(shortcut({ key: '7' }, handled)).toBeNull();
  });

  it('leaves text editing alone, including nested editors and editable controls', () => {
    const editor = document.createElement('div');
    editor.setAttribute('contenteditable', 'plaintext-only');
    const child = editor.appendChild(document.createElement('span'));
    const textbox = document.createElement('div');
    textbox.setAttribute('role', 'textbox');
    for (const field of [child, textbox, document.createElement('input'), document.createElement('textarea'), document.createElement('select')]) {
      for (const key of ['1', '/', '?']) expect(shortcut({ key }, field)).toBeNull();
    }
  });

  it('opens the palette only for Ctrl or Cmd with K', () => {
    expect(shortcut({ key: 'k', ctrlKey: true })).toEqual({ action: 'palette' });
    expect(shortcut({ key: 'K', metaKey: true })).toEqual({ action: 'palette' });
    for (const extra of [{ metaKey: true }, { shiftKey: true }, { altKey: true }, { isComposing: true }]) {
      expect(shortcut({ key: 'k', ctrlKey: true, ...extra })).toBeNull();
    }
  });
});
