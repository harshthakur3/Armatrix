import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { BoxGeometry, PlaneGeometry } from 'three'
import { STLLoader } from 'three/addons/loaders/STLLoader.js'
import { createInspector, createRouter, meshTree, travelMoves, verified } from '../src/lib/clearance.js'

const bytes = readFileSync(new URL('../src/lib/armvector.wasm', import.meta.url))
const module = new WebAssembly.Module(bytes)
const engine = new WebAssembly.Instance(module, { env: { clearSegment: () => false } }).exports
const file = readFileSync(new URL('../../test-parts/l-bracket-gusset.stl', import.meta.url))
const bracket = new STLLoader().parse(Uint8Array.from(file).buffer)
const plate = new PlaneGeometry(20, 20)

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
    { id: 'A', points: [[0, 0, 1], [0, 0, -1], [1, 0, -1]], closed: true },
    { id: 'B', points: [[0, 0, -1], [0, 0, 2]], trim: { start_mm: 15 } },
  ]
  const inspect = createRouter(plate, 10, 1, module)
  assert.deepEqual(travelMoves(seams, 10, inspect), [{ fromId: 'A', toId: 'B', reason: null, points: [[0, 0, 10], [0, 0, 5]], length: 5 }])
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
