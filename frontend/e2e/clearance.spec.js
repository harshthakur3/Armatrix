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
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  await expect.poll(() => saves.at(-1)?.seams).toEqual(part.plan.seams)
  expect(saves.at(-1).constraints).toEqual({ first: 'A', last: 'B', locked: ['B'] })
  await page.getByRole('button', { name: 'Redo', exact: true }).click()
  await expect.poll(() => saves.at(-1)?.seams).toEqual([{ ...a, points: [...a.points].reverse() }, b])
  expect(errors).toEqual([])
})

test('undo and redo a whole optimization and reopen the exact restored plan', async ({ page }) => {
  const { part, saves, errors } = await openFixture(page)
  const button = name => page.getByRole('button', { name, exact: true })
  await expect(button('Undo')).toBeDisabled()
  await button('Auto').click()
  await expect.poll(() => saves.at(-1)?.seams[0].id).toBe('B')
  const optimized = saves.at(-1)
  await page.keyboard.press('Control+z')
  await expect.poll(() => saves.at(-1)?.seams).toEqual(part.plan.seams)
  await expect(button('Undo')).toBeDisabled()
  await page.keyboard.press('Meta+Shift+z')
  await expect.poll(() => saves.at(-1)).toEqual(optimized)
  await button('Undo').click()
  await expect.poll(() => saves.at(-1)?.seams).toEqual(part.plan.seams)
  const plan = saves.at(-1)
  await page.route('**/rest/v1/parts**', route => route.fulfill({ json: [{ ...part, plan }] }))
  await page.reload()
  await expect(page.getByText(/A → B .*Detour/)).toBeVisible()
  await expect(button('Undo')).toBeDisabled()
  await expect(button('Redo')).toBeDisabled()
  expect(errors).toEqual([])
})

test('history restores edits and discards redo after a new change', async ({ page }) => {
  const { part, saves, errors } = await openFixture(page)
  const button = name => page.getByRole('button', { name, exact: true })
  const rows = page.getByRole('list', { name: 'Weld sequence' }).getByRole('listitem')
  await rows.first().getByRole('button').first().click()
  const trim = page.getByLabel('Start trim')
  await trim.fill('5')
  await page.getByRole('spinbutton', { name: /^Travel speed/i }).fill('9')
  await page.getByRole('button', { name: /Reverse/ }).click()
  await button('Weld A later').click()
  await button('Delete A').click()
  await expect(rows).toHaveCount(1)
  await button('Undo').click()
  await expect(rows.last()).toContainText('A')
  await button('Undo').click()
  await expect(rows.first()).toContainText('A')
  await button('Undo').click()
  await button('Undo').click()
  await rows.first().getByRole('button').first().click()
  await expect(trim).toHaveValue('5')
  await expect(page.getByRole('spinbutton', { name: /^Travel speed/i })).toHaveValue('6')
  await trim.press('Control+z')
  await expect(button('Redo')).toBeEnabled()
  await button('Undo').click()
  await expect(button('Undo')).toBeDisabled()
  await page.keyboard.press('Control+y')
  await button('Redo').click()
  await expect.poll(() => saves.at(-1)?.seams[0].params.travel_speed_mm_s).toBe(9)
  expect(saves.at(-1).seams[0].points).toEqual(part.plan.seams[0].points)
  expect(saves.at(-1).seams[0].trim.start_mm).toBe(5)
  await button('Lock direction for A').click()
  await expect(button('Redo')).toBeDisabled()
  expect(errors).toEqual([])
})

test('undo during a pending save sends the restored plan with the updated version', async ({ page }) => {
  const { part, errors } = await openFixture(page)
  const writes = []
  let release
  const pending = new Promise(resolve => { release = resolve })
  await page.route('**/api/parts/*/plan', async route => {
    writes.push(route.request())
    if (writes.length === 1) await pending
    await route.fulfill({ json: { warnings: [], updated_at: '2026-01-02' } })
  })
  await page.getByLabel('Delete A').click()
  await expect.poll(() => writes.length).toBe(1)
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  release()
  await expect.poll(() => writes.length).toBe(2)
  expect(writes[1].headers()['if-match']).toBe('2026-01-02')
  expect(writes[1].postDataJSON().seams).toEqual(part.plan.seams)
  expect(errors).toEqual([])
})

