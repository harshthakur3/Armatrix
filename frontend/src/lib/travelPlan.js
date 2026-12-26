import { travelMoves } from './clearance.js'
import { compareTravel, optimizeOrder } from './seamOrder.js'

// Send back only ordering decisions. Parameters may have been edited while
// the worker was searching, and must survive when the answer is applied.
export function planTravel(seams, scale, route, mode, constraints = {}) {
  const cost = (from, to) => route(from.end, to.start).length
  const ordered = mode === 'inspect' ? seams : optimizeOrder(seams, scale, mode === 'directions', cost, constraints)
  const originals = new Map(seams.map((seam) => [seam.id, seam]))
  const order =
    ordered === seams
      ? null
      : ordered.map((seam) => ({
          id: seam.id,
          reversed: originals.get(seam.id) !== seam,
        }))
  const comparison = mode === 'inspect' ? null : compareTravel(seams, ordered, scale, cost)
  const moves = travelMoves(ordered, scale, route)
  const total = moves.reduce((sum, move) => sum + move.length, 0)
  return { order, moves, comparison, total, failed: !Number.isFinite(total) && mode !== 'inspect' }
}

// Playback consumes the same millimetre polyline as the overlay and total.
// Never interpolate across a blocked chord or mix travel with the weld path.
export function travelPosition(move, distanceMm) {
  if (!move.points.length || !Number.isFinite(distanceMm)) return null
  let remaining = Math.max(0, distanceMm)
  for (let i = 1; i < move.points.length; i++) {
    const start = move.points[i - 1]
    const delta = move.points[i].map((value, axis) => value - start[axis])
    const length = Math.hypot(...delta)
    if (remaining <= length && length) return start.map((value, axis) => value + (delta[axis] * remaining) / length)
    remaining -= length
  }
  return move.points.at(-1)
}
