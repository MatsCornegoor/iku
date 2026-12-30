'use client'
import { useEffect, useRef } from 'react'

/** Change these to change the background. */
const settings = {
  background: '#111110',
  lines: '#1e1e1c',
  /** In degrees: 0 is upright, 90 is flat, and below 0 leans to the left. */
  angle: 40,
  /** Height of one layer, in pixels. */
  layer: 128,
  /** Width of a tower of layers. */
  width: 500,
  /** Space between the towers. */
  gap: 170,
  /** How uneven the layers are: 0 is as neat as the logo, 1 is a pile of rocks. */
  rough: 0.75,
  /** How far the layers sway: 1 is like the logo, 3 is very wobbly. */
  wobble: 1.8,
  /** 1 is like the logo. */
  speed: 0.4,
}

type Point = [number, number]

/** A number from 0 to 1 that is always the same for the same place. */
const random = (a: number, b: number) => { const n = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return n - Math.floor(n) }

/** One tower of layers with the outline of the logo, around 0, 0 and longer than `reach` both ways. */
function drawTower(context: CanvasRenderingContext2D, seconds: number, seed: number, reach: number) {
  const { layer, width, wobble, rough, speed } = settings
  const unit = layer / 16.5
  const phase = seconds * speed * 3.9 + seed * 20
  const center = Math.ceil((reach + layer * 2) / layer)
  // Between -0.5 and 0.5, and the same for a layer whatever the size of the page.
  const uneven = (i: number, kind: number) => (random(seed * 10 + kind, i - center) - 0.5) * rough
  const rows = Array.from({ length: center * 2 + 1 }, (_, i) => {
    // Each layer follows the one below it a moment later.
    const late = phase - (center - i) * 0.6
    return {
      x: Math.sin(late) * 1.9 * unit * wobble + uneven(i, 1) * width * 0.2,
      tilt: Math.sin(late) * 0.63 * unit * wobble + uneven(i, 2) * layer * 0.16,
      half: (width / 2) * (0.94 + 0.12 * random(seed * 10, i - center) + 0.02 * Math.sin(late * 0.7) + uneven(i, 3) * 0.34),
      height: layer * (1 + uneven(i, 4) * 0.95),
      top: 0,
    }
  })
  let top = -rows.reduce((sum, row) => sum + row.height, 0) / 2
  for (const row of rows) { row.top = top; top += row.height }

  // Two points on both sides of every layer, and a notch between the layers.
  const right: Point[] = []
  const left: Point[] = []
  rows.forEach(({ x, half, top, tilt, height }, i) => {
    const middle = top + height / 2
    const lump = (kind: number) => uneven(i, kind) * layer * 0.22
    right.push([x + half + lump(5), middle - height * 0.24 + tilt], [x + half + lump(6), middle + height * 0.24 + tilt])
    left.push([x - half + lump(7), middle - height * 0.24 - tilt], [x - half + lump(8), middle + height * 0.24 - tilt])
    const next = rows[i + 1]
    if (!next) return
    const notch = (kind: number) => 4.2 * unit * (1 + rough * 0.5 + uneven(i, kind) * 1.3)
    right.push([Math.min(x + half, next.x + next.half) - notch(9), top + height + tilt * 0.8])
    left.push([Math.max(x - half, next.x - next.half) + notch(10), top + height - tilt * 0.8])
  })
  const points = [...right, ...left.reverse()]
  const at = (i: number) => points[(i + points.length) % points.length]
  // Long distances would make the corners bulge, so the curves keep to the size of a layer.
  const pull = (from: number, to: number) => Math.max(-layer * 0.4, Math.min(layer * 0.4, (to - from) * 0.19))
  context.beginPath()
  context.moveTo(...points[0])
  points.forEach((b, i) => {
    const [a, c, d] = [at(i - 1), at(i + 1), at(i + 2)]
    context.bezierCurveTo(b[0] + pull(a[0], c[0]), b[1] + pull(a[1], c[1]), c[0] - pull(b[0], d[0]), c[1] - pull(b[1], d[1]), c[0], c[1])
  })
  context.fill()
}

/** Towers side by side over the whole page. */
function draw(canvas: HTMLCanvasElement, seconds: number) {
  const { background, lines } = settings
  const context = canvas.getContext('2d')!
  const scale = Math.min(window.devicePixelRatio, 2)
  const [width, height] = [canvas.clientWidth, canvas.clientHeight]
  if (canvas.width !== Math.round(width * scale) || canvas.height !== Math.round(height * scale)) {
    canvas.width = Math.round(width * scale)
    canvas.height = Math.round(height * scale)
  }
  context.setTransform(scale, 0, 0, scale, 0, 0)
  context.fillStyle = background
  context.fillRect(0, 0, width, height)
  context.translate(width / 2, height / 2)
  context.rotate((settings.angle * Math.PI) / 180)

  // Far enough to cover the corners at any angle.
  const reach = Math.hypot(width, height) / 2
  const across = settings.width + settings.gap
  const columns = Math.ceil(reach / across) + 1
  context.fillStyle = lines
  for (let column = -columns; column <= columns; column++) {
    context.save()
    // The form is between two towers.
    context.translate((column + 0.5) * across, 0)
    drawTower(context, seconds, random(column, 0), reach)
    context.restore()
  }
}

/** Stands still for people who prefer less motion. */
export function LoginBackground() {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const canvas = ref.current!
    const calm = window.matchMedia('(prefers-reduced-motion: reduce)')
    let request = 0
    const frame = (now: number) => {
      draw(canvas, calm.matches ? 0 : now / 1000)
      if (!calm.matches) request = requestAnimationFrame(frame)
    }
    const start = () => { cancelAnimationFrame(request); request = requestAnimationFrame(frame) }
    const resized = new ResizeObserver(start)
    resized.observe(canvas)
    calm.addEventListener('change', start)
    return () => {
      cancelAnimationFrame(request)
      resized.disconnect()
      calm.removeEventListener('change', start)
    }
  }, [])
  return <canvas ref={ref} style={{ display: 'block', width: '100%', height: '100%' }} />
}
