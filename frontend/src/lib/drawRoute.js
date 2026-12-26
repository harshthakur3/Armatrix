import { DoubleSide, Matrix4, Ray, Vector3 } from 'three'
import { meshTree } from './clearance.js'

const ink = '#17210e'
const sand = '#fff7e4'
const accent = '#ffac50'
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y)

// Keep the original triangle order for edge picking. Build once per loaded part.
export function createOcclusionTest(geometry, maxDim) {
  const tree = meshTree(geometry)
  const ray = new Ray()
  const tolerance = Math.max(0.001, maxDim * 0.00001)
  return (eye, target) => {
    ray.origin.copy(eye)
    ray.direction.subVectors(target, eye)
    const far = ray.direction.length() - tolerance
    ray.direction.normalize()
    return far > 0 && tree.raycastFirst(ray, DoubleSide, 0, far) !== null
  }
}

function direction(points) {
  const lengths = points.slice(1).map((p, i) => distance(p, points[i]))
  let remaining = lengths.reduce((sum, length) => sum + length, 0) / 2
  if (remaining < 12) return null
  for (const [i, length] of lengths.entries()) {
    if (length && remaining <= length) {
      const a = points[i]
      const b = points[i + 1]
      return { point: a.clone().lerp(b, remaining / length), angle: Math.atan2(b.y - a.y, b.x - a.x) }
    }
    remaining -= length
  }
}

export function projectRoute(welds, transform, width, height) {
  return welds.map(({ points, closed }) => {
    if (points.length < 2) return null
    const path = points.map((point) => {
      const p = new Vector3(...point).applyMatrix4(transform)
      if (p.z < -1 || p.z > 1) return null
      return p.set(((1 + p.x) * width) / 2, ((1 - p.y) * height) / 2, p.z)
    })
    if (path.includes(null)) return null
    if (closed) path.push(path[0])
    return { path, start: path[0], end: path.at(-1), arrow: direction(path), closed }
  })
}

function stroke(ctx, color, width) {
  ctx.strokeStyle = ink
  ctx.lineWidth = width + 1.5
  ctx.stroke()
  ctx.strokeStyle = color
  ctx.lineWidth = width
  ctx.stroke()
}

// A weld can be visible between two hidden ends, especially on a pipe rim.
function weldVisible({ start, end, path }, hidden) {
  if (!hidden(start) || (end !== start && !hidden(end))) return true
  const sample = new Vector3()
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1]
    const b = path[i]
    const steps = Math.min(32, Math.max(1, Math.ceil(distance(a, b) / 10)))
    for (let j = 0; j < steps; j++) {
      if (!hidden(sample.lerpVectors(a, b, (j + 0.5) / steps))) return true
    }
  }
  return false
}

export function drawTravel(ctx, routes, hidden, moves = [], frame) {
  // One visibility decision per weld, shared by its incoming and outgoing moves.
  const visible = frame ? [] : routes.map((route) => route && weldVisible(route, hidden))
  ctx.save()
  ctx.setLineDash([5, 6])
  for (let i = 1; i < routes.length; i++) {
    const from = routes[i - 1]?.end
    const to = routes[i]?.start
    if (!from || !to) continue
    const move = moves[i - 1]
    if (frame) {
      if (move?.reason && !move.detour) continue
      const active = !frame.done && frame.step.points === move?.points
      ctx.globalAlpha = active ? 1 : 0.35
      ctx.setLineDash(active ? [8, 6] : [4, 7])
      ctx.lineDashOffset = active ? -frame.distance * 0.7 : 0
      ctx.beginPath()
      ctx.moveTo(from.x, from.y)
      for (const point of move?.detour?.slice(1) ?? [to]) ctx.lineTo(point.x, point.y)
      stroke(ctx, '#80ead6', active ? 2.8 : 1.5)
      continue
    }
    if (move?.detour) {
      ctx.globalAlpha = 1
      ctx.beginPath()
      ctx.moveTo(from.x, from.y)
      for (const p of move.detour.slice(1)) ctx.lineTo(p.x, p.y)
      stroke(ctx, '#ffac50', 2.6)
      continue
    }
    if (move?.points?.length && move.reason) continue // Detour is outside the camera depth range.
    if (move?.reason) {
      ctx.globalAlpha = 1
      ctx.beginPath()
      ctx.moveTo(from.x, from.y)
      ctx.lineTo(to.x, to.y)
      stroke(ctx, '#ff6057', 3)
      continue
    }
    const length = distance(from, to)
    if (length < 10) continue
    const dx = (to.x - from.x) / length
    const dy = (to.y - from.y) / length
    ctx.globalAlpha = visible[i - 1] || visible[i] ? 1 : 0.2
    ctx.beginPath()
    ctx.moveTo(from.x + 4 * dx, from.y + 4 * dy)
    ctx.lineTo(to.x - 4 * dx, to.y - 4 * dy)
    stroke(ctx, '#80ead6', 1.8)
  }
  ctx.restore()
}

