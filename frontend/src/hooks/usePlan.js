import { remember, restore } from '../lib/planHistory.js'
import { canMove, pinConflict, reconcilePlan } from '../lib/constraints.js'
import { useCallback, useEffect, useRef, useState } from 'react'
import { geometryChanged, reverseSeam } from '../lib/seamOrder.js'
import { useTravel } from './useTravel.js'
import { savePlan, validatePlan } from '../lib/parts.js'

const DEFAULT_PLAN = { units: 'mm', upAxis: 'z', seams: [] }
const SAVE_DELAY_MS = 600

function schedule(state, plan, settings, mode = plan.autoOrder ? 'order' : 'inspect') {
  const { constraints } = plan
  return {
    ...state, plan, settings, result: null,
    request: { seams: plan.seams, units: plan.units, upAxis: plan.upAxis, settings, mode, constraints },
  }
}

/**
 * The editable weld plan for one part. Each change is saved through the API shortly after,
 * which validates it and returns warnings (unusual or missing values) for the UI.
 * Mount with key={part.id} so switching parts starts from that part's saved plan.
 */
export function usePlan(part, geometry, module) {
  const [{ plan, settings, request, result, past, future }, setPlanner] = useState(() => {
    const initial = { ...DEFAULT_PLAN, autoOrder: !part.plan?.seams?.length, ...part.plan }
    // Retire the old switch without changing previously saved weld paths.
    delete initial.autoDirection
    initial.constraints ??= { locked: [], first: null, last: null }
    const history = { past: [], future: [], recordOptimization: false }
    const settings = { radius: '0', margin: '0', side: '' }
    return schedule(history, reconcilePlan(initial), settings, 'inspect')
  })
  const [saveState, setSaveState] = useState('saved') // 'saved' | 'saving' | 'error' | 'conflict'
  const [pinError, setPinError] = useState(null)
  const [saveError, setSaveError] = useState(null)
  const [warnings, setWarnings] = useState([]) // [{ seam, message }]
  const ordering = Boolean(geometry && request && request.mode !== 'inspect')
  const savedPlan = useRef(plan)
  // The version (updated_at) this window last saw; each save must match it or the API says 409.
  const version = useRef(part.updated_at)
  const revision = useRef(0)
  const saving = useRef(false)
  const saveQueue = useRef(Promise.resolve())
  const mounted = useRef(false)

  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])

  useEffect(() => {
    if (ordering) return
    const editedRevision = revision.current
    // Only a confirmed snapshot can skip a write when Undo restores it.
    if (plan === savedPlan.current && !saving.current) {
      setSaveState('saved')
      setSaveError(null)
      validatePlan(plan).then((result) => {
        if (mounted.current && revision.current === editedRevision) setWarnings(result.warnings)
      }, () => {})
      return
    }
    // Debounced save: rapid edits (typing, several clicks) become a single request.
    const timer = setTimeout(() => {
      // Wait for the previous save so this request uses its returned version.
      saveQueue.current = saveQueue.current.then(async () => {
        if (!mounted.current || revision.current !== editedRevision) return
        try {
          saving.current = true
          const result = await savePlan(part.id, plan, version.current)
          savedPlan.current = plan
          version.current = result.updated_at
          // An older response must not mark newer unsaved edits as "Saved".
          if (!mounted.current || revision.current !== editedRevision) return
          setWarnings(result.warnings)
          setSaveError(null)
          setSaveState('saved')
        } catch (err) {
          if (!mounted.current) return
          // A 409 invalidates the saved snapshot even if Undo ran during the request.
          if (err.status === 409) {
            savedPlan.current = null
            setSaveError(err.message)
            setSaveState('conflict')
            return
          }
          if (revision.current !== editedRevision || savedPlan.current === null) return
          setSaveError(err.message)
          setSaveState('error')
        } finally {
          saving.current = false
        }
      })
    }, SAVE_DELAY_MS)
    return () => clearTimeout(timer)
  }, [part.id, plan, ordering])

  // Every edit goes through here, so the "saving" status is set by the action itself.
  const commit = useCallback((update) => {
    revision.current += 1
    setPlanner(update)
    setSaveState(current => current === 'conflict' ? current : 'saving')
  }, [])

  const edit = useCallback(
    (change) => commit((state) => {
      const changes = change(state.plan)
      if (!Object.keys(changes).length) return state
      let next = { ...state.plan, ...changes }
      const edited = { ...state, ...remember(state) }
      if (next.constraints !== state.plan.constraints || next.seams.length !== state.plan.seams.length) {
        next = reconcilePlan(next)
      }
      if (geometryChanged(state.plan, next) || (next.upAxis !== state.plan.upAxis && state.settings.side)) {
        return schedule({ ...edited, recordOptimization: false }, next, state.settings)
      }
      // Parameter edits leave a running direction search intact, including its own undo step.
      return { ...edited, plan: next }
    }),
    [commit],
  )

  useTravel(geometry, module, request, (completed, answer) => {
    if (request !== completed) return
    const apply = (state) => {
      if (state.request !== completed) return state
      let plan = state.plan
      if (answer.order) {
        const byId = new Map(plan.seams.map((seam) => [seam.id, seam]))
        const seams = answer.order.map(({ id, reversed }) => reversed ? reverseSeam(byId.get(id)) : byId.get(id))
        plan = { ...plan, seams }
      }
      const result = { ...answer, mode: completed.mode }
      // An automatic reorder belongs to the edit that started it.
      const history = answer.order && state.recordOptimization ? remember(state) : {}
      return { ...state, ...history, plan, request: null, result, recordOptimization: false }
    }
    if (answer.order) commit(apply)
    else setPlanner(apply)
  })

  const navigateHistory = useCallback((direction) => {
    setPinError(null)
    commit(state => {
      const restored = restore(state, direction)
      // Recheck travel without reordering the restored sequence.
      return schedule({ ...state, ...restored, recordOptimization: false }, restored.plan, state.settings, 'inspect')
    })
  }, [commit])

  const optimizeDirections = useCallback(() => {
    setPlanner((state) => schedule({ ...state, recordOptimization: true }, state.plan, state.settings, 'directions'))
  }, [])
  const setSettings = useCallback((settings) => {
    setPlanner((state) => {
      const recordOptimization = !state.request || state.recordOptimization
      return schedule({ ...state, recordOptimization }, state.plan, settings)
    })
  }, [])

  const setAutoOrder = useCallback((autoOrder) => {
    if (autoOrder !== plan.autoOrder) edit(() => ({ autoOrder }))
  }, [edit, plan.autoOrder])
  const setUnits = useCallback((units) => edit(() => ({ units })), [edit])
  const setUpAxis = useCallback((upAxis) => edit(() => ({ upAxis })), [edit])
  const setConstraint = useCallback((id, action) => {
    const error = action === 'locked' ? null : pinConflict(plan.constraints, id, action)
    setPinError(error)
    if (error) return
    edit((current) => {
      const constraints = { ...current.constraints }
      if (action === 'locked') {
        const { locked } = constraints
        constraints.locked = locked.includes(id) ? locked.filter(key => key !== id) : [...locked, id]
      } else if (action) {
        constraints[action] = id
      } else {
        if (constraints.first === id) constraints.first = null
        if (constraints.last === id) constraints.last = null
      }
      return { constraints }
    })
  }, [edit, plan.constraints])
  const addSeams = useCallback((added) => edit(({ seams }) => ({ seams: [...seams, ...added] })), [edit])
  const removeSeam = useCallback(
    (id) => {
      setPinError(null)
      edit(({ seams }) => ({ seams: seams.filter((seam) => seam.id !== id) }))
    },
    [edit],
  )
  // Merges `changes` (e.g. { params } or { trim }) into one seam.
  const updateSeam = useCallback(
    (id, changes) => edit(({ seams }) => ({ seams: seams.map((s) => (s.id === id ? { ...s, ...changes } : s)) })),
    [edit],
  )
  // Copies one seam's welding parameters onto every seam.
  const applyParamsToAll = useCallback(
    (params) => edit(({ seams }) => ({ seams: seams.map((s) => ({ ...s, params: { ...params } })) })),
    [edit],
  )
  // Weld order is the list order; move a seam one place earlier (-1) or later (+1).
  const moveSeam = useCallback(
    (id, step) =>
      edit(({ seams, constraints }) => {
        const from = seams.findIndex((seam) => seam.id === id)
        const to = from + step
        if (!canMove(seams, constraints, from, step)) return {}
        const next = [...seams]
        ;[next[from], next[to]] = [next[to], next[from]]
        return { seams: next }
      }),
    [edit],
  )
  const { first, last } = plan.constraints
  const constraintError = first && first === last
    ? `Unpin ${first} before continuing. A seam cannot be both first and last.`
    : pinError

  return {
    plan,
    result,
    settings,
    setSettings,
    saveState,
    saveError,
    warnings,
    constraintError,
    setConstraint,
    setAutoOrder,
    canUndo: past.length > 0,
    canRedo: future.length > 0,
    navigateHistory,
    optimizeDirections,
    optimizingDirections: request?.mode === 'directions',
    setUnits,
    setUpAxis,
    addSeams,
    removeSeam,
    updateSeam,
    applyParamsToAll,
    moveSeam,
  }
}
