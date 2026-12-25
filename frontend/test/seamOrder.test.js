import assert from 'node:assert/strict'
import test from 'node:test'
import { buildWeldJob, PRESETS } from '../../backend/src/weld.js'
import { applyPlanEdit, compareTravel, editPlanState, EXACT_LIMIT, optimizeOrder, reverseSeam, travelMm, travelSeconds, weldEnds } from '../src/lib/seamOrder.js'

const line = (id, a, b) => ({
  id, points: [[a, 0, 0], [b, 0, 0]], closed: false, params: PRESETS[0].params,
})

test('reversing a weld can change the first seam without flipping any other direction', () => {
  const a = line('S01', 0, 100)
  const b = line('S02', 90, 80)
  const initial = { units: 'mm', upAxis: 'z', seams: [b, a], autoOrder: false }
  const auto = applyPlanEdit(initial, { autoOrder: true })
  assert.deepEqual(auto.seams, [a, b])
  assert.equal(travelMm(auto.seams, 1), 10)
  const reversed = line('S01', 100, 0)
  const next = applyPlanEdit(auto, { seams: [reversed, b] })
  assert.deepEqual(next.seams, [b, reversed])
  assert.equal(travelMm(next.seams, 1), 20)
  assert.equal(next.seams[0], b)
  assert.deepEqual(initial.seams, [b, a])
  const manual = applyPlanEdit(next, { autoOrder: false })
  assert.deepEqual(applyPlanEdit(manual, { seams: [b, a] }).seams, [b, a])
})

test('trimmed endpoints and sequence agree with the backend export', () => {
  const a = { ...line('S01', 0, 10), trim: { start_mm: 5, end_mm: 20 } }
  const b = line('S02', 9, 12)
  const plan = applyPlanEdit({ units: 'cm', upAxis: 'z', seams: [b, a] }, { autoOrder: true })
  const { job } = buildWeldJob({ id: 'part', name: 'demo.stl' }, plan)
  assert.deepEqual(job.seams.map((s) => [s.sequence, s.id]), [[1, 'S01'], [2, 'S02']])
  assert.deepEqual(job.seams[0].path_mm, [[5, 0, 0], [80, 0, 0]])
  assert.equal(travelMm(plan.seams, 10), 10)
  assert.equal(travelMm(plan.seams, 1), null)
  assert.equal(optimizeOrder(plan.seams, 1), plan.seams)
})

test('a closed loop returns to its start, including when it comes first', () => {
  const loop = { closed: true, points: [[0, 0, 0], [1, 2, 3], [100, 0, 0]] }
  assert.deepEqual(weldEnds(loop, 1).end, [0, 0, 0])
  assert.equal(travelMm([loop, line('S01', 1, 50)], 1), 1)
})

test('exact order matches exhaustive search over every first and last seam', () => {
  const seams = Array.from({ length: 7 }, (_, i) => ({
    id: String(i), points: [[i, i % 3, i * 2], [6 - i, i ** 2, (i * 5) % 7]],
  }))
  function search(previous, left) {
    if (!left.length) return 0
    return Math.min(...left.map((s) => {
      const gap = previous ? Math.hypot(...s.points[0].map((v, i) => v - previous[i])) : 0
      return gap + search(s.points[1], left.filter((x) => x !== s))
    }))
  }
  const result = optimizeOrder(seams, 1)
  assert.deepEqual(new Set(result), new Set(seams))
  assert.ok(Math.abs(travelMm(result, 1) - search(null, seams)) < 1e-9)
})

test('ties preserve order and larger jobs never increase travel', () => {
  const tied = [line('A', 0, 1), line('B', 0, 1)]
  assert.equal(optimizeOrder(tied, 1), tied)
  for (const n of [EXACT_LIMIT, EXACT_LIMIT + 1, 60]) {
    const seams = Array.from({ length: n }, (_, i) => line(String(i), i, i + 1)).reverse()
    const result = optimizeOrder(seams, 1)
    assert.deepEqual(new Set(result), new Set(seams))
    assert.equal(travelMm(result, 1), 0)
    assert.equal(optimizeOrder(result, 1), result)
  }
})

test('overlapping trims suspend ordering until a valid path is restored', () => {
  const bad = { ...line('S01', 0, 10), trim: { start_mm: 7, end_mm: 5 } }
  const seams = [line('S02', 10, 15), bad]
  assert.equal(travelMm(seams, 1), null)
  assert.equal(optimizeOrder(seams, 1), seams)
  const plan = { autoOrder: true, units: 'mm', seams }
  const fixed = { ...bad, trim: { start_mm: 7, end_mm: 0 } }
  assert.equal(applyPlanEdit(plan, { seams: [seams[0], fixed] }).seams[0], fixed)
})

