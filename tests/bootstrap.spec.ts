import { expect, test } from '@playwright/test'

test('renders Mail Butler for an unauthenticated browser', async ({ page }) => {
  const response = await page.goto('/')

  expect(response?.ok()).toBe(true)
  await expect(page).toHaveTitle('Mail Butler')
  await expect(page.getByRole('heading', { name: 'Mail Butler', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Sign in with Google' })).toBeVisible()
})
