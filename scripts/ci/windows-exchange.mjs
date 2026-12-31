import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { expect as playwrightExpect } from '@playwright/test';
import { withPicker } from './windows-dialog.mjs';

const expect = playwrightExpect.configure({ timeout: 12_000 });
const transferFile = '900crm-merge-[0-9a-f-]{36}\\.json';

async function tasks(page) {
  const rows = await page.evaluate(() => {
    const bridge = globalThis.__TAURI_INTERNALS__?.invoke;
    if (!bridge) throw new Error('Native Tauri bridge unavailable');
    return bridge('list_activities');
  });
  return rows.map((row) => {
    assert.match(row.id, /^[0-9a-f-]{36}$/i);
    assert.equal(row.activity_type?.toLowerCase(), 'task');
    assert(!row.completed && !row.due_date && !row.contact_id && !row.deal_id && !row.organization_id,
      'Expected an open synthetic task without a date or linked records');
    return { id: row.id, title: row.title };
  }).sort((left, right) => left.title.localeCompare(right.title));
}

function navigate(page, label) {
  return page.getByRole('navigation', { name: 'Main navigation' })
    .getByRole('link', { name: label, exact: true }).click();
}

async function chooseFolder(page, path) {
  await navigate(page, 'Settings');
  await page.locator('#settings-tab-data').click();
  const section = page.getByRole('region', { name: 'Folder and USB merge', exact: true });
  const choose = section.getByRole('button', { name: 'Choose transfer folder', exact: true });
  await withPicker(page, path, () => choose.click());
  await expect(section.getByRole('button', { name: 'Change transfer folder', exact: true })).toBeEnabled();
  return section;
}

async function exportTransfer(section, directory, expected) {
  const exportButton = section.getByRole('button', { name: 'Export transfer file', exact: true });
  const consent = section.getByRole('checkbox', { name: 'I agree to export an unencrypted transfer file.' });
  await expect(exportButton).toBeDisabled();
  await consent.check();
  await exportButton.click();
  const exportedText = new RegExp(`^Exported (${transferFile}) \\(${expected.length} records\\)\\.$`, 'i');
  const status = section.getByRole('status').filter({ hasText: exportedText });
  await expect(status).toBeVisible();
  await expect(consent).not.toBeChecked();

  const filename = (await status.innerText()).trim().match(exportedText)?.[1];
  assert(filename, 'Expected a transfer filename from the installed app');
  const contents = await readFile(join(directory, filename));
  const payload = JSON.parse(contents.toString('utf8'));
  assert.equal(payload.format, '900crm-folder-merge');
  assert.equal(payload.version, 1);
  assert.equal(filename, `900crm-merge-${payload.package_id}.json`);
  const records = payload.records.map((row) => {
    assert.equal(row.kind, 'activity');
    return { id: row.id, title: row.fields.title };
  }).sort((left, right) => left.title.localeCompare(right.title));
  assert.deepEqual(records, expected, 'The exported transfer contains precisely the expected synthetic records');
  return { filename, contents };
}

async function previewTransfer(section, filename, added, unchanged) {
  await section.getByRole('combobox', { name: 'Transfer file', exact: true }).selectOption(filename);
  await section.getByRole('button', { name: 'Preview merge', exact: true }).click();
  await expect(section.getByRole('heading', { name: 'Review merge', exact: true })).toBeVisible();
  await expect(section.locator('dl.counts dd')).toHaveText([String(added), String(unchanged), '0']);
}

async function reviewMerge(page, section, unchanged, beforeCancel) {
  const review = section.getByRole('button', { name: 'Review and apply', exact: true });
  const confirmation = page.getByRole('dialog', { name: 'Apply changes to this workspace?', exact: true });
  await review.click();
  await expect(confirmation.locator('dl.counts dd')).toHaveText(['1', '0', '0']);
  if (beforeCancel) {
    await confirmation.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(confirmation).toBeHidden();
    assert.deepEqual(await tasks(page), beforeCancel, 'Cancel must leave the receiver workspace unchanged');
    await review.click();
  }
  await confirmation.getByRole('button', { name: 'Apply merge', exact: true }).click();
  await expect(confirmation).toBeHidden();
  await expect(section.getByText(`Merge finished. Added 1, updated 0, kept 0, unchanged ${unchanged}, skipped 0.`, {
    exact: true,
  })).toBeVisible();
}

