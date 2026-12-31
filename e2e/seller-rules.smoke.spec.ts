import { expect, loadAppRoot, loadHashRoute, test } from './tauri-shim';
import type { Page } from '@playwright/test';

test.use({ timezoneId: 'Europe/Stockholm' });

test('bare launch starts on Day and explicit Dashboard and List links still work', async ({
  page, assertNoConsoleErrors,
}) => {
  await loadAppRoot(page);
  await expect(page.getByRole('tab', { name: 'Day', selected: true })).toBeVisible();
  const nav = page.getByRole('navigation', { name: 'Main navigation' });
  await expect(nav.getByRole('link', { name: 'Activities' })).toHaveAttribute('aria-current', 'page');
  await nav.getByRole('link', { name: 'Dashboard' }).click();
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
  await loadHashRoute(page, '/activities/list');
  await expect(page.getByRole('tab', { name: 'List', selected: true })).toBeVisible();
  await assertNoConsoleErrors();
});

// The actual rule predicates and transactional recheck are exercised against
// SQLite in crm-core. Here a small IPC fixture isolates the user's choices.
async function setupRules(page: Page) {
  await page.clock.setFixedTime(new Date('2027-01-31T12:00:00Z'));
  await loadHashRoute(page, '/');
  await page.evaluate(async () => {
    const bridge = window.__TAURI_INTERNALS__!;
    const original = bridge.invoke;
    const deal = await original('create_deal', { title: 'Market stall', stage: 'Closed Won' }) as { id: string };
    for (const hour of [14, 15, 16]) {
      await original('create_activity', { title: 'Call ' + hour, due_date: '2027-01-31T' + hour + ':00:00Z' });
    }
    let rules: string[] = [];
    let approved = false;
    const draft = { id: 'won-1', rule: 'won_deal', display_name: 'Market stall', deal_id: deal.id, due_date: '2027-01-31' };
    bridge.invoke = async (command, args) => {
      switch (command) {
        case 'get_seller_rules': return rules;
        case 'save_seller_rules':
          rules = args?.enabled as string[];
          return rules;
        case 'list_seller_rule_drafts':
          return rules.includes(draft.rule) && !approved ? [draft] : [];
        case 'confirm_seller_rule_draft': {
          if (approved || !rules.includes(draft.rule) || args?.id !== draft.id) throw new Error('Review again');
          approved = true;
          const activity = await original('create_activity', {
            title: args?.title, deal_id: draft.deal_id, due_date: draft.due_date,
          }) as { id: string };
          return activity.id;
        }
        default: return original(command, args);
      }
    };
  });
  await page.getByRole('link', { name: 'Activities', exact: true }).click();
  const panel = page.getByRole('region', { name: 'Follow-up rules' });
  await panel.getByRole('button', { name: /Follow-up rules.*Off/ }).click();
  await expect(panel.getByRole('checkbox')).toHaveCount(5);
  await panel.getByLabel('Won deals without a next step').check();
  await panel.getByRole('button', { name: 'Save rules' }).click();
  await expect(panel.getByText('Rules saved')).toBeVisible();
  return panel;
}

test('saving a rule and cancelling a draft leave work untouched until explicit confirmation', async ({
  page, assertNoConsoleErrors,
}) => {
  const panel = await setupRules(page);
  const review = panel.getByRole('button', { name: 'Review task' });
  const title = panel.getByLabel('Task title');
  const tasks = () => page.evaluate(() => window.__TAURI_INTERNALS__!.invoke('list_activities'));
  await review.click();
  await expect(title).toBeFocused();
  await expect(title).toHaveValue('Arrange handover for Market stall');
  await title.fill('Changed but cancelled');
  await panel.getByRole('button', { name: 'Cancel' }).click();
  expect(await tasks()).toHaveLength(3);
  await review.click();
  await expect(title).toHaveValue('Arrange handover for Market stall');
  const add = panel.getByRole('button', { name: 'Add task' });
  await title.fill('   ');
  await expect(add).toBeDisabled();
  await title.fill('Arrange collection');
  await add.click();
  await expect(panel.getByText('Task added for today')).toBeVisible();
  await expect(review).toHaveCount(0);
  await expect(page.getByRole('tabpanel', { name: 'Day' }).getByText('Arrange collection')).toBeVisible();
  expect(await tasks()).toHaveLength(4);
  await panel.getByRole('button', { name: 'Choose rules' }).click();
  await expect(panel.getByLabel('Won deals without a next step')).toBeChecked();
  await panel.getByLabel('Won deals without a next step').uncheck();
  await panel.getByRole('button', { name: 'Save rules' }).click();
  await expect(panel.getByRole('button', { name: /Follow-up rules.*Off/ })).toBeVisible();
  await assertNoConsoleErrors();
});

test('a stale draft requires another review and never shows a success message', async ({
  page, assertNoConsoleErrors,
}) => {
  const panel = await setupRules(page);
  await panel.getByRole('button', { name: 'Review task' }).click();
  await page.evaluate(() => window.__TAURI_INTERNALS__!.invoke('save_seller_rules', { enabled: [] }));
  await panel.getByRole('button', { name: 'Add task' }).click();
  await expect(panel.getByRole('alert')).toContainText('Refresh and review');
  await expect(panel.getByText('Task added for today')).toHaveCount(0);
  await panel.getByRole('button', { name: 'Refresh suggestions' }).click();
  await expect(panel.getByRole('button', { name: /Follow-up rules.*Off/ })).toBeVisible();
  await panel.getByRole('button', { name: 'Choose rules' }).click();
  await expect(panel.getByLabel('Won deals without a next step')).not.toBeChecked();
  await expect(panel.getByRole('button', { name: 'Review task' })).toHaveCount(0);
  expect(await page.evaluate(() => window.__TAURI_INTERNALS__!.invoke('list_activities'))).toHaveLength(3);
  await assertNoConsoleErrors();
});

test('switching to List while confirmation is pending still shows the new task', async ({
  page, assertNoConsoleErrors,
}) => {
  const panel = await setupRules(page);
  await panel.getByRole('button', { name: 'Review task' }).click();
  await page.evaluate(() => {
    const bridge = window.__TAURI_INTERNALS__!;
    const invoke = bridge.invoke;
    bridge.invoke = async (command, args) => {
      if (command === 'confirm_seller_rule_draft') {
        await new Promise<void>((resolve) =>
          window.addEventListener('finish-confirm', () => resolve(), { once: true }));
      }
      return invoke(command, args);
    };
  });
  await panel.getByRole('button', { name: 'Add task' }).click();
  await page.getByRole('tab', { name: 'List' }).click();
  await expect(panel).toHaveCount(0);
  await page.evaluate(() => window.dispatchEvent(new Event('finish-confirm')));
  const list = page.getByRole('tabpanel', { name: 'List' });
  await expect(list.getByText('Arrange handover for Market stall')).toBeVisible();
  await assertNoConsoleErrors();
});
