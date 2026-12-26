import { test, expect } from '@playwright/test'
import { fileURLToPath } from 'node:url'

async function openFixture(page, pipe = false) {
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
  if (pipe) {
    part.name = 'Pipe flange'
    part.plan.seams = [50, -44].map((radius, i) => ({
      id: i ? 'B' : 'A',
      closed: true,
      points: Array.from({ length: 96 }, (_, j) => {
        const angle = ((j - 10) * Math.PI) / 48
        return [100 + radius * Math.cos(angle), 100 + radius * Math.sin(angle), 12]
      }),
    }))
  }
  for (const seam of part.plan.seams) seam.params = { travel_speed_mm_s: 6 }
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
      : route.fulfill({
          path: fileURLToPath(
            new URL(
              pipe ? '../../test-parts/pipe-flange.stl' : '../../test-parts/l-bracket-gusset.stl',
              import.meta.url,
            ),
          ),
        }),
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
  return { part, errors, saves }
}

test('load a private gusset fixture and recheck travel in the production worker', async ({ page }) => {
  const { part, errors, saves } = await openFixture(page)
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

for (const model of ['bracket', 'pipe']) {
  test('preview welds and verified travel without edits on the ' + model, async ({ page }) => {
    const { errors, saves } = await openFixture(page, model === 'pipe')
    const button = (name) => page.getByRole('button', { name, exact: true })
    const route = button('Route')
    await expect(button('Simulate')).toHaveCount(0)
    const originalPosition = await route.boundingBox()
    await route.click()
    await expect(route).toBeVisible()
    expect(await route.boundingBox()).toEqual(originalPosition)
    await expect(page.getByRole('region', { name: '3D viewport' }).getByText('Simulate')).toBeVisible()
    await expect(page.locator('aside').getByText('Simulate')).toHaveCount(0)
    await route.click()
    await expect(button('Simulate')).toHaveCount(0)
    await route.click()
    await page.screenshot({ path: 'test-results/' + model + '-route.png' })
    await button('Simulate').click()
    await button('Pause').click()
    await expect(page.getByText('Geometric preview')).toBeVisible()
    await page.getByLabel('Playback speed').selectOption('4')
    const slider = page.getByRole('slider')
    await slider.press('Home')
    await slider.press('PageUp')
    await expect(page.getByText('Welding · A')).toBeVisible()
    await page.screenshot({ path: 'test-results/' + model + '-weld.png' })
    await page.getByRole('button', { name: /Travel A/ }).click()
    await expect(page.getByText('Travel · A → B')).toBeVisible()
    await page.keyboard.press('Delete')
    const track = await slider.boundingBox()
    const progress = Number(await slider.inputValue()) / 10000 + 0.033
    await slider.click({ position: { x: 7 + (track.width - 14) * progress, y: track.height / 2 } })
    await expect(page.getByText('Travel · A → B')).toBeVisible()
    if (model === 'pipe') {
      await page.setViewportSize({ width: 390, height: 844 })
      await page.waitForTimeout(300)
    }
    await page.screenshot({ path: 'test-results/' + model + '-travel.png' })
    await slider.press('End')
    await expect(page.getByText('Complete', { exact: true })).toBeVisible()
    await button('Restart').click()
    await button('Pause').click()
    await button('Play').click()
    await page.keyboard.press('Escape')
    await expect(button('Simulate')).toBeVisible()
    expect(saves).toEqual([])
    expect(errors).toEqual([])
  })
}