test('adding, removing and changing units re-evaluate auto order', () => {
  const a = { ...line('S01', 0, 10), trim: { end_mm: 7 } }
  const b = line('S02', 10, 4)
  const first = { units: 'cm', autoOrder: true, seams: [b] }
  const added = applyPlanEdit(first, { seams: [b, a] })
  assert.deepEqual(added.seams, [a, b])
  const mm = applyPlanEdit(added, { units: 'mm' })
  assert.deepEqual(mm.seams, [b, a])
  assert.deepEqual(applyPlanEdit(mm, { seams: [a] }).seams, [a])
})

test('automatic direction finds the shortest combination of orders and orientations', () => {
  const seams = Array.from({ length: 6 }, (_, i) => ({
    id: String(i), points: [[i, i % 3, i * 2], [6 - i, i ** 2, (i * 5) % 7]],
  }))
  function search(end, left) {
    if (!left.length) return 0
    let best = Infinity
    for (const seam of left) {
      const rest = left.filter((s) => s !== seam)
      for (const direction of [0, 1]) {
        const start = seam.points[direction]
        const gap = end ? Math.hypot(...start.map((v, i) => v - end[i])) : 0
        best = Math.min(best, gap + search(seam.points[1 - direction], rest))
      }
    }
    return best
  }
  const result = optimizeOrder(seams, 1, true)
  assert.deepEqual(result.map((s) => s.id).sort(), seams.map((s) => s.id))
  assert.ok(Math.abs(travelMm(result, 1) - search(null, seams)) < 1e-9)
  assert.ok(travelMm(result, 1) < travelMm(optimizeOrder(seams, 1), 1))
  assert.equal(optimizeOrder(result, 1, true), result)
})

test('one-time optimization swaps physical trims, preserves process data and exports the optimized path', () => {
  const a = { ...line('A', 0, 10), trim: { start_mm: 1, end_mm: 2 } }
  const b = { ...line('B', 20, 10), trim: { start_mm: 2, end_mm: 1 } }
  const plan = { units: 'mm', upAxis: 'z', autoOrder: true, seams: [a, b] }
  const optimized = { ...plan, seams: optimizeOrder(plan.seams, 1, true) }
  assert.equal(travelMm(optimized.seams, 1), 3)
  const { job } = buildWeldJob({ id: 'part', name: 'demo.stl' }, optimized)
  for (const [i, seam] of optimized.seams.entries()) {
    const original = plan.seams.find((s) => s.id === seam.id)
    const expected = weldEnds(original, 1)
    const path = [expected.start, expected.end]
    if (seam !== original) {
      assert.equal(seam.trim.start_mm, original.trim.end_mm)
      assert.equal(seam.trim.end_mm, original.trim.start_mm)
      path.reverse()
    }
    assert.equal(seam.params, original.params)
    assert.deepEqual(job.seams[i].path_mm, path)
  }
  assert.equal(optimizeOrder(optimized.seams, 1, true), optimized.seams)
})

test('manual reversals after optimization survive automatic ordering and legacy saved flags', () => {
  const seams = optimizeOrder([line('A', 0, 10), line('B', 20, 10)], 1, true)
  const plan = { units: 'mm', autoOrder: true, autoDirection: true, seams }
  const reversed = reverseSeam(seams[0])
  const edited = applyPlanEdit(plan, { seams: [reversed, seams[1]] })
  assert.ok(edited.seams.includes(reversed))
  assert.ok(edited.seams.includes(seams[1]))
  assert.ok(travelMm(edited.seams, 1) > travelMm(seams, 1))
})

test('automatic direction keeps loop entry points and handles the large-plan fallback', () => {
  const loop = { id: 'loop', closed: true, points: [[0, 0, 0], [1, 1, 0], [1, 2, 0]] }
  for (const count of [3, EXACT_LIMIT, EXACT_LIMIT + 1, 60]) {
    const seams = [loop]
    for (let i = 1; i < count; i++) {
      seams.push(i % 2 ? line(String(i), i, i - 1) : line(String(i), i - 1, i))
    }
    const result = optimizeOrder(seams, 1, true)
    assert.ok(result.includes(loop))
    assert.equal(result.length, count)
    assert.equal(new Set(result.map((s) => s.id)).size, count)
    assert.equal(travelMm(result, 1), 0)
  }
})

