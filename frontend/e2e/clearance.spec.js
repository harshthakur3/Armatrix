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

test('pins, locks and deletions survive planning and saving', async ({ page }) => {
  const { part, saves, errors } = await openFixture(page)
  const list = page.getByRole('list', { name: 'Weld sequence' })
  const pinA = page.getByLabel('Pin A', { exact: true })
  const pinB = page.getByLabel('Pin B', { exact: true })
  await pinA.selectOption('last')
  await expect(list.getByRole('listitem').last()).toContainText('A')
  await expect(page.getByLabel('Weld B later')).toBeDisabled()
  await pinB.selectOption('last')
  await expect(page.getByRole('alert')).toContainText('Unpin A')
  await expect(pinB).toHaveValue('')
  await pinB.selectOption('first')
  await page.getByLabel('Lock direction for A', { exact: true }).click()
  await list.getByRole('listitem').last().getByRole('button').first().click()
  await expect(page.getByRole('button', { name: /Reverse/ })).toBeDisabled()
  await page.getByRole('button', { name: 'Auto', exact: true }).click()
  await page.getByRole('button', { name: 'Optimize directions' }).click()
  await expect.poll(() => saves.at(-1)?.autoOrder).toBe(true)
  const plan = saves.at(-1)
  expect(plan.constraints).toEqual({ first: 'B', last: 'A', locked: ['A'] })
  expect(plan.seams.map(seam => seam.id)).toEqual(['B', 'A'])
  expect(plan.seams[1].points).toEqual(part.plan.seams[0].points)
  await page.route('**/rest/v1/parts**', route => route.fulfill({ json: [{ ...part, plan }] }))
  await page.reload()
  await expect(pinA).toHaveValue('last')
  await expect(page.getByLabel('Unlock direction for A')).toHaveAttribute('aria-pressed', 'true')
  await page.getByLabel('Unlock direction for A').click()
  await expect(page.getByLabel('Lock direction for A', { exact: true })).toHaveAttribute('aria-pressed', 'false')
  await page.getByLabel('Lock direction for A', { exact: true }).click()
  await pinB.selectOption('')
  await page.getByLabel('Delete A', { exact: true }).click()
  await expect.poll(() => saves.at(-1).constraints).toEqual({ first: null, last: null, locked: [] })
  expect(errors).toEqual([])
})

test('opening an older plan restores misplaced pins without writing to the server', async ({ page }, testInfo) => {
  const { part, saves, errors } = await openFixture(page)
  const [a, b] = part.plan.seams
  const plan = {
    ...part.plan,
    constraints: { first: 'S04', last: 'S02', locked: ['S05'] },
    seams: [
      { ...a, id: 'S04' },
      { ...b, id: 'S02' },
      { ...a, id: 'S05', points: [[40, 75, 10], [40, 75, 20]] },
      { ...b, id: 'S03', points: [[70, 85, 10], [120, 85, 10]] },
    ],
  }
  await page.route('**/rest/v1/parts**', route => route.fulfill({ json: [{ ...part, plan }] }))
  await page.reload()
  const list = page.getByRole('list', { name: 'Weld sequence' })
  const rows = list.getByRole('listitem')
  await expect(rows).toHaveText([/S04/, /S05/, /S03/, /S02/])
  await expect(page.getByLabel('Weld S05 earlier')).toBeDisabled()
  await expect(page.getByLabel('Weld S03 later')).toBeDisabled()
  expect(await list.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true)
  await list.screenshot({ path: testInfo.outputPath('manual-pins.png') })
  expect(saves).toHaveLength(0)
  await page.getByLabel('Weld S03 earlier').click()
  await expect(rows).toHaveText([/S04/, /S03/, /S05/, /S02/])
  await page.getByRole('button', { name: 'Auto', exact: true }).click()
  await expect.poll(() => saves.at(-1)?.autoOrder).toBe(true)
  await expect(rows.first()).toContainText('S04')
  await expect(rows.last()).toContainText('S02')
  await list.screenshot({ path: testInfo.outputPath('auto-pins.png') })
  expect(errors).toEqual([])
})

test('direction search reverses only the unlocked seam, saves it and explains a repeat search', async ({ page }) => {
  const { part, saves, errors } = await openFixture(page)
  await page.getByLabel('Pin A', { exact: true }).selectOption('first')
  await page.getByLabel('Pin B', { exact: true }).selectOption('last')
  await page.getByLabel('Lock direction for B', { exact: true }).click()
  await page.getByRole('button', { name: 'Auto', exact: true }).click()
  const optimize = page.getByRole('button', { name: 'Optimize directions' })
  await optimize.click()
  await expect(page.getByText(/Reversed A\. Saved/)).toBeVisible()
  const summary = page.getByRole('region', { name: 'Optimization result' })
  await expect(summary).toContainText('1 reversal')
  await expect(summary).toContainText('20.6% saved')
  const [a, b] = part.plan.seams
  await expect.poll(() => saves.at(-1)?.seams).toEqual([{ ...a, points: [...a.points].reverse() }, b])
  const savedCount = saves.length
  await optimize.click()
  await expect(page.getByText(/No shorter route found/)).toBeVisible()
  await expect(summary).toContainText('0 reversals')
  expect(saves.length).toBe(savedCount)
  expect(errors).toEqual([])
})
