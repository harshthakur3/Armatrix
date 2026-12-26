import { Box3, Line3, MathUtils, Vector3 } from 'three'
import { meshTree } from './clearance.js'

// Find the faces meeting the weld, ignoring duplicate tessellation and
// opposing faces at the shared base of two solids.
function jointDirection(tree, tip, tangent, up, tolerance, workAngle) {
  const normals = []
  tree.shapecast({
    intersectsBounds: (box) => box.distanceToPoint(tip) <= tolerance,
    intersectsTriangle: (triangle) => {
      if (triangle.distanceToPoint(tip) > tolerance) return false
      const normal = triangle.getNormal(new Vector3())
      if (Math.abs(normal.dot(tangent)) > 0.2) return false
      if (!normals.some((n) => n.dot(normal) > 0.99999)) normals.push(normal)
      return false
    },
  })
  normals.sort((a, b) => b.dot(up) - a.dot(up))
  const base = normals[0] ?? up
  const wall = new Vector3()
  for (const normal of normals) {
    if (Math.abs(base.dot(normal)) < 0.98) wall.add(normal)
  }
  if (wall.lengthSq() < 1e-8) return base.clone()
  // At 45 degrees the torch bisects a square fillet. Measure work angle
  // from the base plane, rotating about the local seam direction.
  const axis = new Vector3().crossVectors(base, wall).normalize()
  return base.clone().applyAxisAngle(axis, MathUtils.degToRad(90 - workAngle))
}

// Conservative capsules around the visible wire, copper nozzle and handle.
// Distances are in the same local units as the drawing in Torch.jsx.
const sections = [
  [0.25, 2.4, 0.08],
  [2.4, 4, 0.9],
  [4, 13.5, 1.32],
]
function fits(tree, tip, axis, size) {
  const line = new Line3()
  const box = new Box3()
  return sections.every(([start, end, radius]) => {
    line.start.copy(tip).addScaledVector(axis, start * size)
    line.end.copy(tip).addScaledVector(axis, end * size)
    box.setFromPoints([line.start, line.end]).expandByScalar(radius * size)
    return !tree.shapecast({
      intersectsBounds: (bounds) => bounds.intersectsBox(box),
      intersectsTriangle: (triangle) => triangle.closestPointToSegment(line) < radius * size,
    })
  })
}

export function torchDirection(geometry, frame, scale, size, upAxis) {
  const tree = meshTree(geometry)
  const up = upAxis === 'z' ? new Vector3(0, 0, 1) : new Vector3(0, 1, 0)
  const tip = new Vector3(...frame.point).divideScalar(scale)
  const { step } = frame
  const index = frame.segment ?? step.points.length - 1
  const tangent = new Vector3(...step.points[index]).sub(new Vector3(...step.points[index - 1])).normalize()
  const tolerance = Math.max(0.001 / scale, size * 0.0001)
  const welding = step.kind === 'weld'
  let direction = up.clone()
  if (welding) {
    direction = jointDirection(tree, tip, tangent, up, tolerance, step.workAngle ?? 45)
  } else {
    // Ease away from the departure joint and back into the next joint.
    const remaining = step.length - frame.distance
    const nearStart = frame.distance < remaining
    const gap = Math.min(frame.distance, remaining)
    const reach = Math.min(step.length / 2, 10 * size * scale)
    if (gap < reach) {
      const endpoint = new Vector3(...(nearStart ? step.points[0] : step.points.at(-1))).divideScalar(scale)
      const local = jointDirection(tree, endpoint, new Vector3(), up, tolerance, 45)
      direction.lerp(local, 1 - MathUtils.smoothstep(gap, 0, reach)).normalize()
    }
  }
  const preferred = direction.clone()
  if (welding) {
    const lean = MathUtils.degToRad(step.travelAngle ?? 0)
    preferred.multiplyScalar(Math.cos(lean)).addScaledVector(tangent, -Math.sin(lean)).normalize()
  }
  if (fits(tree, tip, preferred, size)) return preferred
  if (welding && fits(tree, tip, direction, size)) return direction

  // A third plate can obstruct the preferred pose near a corner. Search
  // nearby tilts first and show only the tip if no body pose fits.
  const lateral = new Vector3()
    .crossVectors(direction, Math.abs(direction.x) < 0.9 ? new Vector3(1, 0, 0) : new Vector3(0, 1, 0))
    .normalize()
  for (const degrees of [20, 40, 60, 80]) {
    const angle = MathUtils.degToRad(degrees)
    for (let i = 0; i < 12; i++) {
      const side = lateral.clone().applyAxisAngle(direction, (i * Math.PI) / 6)
      const candidate = direction.clone().multiplyScalar(Math.cos(angle)).addScaledVector(side, Math.sin(angle))
      if (fits(tree, tip, candidate, size)) return candidate
    }
  }
  return null
}
