import test from 'node:test'
import assert from 'node:assert/strict'
import { Matrix4 } from 'three'
import { projectRoute } from '../src/lib/drawRoute.js'
import { reverseSeam } from '../src/lib/seamOrder.js'
import { weldPath } from '../src/lib/seams.js'

const project = (...seams) =>
  projectRoute(
    seams.map((seam) => weldPath(seam, 10)),
    new Matrix4(),
    200,
    100,
  )

test('trimmed endpoints follow reversal and a consumed trim preserves the sequence gap', () => {
  const seam = {
    points: [
      [-1, 0, 0],
      [1, 0, 0],
    ],
    trim: { start_mm: 5, end_mm: 10 },
  }
  const [first, invalid, last] = project(seam, { ...seam, trim: { start_mm: 20 } }, reverseSeam(seam))
  assert.equal(first.start.x, 50)
  assert.equal(first.end.x, 100)
  assert.equal(invalid, null)
  assert.deepEqual(last.start, first.end)
  assert.deepEqual(last.end, first.start)
  assert.equal(first.arrow.angle, 0)
  assert.equal(Math.abs(last.arrow.angle), Math.PI)
})

test('a closed weld travels out of its entry point in either direction', () => {
  const loop = {
    closed: true,
    points: [
      [0, 0, 0],
      [1, 0, 0],
      [1, 1, 0],
    ],
  }
  const [forward, backward] = project(loop, reverseSeam(loop))
  assert.deepEqual(forward.end, forward.start)
  assert.deepEqual(backward.end, forward.start)
  assert.deepEqual(backward.path, [...forward.path].reverse())
  assert.equal(loop.points.length, 3)
})
