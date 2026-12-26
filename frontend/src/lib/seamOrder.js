import { placePins, reconcilePlan } from './constraints.js'
import { weldPath } from './seams.js'

export const UNITS = { mm: 1, cm: 10, m: 1000, in: 25.4 }
export const EXACT_LIMIT = 16
// Try every starting seam through 32 seams, then sample fewer starts.
const GREEDY_BUDGET = 32 ** 3
const EPSILON_MM = 1e-9

// The exporter rounds path_mm to three decimals after applying trims.
function pointMm(point, scale) {
  return point.map((value) => Number((value * scale).toFixed(3)))
}

// Endpoints in the same STL frame and millimetres as the exported job.
// An invalid trim can temporarily consume the whole path while editing.
export function weldEnds(seam, scale) {
  const { points, closed } = weldPath(seam, scale)
  if (points.length < 2) return null
  const start = pointMm(points[0], scale)
  const end = closed ? start : pointMm(points.at(-1), scale)
  return start.every(Number.isFinite) && end.every(Number.isFinite) ? { start, end } : null
}

function gap({ end }, { start }) {
  return Math.hypot(end[0] - start[0], end[1] - start[1], end[2] - start[2])
}

function distance(route, cost) {
  let total = 0
  for (let i = 1; i < route.length; i++) total += cost(route[i - 1], route[i])
  return total
}

export function travelMm(seams, scale, cost = gap) {
  const route = seams.map((seam) => weldEnds(seam, scale))
  return route.includes(null) ? null : distance(route, cost)
}

// Reverse the path without moving either physical trim or changing process settings.
export function reverseSeam(seam) {
  if (seam.closed) {
    // A loop has a designated entry point, independent of winding direction.
    return { ...seam, points: [seam.points[0], ...seam.points.slice(1).reverse()] }
  }
  const reversed = { ...seam, points: [...seam.points].reverse() }
  if (seam.trim) {
    const { start_mm = 0, end_mm = 0 } = seam.trim
    reversed.trim = { start_mm: end_mm, end_mm: start_mm }
  }
  return reversed
}

// Minimize travel first, then changes to the user's weld directions on ties.
function better(cost, flips, bestCost, bestFlips) {
  if (Math.abs(cost - bestCost) <= EPSILON_MM) return flips < bestFlips
  return cost < bestCost
}

// Held-Karp for an open route. Each bit represents one physical seam, while
// the final state records both the seam and its direction. Taking either
// direction consumes the same bit, so a weld can never be scheduled twice.
function shortestPath(choices, transition, constraints) {
  const states = choices.flat()
  const n = states.length
  const bits = states.map((state) => 1 << state.index)
  // An open route cannot enter the pinned start or leave the pinned end.
  const costs = states.map(from => states.map(to => {
    if (from.index === to.index ||
        (constraints.first && to.index === 0) ||
        (constraints.last && from.index === choices.length - 1)) return Infinity
    return transition(from, to)
  }))
  const full = (1 << choices.length) - 1
  const best = new Float64Array((full + 1) * n).fill(Infinity)
  const parent = new Int8Array(best.length)
  const flips = new Uint8Array(best.length)
  const reversed = states.map((state) => state.reversed ? 1 : 0)
  for (let i = 0; i < n; i++) {
    const index = bits[i] * n + i
    best[index] = 0
    flips[index] = reversed[i]
  }

  for (let mask = 1; mask < full; mask++) {
    for (let last = 0; last < n; last++) {
      if (!(mask & bits[last])) continue
      const current = mask * n + last
      const cost = best[current]
      if (!Number.isFinite(cost)) continue
      for (let next = 0; next < n; next++) {
        if (mask & bits[next]) continue
        const index = (mask | bits[next]) * n + next
        const candidate = cost + costs[last][next]
        const count = flips[current] + reversed[next]
        if (better(candidate, count, best[index], flips[index])) {
          flips[index] = count
          best[index] = candidate
          parent[index] = last
        }
      }
    }
  }

  const offset = full * n
  let last = 0
  for (let i = 1; i < n; i++) {
    if (better(best[offset + i], flips[offset + i], best[offset + last], flips[offset + last])) last = i
  }
  if (!Number.isFinite(best[offset + last])) return null
  const route = []
  for (let mask = full; mask; ) {
    route.push(states[last])
    const previous = parent[mask * n + last]
    mask ^= bits[last]
    last = previous
  }
  return route.reverse()
}

// For a fixed sequence, find its best directions in linear time. A locally
// attractive entry point can put the exit far from the following weld.
function orient(sequence, transition) {
  let paths = sequence[0].map((state) => ({
    state, cost: 0, flips: state.reversed ? 1 : 0, previous: null,
  }))
  for (let i = 1; i < sequence.length; i++) {
    const [forward, reverse] = paths
    paths = sequence[i].map((state) => {
      const a = forward.cost + transition(forward.state, state)
      const b = reverse ? reverse.cost + transition(reverse.state, state) : Infinity
      const useReverse = reverse && better(b, reverse.flips, a, forward.flips)
      const previous = useReverse ? reverse : forward
      return { state, cost: useReverse ? b : a, flips: previous.flips + (state.reversed ? 1 : 0), previous }
    })
  }
  const [a, b] = paths
  return b && better(b.cost, b.flips, a.cost, a.flips) ? b : a
}