for (const timing of ['before', 'after']) {
  test(`a 409 ${timing} Undo keeps the conflict until a successful save`, async ({ page }) => {
    const { part, errors } = await openFixture(page)
    let release
    const pending = new Promise(resolve => { release = resolve })
    const writes = []
    await page.route('**/api/parts/*/plan', async route => {
      writes.push(route.request().postDataJSON())
      if (writes.length === 1) {
        if (timing === 'after') await pending
        return route.fulfill({ status: 409, json: { error: { message: 'Changed in another window' } } })
      }
      if (writes.length === 2) return route.fulfill({ status: 503, json: {} })
      return route.fulfill({ json: { warnings: [], updated_at: '2026-01-02' } })
    })
    const reload = page.getByRole('button', { name: 'Reload latest' })
    await page.getByLabel('Delete A').click()
    await expect.poll(() => writes.length).toBe(1)
    if (timing === 'before') await expect(reload).toBeVisible()
    await page.getByRole('button', { name: 'Undo', exact: true }).click()
    release()
    await expect.poll(() => writes.length).toBe(2)
    expect(writes[1].seams).toEqual(part.plan.seams)
    await expect(reload).toBeVisible()
    await page.getByRole('button', { name: 'Redo', exact: true }).click()
    await expect(reload).toBeVisible()
    await expect(page.getByText('Saved', { exact: true })).toBeVisible()
    await expect(reload).toHaveCount(0)
    expect(errors).toEqual([])
  })
}

test('Undo before autosave skips a write for a confirmed snapshot', async ({ page }) => {
  const { saves } = await openFixture(page)
  await page.getByLabel('Delete A').click()
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  await expect(page.getByText('Saved', { exact: true })).toBeVisible()
  await expect(page.getByText(/A → B .*Detour/)).toBeVisible()
  expect(saves).toHaveLength(0)
})

test('a completed path is one undoable seam addition', async ({ page }) => {
  const { errors } = await openFixture(page)
  const button = name => page.getByRole('button', { name, exact: true })
  const rows = page.getByRole('list', { name: 'Weld sequence' }).getByRole('listitem')
  await button('Top').click()
  await button('Draw path').click()
  const canvas = page.locator('canvas')
  const bounds = await canvas.boundingBox()
  const drawPoint = offset => canvas.click({
    position: { x: bounds.width / 2 + offset * bounds.height, y: bounds.height / 2 },
  })
  await drawPoint(-0.06)
  await drawPoint(0.06)
  await page.keyboard.press('Enter')
  await expect(rows).toHaveCount(3)
  await drawPoint(-0.06)
  await expect(page.getByText(/Point 1 ·/)).toBeVisible()
  await button('Undo').click()
  await expect(rows).toHaveCount(2)
  await expect(page.getByText(/Point 1 ·/)).toBeVisible()
  await expect(button('Undo')).toBeDisabled()
  await button('Redo').click()
  await expect(rows).toHaveCount(3)
  expect(errors).toEqual([])
})

test('a parameter edit during optimization has its own undo step', async ({ page }) => {
  const { part, saves, errors } = await openFixture(page)
  const button = name => page.getByRole('button', { name, exact: true })
  await page.getByLabel('Pin A', { exact: true }).selectOption('first')
  await page.getByLabel('Pin B', { exact: true }).selectOption('last')
  await button('Auto').click()
  await page.getByRole('list', { name: 'Weld sequence' }).getByRole('button').first().click()
  await expect(button('Optimize directions')).toBeEnabled()
  // Dispatch both clicks before the worker can return its result.
  await page.getByRole('button', { name: /^(Optimize directions|TIG)$/ }).evaluateAll(buttons => {
    for (const control of buttons) control.click()
  })
  await expect(page.getByText(/Reversed/)).toBeVisible()
  await button('Undo').click()
  const original = part.plan.seams[0]
  await expect.poll(() => saves.at(-1)?.seams[0]).toEqual({
    ...original, params: { ...original.params, process: 'TIG' },
  })
  await button('Undo').click()
  await expect.poll(() => saves.at(-1)?.seams).toEqual(part.plan.seams)
  expect(errors).toEqual([])
})
