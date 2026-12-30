// A till that is left open must hear of a new version, and take it when the cashier says.
import { readFileSync, writeFileSync } from 'node:fs';
import { expect, test } from './harness.ts';

const SW = new URL('../apps/till/dist/sw.js', import.meta.url);

test('a new version is offered, waits for the sale to finish, and then loads', async ({ net, device }) => {
  const till = await device().enrol();
  const { page } = till;
  // the stored copy looks after a page from its next load on, as on any till opened a second time
  await page.reload();
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
  const built = readFileSync(SW, 'utf8');
  try {
    writeFileSync(SW, built + '\n// a newer build');
    await page.evaluate(async () => (await navigator.serviceWorker.getRegistration())!.update());
    await expect(page.getByText('A new version is ready.')).toBeVisible();

    await page.locator('#products').getByRole('button', { name: 'Sugar bread' }).click();
    await expect(page.getByRole('button', { name: 'Update now' })).toBeDisabled();
    await page.getByRole('button', { name: 'Clear sale', exact: true }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Clear sale' }).click();

    const reloaded = page.waitForEvent('load');
    await page.getByRole('button', { name: 'Update now' }).click();
    await reloaded;
    await expect(page.locator('#sync')).toHaveText('Synced');
    await expect(page.getByText('A new version is ready.')).toHaveCount(0);
  } finally {
    writeFileSync(SW, built);
  }
});
