'use client'
import { useEffect, useRef } from 'react'
import { mascotFrame } from './mascot-frame.js'

const still = mascotFrame(0)

/** The logo: Iku sways and blinks, in the colour of the text. He stands still for people who prefer less motion. */
export function Mascot({ className }: { className?: string }) {
  const path = useRef<SVGPathElement>(null)
  useEffect(() => {
    const calm = window.matchMedia('(prefers-reduced-motion: reduce)')
    let request = 0
    let start: number | undefined
    const draw = ({ d, transform }: typeof still) => { path.current?.setAttribute('d', d); path.current?.setAttribute('transform', transform) }
    const tick = (now: number) => { start ??= now; draw(mascotFrame((now - start) / 1000)); request = requestAnimationFrame(tick) }
    const update = () => { cancelAnimationFrame(request); start = undefined; if (calm.matches) draw(still); else request = requestAnimationFrame(tick) }
    update()
    calm.addEventListener('change', update)
    return () => { cancelAnimationFrame(request); calm.removeEventListener('change', update) }
  }, [])
  return <svg viewBox="3 4 58 58" aria-hidden="true" fill="currentColor" className={`shrink-0 overflow-visible ${className ?? ''}`}><path ref={path} fillRule="evenodd" {...still} /></svg>
}
