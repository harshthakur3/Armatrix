import { useEffect, useEffectEvent, useRef } from 'react'
import { serializeMesh } from '../lib/clearance.js'
import { UNITS } from '../lib/seamOrder.js'

// Keep the worker and cache between completed requests. A newer geometry
// edit cancels an unfinished search, never an unrelated parameter edit.
export function useTravel(geometry, module, request, onResult) {
  const worker = useRef(null)
  const finish = useEffectEvent(onResult)

  useEffect(
    () => () => {
      worker.current?.terminate()
      worker.current = null
    },
    [geometry, module],
  )

  useEffect(() => {
    if (!geometry || !request) return
    const { seams, units, settings, mode, upAxis, constraints } = request
    const radius = Number(settings.radius) + Number(settings.margin)
    const valid = [settings.radius, settings.margin].every((value) => value !== '' && Number(value) >= 0)
    let running = false
    function stop() {
      worker.current?.terminate()
      worker.current = null
      running = false
    }
    function fail() {
      stop()
      finish(request, { error: true, moves: [], total: null })
    }
    const timer = setTimeout(() => {
      if (!module || !valid || !Number.isFinite(radius)) return fail()
      if (seams.length < 2) return finish(request, { moves: [], total: 0 })
      try {
        running = true
        if (!worker.current) {
          worker.current = new Worker(new URL('../lib/travel.worker.js', import.meta.url), { type: 'module' })
          worker.current.postMessage({ mesh: serializeMesh(geometry), module })
        }
        worker.current.onerror = fail
        worker.current.onmessage = ({ data }) => {
          running = false
          finish(request, data)
        }
        worker.current.postMessage({ scale: UNITS[units], radius, seams, mode, side: settings.side, upAxis, constraints })
      } catch {
        fail()
      }
    }, 80)
    return () => {
      clearTimeout(timer)
      if (running) stop()
    }
  }, [geometry, module, request])
}
