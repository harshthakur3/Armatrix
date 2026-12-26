import { createRouter, restoreMesh } from './clearance.js'
import { planTravel } from './travelPlan.js'

// A worker belongs to one mounted mesh. Reset its transition cache only
// when units, clearance or the permitted approach region changes.
let geometry, module, router, previousConfig
self.onmessage = ({ data }) => {
  if (data.mesh) {
    geometry = restoreMesh(data.mesh)
    module = data.module
    return
  }
  const { scale, radius, seams, mode, side, upAxis, constraints } = data
  const config = JSON.stringify([scale, radius, side, upAxis])
  if (!router || previousConfig !== config) {
    router = createRouter(geometry, scale, radius, module, side, upAxis)
    previousConfig = config
  }
  self.postMessage(planTravel(seams, scale, router, mode, constraints))
}
