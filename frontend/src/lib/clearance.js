import { BufferAttribute, BufferGeometry, Box3, DoubleSide, Ray, Vector3 } from 'three'
import { MeshBVH } from 'three-mesh-bvh'
import { weldEnds } from './seamOrder.js'

// Occlusion and travel share an indirect tree. Never reorder the triangles
// that the edge picker uses, even when the user changes units or clearance.
const trees = new WeakMap()
export function meshTree(geometry) {
  if (!trees.has(geometry)) trees.set(geometry, new MeshBVH(geometry, { indirect: true }))
  return trees.get(geometry)
}

// Send a copy to the worker without rebuilding or detaching the viewer's BVH.
export function serializeMesh(geometry) {
  return {
    positions: geometry.attributes.position.array,
    tree: MeshBVH.serialize(meshTree(geometry), { cloneBuffers: false }),
  }
}

export function restoreMesh({ positions, tree }) {
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(positions, 3))
  trees.set(geometry, MeshBVH.deserialize(tree, geometry, { setIndex: tree.index !== null }))
  return geometry
}

const probe = new Vector3(1, 0.371, 0.157).normalize()

// A chord through a solid can touch its boundary only at the two welds.
// Require odd parity in both directions to avoid treating a lone plate as solid.
function inside(tree, point) {
  const odd = (direction) => {
    const hits = tree.raycast(new Ray(point, direction), DoubleSide)
    const depths = new Set(hits.map((hit) => hit.distance.toPrecision(10)))
    return depths.size % 2 === 1
  }
  return odd(probe) && odd(probe.clone().negate())
}

export function createInspector(geometry, scale, radius, engine) {
  const tree = meshTree(geometry)
  const ray = new Ray()
  const end = new Vector3()
  const bounds = new Box3()

  // Coordinates at the API boundary are mm. Three.js retains STL file units.
  function inspect(from, to, mask = 3) {
    ray.origin.fromArray(from).divideScalar(scale)
    end.fromArray(to).divideScalar(scale)
    ray.direction.subVectors(end, ray.origin)
    const length = ray.direction.length()
    const tolerance = 0.001 / scale
    ray.direction.normalize()
    if (
      length > 2 * tolerance &&
      tree.raycastFirst(ray, DoubleSide, mask & 1 ? tolerance : 0, length - (mask & 2 ? tolerance : 0))
    )
      return 'intersection'

    bounds
      .makeEmpty()
      .expandByPoint(ray.origin)
      .expandByPoint(end)
      .expandByScalar((radius + 0.001) / scale)
    let result = 0
    tree.shapecast({
      intersectsBounds: (box) => bounds.intersectsBox(box),
      intersectsTriangle: ({ a, b, c }) => {
        const hit = engine.checkFace(
          ...from,
          ...to,
          a.x * scale,
          a.y * scale,
          a.z * scale,
          b.x * scale,
          b.y * scale,
          b.z * scale,
          c.x * scale,
          c.y * scale,
          c.z * scale,
          radius,
          mask,
        )
        result = Math.max(result, hit)
        return result === 2
      },
    })
    if (result === 2 || (length && mask && inside(tree, ray.at(length / 2, new Vector3())))) return 'intersection'
    return result ? 'clearance' : null
  }
  return inspect
}

function pathLength(points) {
  let length = 0
  for (let i = 1; i < points.length; i++) {
    const [x, y, z] = points[i]
    const [a, b, c] = points[i - 1]
    length += Math.hypot(x - a, y - b, z - c)
  }
  return length
}

export function verified(points, inspect) {
  if (points.length < 2 || points.some((point) => !point.every(Number.isFinite))) return false
  for (let i = 1; i < points.length; i++) {
    const mask = (i === 1 ? 1 : 0) | (i === points.length - 1 ? 2 : 0)
    if (inspect(points[i - 1], points[i], mask)) return false
  }
  return true
}

export function createRouter(geometry, scale, radius, module, robotSide = '', upAxis = 'z') {
  // The allowed region is convex. Testing both ends also constrains every
  // point on a shortcut, including the two connections to the real welds.
  const axis = 'xyz'.indexOf(robotSide[1])
  const sign = robotSide[0] === '-' ? -1 : 1
  const up = 'xyz'.indexOf(upAxis)
  let rear, floor
  function accessible(point) {
    return axis < 0 || (sign * point[axis] >= rear && (axis === up || point[up] >= floor))
  }
  function clearSegment(x, y, z, u, v, w, mask) {
    const a = [x, y, z]
    const b = [u, v, w]
    return accessible(a) && accessible(b) && inspect(a, b, mask) === null
  }
  const engine = new WebAssembly.Instance(module, { env: { clearSegment } }).exports
  const inspect = createInspector(geometry, scale, radius, engine)
  const bounds = meshTree(geometry).getBoundingBox(new Box3())
  const size = bounds.getSize(new Vector3())
  const centre = bounds.getCenter(new Vector3()).multiplyScalar(scale).toArray()
  const spacing = Math.max(0.01, 1.5 * radius, (scale * Math.max(size.x, size.y, size.z)) / 12)

  function search(from, to) {
    const reason = inspect(from, to)
    if (!reason) return { reason, points: [from, to], length: pathLength([from, to]) }

    if (axis >= 0) rear = Math.min(sign * from[axis], sign * to[axis])
    floor = Math.min(from[up], to[up])
    const midpoint = from.map((value, i) => (value + to[i]) / 2)
    let count = engine.findPath(...from, ...to, spacing, ...midpoint)
    if (!count) count = engine.findPath(...from, ...to, spacing, ...centre)
    // Change the lattice alignment if no cell could connect to a narrow
    // lift-off or approach cone. Every connection still uses the full radius.
    if (!count && radius > 0) count = engine.findPath(...from, ...to, spacing * 1.1, ...centre)
    const coordinates = new Float64Array(engine.memory.buffer, engine.waypoints(), count * 3)
    const points = Array.from({ length: count }, (_, i) => Array.from(coordinates.subarray(i * 3, i * 3 + 3)))
    if (!points.every(accessible) || !verified(points, inspect)) return { reason, points: [], length: Infinity }
    return { reason, points, length: pathLength(points) }
  }

  // One cache per mesh, unit scale and combined radius. Keep directed
  // keys because the grid may choose different paths on the return trip.
  const cache = new Map()
  return (from, to) => {
    const key = from.join(',') + '>' + to.join(',')
    if (!cache.has(key)) {
      if (cache.size >= 65536) cache.delete(cache.keys().next().value)
      cache.set(key, search(from, to))
    }
    return cache.get(key)
  }
}

export function travelMoves(seams, scale, route) {
  const ends = seams.map((seam) => weldEnds(seam, scale))
  return seams.slice(1).map((seam, i) => {
    const from = ends[i]?.end
    const to = ends[i + 1]?.start
    const move = from && to ? route(from, to) : { reason: 'trim', points: [], length: Infinity }
    return { fromId: seams[i].id, toId: seam.id, ...move }
  })
}
