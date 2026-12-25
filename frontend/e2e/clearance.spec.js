import { test, expect } from '@playwright/test'
import { fileURLToPath } from 'node:url'

test('load a private gusset fixture and recheck travel in the production worker', async ({ page }) => {
  const part = {
    id: 'gusset',
    name: 'Gusset',
    file_path: 'mock/gusset.stl',
    size_bytes: 1684,
    created_at: '2026-01-01',
    updated_at: '2026-01-01',
    plan: {
      units: 'mm',
      autoOrder: false,
      seams: [
        {
          id: 'A',
          points: [
            [120, 75, 10],
            [40, 75, 10],
          ],
        },
        {
          id: 'B',
          points: [
            [40, 85, 10],
            [70, 85, 10],
          ],
        },
      ],
    },
  }
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  // Exercise the actual sign-in UI and loader without any remote account or writes.
  await page.route('**/auth/v1/**', (route) =>
    route.fulfill({
      json: {
        access_token: 'fixture',
        refresh_token: 'fixture',
        expires_in: 3600,
        token_type: 'bearer',
        user: { id: 'test', email: 'test@example.org' },
      },
    }),
  )
  await page.route('**/rest/v1/parts**', (route) => route.fulfill({ json: [part] }))
  await page.route('**/storage/v1/**', (route) =>
    route.request().method() === 'POST'
      ? route.fulfill({ json: { signedURL: '/fixture.stl' } })
      : route.fulfill({ path: fileURLToPath(new URL('../../test-parts/l-bracket-gusset.stl', import.meta.url)) }),
  )
  const saves = []
  await page.route('**/api/**', (route) => {
    if (route.request().method() === 'PUT') saves.push(route.request().postDataJSON())
    return route.fulfill({ json: { warnings: [], presets: [], updated_at: '2026-01-02' } })
  })
  await page.goto('/parts/gusset')
  await page.locator('input[type=email]').fill('test@example.org')
  await page.locator('input[type=password]').fill('example-fixture')
  await page.locator('button[type=submit]').click()
  await expect(page.getByText(/A → B .*Detour/)).toBeVisible()
  const side = page.getByLabel('Robot side (STL axis)')
  await side.selectOption('+x')
  await expect(page.getByText(/Stay on the \+X side/)).toBeVisible()
  await expect(page.getByText(/A → B .*Detour/)).toBeVisible()
  await side.selectOption('')
  await page.getByLabel('Torch radius (mm)').fill('2')
  await expect(page.getByText(/2 mm required/)).toBeVisible()
  await expect(page.getByText(/A → B .*Detour/)).toBeVisible()
  await page.getByRole('button', { name: 'Auto', exact: true }).click()
  await expect(page.getByRole('region', { name: 'Optimization result' })).toBeVisible()
  await expect.poll(() => saves.length).toBe(1)
  expect(saves[0].seams.map((seam) => seam.id)).toEqual(['B', 'A'])
  expect(saves[0].seams[0].points).toEqual(part.plan.seams[1].points)
  expect(saves[0]).not.toHaveProperty('moves')
  await page.getByLabel('Safety margin (mm)').fill('-1')
  await expect(page.getByText(/Travel unchecked/)).toBeVisible()
  await expect(page.getByRole('button', { name: 'Optimize directions' })).toBeDisabled()
  await page.getByLabel('Safety margin (mm)').fill('0')
  await expect(page.getByText(/2 mm required/)).toBeVisible()
  expect(errors).toEqual([])
})
