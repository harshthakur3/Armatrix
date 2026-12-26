import test from 'node:test'
import assert from 'node:assert/strict'
import { buildTimeline, sampleTimeline } from '../src/lib/simulation.js'
import { reverseSeam } from '../src/lib/seamOrder.js'

const seam = {
  id: 'A',
  points: [
    [0, 0, 0],
    [2, 0, 0],
  ],
  trim: { start_mm: 2, end_mm: 4 },
  params: { travel_speed_mm_s: 2 },
}
const loop = {
  id: 'B',
  closed: true,
  points: [
    [1, 0, 0],
    [1, 3, 0],
    [5, 3, 0],
  ],
  params: { travel_speed_mm_s: 10 },
}

test('scaled trims follow the reversed weld at its own speed', () => {
  const timeline = buildTimeline([reverseSeam(seam)], 10, [], 50)
  assert.equal(timeline.duration, 7)
  assert.deepEqual(sampleTimeline(timeline, 0).point, [16, 0, 0])
  assert.deepEqual(sampleTimeline(timeline, 3).point, [10, 0, 0])
  assert.deepEqual(sampleTimeline(timeline, 7).point, [2, 0, 0])
})

test('travel follows every waypoint and the closed loop returns to its entry', () => {
  const move = {
    points: [
      [16, 0, 0],
      [16, 0, 4],
      [10, 0, 4],
      [10, 0, 0],
    ],
    length: 14,
  }
  const timeline = buildTimeline([seam, loop], 10, [move], 2)
  assert.equal(timeline.duration, 26)
  assert.equal(timeline.welding, 19)
  assert.equal(sampleTimeline(timeline, 7).step.kind, 'travel')
  assert.deepEqual(sampleTimeline(timeline, 10).point, [14, 0, 4])
  assert.equal(sampleTimeline(timeline, 14).step.id, 'B')
  assert.deepEqual(sampleTimeline(timeline, 26).point, [10, 0, 0])
  assert.equal(loop.points.length, 3)
})

test('invalid speeds, trims and unavailable moves prevent misleading playback', () => {
  assert.ok(buildTimeline([{ ...seam, params: {} }], 10, [], 50).error)
  assert.ok(buildTimeline([seam], 1, [], 50).error)
  assert.ok(buildTimeline([seam, loop], 10, [{ points: [], length: Infinity }], 50).error)
  assert.ok(
    buildTimeline(
      [seam, loop],
      10,
      [
        {
          points: [
            [16, 0, 0],
            [10, 0, 0],
          ],
          length: 6,
        },
      ],
      0,
    ).error,
  )
})
