import { Matrix4, Vector3 } from 'three'

const ink = '#17210e'
const sand = '#fff7e4'
const travel = '#7ce6d6'

// Screen-space halfway point keeps the arrow readable on foreshortened curves.
function direction(points) {
  const lengths = points.slice(1).map((p, i) => p.distanceTo(points[i]))
  let remaining = lengths.reduce((sum, length) => sum + length, 0) / 2
  for (const [i, length] of lengths.entries()) {
    if (length && remaining <= length) {
      const a = points[i]
      const b = points[i + 1]
      return { point: a.clone().lerp(b, remaining / length), angle: Math.atan2(b.y - a.y, b.x - a.x) }
    }
    remaining -= length
  }
}

function stroke(ctx, color, width) {
  ctx.strokeStyle = ink
  ctx.lineWidth = width + 2
  ctx.stroke()
  ctx.strokeStyle = color
  ctx.lineWidth = width
  ctx.stroke()
}

function badgePosition(start, obstacles, width, height) {
  for (const radius of [27, 53, 79]) {
    for (const angle of [-1, -3, 1, 3, -2, 2, 0, 4]) {
      const point = start.clone()
      point.x += radius * Math.cos((angle * Math.PI) / 4)
      point.y += radius * Math.sin((angle * Math.PI) / 4)
      if (point.x < 13 || point.y < 13 || point.x > width - 13 || point.y > height - 13) continue
      if (obstacles.every((other) => point.distanceTo(other) > 25)) return point
    }
  }
  return start.clone().addScalar(19)
}

export function projectRoute(welds, transform, width, height) {
  return welds.map(({ points, closed }) => {
    if (points.length < 2) return null
    const path = points.map((point) => {
      const p = new Vector3(...point).applyMatrix4(transform)
      if (p.z < -1 || p.z > 1) return null
      return p.set(((1 + p.x) * width) / 2, ((1 - p.y) * height) / 2, 0)
    })
    if (path.includes(null)) return null
    if (closed) path.push(path[0])
    return { path, start: path[0], end: path.at(-1), arrow: direction(path), closed }
  })
}

export function drawRoute(canvas, { width, height }, dpr, camera, world, welds, selectedIndex) {
  if (canvas.width !== Math.round(width * dpr)) canvas.width = Math.round(width * dpr)
  if (canvas.height !== Math.round(height * dpr)) canvas.height = Math.round(height * dpr)
  const ctx = canvas.getContext('2d')
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  ctx.clearRect(0, 0, width, height)
  ctx.lineJoin = 'round'
  ctx.lineCap = 'round'
  const transform = new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).multiply(world)
  const routes = projectRoute(welds, transform, width, height)

  ctx.setLineDash([6, 6])
  for (let i = 1; i < routes.length; i++) {
    const from = routes[i - 1]?.end
    const to = routes[i]?.start
    if (!from || !to || from.distanceTo(to) < 1) continue
    ctx.beginPath()
    ctx.moveTo(from.x, from.y)
    ctx.lineTo(to.x, to.y)
    stroke(ctx, travel, 2)
  }
  ctx.setLineDash([])

  const obstacles = []
  routes.forEach((route, i) => {
    if (!route) return
    const { path, start, end, arrow } = route
    const color = i === selectedIndex ? '#ff9327' : '#ffc787'
    obstacles.push(start, end)
    ctx.beginPath()
    ctx.moveTo(start.x, start.y)
    for (const p of path) ctx.lineTo(p.x, p.y)
    stroke(ctx, color, 2)
    if (arrow) {
      obstacles.push(arrow.point)
      ctx.save()
      ctx.translate(arrow.point.x, arrow.point.y)
      ctx.rotate(arrow.angle)
      ctx.beginPath()
      ctx.moveTo(-5, -6)
      ctx.lineTo(4, 0)
      ctx.lineTo(-5, 6)
      stroke(ctx, sand, 3)
      ctx.restore()
    }
  })

  // Paint endpoints above all paths, including welds that cross one another.
  for (const route of routes) {
    if (!route) continue
    const { start, end } = route
    ctx.fillStyle = ink
    ctx.beginPath()
    ctx.arc(start.x, start.y, 5, 0, 2 * Math.PI)
    ctx.fill()
    stroke(ctx, sand, 2)
    if (!route.closed) {
      ctx.beginPath()
      ctx.rect(end.x - 4, end.y - 4, 8, 8)
      ctx.fillStyle = sand
      ctx.fill()
      ctx.strokeStyle = ink
      ctx.stroke()
    }
  }

  ctx.font = 'bold 12px monospace'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  routes.forEach((route, i) => {
    if (!route) return
    const { start } = route
    const badge = badgePosition(start, obstacles, width, height)
    obstacles.push(badge)
    const color = i === selectedIndex ? '#ff9327' : sand
    ctx.beginPath()
    const leader = start.clone().lerp(badge, 6 / start.distanceTo(badge))
    ctx.moveTo(leader.x, leader.y)
    ctx.lineTo(badge.x, badge.y)
    stroke(ctx, color, 1)
    ctx.beginPath()
    ctx.arc(badge.x, badge.y, 11, 0, 2 * Math.PI)
    ctx.fillStyle = color
    ctx.fill()
    ctx.strokeStyle = ink
    ctx.lineWidth = 2
    ctx.stroke()
    ctx.fillStyle = ink
    ctx.fillText(String(i + 1), badge.x, badge.y + 0.5, 19)
  })
}
