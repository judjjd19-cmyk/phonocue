import { expect, test } from '@playwright/test';

test('the web editor credits upstream without loading a sponsorship script', async ({ page }) => {
  const external: string[] = [];
  await page.route('https://supporters.mkpo.li/**', async (route) => {
    external.push(route.request().url());
    await route.abort();
  });
  await page.goto('/?app=1', { waitUntil: 'load' });
  const upstream = page.getByTestId('upstream-project');
  await expect(upstream).toBeVisible({ timeout: 3500 });
  await expect(upstream).toHaveAttribute('href', 'https://github.com/mkpoli/phonia');
  await expect(page.getByTestId('sponsor')).toHaveCount(0);
  await expect(page.locator('script[src*="supporters.mkpo.li"]')).toHaveCount(0);
  expect(external).toEqual([]);
});
