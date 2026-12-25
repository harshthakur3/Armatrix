import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { BoxGeometry, PlaneGeometry } from 'three'
import { STLLoader } from 'three/addons/loaders/STLLoader.js'
import { planTravel, travelPosition } from '../src/lib/travelPlan.js'
import { travelMm } from '../src/lib/seamOrder.js'
import {
  restoreMesh,
  serializeMesh,
  createInspector,
  createRouter,
  meshTree,
  travelMoves,
  verified,
} from '../src/lib/clearance.js'

const bytes = readFileSync(new URL('../src/lib/armvector.wasm', import.meta.url))
const module = new WebAssembly.Module(bytes)
const engine = new WebAssembly.Instance(module, { env: { clearSegment: () => false } }).exports
const file = readFileSync(new URL('../../test-parts/l-bracket-gusset.stl', import.meta.url))
const bracket = new STLLoader().parse(Uint8Array.from(file).buffer)
const plate = new PlaneGeometry(20, 20)

test('front access keeps the bracket detour over the gusset and out of the rear', () => {
  const from = [10, 0, 10]
  const to = [10, 160, 10]
  const unrestricted = createRouter(bracket, 1, 0, module)(from, to)
  assert.ok(unrestricted.points.some(([x]) => x < 0))
  for (const radius of [0, 2]) {
    const route = createRouter(bracket, 1, radius, module, '+x', 'z')
    const move = route(from, to)
    assert.ok(verified(move.points, createInspector(bracket, 1, radius, engine)))
    assert.ok(move.points.every(([x, , z]) => x >= 10 && z >= 10))
    assert.ok(move.points.some(([x, , z]) => x + z >= 140))
    assert.ok(move.length > unrestricted.length)
  }
})

test('flange travel between outer and inner welds climbs over the pipe rim', () => {
  const stl = readFileSync(new URL('../../test-parts/pipe-flange.stl', import.meta.url))
  const pipe = new STLLoader().parse(Uint8Array.from(stl).buffer)
  for (const radius of [0, 2]) {
    const route = createRouter(pipe, 1, radius, module)
    const inspect = createInspector(pipe, 1, radius, engine)
    for (const angle of [0, -8, -10, 24, 48]) {
      const point = (r) =>
        [100 + r * Math.cos((angle * Math.PI) / 48), 100 + r * Math.sin((angle * Math.PI) / 48), 12].map((value) =>
          Number(value.toFixed(3)),
        )
      const a = point(50)
      const b = point(-44)
      for (const [start, end] of [
        [a, b],
        [b, a],
      ]) {
        const move = route(start, end)
        assert.ok(verified(move.points, inspect), `angle ${angle}, radius ${radius}`)
        assert.deepEqual(move.points[0], start)
        assert.deepEqual(move.points.at(-1), end)
        assert.ok(move.points.some(([, , z]) => z > 172 + radius))
      }
    }
  }
})

test('real bracket: a rib blocks travel while an offset segment clears it', () => {
  const inspect = createInspector(bracket, 1, 0, engine)
  assert.equal(inspect([40, 60, 30], [40, 100, 30]), 'intersection')
  assert.equal(inspect([40, 75, 30], [40, 85, 30]), 'intersection')
  assert.equal(inspect([140, 60, 30], [140, 100, 30]), null)
  assert.equal(meshTree(bracket), meshTree(bracket))
})

test('finite segments, endpoint contact, near misses and coplanar overlap', () => {
  const inspect = createInspector(plate, 1, 1, engine)
  assert.equal(inspect([0, 0, 4], [0, 0, 2]), null)
  assert.equal(inspect([0, 0, 0], [0, 0, 5]), null)
  assert.equal(inspect([0, 0, 5], [0, 0, 0]), null)
  assert.equal(inspect([0, 0, 5], [0, 0, 0], 0), 'intersection')
  assert.equal(inspect([-15, 0, 0.8], [15, 0, 0.8]), 'clearance')
  assert.equal(inspect([-15, 0, 0], [15, 0, 0]), 'intersection')
  assert.equal(inspect([10.5, 0, -5], [10.5, 0, 5]), 'clearance')
  assert.equal(inspect([0, 0, 0.2], [0, 0, 5]), 'clearance')
})

test('a chord through a solid cannot use the two endpoint exemptions', () => {
  const inspect = createInspector(new BoxGeometry(2, 2, 2), 1, 0, engine)
  assert.equal(inspect([-1, 0, 0], [1, 0, 0]), 'intersection')
})