async function openDay(page) {
  await navigate(page, 'Activities');
  const day = page.getByRole('tabpanel', { name: 'Day', exact: true });
  await expect(day).toBeVisible();
  return day.getByRole('region', { name: 'Unscheduled', exact: true });
}

function taskCard(day, title) {
  return day.getByText(title, { exact: true });
}

async function addTask(page, title) {
  await page.locator('.page-header').getByRole('button', { name: 'Add Activity', exact: true }).click();
  const form = page.getByRole('form', { name: 'Add Activity', exact: true });
  await form.getByLabel('Type', { exact: true }).selectOption('task');
  await form.getByLabel('Subject', { exact: true }).fill(title);
  await form.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(form).toBeHidden();
}

export async function runExchange(page, session) {
  const evidence = process.env.CRM_EVIDENCE_DIR ?? '';
  assert(isAbsolute(evidence), 'CRM_EVIDENCE_DIR must be an absolute path');
  assert.equal(typeof session?.switchProfile, 'function', 'Exchange requires isolated sender and receiver profiles');
  const marker = (await readFile(join(evidence, 'windows-candidate-task.txt'), 'utf8')).trim();
  assert.match(marker, /^Synthetic Windows task [0-9a-f-]{36}$/i);
  const original = await tasks(page);
  assert.deepEqual(original.map((task) => task.title), [marker], 'Expected only the sender task');

  const shared = await mkdtemp(join(tmpdir(), '900crm-exchange-'));
  const checks = [];
  try {
    const senderFolder = await chooseFolder(page, shared);
    const outbound = await exportTransfer(senderFolder, shared, original);

    const receiver = await session.switchProfile('receiver');
    const empty = await tasks(receiver);
    assert.deepEqual(empty, [], 'A newly launched receiver must have its own empty workspace');
    const receiverFolder = await chooseFolder(receiver, shared);
    await previewTransfer(receiverFolder, outbound.filename, 1, 0);
    assert.deepEqual(await tasks(receiver), empty, 'Preview must leave the receiver workspace empty');
    await reviewMerge(receiver, receiverFolder, 0, empty);
    assert.deepEqual(await tasks(receiver), original);
    checks.push('Receiver preview and Cancel left its isolated workspace empty. Apply imported the original task ID.');

    await previewTransfer(receiverFolder, outbound.filename, 0, 1);
    await expect(receiverFolder.getByText('This file has no records to add or change.', { exact: true })).toBeVisible();
    await expect(receiverFolder.getByRole('button', { name: 'Review and apply', exact: true })).toHaveCount(0);
    assert.deepEqual(await tasks(receiver), original);
    assert.deepEqual(await readFile(join(shared, outbound.filename)), outbound.contents);
    checks.push('Receiver replay found one unchanged record and left the outbound file intact.');

    const receiverDay = await openDay(receiver);
    await expect(taskCard(receiverDay, marker)).toBeVisible();
    const returnTitle = `Synthetic Windows return task ${randomUUID()}`;
    await addTask(receiver, returnTitle);
    await expect(taskCard(receiverDay, returnTitle)).toBeVisible();
    const receiverTasks = await tasks(receiver);
    assert.deepEqual(receiverTasks.map((task) => task.title), [returnTitle, marker]);
    assert.deepEqual(receiverTasks[1], original[0]);
    const receiverExport = await chooseFolder(receiver, shared);
    const inbound = await exportTransfer(receiverExport, shared, receiverTasks);
    assert.notEqual(inbound.filename, outbound.filename);

    const sender = await session.switchProfile('sender');
    assert.deepEqual(await tasks(sender), original, 'The sender must retain its original workspace without the receiver task');
    const senderImport = await chooseFolder(sender, shared);
    await previewTransfer(senderImport, inbound.filename, 1, 1);
    await reviewMerge(sender, senderImport, 1);
    assert.deepEqual(await tasks(sender), receiverTasks);
    const senderDay = await openDay(sender);
    await expect(taskCard(senderDay, marker)).toBeVisible();
    await expect(taskCard(senderDay, returnTitle)).toBeVisible();
    assert.deepEqual(await readFile(join(shared, inbound.filename)), inbound.contents);
    checks.push('A fresh return file added the receiver task to the reopened sender. Both original task IDs remained intact.');
    return checks;
  } finally {
    await rm(shared, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}
