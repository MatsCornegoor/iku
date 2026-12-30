import { expect, it } from 'vitest'
import { DURATION, mascotFrame } from '@/studio/mascot-frame'

it('animates without a jump where it starts again', () => {
  const numbers = (t: number) => Object.values(mascotFrame(t)).join(' ').match(/-?\d+(\.\d+)?/g)!.map(Number)
  const [first, last] = [numbers(0), numbers(DURATION - 0.001)]
  expect(last).toHaveLength(first.length)
  first.forEach((n, i) => expect(Math.abs(n - last[i])).toBeLessThan(0.1))
  for (let t = 0; t < DURATION; t += 0.04) expect(numbers(t).every(Number.isFinite)).toBe(true)
})
