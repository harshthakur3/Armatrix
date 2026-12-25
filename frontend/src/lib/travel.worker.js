import { createRouter, restoreMesh } from './clearance.js'
import { planTravel } from './travelPlan.js'

// A worker belongs to one mounted mesh. Reset its transition cache only
// when the unit scale or the effective clearance changes.
let geometry, module, router, previousScale, previousRadius
self.onmessage = ({ data }) => {
  if (data.mesh) {
    geometry = restoreMesh(data.mesh)
    module = data.module
    return
  }
  const { scale, radius, seams, mode } = data
  if (!router || previousScale !== scale || previousRadius !== radius) {
    router = createRouter(geometry, scale, radius, module)
    previousScale = scale
    previousRadius = radius
  }
  self.postMessage(planTravel(seams, scale, router, mode))
}
