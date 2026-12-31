// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { downloadTextFile } from './saveTextFile';

it('keeps the object URL available until after the download click', () => {
  vi.useFakeTimers();
  const revoke = vi.fn();
  vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:test'), revokeObjectURL: revoke });
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function () {
    expect(revoke).not.toHaveBeenCalled();
  });
  downloadTextFile('test.csv', 'content');
  expect(click).toHaveBeenCalledOnce();
  expect(revoke).not.toHaveBeenCalled();
  vi.runAllTimers();
  expect(revoke).toHaveBeenCalledWith('blob:test');
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers(); });
