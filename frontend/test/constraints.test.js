import test from 'node:test'
import assert from 'node:assert/strict'
import { applyPlanEdit, EXACT_LIMIT, optimizeOrder } from '../src/lib/seamOrder.js'
import { pinConflict } from '../src/lib/constraints.js'

function line(i) {
  return { id: 'S' + i, points: [[i, 0, 0], [i + 1, 0, 0]] }
}

for (const size of [EXACT_LIMIT, EXACT_LIMIT + 1]) {
  test(`pins and direction locks apply to ${size} seams even when they increase travel`, () => {
    const seams = Array.from({ length: size }, (_, i) => line(i))
    const first = seams.at(-1).id
    const constraints = { first, last: 'S0', locked: ['S3'] }
    for (const reverse of [false, true]) {
      const result = optimizeOrder(seams, 1, reverse, undefined, constraints)
      assert.equal(result[0].id, first)
      assert.equal(result.at(-1).id, 'S0')
      assert.equal(new Set(result.map(s => s.id)).size, size)
      assert.equal(result.find(s => s.id === 'S3'), seams[3])
      assert.equal(result.some(s => s.points[0][0] > s.points[1][0]), reverse)
    }
  })
}

test('manual additions respect the last pin and deletion clears stale locks and pins', () => {
  const constraints = { first: 'S1', last: 'S2', locked: ['S2', 'S1'] }
  const plan = { constraints, autoOrder: false, seams: [line(1), line(2)] }
  const added = applyPlanEdit(plan, { seams: [...plan.seams, line(3)] })
  assert.deepEqual(added.seams.map(s => s.id), ['S1', 'S3', 'S2'])
  const removed = applyPlanEdit(added, { seams: added.seams.slice(0, 2) })
  assert.deepEqual(removed.constraints, { first: 'S1', last: null, locked: ['S1'] })
  assert.equal(plan.constraints.last, 'S2')
})

test('conflicting pins explain which seam to unpin and leave the order intact', () => {
  const constraints = { first: 'S1', last: null }
  assert.match(pinConflict(constraints, 'S2', 'first'), /Unpin S1/)
  assert.match(pinConflict(constraints, 'S1', 'last'), /Unpin S1/)
  assert.equal(pinConflict(constraints, 'S1', ''), null)
  const seams = [line(2), line(1)]
  assert.equal(optimizeOrder(seams, 1, true, undefined, { first: 'S1', last: 'S1' }), seams)
})

test('unavailable routes keep the pinned sequence', () => {
  const seams = [line(1), line(2), line(3)]
  const result = optimizeOrder(seams, 1, true, () => Infinity, { last: 'S1' })
  assert.deepEqual(result, [seams[1], seams[2], seams[0]])
})
