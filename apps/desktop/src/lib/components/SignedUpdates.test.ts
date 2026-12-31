// @vitest-environment jsdom

import { fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { check, Update, type DownloadEvent } from '@tauri-apps/plugin-updater';
import { relaunch } from '@tauri-apps/plugin-process';
import { getLocale, setLocale, isLocaleReady } from '$lib/i18n';
import english from '$lib/i18n/en.json';
import arabic from '$lib/i18n/ar.json';
import SignedUpdates from './SignedUpdates.svelte';
import UpdateInstallDialog from './UpdateInstallDialog.svelte';

vi.mock('@tauri-apps/plugin-updater', async (importOriginal) => ({
  ...await importOriginal<typeof import('@tauri-apps/plugin-updater')>(),
  check: vi.fn(),
}));
vi.mock('@tauri-apps/plugin-process', () => ({ relaunch: vi.fn() }));

const checkMock = vi.mocked(check);
const restartMock = vi.mocked(relaunch);

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((settle) => { resolve = settle; });
  return { promise, resolve };
}

function mockUpdate() {
  const update = new Update({
    rid: 42, currentVersion: '0.9.0', version: '0.9.1', rawJson: {},
  });
  const close = vi.spyOn(update, 'close').mockResolvedValue(undefined);
  const download = vi.spyOn(update, 'download').mockResolvedValue(undefined);
  const install = vi.spyOn(update, 'install').mockResolvedValue(undefined);
  return { update, close, download, install };
}

async function renderUpdates(locale = 'en') {
  setLocale(locale);
  await waitFor(() => {
    expect(isLocaleReady()).toBe(true);
    expect(getLocale()).toBe(locale);
  });
  return render(SignedUpdates);
}

async function checkButton() {
  return screen.findByRole('button', { name: english.updates.check });
}

function updateStatus() {
  return screen.getByRole('status').textContent?.trim();
}

function renderInstallDialog() {
  const { container } = render(UpdateInstallDialog);
  const dialog = container.querySelector('dialog')!;
  // jsdom provides the element but does not implement the modal methods.
  Object.defineProperties(dialog, {
    showModal: { value: vi.fn(() => dialog.setAttribute('open', '')) },
    close: { value: vi.fn(() => dialog.removeAttribute('open')) },
  });
  return dialog;
}

