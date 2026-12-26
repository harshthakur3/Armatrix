import { weldPath } from './seams.js'

// Use export precision so welds meet the verified travel endpoints exactly.
export function buildTimeline(seams, scale, moves, travelSpeed) {
  const steps = []
  let duration = 0
  let welding = 0

  function add(kind, id, points, speed) {
    const distances = [0]
    for (let i = 1; i < points.length; i++) {
      const [x, y, z] = points[i - 1]
      const [u, v, w] = points[i]
      distances.push(distances.at(-1) + Math.hypot(x - u, y - v, z - w))
    }
    const length = distances.at(-1)
    const seconds = length / speed
    if (!Number.isFinite(seconds) || seconds <= 0) return false
    steps.push({ kind, id, points, distances, speed, length, start: duration, end: duration + seconds })
    duration += seconds
    if (kind === 'weld') welding += seconds
    return true
  }

  for (const [i, seam] of seams.entries()) {
    const speed = seam.params?.travel_speed_mm_s
    if (!Number.isFinite(speed) || speed <= 0) return { error: 'Set a positive weld speed for ' + seam.id + '.' }
    const path = weldPath(seam, scale)
    const points = path.points.map((point) => point.map((v) => Number((v * scale).toFixed(3))))
    if (path.closed && points.length) points.push(points[0])
    if (!add('weld', seam.id, points, speed)) return { error: 'Check the path and trims for ' + seam.id + '.' }
    const weld = steps.at(-1)
    weld.workAngle = seam.params.work_angle_deg ?? 45
    weld.travelAngle = seam.params.travel_angle_deg ?? 0
    if (i === seams.length - 1) continue
    const move = moves?.[i]
    const pair = seam.id + ' → ' + seams[i + 1].id
    if (!move || !Number.isFinite(move.length) || move.points.length < 2)
      return { error: 'Travel unavailable for ' + pair + '. Check trims and clearance.' }
    if (move.length === 0) continue
    if (!add('travel', pair, move.points, travelSpeed)) return { error: 'Enter a positive non-welding speed.' }
  }
  return { steps, duration, welding }
}

// Binary search keeps scrubbing responsive even on dense circular seams.
function firstAfter(count, test) {
  let lo = 0,
    hi = count - 1
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2)
    if (test(mid)) hi = mid
    else lo = mid + 1
  }
  return lo
}

export function sampleTimeline(timeline, time) {
  const { steps, duration } = timeline
  const step = steps[firstAfter(steps.length, (i) => steps[i].end > time)]
  const { points, distances, speed, start } = step
  if (time >= duration) return { step, point: points.at(-1), done: true }
  const distance = Math.max(0, time - start) * speed
  const i = firstAfter(points.length, (j) => distances[j] > distance)
  const span = distances[i] - distances[i - 1]
  const t = span ? Math.min(1, (distance - distances[i - 1]) / span) : 1
  const point = points[i - 1].map((v, axis) => v + (points[i][axis] - v) * t)
  return { step, point, done: false, segment: i, distance }
}
