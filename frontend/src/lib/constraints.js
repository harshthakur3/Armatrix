export function pinFor({ first, last }, id) {
  return first === id ? 'first' : last === id ? 'last' : ''
}

export function canMove(seams, constraints, index, step) {
  const current = seams[index]
  const neighbor = seams[index + step]
  return Boolean(current && neighbor && !pinFor(constraints, current.id) && !pinFor(constraints, neighbor.id))
}

export function pinConflict(constraints, id, position) {
  if (!position) return null
  const occupant = constraints[position]
  if (occupant && occupant !== id) {
    return `Unpin ${occupant} before pinning ${id} ${position}.`
  }
  const previous = pinFor(constraints, id)
  if (previous && previous !== position) {
    return `Unpin ${id} from ${previous} before pinning it ${position}.`
  }
  return null
}

// Respect pins even in manual mode, during edits, and when no route is available.
// Keep the relative order of all other seams and avoid copying an unchanged list.
export function placePins(seams, { first, last }) {
  if (first && first === last) return seams
  if ((!first || seams[0]?.id === first) && (!last || seams.at(-1)?.id === last)) return seams
  const start = seams.find(seam => seam.id === first)
  const end = seams.find(seam => seam.id === last)
  const ordered = seams.filter(seam => seam !== start && seam !== end)
  if (start) ordered.unshift(start)
  if (end && end !== start) ordered.push(end)
  return ordered
}

export function reconcilePlan(plan) {
  if (!plan.constraints) return plan
  const { first, last, locked } = plan.constraints
  const ids = new Set(plan.seams.map(seam => seam.id))
  const constraints = {
    first: ids.has(first) ? first : null,
    last: ids.has(last) ? last : null,
    locked: Array.isArray(locked) ? locked.filter(id => ids.has(id)) : [],
  }
  return { ...plan, constraints, seams: placePins(plan.seams, constraints) }
}
