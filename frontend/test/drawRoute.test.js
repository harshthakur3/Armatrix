import test from 'node:test'
import assert from 'node:assert/strict'
import { Matrix4, PlaneGeometry, Vector3 } from 'three'
import { createOcclusionTest, drawTravel, markerLayout, projectRoute } from '../src/lib/drawRoute.js'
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

test('a plate hides only the stretch behind it, including when viewed from the reverse side', () => {
  const plate = new PlaneGeometry(2, 2)
  const hidden = createOcclusionTest(plate, 2)
  const eye = new Vector3(0, 0, 3)
  assert.equal(hidden(eye, new Vector3(0, 0, 1)), false)
  assert.equal(hidden(eye, new Vector3(0, 0, 0)), false)
  assert.equal(hidden(eye, new Vector3(0, 0, -1)), true)
  assert.equal(hidden(eye, new Vector3(2, 0, -1)), false)
  assert.equal(hidden(eye.negate(), new Vector3(0, 0, 1)), true)
  plate.dispose()
})

test('crowded starts run out of badge slots instead of stacking labels', () => {
  const layout = markerLayout(200, 200)
  const start = new Vector3(100, 100, 0)
  const badges = Array.from({ length: 30 }, () => layout.badge(start)).filter(Boolean)
  assert.ok(badges.length > 1 && badges.length < 30)
  for (const [i, badge] of badges.entries()) {
    for (const other of badges.slice(i + 1)) assert.ok(badge.distanceTo(other) >= 22)
  }
  assert.equal(markerLayout(20, 20).badge(new Vector3(10, 10, 0)), null)
})

test('travel stays bright if either weld is visible and fades only between hidden welds', () => {
  const alphas = []
  const ctx = {
    save() {},
    restore() {},
    setLineDash() {},
    beginPath() {},
    moveTo() {},
    lineTo() {},
    stroke() {
      if (this.strokeStyle === '#80ead6') alphas.push(this.globalAlpha)
    },
  }
  const weld = (z) => ({
    points: [
      [-1, 0, z],
      [1, 0, z],
    ],
  })
  const front = weld(0)
  const back = weld(0.5)
  const partiallyVisible = weld(0.8)
  const hidden = (point) => point.z > 0 && !(point.z === 0.8 && Math.abs(point.x - 100) < 15)
  drawTravel(ctx, project(front, front, back, back, front, back, partiallyVisible), hidden)
  assert.deepEqual(alphas, [1, 1, 0.2, 1, 1, 1])
})

test('a detour draws each waypoint instead of the obstructed chord', () => {
  const vertices = []
  const ctx = {
    save() {}, restore() {}, setLineDash() {}, beginPath() {}, stroke() {},
    moveTo(x, y) { vertices.push([x, y]) },
    lineTo(x, y) { vertices.push([x, y]) },
  }
  const weld = { points: [[-1, 0, 0], [1, 0, 0]] }
  const routes = project(weld, weld)
  const detour = [routes[0].end, new Vector3(100, 20, 0), routes[1].start]
  drawTravel(ctx, routes, () => false, [{ reason: 'intersection', detour }])
  assert.deepEqual(vertices, [[200, 50], [100, 20], [0, 50]])
})