test('equally short routes prefer fewer weld reversals', () => {
  const a = line('A', 0, 10)
  const b = line('B', 20, 10)
  const c = line('C', 20, 30)
  const result = optimizeOrder([a, b, c], 1, true)
  assert.deepEqual(result, [a, reverseSeam(b), c])
  assert.equal(travelMm(result, 1), 0)
})

test('reversing a closed seam changes winding without changing its entry or exit', () => {
  const loop = { closed: true, points: [[5, 1, 0], [3, 2, 1], [0, 3, 0]] }
  const reversed = reverseSeam(loop)
  assert.deepEqual(reversed.points, [loop.points[0], loop.points[2], loop.points[1]])
  assert.deepEqual(weldEnds(reversed, 1), weldEnds(loop, 1))
  assert.deepEqual(reverseSeam(reversed), loop)
})

test('travel is measured at exported millimetre precision', () => {
  const seams = [line('S01', 0, 1.00049), line('S02', 1.00051, 3)]
  const plan = { units: 'mm', upAxis: 'z', seams }
  const { job } = buildWeldJob({ id: 'part', name: 'demo.stl' }, plan)
  const [a, b] = job.seams
  assert.deepEqual(weldEnds(seams[0], 1).end, a.path_mm.at(-1))
  assert.deepEqual(weldEnds(seams[1], 1).start, b.path_mm[0])
  assert.ok(Math.abs(travelMm(seams, 1) - 0.001) < 1e-9)
})

test('parameter-only edits preserve order, geometry and user directions', () => {
  const a = line('A', 0, 10)
  const b = line('B', 10, 20)
  const plan = { units: 'mm', autoOrder: true, seams: [b, a] }
  const seams = [b, { ...a, params: { ...a.params, current_a: 150 } }]
  assert.equal(applyPlanEdit(plan, { seams }).seams, seams)
})

test('invalid scale and overflowing distances cannot produce an invalid route', () => {
  const seams = [line('A', 1, 1e308), line('B', -1e308, 0)]
  assert.equal(optimizeOrder(seams, 1, true), seams)
  assert.equal(optimizeOrder(seams, NaN, true), seams)
})

test('optimizing 300 mm to 20 mm saves 93.3% and estimates only travel between welds', () => {
  const before = [line('A', 0, 100), line('B', 400, 120)]
  const result = compareTravel(before, optimizeOrder(before, 1, true), 1)
  assert.equal(result.beforeMm, 300)
  assert.equal(result.afterMm, 20)
  assert.equal(result.savedPercent.toFixed(1), '93.3')
  assert.equal(result.reversals, 1)
  assert.equal(travelSeconds(result.beforeMm, 50), 6)
  assert.equal(travelSeconds(result.afterMm, 50), 0.4)
  for (const speed of [undefined, null, 0, -1, NaN, Infinity]) assert.equal(travelSeconds(300, speed), null)
})

test('zero travel and an unchanged route both report zero savings', () => {
  for (const gap of [0, 10]) {
    const before = [line('A', 0, 10), line('B', 10 + gap, 30)]
    assert.deepEqual(compareTravel(before, optimizeOrder(before, 1, true), 1), {
      beforeMm: gap, afterMm: gap, savedPercent: 0, reversals: 0,
    })
    assert.equal(travelSeconds(gap, 2), gap / 2)
  }
})

test('compare directions by ID after reordering and use scaled, trimmed distances', () => {
  const a = { ...line('A', 0, 10), trim: { end_mm: 5 } }
  const b = line('B', 12, 40)
  const result = compareTravel([b, a], [a, reverseSeam(b)], 10)
  assert.equal(result.reversals, 1)
  assert.equal(result.beforeMm, 400)
  assert.equal(result.afterMm, 305)
})

test('automatic ordering compares the edited geometry and keeps results out of saved data', () => {
  const a = line('A', 0, 10)
  const b = line('B', 12, 40)
  const state = { plan: { seams: [b], autoOrder: true, units: 'cm' } }
  const added = editPlanState(state, { seams: [b, a] })
  assert.deepEqual(added.comparison, { beforeMm: 400, afterMm: 20, savedPercent: 95, reversals: 0 })
  assert.deepEqual(added.plan, { ...state.plan, seams: [a, b] })
  assert.equal(editPlanState(added, { upAxis: 'y' }).comparison, added.comparison)
  assert.equal(editPlanState(added, { autoOrder: false }).comparison, null)
  assert.equal(editPlanState(added, { seams: [a] }).comparison, null)
  assert.equal(editPlanState(added, { seams: [{ ...a, trim: { start_mm: 120 } }, b] }).comparison, null)
})
