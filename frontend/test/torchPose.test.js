import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { STLLoader } from 'three/addons/loaders/STLLoader.js'
import { torchDirection } from '../src/lib/torchPose.js'
import { buildTimeline, sampleTimeline } from '../src/lib/simulation.js'

function load(name) {
  const bytes = readFileSync(new URL('../../test-parts/' + name + '.stl', import.meta.url))
  return new STLLoader().parse(Uint8Array.from(bytes).buffer)
}

const bracket = load('l-bracket-gusset')
const pipe = load('pipe-flange')

function pose(mesh, point, delta, work = 45, lean = 0) {
  const seam = {
    id: 'A',
    points: [point, point.map((v, i) => v + delta[i])],
    params: { travel_speed_mm_s: 5, work_angle_deg: work, travel_angle_deg: lean },
  }
  const frame = sampleTimeline(buildTimeline([seam], 1, [], 50), 0)
  return torchDirection(mesh, frame, 1, 3, 'z')
}

test('nozzle bisects the open bracket corner, honours work angle and reverses lean', () => {
  const point = [10, 40, 10]
  const axis = pose(bracket, point, [0, 5, 0])
  assert.ok(Math.abs(axis.x - Math.SQRT1_2) < 1e-6 && Math.abs(axis.z - Math.SQRT1_2) < 1e-6)
  const forward = pose(bracket, point, [0, 5, 0], 60, 10)
  const reverse = pose(bracket, point, [0, -5, 0], 60, 10)
  assert.ok(forward.z > forward.x && forward.y < 0 && reverse.y > 0)
})

test('opposite rib faces and the third plate constrain nozzle tilt', () => {
  assert.ok(pose(bracket, [40, 75, 10], [5, 0, 0]).y < 0)
  assert.ok(pose(bracket, [40, 85, 10], [5, 0, 0]).y > 0)
  const corner = pose(bracket, [10, 75, 10], [0, -5, 0])
  assert.ok(corner.x > 0 && corner.y < 0 && corner.z > 0)
})

test('pipe nozzle tilts away from the wall on both loops', () => {
  assert.ok(pose(pipe, [150, 100, 12], [0, 1, 0]).x > 0)
  assert.ok(pose(pipe, [144, 100, 12], [0, 1, 0]).x < 0)
})
