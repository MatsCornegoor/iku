// Draws Iku, a stack of three layers with a face, at any moment of the animation.
type Point = [number, number]
type Layer = { x: number; half: number; top: number; bottom: number; tilt: number }

/** Seconds until the animation starts again. */
export const DURATION = 6.4
const SWAY = 1.6

/** The value at `t` between `[time, value]` points, easing in and out. */
function ease(t: number, points: Point[]) {
  if (t <= points[0][0]) return points[0][1]
  for (let i = 1; i < points.length; i++) {
    const [[from, a], [to, b]] = [points[i - 1], points[i]]
    if (t <= to) { const u = (t - from) / (to - from); return a + (b - a) * u * u * (3 - 2 * u) }
  }
  return points[points.length - 1][1]
}

function outline(layers: Layer[]) {
  const right: Point[] = []
  const left: Point[] = []
  layers.forEach(({ x, half, top, bottom, tilt }, i) => {
    const middle = (top + bottom) / 2
    const reach = (bottom - top) * 0.24
    right.push([x + half, middle - reach + tilt], [x + half, middle + reach + tilt])
    left.push([x - half, middle - reach - tilt], [x - half, middle + reach - tilt])
    const next = layers[i + 1]
    if (!next) return
    right.push([Math.min(x + half, next.x + next.half) - 4.2, bottom + tilt * 0.8])
    left.push([Math.max(x - half, next.x - next.half) + 4.2, bottom - tilt * 0.8])
  })
  const first = layers[0]
  const last = layers[layers.length - 1]
  const points: Point[] = [
    [first.x - first.half + 6, first.top - first.tilt * 0.7], [first.x, first.top - 0.8], [first.x + first.half - 6, first.top + first.tilt * 0.7],
    ...right,
    [last.x + last.half - 6, last.bottom + last.tilt * 0.7], [last.x, last.bottom + 0.6], [last.x - last.half + 6, last.bottom - last.tilt * 0.7],
    ...left.reverse(),
  ]
  const at = (i: number) => points[(i + points.length) % points.length]
  const f = (n: number) => n.toFixed(2)
  return points.reduce((d, b, i) => {
    const [a, c, e] = [at(i - 1), at(i + 1), at(i + 2)]
    return `${d}C${f(b[0] + (c[0] - a[0]) * 0.19)} ${f(b[1] + (c[1] - a[1]) * 0.19)} ${f(c[0] - (e[0] - b[0]) * 0.19)} ${f(c[1] - (e[1] - b[1]) * 0.19)} ${f(c[0])} ${f(c[1])}`
  }, `M${f(points[0][0])} ${f(points[0][1])}`) + 'Z'
}

/** Both eyes, turned as a pair. They are holes in the body, so they always have the colour of the background. */
function eyes(dx: number, open: number, size: number) {
  const width = (5 + 1.6 * (1 - open)) * size
  const height = (11.5 * open + 1.9 * (1 - open)) * size
  const radius = Math.min(width, height) / 2
  const [w, h] = [width / 2 - radius, height / 2 - radius]
  const [cos, sin] = [Math.cos(-Math.PI / 18), Math.sin(-Math.PI / 18)]
  return [-6.5, 6.5].map((side) => {
    const p = (x: number, y: number) => `${(32 + (side * size ** 0.5 + x) * cos - y * sin + dx).toFixed(2)} ${(32.5 + (side * size ** 0.5 + x) * sin + y * cos).toFixed(2)}`
    const arc = `A${radius.toFixed(2)} ${radius.toFixed(2)} 0 0 1 `
    return `M${p(-w, -h - radius)}L${p(w, -h - radius)}${arc}${p(w + radius, -h)}L${p(w + radius, h)}${arc}${p(w, h + radius)}L${p(-w, h + radius)}${arc}${p(-w - radius, h)}L${p(-w - radius, -h)}${arc}${p(-w, -h - radius)}Z`
  }).join('')
}

/** A path with `fill-rule="evenodd"`, and its transform. At 0 seconds Iku stands still. */
export function mascotFrame(seconds: number, eyeSize = 1) {
  const t = seconds % DURATION
  const strength = ease(t, [[0, 0], [0.8, 1], [DURATION - 0.8, 1], [DURATION, 0]])
  const phase = (2 * Math.PI * t) / SWAY
  // The upper layers follow the lower ones a moment later.
  const sway = [2.6 * Math.sin(phase - 1.1), 1.5 * Math.sin(phase - 0.5), 0.3 * Math.sin(phase)].map((v) => v * strength)
  const tilt = [1.1 * Math.sin(phase - 1.1) * strength, 0.6 * Math.sin(phase - 0.5) * strength, 0]
  const squash = 0.018 * strength * Math.sin(2 * phase)
  const open = Math.min(...[1.2, 3.6, 3.92].map((at) => ease(t - at, [[0, 1], [0.08, 0], [0.14, 0], [0.28, 1]])))
  return {
    d: outline([
      { x: 32 + sway[0], half: 24, top: 8, bottom: 24, tilt: tilt[0] },
      { x: 32 + sway[1], half: 25.5, top: 24, bottom: 41, tilt: tilt[1] },
      { x: 32 + sway[2], half: 24.5, top: 41, bottom: 57, tilt: tilt[2] },
    ]) + eyes(sway[1], open, eyeSize),
    transform: `translate(32 57.5) scale(${(1 + squash * 0.7).toFixed(4)} ${(1 - squash).toFixed(4)}) translate(-32 -57.5)`,
  }
}