// For larger jobs, try the current sequence and nearest-neighbour sequences
// from several starts. Re-optimize directions along each candidate.
function greedyPath(choices, transition, constraints) {
  let best = orient(choices, transition)
  const n = choices.length
  const starts = constraints.last ? n - 1 : n
  const trials = constraints.first ? 1 : Math.min(starts, Math.max(2, Math.floor(GREEDY_BUDGET / n ** 2)))
  for (let i = 0; i < trials && best.cost > 0; i++) {
    const start = trials === 1 ? 0 : Math.round(i * (starts - 1) / (trials - 1))
    for (const first of choices[start]) {
      const remaining = new Set(choices)
      remaining.delete(choices[start])
      const sequence = [choices[start]]
      let last = first
      while (remaining.size) {
        let nearest = null
        let cost = Infinity
        for (const options of remaining) {
          if (constraints.last && options === choices[n - 1] && remaining.size > 1) continue
          for (const option of options) {
            const d = transition(last, option)
            if (!nearest || d < cost) {
              nearest = option
              cost = d
            }
          }
        }
        if (!Number.isFinite(cost)) break
        last = nearest
        sequence.push(choices[last.index])
        remaining.delete(choices[last.index])
      }
      if (remaining.size) continue
      const candidate = orient(sequence, transition)
      if (better(candidate.cost, candidate.flips, best.cost, best.flips)) best = candidate
    }
  }
  if (!Number.isFinite(best.cost)) return null
  const route = []
  for (let path = best; path; path = path.previous) route.push(path.state)
  return route.reverse()
}

export function optimizeOrder(seams, scale, allowReversal = false, transition = gap, constraints = {}) {
  if (constraints.first && constraints.first === constraints.last) return seams
  seams = placePins(seams, constraints)
  const locked = new Set(constraints.locked)
  if (seams.length < 2) return seams
  const choices = []
  for (const [index, seam] of seams.entries()) {
    const ends = weldEnds(seam, scale)
    if (!ends) return seams
    const options = [{ index, ...ends }]
    // A loop returns to its fixed entry point. Reversing it cannot save travel.
    if (allowReversal && !seam.closed && !locked.has(seam.id)) {
      options.push({ index, start: ends.end, end: ends.start, reversed: true })
    }
    choices.push(options)
  }
  const initial = distance(choices.map(([forward]) => forward), transition)
  // An unavailable edge can be replaced. Overflow in the legacy Euclidean
  // metric is invalid input and must never cause an edit.
  if ((transition === gap && !Number.isFinite(initial)) || Number.isNaN(initial) || initial === 0) return seams
  const route = choices.length <= EXACT_LIMIT
    ? shortestPath(choices, transition, constraints)
    : greedyPath(choices, transition, constraints)
  if (!route || distance(route, transition) >= initial - EPSILON_MM) return seams
  return route.map(({ index, reversed }) => reversed ? reverseSeam(seams[index]) : seams[index])
}

// Compare the same trimmed geometry immediately before and after a single search.
export function compareTravel(before, after, scale, transition = gap) {
  if (before.length < 2) return null
  const beforeMm = travelMm(before, scale, transition)
  const afterMm = before === after ? beforeMm : travelMm(after, scale, transition)
  if (!Number.isFinite(beforeMm) || !Number.isFinite(afterMm)) return null

  const originals = new Map(before.map((seam) => [seam.id, seam]))
  let reversals = 0
  for (const seam of after) {
    const original = originals.get(seam.id)
    if (!original || seam.closed || original.points === seam.points) continue
    const reversed = seam.points.every((point, i) => {
      const opposite = original.points.at(-1 - i)
      return point.every((value, axis) => value === opposite[axis])
    })
    if (reversed) reversals++
  }
  const savedPercent = beforeMm === 0 ? 0 : ((beforeMm - afterMm) / beforeMm) * 100
  return { beforeMm, afterMm, savedPercent, reversals }
}

export function travelSeconds(distanceMm, speedMmS) {
  if (!Number.isFinite(speedMmS) || speedMmS <= 0) return null
  const seconds = distanceMm / speedMmS
  return Number.isFinite(seconds) ? seconds : null
}

// Process parameter edits leave the transition graph unchanged.
export function geometryChanged(plan, next) {
  return next.constraints !== plan.constraints ||
    next.autoOrder !== plan.autoOrder ||
    next.units !== plan.units ||
    next.seams.length !== plan.seams.length ||
    next.seams.some((seam, i) => {
      const old = plan.seams[i]
      return seam.points !== old.points || seam.trim !== old.trim || seam.closed !== old.closed
    })
}

export function editPlanState({ plan, comparison }, changes) {
  let next = { ...plan, ...changes }
  if (changes.constraints || next.seams.length !== plan.seams.length) {
    next = reconcilePlan(next)
  }
  if (!next.autoOrder) return { plan: next, comparison: null }
  if (!geometryChanged(plan, next)) return { plan: next, comparison }

  const scale = UNITS[next.units]
  const seams = optimizeOrder(next.seams, scale, false, gap, next.constraints)
  return { plan: { ...next, seams }, comparison: compareTravel(next.seams, seams, scale) }
}

export function applyPlanEdit(plan, changes) {
  return editPlanState({ plan }, changes).plan
}
