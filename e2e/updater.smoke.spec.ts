import { expect, loadHashRoute, test } from './tauri-shim';

const signed = process.env.VITE_900CRM_SIGNED_UPDATES === '1';

test(signed ? 'verified updates require confirmation in Settings' : 'ordinary builds have no updater controls',
  async ({ page, assertNoConsoleErrors }) => {
    await loadHashRoute(page, '/');
    const operations: string[] = [];
    await page.exposeFunction('recordUpdateCommand', (command: string) => { operations.push(command); });
    await page.evaluate(() => {
      const bridge = window.__TAURI_INTERNALS__!;
      const invoke = bridge.invoke;
      const record = (window as unknown as { recordUpdateCommand: (cmd: string) => Promise<void> }).recordUpdateCommand;
      bridge.invoke = async (cmd, args) => {
        if (cmd.startsWith('plugin:updater|') || cmd === 'plugin:process|restart') await record(cmd);
        switch (cmd) {
          case 'plugin:updater|check':
            return { rid: 25, currentVersion: '0.9.0', version: '0.9.1' };
          case 'plugin:updater|download':
            return 26;
          case 'plugin:updater|install':
            if (args?.updateRid !== 25 || args?.bytesRid !== 26) throw new Error('Unexpected update');
            await new Promise(resolve => window.addEventListener('finish-test-install', resolve, { once: true }));
            return;
          case 'plugin:resources|close':
            return;
          case 'plugin:process|restart':
            throw new Error('Simulate a failed restart request');
          default: return invoke(cmd, args);
        }
      };
    });

    await page.getByRole('link', { name: 'Settings', exact: true }).click();
    await expect(page.locator('#about-heading')).toBeVisible();
    const check = page.getByRole('button', { name: 'Check for updates' });
    expect(operations).toEqual([]);
    if (!signed) {
      await expect(check).toHaveCount(0);
      await assertNoConsoleErrors();
      return;
    }

    await check.click();
    const download = page.getByRole('button', { name: 'Download update' });
    const install = page.getByRole('button', { name: 'Install and restart' });
    await expect(download).toBeVisible();
    await expect(install).toHaveCount(0);
    expect(operations).toEqual(['plugin:updater|check']);
    await download.click();
    await expect(install).toBeVisible();
    await expect(install).toHaveAccessibleDescription(/local backup/);
    await page.locator('#settings-tab-data').click();
    await page.locator('#settings-tab-appearance').click();
    await expect(check).toBeEnabled();
    await expect(install).toHaveCount(0);
    expect(operations).toEqual(['plugin:updater|check', 'plugin:updater|download']);

    await check.click();
    await download.click();
    await install.click();
    const progress = page.getByRole('dialog', { name: 'Installing the update…' });
    await expect(progress).toBeVisible();
    await expect.poll(() => operations.at(-1)).toBe('plugin:updater|install');
    await page.keyboard.press('Escape');
    await page.keyboard.press('3');
    await page.keyboard.press('Control+k');
    await expect(progress).toBeVisible();
    await expect(page.getByRole('dialog')).toHaveCount(1);
    await expect(page.locator('#about-heading')).toBeVisible();
    await page.evaluate(() => window.dispatchEvent(new Event('finish-test-install')));
    await expect(page.getByRole('button', { name: 'Restart 900CRM' })).toBeVisible();
    expect(operations.slice(2)).toEqual([
      'plugin:updater|check', 'plugin:updater|download', 'plugin:updater|install', 'plugin:process|restart',
    ]);
    await assertNoConsoleErrors();
  });