test('travel uses loop entry, scaled trimmed start and both ids', () => {
  const seams = [
    {
      id: 'A',
      points: [
        [0, 0, 1],
        [0, 0, -1],
        [1, 0, -1],
      ],
      closed: true,
    },
    {
      id: 'B',
      points: [
        [0, 0, -1],
        [0, 0, 2],
      ],
      trim: { start_mm: 15 },
    },
  ]
  const inspect = createRouter(plate, 10, 1, module)
  assert.deepEqual(travelMoves(seams, 10, inspect), [
    {
      fromId: 'A',
      toId: 'B',
      reason: null,
      points: [
        [0, 0, 10],
        [0, 0, 5],
      ],
      length: 5,
    },
  ])
  seams[1].trim.start_mm = 0
  assert.equal(travelMoves(seams, 10, inspect)[0].reason, 'intersection')
})

test('direct routes remain straight and simplified detours clear the real rib', () => {
  const route = createRouter(bracket, 1, 2, module)
  const inspect = createInspector(bracket, 1, 2, engine)
  assert.equal(route([150, 60, 10], [150, 60, 60]).length, 50)
  const a = [40, 75, 10]
  const b = [40, 85, 10]
  const move = route(a, b)
  assert.deepEqual(move.points[0], a)
  assert.deepEqual(move.points.at(-1), b)
  assert.ok(move.length > 10 && Number.isFinite(move.length))
  assert.ok(verified(move.points, inspect))
  assert.equal(verified([a, b], inspect), false)
})

test('a sealed shell cannot be crossed even when grid spacing exceeds wall thickness', () => {
  const route = createRouter(new BoxGeometry(20, 20, 20), 1, 1, module)
  const move = route([0, 0, 0], [30, 0, 0])
  assert.equal(move.length, Infinity)
  assert.deepEqual(move.points, [])
})

test('a longer straight gap wins when its verified route is shorter', () => {
  const mesh = restoreMesh(structuredClone(serializeMesh(bracket)))
  const route = createRouter(mesh, 1, 2, module)
  const a = {
    id: 'A',
    points: [
      [120, 75, 10],
      [40, 75, 10],
    ],
  }
  const b = {
    id: 'B',
    points: [
      [40, 85, 10],
      [70, 85, 10],
    ],
  }
  assert.ok(travelMm([a, b], 1) < travelMm([b, a], 1))
  const before = planTravel([a, b], 1, route, 'inspect')
  const after = planTravel([a, b], 1, route, 'order')
  assert.deepEqual(after.order, [
    { id: 'B', reversed: false },
    { id: 'A', reversed: false },
  ])
  assert.ok(after.total < before.total)
  assert.equal(after.comparison.beforeMm, before.total)
  assert.equal(after.comparison.afterMm, after.total)
  const move = after.moves[0]
  assert.equal(after.total, move.length)
  assert.equal(move.points, route(b.points[1], a.points[0]).points)
  let distance = 0
  for (const [index, point] of move.points.entries()) {
    if (index) distance += Math.hypot(...point.map((v, axis) => v - move.points[index - 1][axis]))
    const sample = travelPosition(move, distance)
    assert.ok(sample.every((v, axis) => Math.abs(v - point[axis]) < 1e-8))
  }
  assert.equal(distance, after.total)
})

test('unavailable directed edges are excluded in exact and approximate searches', () => {
  for (const count of [3, 17]) {
    const seams = Array.from({ length: count }, (_, i) => ({
      id: String(i),
      points: [
        [i, 0, 0],
        [i, 1, 0],
      ],
    })).reverse()
    const route = (from, to) =>
      to[0] === from[0] + 1
        ? { length: 1, points: [from, to] }
        : { length: Infinity, points: [], reason: 'intersection' }
    const result = planTravel(seams, 1, route, 'order')
    assert.equal(result.total, count - 1)
    assert.equal(result.order[0].id, '0')
    const failed = planTravel(seams, 1, () => route([0], [0]), 'directions')
    assert.equal(failed.failed, true)
    assert.equal(failed.order, null)
    assert.equal(failed.moves[0].fromId, seams[0].id)
    assert.equal(travelPosition(failed.moves[0], 0), null)
  }
})

test('only explicit direction optimization can flip the weld to find a route', () => {
  const seams = [
    {
      id: 'A',
      points: [
        [0, 0, 0],
        [1, 0, 0],
      ],
    },
    {
      id: 'B',
      points: [
        [5, 0, 0],
        [2, 0, 0],
      ],
    },
  ]
  const route = (a, b) =>
    a[0] === 1 && b[0] === 2 ? { length: 1, points: [a, b] } : { length: Infinity, points: [], reason: 'intersection' }
  assert.equal(planTravel(seams, 1, route, 'order').failed, true)
  const result = planTravel(seams, 1, route, 'directions')
  assert.equal(result.order[1].reversed, true)
  assert.equal(result.total, 1)
})