describe.sequential('signed updates in Settings', () => {
  beforeEach(() => {
    checkMock.mockReset();
    restartMock.mockReset();
    vi.restoreAllMocks();
  });
  afterEach(clearMocks);

  it('only checks on request and treats a successful empty response as up to date', async () => {
    const request = deferred<null>();
    checkMock.mockReturnValueOnce(request.promise);
    await renderUpdates();
    expect(checkMock).not.toHaveBeenCalled();

    const button = await checkButton();
    await fireEvent.click(button);
    await fireEvent.click(button);
    expect(checkMock).toHaveBeenCalledTimes(1);
    expect(checkMock).toHaveBeenCalledWith({ timeout: 15_000 });
    expect(button.getAttribute('aria-disabled')).toBe('true');
    expect(updateStatus()).toBe(english.updates.checking);

    request.resolve(null);
    await waitFor(() => expect(updateStatus()).toBe(english.updates.upToDate));
    expect(button.hasAttribute('aria-disabled')).toBe(false);
    expect(restartMock).not.toHaveBeenCalled();
  });

  it('distinguishes known offline from a failed online check and permits retry', async () => {
    const network = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    await renderUpdates();

    const button = await checkButton();
    await fireEvent.click(button);
    expect(updateStatus()).toBe(english.updates.offline);
    expect(checkMock).not.toHaveBeenCalled();

    network.mockReturnValue(true);
    checkMock.mockRejectedValueOnce('request failed');
    await fireEvent.click(button);
    await waitFor(() => expect(updateStatus()).toBe(english.updates.checkFailed));

    checkMock.mockResolvedValueOnce(null);
    await fireEvent.click(button);
    await waitFor(() => expect(updateStatus()).toBe(english.updates.upToDate));
  });

  it('requires an explicit download and releases a dismissed Arabic offer after verification', async () => {
    const { update, close, download, install } = mockUpdate();
    checkMock.mockResolvedValueOnce(update);
    await renderUpdates('ar');

    const button = await screen.findByRole('button', { name: arabic.updates.check });
    await fireEvent.click(button);
    const version = await screen.findByText('0.9.1');
    expect(version.tagName).toBe('BDI');
    expect(version.getAttribute('dir')).toBe('ltr');
    expect(document.documentElement.dir).toBe('rtl');
    expect(screen.queryByRole('button', { name: arabic.updates.install })).toBeNull();
    expect(download).not.toHaveBeenCalled();

    await fireEvent.click(screen.getByRole('button', { name: arabic.updates.download }));
    const installButton = await screen.findByRole('button', { name: arabic.updates.install });
    const adviceId = installButton.getAttribute('aria-describedby');
    expect(document.getElementById(adviceId ?? '')?.textContent).toBe(arabic.updates.advice);
    expect(install).not.toHaveBeenCalled();

    await fireEvent.click(screen.getByRole('button', { name: arabic.common.cancel }));
    expect(close).toHaveBeenCalledTimes(1);
    expect(restartMock).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: arabic.updates.install })).toBeNull();
    expect(document.activeElement).toBe(button);
  });

  it('closes the native offer if Settings unmounts while a check is in progress', async () => {
    const request = deferred<Update>();
    const { update, close, install } = mockUpdate();
    checkMock.mockReturnValueOnce(request.promise);
    const { unmount } = await renderUpdates();
    await fireEvent.click(await checkButton());
    unmount();

    render(SignedUpdates);
    await fireEvent.click(await checkButton());
    expect(checkMock).toHaveBeenCalledTimes(1);
    request.resolve(update);
    await waitFor(() => expect(close).toHaveBeenCalledTimes(1));
    expect(install).not.toHaveBeenCalled();
    expect(screen.queryByText('0.9.1')).toBeNull();
  });

  it('closes a displayed offer if the user leaves without making a choice', async () => {
    const { update, close, install } = mockUpdate();
    checkMock.mockResolvedValueOnce(update);
    const { unmount } = await renderUpdates();
    await fireEvent.click(await checkButton());
    await screen.findByText('0.9.1');

    unmount();
    expect(close).toHaveBeenCalledTimes(1);
    expect(install).not.toHaveBeenCalled();
    expect(restartMock).not.toHaveBeenCalled();
  });

  it('keeps an offer if offline and allows retry after a failed download or verification', async () => {
    const network = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
    const { update, download, install } = mockUpdate();
    checkMock.mockResolvedValueOnce(update);
    download.mockRejectedValueOnce('native download or signature check failed');
    await renderUpdates();
    await fireEvent.click(await checkButton());

    const button = await screen.findByRole('button', { name: english.updates.download });
    network.mockReturnValue(false);
    await fireEvent.click(button);
    expect(updateStatus()).toContain(english.updates.offline);
    expect(download).not.toHaveBeenCalled();

    network.mockReturnValue(true);
    await fireEvent.click(button);
    await waitFor(() => expect(updateStatus()).toContain(english.updates.downloadFailed));
    expect(screen.queryByRole('button', { name: english.updates.install })).toBeNull();

    await fireEvent.click(await screen.findByRole('button', { name: english.updates.download }));
    await screen.findByRole('button', { name: english.updates.install });
    expect(download).toHaveBeenCalledTimes(2);
    expect(install).not.toHaveBeenCalled();
  });

  it('discards an in-flight download on cancellation and keeps overlapping requests blocked', async () => {
    const { update, close, download, install } = mockUpdate();
    const request = deferred<void>();
    let progress: ((event: DownloadEvent) => void) | undefined;
    download.mockImplementationOnce((onEvent) => {
      progress = onEvent;
      return request.promise;
    });
    checkMock.mockResolvedValueOnce(update);
    await renderUpdates();
    await fireEvent.click(await checkButton());

    const button = await screen.findByRole('button', { name: english.updates.download });
    await Promise.all([fireEvent.click(button), fireEvent.click(button)]);
    expect(download).toHaveBeenCalledTimes(1);
    expect(download).toHaveBeenCalledWith(expect.any(Function), { timeout: 1_800_000 });
    expect(updateStatus()).toContain(english.updates.downloading);

    progress?.({ event: 'Finished' });
    await waitFor(() => expect(updateStatus()).toContain(english.updates.verifying));
    expect(screen.queryByRole('button', { name: english.updates.install })).toBeNull();

    await fireEvent.click(screen.getByRole('button', { name: english.common.cancel }));
    expect(updateStatus()).toBe(english.updates.discarding);
    expect(close).not.toHaveBeenCalled();
    await fireEvent.click(await checkButton());
    expect(checkMock).toHaveBeenCalledTimes(1);

    request.resolve(undefined);
    await waitFor(() => expect(close).toHaveBeenCalledTimes(1));
    expect((await checkButton()).hasAttribute('aria-disabled')).toBe(false);
    expect(install).not.toHaveBeenCalled();
    expect(restartMock).not.toHaveBeenCalled();
  });

  it('discards both native resources after leaving during download without installing', async () => {
    const request = deferred<number>();
    const ipc = vi.fn((command) => command === 'plugin:updater|download' ? request.promise : undefined);
    mockIPC(ipc);
    checkMock.mockResolvedValueOnce(new Update({
      rid: 42, currentVersion: '0.9.0', version: '0.9.1', rawJson: {},
    }));

    const { unmount } = await renderUpdates();
    await fireEvent.click(await checkButton());
    await fireEvent.click(await screen.findByRole('button', { name: english.updates.download }));
    unmount();
    render(SignedUpdates);
    expect(updateStatus()).toBe(english.updates.discarding);
    expect(ipc).toHaveBeenCalledTimes(1);

    request.resolve(43);
    await waitFor(() => expect(ipc).toHaveBeenCalledTimes(3));
    expect(ipc).toHaveBeenNthCalledWith(2, 'plugin:resources|close', { rid: 43 });
    expect(ipc).toHaveBeenNthCalledWith(3, 'plugin:resources|close', { rid: 42 });
    expect(restartMock).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: english.updates.install })).toBeNull();
  });

  it('does not install if the application cannot open its modal', async () => {
    const { update, close, install } = mockUpdate();
    checkMock.mockResolvedValueOnce(update);
    await renderUpdates();
    await fireEvent.click(await checkButton());
    await fireEvent.click(await screen.findByRole('button', { name: english.updates.download }));
    await fireEvent.click(await screen.findByRole('button', { name: english.updates.install }));
    await waitFor(() => expect(updateStatus()).toBe(english.updates.installFailed));
    expect(install).not.toHaveBeenCalled();
    expect(close).toHaveBeenCalledTimes(1);
    expect(restartMock).not.toHaveBeenCalled();
  });

  it('can install a verified download offline and recovers from native install failure', async () => {
    const network = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
    const { update, close, install } = mockUpdate();
    install.mockRejectedValueOnce('native installation failed');
    checkMock.mockResolvedValueOnce(update);
    await renderUpdates();
    const dialog = renderInstallDialog();
    await fireEvent.click(await checkButton());
    await fireEvent.click(await screen.findByRole('button', { name: english.updates.download }));

    network.mockReturnValue(false);
    await fireEvent.click(await screen.findByRole('button', { name: english.updates.install }));
    await waitFor(() => expect(updateStatus()).toBe(english.updates.installFailed));
    expect(install).toHaveBeenCalledTimes(1);
    expect(close).toHaveBeenCalledTimes(1);
    expect(restartMock).not.toHaveBeenCalled();
    expect(dialog.open).toBe(false);
    expect((await checkButton()).hasAttribute('aria-disabled')).toBe(false);
  });

  it('provides every update string in all ten locale dictionaries', () => {
    const dictionaries = import.meta.glob<{ updates: typeof english.updates }>(
      '$lib/i18n/*.json', { eager: true, import: 'default' }
    );
    expect(Object.keys(dictionaries)).toHaveLength(10);
    for (const [file, dictionary] of Object.entries(dictionaries)) {
      expect(Object.keys(dictionary.updates), file).toEqual(Object.keys(english.updates));
      for (const [key, value] of Object.entries(dictionary.updates)) {
        expect(value.trim(), `${file} ${key}`).not.toBe('');
      }
    }
  });

  // A successful restart ends the application session. Exercise this state last.
  it('locks the app during explicit installation and retries a failed restart alone', async () => {
    const { update, close, install } = mockUpdate();
    const installRequest = deferred<void>();
    install.mockReturnValueOnce(installRequest.promise);
    checkMock.mockResolvedValueOnce(update);
    restartMock.mockRejectedValueOnce('restart failed').mockResolvedValueOnce(undefined);
    const { unmount } = await renderUpdates();
    const dialog = renderInstallDialog();
    await fireEvent.click(await checkButton());
    await fireEvent.click(await screen.findByRole('button', { name: english.updates.download }));
    expect(install).not.toHaveBeenCalled();
    expect(dialog.open).toBe(false);

    const button = await screen.findByRole('button', { name: english.updates.install });
    await Promise.all([fireEvent.click(button), fireEvent.click(button)]);
    expect(install).toHaveBeenCalledTimes(1);
    expect(dialog.open).toBe(true);
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(dialog.textContent).toContain(english.updates.installing);
    const escape = new Event('cancel', { cancelable: true });
    dialog.dispatchEvent(escape);
    expect(escape.defaultPrevented).toBe(true);

    unmount();
    render(SignedUpdates);
    await fireEvent.click(await checkButton());
    expect(checkMock).toHaveBeenCalledTimes(1);
    expect(close).not.toHaveBeenCalled();
    expect(dialog.open).toBe(true);
    expect(restartMock).not.toHaveBeenCalled();

    installRequest.resolve(undefined);
    await waitFor(() => expect(updateStatus()).toBe(english.updates.restartFailed));
    expect(dialog.open).toBe(false);
    expect(close).toHaveBeenCalledTimes(1);
    expect(restartMock).toHaveBeenCalledTimes(1);
    await fireEvent.click(screen.getByRole('button', { name: english.updates.restart }));
    expect(dialog.open).toBe(true);
    expect(dialog.textContent).toContain(english.updates.restarting);
    expect(restartMock).toHaveBeenCalledTimes(2);
    expect(install).toHaveBeenCalledTimes(1);
  });
});
