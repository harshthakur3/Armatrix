import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { STLLoader } from 'three/addons/loaders/STLLoader.js'
import { buildEdgeGraph, createEdgePicker, seamLength } from '../src/lib/seams.js'

function pickerFor(file) {
  const bytes = readFileSync(new URL(`../../test-parts/${file}`, import.meta.url))
  const geometry = new STLLoader().parse(Uint8Array.from(bytes).buffer)
  return createEdgePicker(buildEdgeGraph(geometry), 0.16)
}

const left = [10, 40, 10]
const right = [10, 120, 10]

test('moving along one edge switches the preview at the gusset', () => {
  const pick = pickerFor('l-bracket-gusset.stl')
  const first = pick([], left, 1)
  assert.equal(seamLength(first), 75)
  assert.deepEqual(first.points.map((p) => p[1]).sort((a, b) => a - b), [0, 75])
  // Off-edge hits within the pick radius project back onto the same section.
  assert.equal(pick([], [10.5, 55, 10], 1), first)
  const second = pick([], right, 1)
  assert.equal(seamLength(second), 75)
  assert.deepEqual(second.points.map((p) => p[1]).sort((a, b) => a - b), [85, 160])
  assert.equal(pick([], left, 1), first)
  assert.equal(pick([], [-100, -100, -100], 1), null)
})

for (const [side, hit, other] of [['left', left, right], ['right', right, left]]) {
  test(`saving the ${side} side leaves the opposite side independently pickable`, () => {
    const pick = pickerFor('l-bracket-gusset.stl')
    const first = pick([], hit, 1)
    const saved = { ...first, id: 'S01' }
    assert.equal(pick([saved], hit, 1), saved)
    const next = pick([saved], other, 1)
    assert.equal(next.id, undefined)
    assert.notDeepEqual(next.points, saved.points)
    const second = { ...next, id: 'S02' }
    assert.equal(pick([saved, second], other, 1), second)
    assert.equal(pick([saved, second], hit, 1), saved)
    assert.equal(pick([second], hit, 1), first)
  })
}

test('a pipe rim remains a single closed seam including its closing segment', () => {
  const pick = pickerFor('pipe-flange.stl')
  const rim = pick([], [150, 100, 172], 1)
  assert.equal(rim.closed, true)
  const saved = { ...rim, id: 'S01' }
  const closingHit = rim.points[0].map((v, i) => (v + rim.points.at(-1)[i]) / 2)
  assert.equal(pick([saved], closingHit, 1), saved)
})
