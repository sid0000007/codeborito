import { expect, test } from '@playwright/test';

test('shows items', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Items' })).toBeVisible();
});
