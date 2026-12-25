import { Box3, DoubleSide, Ray, Vector3 } from 'three'
import { MeshBVH } from 'three-mesh-bvh'
import { weldEnds } from './seamOrder.js'

// Occlusion and travel share an indirect tree. Never reorder the triangles
// that the edge picker uses, even when the user changes units or clearance.
const trees = new WeakMap()
export function meshTree(geometry) {
  if (!trees.has(geometry)) trees.set(geometry, new MeshBVH(geometry, { indirect: true }))
  return trees.get(geometry)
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
    if (length > 2 * tolerance && tree.raycastFirst(ray, DoubleSide,
      mask & 1 ? tolerance : 0, length - (mask & 2 ? tolerance : 0))) return 'intersection'

    bounds.makeEmpty().expandByPoint(ray.origin).expandByPoint(end).expandByScalar((radius + 0.001) / scale)
    let result = 0
    tree.shapecast({
      intersectsBounds: (box) => bounds.intersectsBox(box),
      intersectsTriangle: ({ a, b, c }) => {
        const hit = engine.checkFace(...from, ...to,
          a.x * scale, a.y * scale, a.z * scale,
          b.x * scale, b.y * scale, b.z * scale,
          c.x * scale, c.y * scale, c.z * scale, radius, mask)
        result = Math.max(result, hit)
        return result === 2
      },
    })
    if (result === 2 || (length && mask && inside(tree, ray.at(length / 2, new Vector3())))) return 'intersection'
    return result ? 'clearance' : null
  }
  return inspect
}

export function travelMoves(seams, scale, inspect) {
  const ends = seams.map((seam) => weldEnds(seam, scale))
  return seams.slice(1).map((seam, i) => {
    const from = ends[i]?.end
    const to = ends[i + 1]?.start
    const reason = from && to ? inspect(from, to) : 'trim'
    return { fromId: seams[i].id, toId: seam.id, reason }
  })
}
