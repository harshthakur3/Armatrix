import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { BoxGeometry, PlaneGeometry } from 'three'
import { STLLoader } from 'three/addons/loaders/STLLoader.js'
import { createInspector, meshTree, travelMoves } from '../src/lib/clearance.js'

const bytes = readFileSync(new URL('../src/lib/armvector.wasm', import.meta.url))
const engine = new WebAssembly.Instance(new WebAssembly.Module(bytes)).exports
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
  const inspect = createInspector(plate, 10, 1, engine)
  assert.deepEqual(travelMoves(seams, 10, inspect), [{ fromId: 'A', toId: 'B', reason: null }])
  seams[1].trim.start_mm = 0
  assert.equal(travelMoves(seams, 10, inspect)[0].reason, 'intersection')
})
