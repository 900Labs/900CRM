import type { Page } from '@playwright/test';
import { test } from './tauri-shim';

// Keep the ordinary Chromium/WebKit smoke runs unthrottled.
export async function applyCpuProfile(page: Page) {
  const rate = test.info().project.metadata.cpuRate;
  if (!rate) return;
  const session = await page.context().newCDPSession(page);
  await session.send('Emulation.setCPUThrottlingRate', { rate });
}

export async function recordSample(page: Page, scenario: string, values: Record<string, number>) {
  const rate = test.info().project.metadata.cpuRate;
  if (!rate) return;
  const browser = page.context().browser()!.version();
  // Only after timing is finished. Retained renderer JS includes the fixture
  // and test bridge and is separate from native process memory and peak PSS.
  const session = await page.context().newCDPSession(page);
  let heapBytes: number;
  try {
    await session.send('HeapProfiler.collectGarbage');
    heapBytes = (await session.send('Runtime.getHeapUsage')).usedSize;
  } finally {
    await session.detach();
  }
  await test.info().attach('low-resource', {
    body: JSON.stringify({ rate, browser, scenario, values: { ...values, heapBytes } }),
    contentType: 'application/json',
  });
}
