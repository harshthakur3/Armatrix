import { test, expect } from '@playwright/test'

test('a visitor can start planning and switch to sign in', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('link', { name: /start planning/i }).click()
  await expect(page.getByLabel('Password')).toHaveAttribute('autocomplete', 'new-password')
  await page
    .getByRole('group')
    .getByRole('button', { name: /sign in/i })
    .click()
  await expect(page.getByLabel('Password')).toHaveAttribute('autocomplete', 'current-password')
})

test('opening a private part without a session redirects to sign in', async ({ page }) => {
  await page.goto('/parts/sample')
  await expect(page).toHaveURL(/\/auth\?mode=signin/)
  await expect(page.getByRole('heading', { name: /sign in/i })).toBeVisible()
})