// Limit collision checks to nearby markers even when a plan has hundreds of seams.
export function markerLayout(width, height) {
  const cells = new Map()
  const stride = Math.ceil(width / 24) + 3
  const key = (p) => Math.floor(p.y / 24) * stride + Math.floor(p.x / 24)
  function reserve(point, gap) {
    if (point.x < 0 || point.y < 0 || point.x > width || point.y > height) return false
    const cell = key(point)
    for (let row = -1; row <= 1; row++) {
      for (let col = -1; col <= 1; col++) {
        const nearby = cells.get(cell + row * stride + col)
        if (nearby?.some((other) => distance(point, other) < gap)) return false
      }
    }
    if (!cells.has(cell)) cells.set(cell, [])
    cells.get(cell).push(point)
    return true
  }
  return { reserve, badge: (start) => badgePosition(start, reserve, width, height) }
}

function badgePosition(start, reserve, width, height) {
  for (const radius of [23, 39]) {
    for (const angle of [-1, -3, 1, 3, -2, 2, 0, 4]) {
      const point = start.clone()
      point.x += radius * Math.cos((angle * Math.PI) / 4)
      point.y += radius * Math.sin((angle * Math.PI) / 4)
      if (point.x < 12 || point.y < 12 || point.x > width - 12 || point.y > height - 12) continue
      if (reserve(point, 22)) return point
    }
  }
  return null
}

function drawBadge(ctx, start, badge, number, selected) {
  const color = selected ? accent : sand
  const leader = start.clone().lerp(badge, 5 / distance(start, badge))
  ctx.beginPath()
  ctx.moveTo(leader.x, leader.y)
  ctx.lineTo(badge.x, badge.y)
  stroke(ctx, color, 0.8)
  ctx.beginPath()
  ctx.arc(badge.x, badge.y, 9.5, 0, 2 * Math.PI)
  ctx.fillStyle = selected ? accent : ink
  ctx.fill()
  ctx.strokeStyle = selected ? ink : sand
  ctx.lineWidth = 1
  ctx.stroke()
  ctx.fillStyle = selected ? ink : sand
  ctx.fillText(String(number), badge.x, badge.y + 0.5, 16)
}

// Trace only the last few millimetres along the actual polyline so a
// corner on a detour never turns into a straight cut through the part.
function drawTrail(ctx, frame, transform, width, height, scale) {
  const { step, segment, point, distance } = frame
  const tail = Math.min(24, step.length / 3)
  const p = new Vector3()
  function project(coords) {
    p.fromArray(coords).divideScalar(scale).applyMatrix4(transform)
    p.x = ((1 + p.x) * width) / 2
    p.y = ((1 - p.y) * height) / 2
    return p.z >= -1 && p.z <= 1
  }
  if (!project(point)) return
  ctx.save()
  ctx.strokeStyle = step.kind === 'weld' ? '#ffae47' : '#80ead6'
  ctx.lineWidth = step.kind === 'weld' ? 4.5 : 2
  ctx.shadowBlur = step.kind === 'weld' ? 9 : 0
  ctx.shadowColor = ctx.strokeStyle
  ctx.beginPath()
  ctx.moveTo(p.x, p.y)
  for (let i = segment - 1; i >= 0; i--) {
    const start = step.distances[i]
    const t = (distance - tail - start) / (step.distances[i + 1] - start)
    const a = step.points[i]
    const b = step.points[i + 1]
    if (!project(t > 0 ? a.map((value, axis) => value + (b[axis] - value) * t) : a)) break
    ctx.lineTo(p.x, p.y)
    if (t > 0) break
  }
  ctx.stroke()
  ctx.restore()
}

