const LIMIT = 50

// Plans are immutable. Unchanged seams and their points are shared across steps.
export function remember(state) {
  return {
    past: [...state.past.slice(1 - LIMIT), state.plan],
    future: [],
  }
}

export function restore(state, direction) {
  const { past, future, plan } = state
  if (direction === 'undo') {
    if (!past.length) return state
    return { plan: past.at(-1), past: past.slice(0, -1), future: [...future, plan] }
  }
  if (!future.length) return state
  return { plan: future.at(-1), past: [...past, plan], future: future.slice(0, -1) }
}
