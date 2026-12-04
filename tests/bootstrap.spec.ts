import { expect, test } from '@playwright/test'

test('renders the Mail Butler starter screen', async ({ page }) => {
  const response = await page.goto('/')

  expect(response?.ok()).toBe(true)
  await expect(page).toHaveTitle('Mail Butler')
  await expect(page.getByRole('heading', { name: 'Mail Butler', exact: true })).toBeVisible()
  await expect(page.getByText('Local development', { exact: true })).toBeVisible()
})