export function drawRoute(canvas, { width, height }, dpr, camera, world, welds, selectedIndex, occluded, moves = [], scale = 1, frame) {
  if (canvas.width !== Math.round(width * dpr)) canvas.width = Math.round(width * dpr)
  if (canvas.height !== Math.round(height * dpr)) canvas.height = Math.round(height * dpr)
  const ctx = canvas.getContext('2d')
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  ctx.clearRect(0, 0, width, height)
  ctx.lineJoin = 'round'
  ctx.lineCap = 'round'
  ctx.font = '600 11px monospace'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'

  const transform = new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).multiply(world)
  const routes = projectRoute(welds, transform, width, height)
  const inverse = transform.clone().invert()
  const eye = camera.position.clone().applyMatrix4(world.clone().invert())
  const target = new Vector3()
  // Retain projected depth when mapping screen-space markers back to the STL.
  const hidden = (p) =>
    occluded(eye, target.set((2 * p.x) / width - 1, 1 - (2 * p.y) / height, p.z).applyMatrix4(inverse))
  const focused = Boolean(routes[selectedIndex])
  const dense = routes.length > 10
  if (routes.length > 1 && moves.length) {
    const projected = moves.map((move) => {
      if (!move.reason || !move.points.length) return move
      const points = move.points.map((point) => point.map((value) => value / scale))
      const [detour] = projectRoute([{ points }], transform, width, height)
      return { ...move, detour: detour?.path }
    })
    drawTravel(ctx, routes, hidden, projected, frame)
  }

  // The depth-tested 3D beads provide the visible welds. A faint trace keeps
  // hidden stretches discoverable without painting over the front of the part.
  for (const [index, route] of routes.entries()) {
    if (!route) continue
    ctx.beginPath()
    ctx.moveTo(route.start.x, route.start.y)
    for (const p of route.path) ctx.lineTo(p.x, p.y)
    ctx.strokeStyle = index === selectedIndex ? 'rgba(255,147,39,0.48)' : 'rgba(255,192,112,0.19)'
    ctx.lineWidth = 1.5
    ctx.stroke()
  }

  if (frame && !frame.done) drawTrail(ctx, frame, transform, width, height, scale)
  const layout = markerLayout(width, height)
  const badges = []
  const order = routes
    .map((_, i) => i)
    .filter((i) => routes[i] && (!dense || !focused || Math.abs(i - selectedIndex) <= 1))
  if (focused) order.unshift(...order.splice(order.indexOf(selectedIndex), 1))
  for (const i of order) {
    const { start } = routes[i]
    const selected = i === selectedIndex
    const color = selected ? accent : sand
    const opacity = focused && !selected ? 0.55 : 1
    const startHidden = hidden(start)
    if (!startHidden || selected) {
      ctx.globalAlpha = startHidden ? 0.45 : opacity
      if (layout.reserve(start, 9)) {
        ctx.beginPath()
        ctx.arc(start.x, start.y, 3.5, 0, 2 * Math.PI)
        ctx.fillStyle = ink
        ctx.fill()
        stroke(ctx, color, 1.5)
      }
      badges.push({ start, i, startHidden })
    }
  }
  // At a shared endpoint, leave the start circle attached to its sequence number.
  for (const i of order) {
    const { end, arrow, closed } = routes[i]
    const color = i === selectedIndex ? accent : sand
    ctx.globalAlpha = focused && i !== selectedIndex ? 0.55 : 1
    if (!closed && !hidden(end) && layout.reserve(end, 9)) {
      ctx.beginPath()
      ctx.rect(end.x - 3, end.y - 3, 6, 6)
      ctx.fillStyle = color
      ctx.fill()
      ctx.strokeStyle = ink
      ctx.lineWidth = 1.5
      ctx.stroke()
    }
    if (arrow && !hidden(arrow.point) && layout.reserve(arrow.point, 14)) {
      ctx.save()
      ctx.translate(arrow.point.x, arrow.point.y)
      ctx.rotate(arrow.angle)
      ctx.beginPath()
      ctx.moveTo(-4, -4.5)
      ctx.lineTo(3, 0)
      ctx.lineTo(-4, 4.5)
      stroke(ctx, color, 2)
      ctx.restore()
    }
  }
  for (const { start, i, startHidden } of badges) {
    if (start.x < 0 || start.y < 0 || start.x > width || start.y > height) continue
    const badge = layout.badge(start)
    if (!badge) continue
    ctx.globalAlpha = startHidden ? 0.5 : focused && i !== selectedIndex ? 0.65 : 1
    drawBadge(ctx, start, badge, i + 1, i === selectedIndex)
  }
  ctx.globalAlpha = 1
}
