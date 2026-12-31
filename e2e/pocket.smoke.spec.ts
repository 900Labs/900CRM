import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, loadHashRoute, test } from './tauri-shim';

test('exports a minimal phone file and reviews, imports and replays companion logs', async ({
  page, context, assertNoConsoleErrors,
}) => {
  await loadHashRoute(page, '/activities');
  const contactId = await page.evaluate(async () => {
    const { invoke } = window.__TAURI_INTERNALS__!;
    const contact = await invoke('create_contact', {
      contact_type: 'person', first_name: 'Pocket', last_name: 'Customer', phone: '555-0101',
      email: 'private@example.test', notes: 'Private contact notes', address: 'Private address',
    }) as { id: string };
    await invoke('create_activity', {
      title: 'Follow up on order', activity_type: 'task', contact_id: contact.id,
      due_date: '2027-01-31', description: 'Private activity notes',
    });
    await invoke('create_activity', {
      title: 'Already completed', activity_type: 'task', contact_id: contact.id, completed: true,
    });
    await invoke('create_contact', {
      contact_type: 'organization', first_name: '', last_name: '', org_name: 'Pocket Depot',
    });
    return contact.id;
  });
  await loadHashRoute(page, '/settings/data');
  let savedData = '';
  let savedPage = false;
  await page.exposeFunction('capturePocketFile', (contents: string) => { savedData = contents; });
  await page.exposeFunction('capturePocketPage', () => { savedPage = true; });
  await page.evaluate(() => {
    const bridge = window.__TAURI_INTERNALS__!;
    const invoke = bridge.invoke;
    bridge.invoke = async (command, args) => {
      if (command === 'pick_local_file' && ['pocket_page', 'pocket_data'].includes(String(args?.operation))) {
        return { grant_id: `test-${args?.operation}`, display_path: args?.operation === 'pocket_page' ? '/mock/900crm-pocket.html' : '/mock/900crm-pocket.json' };
      }
      if (command === 'save_pocket_page') {
        await Reflect.get(window, 'capturePocketPage')();
        return;
      }
      if (command === 'save_pocket_snapshot') {
        await Reflect.get(window, 'capturePocketFile')(JSON.stringify(args?.expected));
        return;
      }
      return invoke(command, args);
    };
  });
  const section = page.getByRole('region', { name: '900CRM Pocket' });
  await section.getByRole('button', { name: 'Save offline page' }).click();
  await expect.poll(() => savedPage).toBe(true);
  await section.getByRole('button', { name: 'Choose contacts' }).click();
  await expect(section.getByRole('checkbox', { name: 'Pocket Depot' })).toBeVisible();
  await section.getByRole('checkbox', { name: /Pocket Customer/ }).check();
  await section.getByRole('button', { name: 'Preview phone file' }).click();
  await expect(section.getByText('1 contacts and 1 open activities')).toBeVisible();
  await section.getByRole('checkbox', { name: 'I agree to export an unencrypted transfer file.' }).check();
  await section.getByRole('button', { name: 'Save phone data' }).click();
  await expect.poll(() => savedData.length).toBeGreaterThan(0);
  const snapshot = JSON.parse(savedData);
  expect(snapshot).toEqual({
    format: '900crm-pocket-v1', workspaceId: 'smoke-workspace',
    contacts: [{ id: contactId, name: 'Pocket Customer', phone: '555-0101' }],
    activities: [{ contactId, title: 'Follow up on order', dueDate: '2027-01-31' }],
  });
  expect(savedData).not.toMatch(/private@example|Private contact notes|Private address|Private activity notes|Already completed/);

  const phone = await context.newPage();
  await phone.setViewportSize({ width: 375, height: 812 });
  await phone.setContent(readFileSync(resolve('apps/companion/index.html'), 'utf8'));
  await phone.locator('summary').click();
  await phone.locator('#paste').fill(savedData);
  await phone.getByRole('button', { name: 'Open pasted JSON' }).click();
  await expect(phone.locator('#contacts')).toContainText('Follow up on order');
  await phone.locator('#type').selectOption('call');
  await phone.locator('#title').fill('Spoke to customer');
  await phone.locator('#notes').fill('Confirmed delivery');
  await phone.getByRole('button', { name: 'Add completed interaction' }).click();
  await phone.getByRole('button', { name: 'Show JSON to copy' }).click();
  const returned = await phone.locator('#output').inputValue();
  const packet = JSON.parse(returned);
  expect(packet.logs).toHaveLength(1);
  expect(packet.logs[0]).toMatchObject({ contactId, type: 'call', title: 'Spoke to customer', notes: 'Confirmed delivery' });
  await phone.close({ runBeforeUnload: false });

  const input = section.getByLabel('Paste returned JSON');
  await input.fill(JSON.stringify({ ...packet, workspaceId: 'wrong-workspace' }));
  await section.getByRole('button', { name: 'Review logs' }).click();
  await expect(section.getByText('This file belongs to another workspace.')).toBeVisible();
  await input.fill(returned);
  await section.getByRole('button', { name: 'Review logs' }).click();
  await expect(section.getByText('Spoke to customer')).toBeVisible();
  await expect(section.getByText('Confirmed delivery')).toBeVisible();
  await section.getByRole('button', { name: 'Cancel' }).click();
  const activitiesBefore = await page.evaluate(async () => window.__TAURI_INTERNALS__!.invoke('list_activities', {}));
  expect(JSON.stringify(activitiesBefore)).not.toContain('Spoke to customer');
  await input.fill(returned);
  await section.getByRole('button', { name: 'Review logs' }).click();
  await section.getByRole('button', { name: 'Add completed activities' }).click();
  await expect(section.getByText('Added 1. Already imported 0.')).toBeVisible();
  const activitiesAfter = await page.evaluate(async () => window.__TAURI_INTERNALS__!.invoke('list_activities', {})) as Array<Record<string, unknown>>;
  expect(activitiesAfter.filter((activity) => activity.title === 'Spoke to customer')).toMatchObject([
    { contact_id: contactId, activity_type: 'call', completed: true, description: 'Confirmed delivery' },
  ]);
  await input.fill(returned);
  await section.getByRole('button', { name: 'Review logs' }).click();
  await section.getByRole('button', { name: 'Add completed activities' }).click();
  await expect(section.getByText('Added 0. Already imported 1.')).toBeVisible();
  const activitiesReplayed = await page.evaluate(async () => window.__TAURI_INTERNALS__!.invoke('list_activities', {})) as Array<Record<string, unknown>>;
  expect(activitiesReplayed.filter((activity) => activity.title === 'Spoke to customer')).toHaveLength(1);
  await assertNoConsoleErrors();
});
