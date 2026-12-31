// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest';
import capability from '../../../src-tauri/capabilities/default.json';
import { confirmAction } from './confirmAction';

describe('destructive confirmations', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('enables the native confirmation used by the desktop dialog plugin', () => {
    expect(capability.permissions).toContain('dialog:allow-confirm');
  });

  it.each([true, false])('accepts a browser answer of %s', async (answer) => {
    vi.stubGlobal('confirm', () => answer);
    expect(await confirmAction('Continue?')).toBe(answer);
  });

  it.each([true, false])('waits for the native answer of %s', async (answer) => {
    let respond!: (answer: boolean) => void;
    const pending = new Promise<boolean>((resolve) => { respond = resolve; });
    const native = vi.fn(() => pending);
    vi.stubGlobal('confirm', native);
    const settled = vi.fn();
    const result = confirmAction('Continue?').then(settled);
    await Promise.resolve();
    expect(native).toHaveBeenCalledWith('Continue?');
    expect(settled).not.toHaveBeenCalled();
    respond(answer);
    await result;
    expect(settled).toHaveBeenCalledWith(answer);
  });

  it('stops on a missing, invalid or failed dialog response', async () => {
    vi.stubGlobal('confirm', vi.fn()
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce('true')
      .mockRejectedValueOnce(new Error('dialog unavailable'))
      .mockImplementationOnce(() => { throw new Error('dialog unavailable'); }));
    for (let i = 0; i < 4; i++) expect(await confirmAction('Continue?')).toBe(false);
  });
});
