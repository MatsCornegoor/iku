'use client'
import { RotateCcwIcon } from 'lucide-react'
import { type KeyboardEvent, type PointerEvent, useRef, useState } from 'react'
import { clamp, croppedPart, imageCrop, type ImageCrop, type ImageHotspot } from '../../core/image.js'
import { type Box, fitBox, type Handle, moveBox, resizeBox, toCrop } from '../crop-box.js'
import { CroppedImage } from '../cropped-image.js'
import { Button } from '../ui.js'

const SHAPES: [label: string, ratio?: number | 'original'][] = [['Free'], ['Original', 'original'], ['1:1', 1], ['4:3', 4 / 3], ['3:4', 3 / 4], ['16:9', 16 / 9]]
const EDGES: [Handle, string, string, string][] = [
  ['n', 'Top edge', 'inset-x-3 -top-3 h-6 cursor-ns-resize', 'h-1 w-6'], ['s', 'Bottom edge', 'inset-x-3 -bottom-3 h-6 cursor-ns-resize', 'h-1 w-6'],
  ['w', 'Left edge', 'inset-y-3 -left-3 w-6 cursor-ew-resize', 'h-6 w-1'], ['e', 'Right edge', 'inset-y-3 -right-3 w-6 cursor-ew-resize', 'h-6 w-1'],
]
const CORNERS: [Handle, string][] = [['nw', '-left-4 -top-4 cursor-nwse-resize'], ['ne', '-right-4 -top-4 cursor-nesw-resize'], ['sw', '-bottom-4 -left-4 cursor-nesw-resize'], ['se', '-bottom-4 -right-4 cursor-nwse-resize']]
const ARROWS: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }
const OUTLINE = 'shadow-[0_0_0_1px_rgb(0_0_0/0.45)]'
/** In two colours, to show up on any image. */
const FOCUS = 'group-focus-visible:shadow-[0_0_0_2px_black,0_0_0_4px_white]'

interface State { box: Box; /** Nothing as long as nobody chose one: then it is the middle of the crop. */ point?: ImageHotspot }
const pointOf = ({ box, point }: State) => point ?? { x: box.left + box.width / 2, y: box.top + box.height / 2 }
type Part = Handle | 'area' | 'point'
const round = (n: number) => Math.round(n * 1e4) / 1e4
const inside = ({ x, y }: ImageHotspot, { left, top, width, height }: Box) => ({ x: clamp(x, left, left + width), y: clamp(y, top, top + height) })

/** Cuts off the sides of an image and chooses its focal point. The file itself does not change. */
export function CropEditor({ url, size, crop, hotspot, onChange }: {
  url: string; /** Older files have none until they are loaded. */ size?: { width?: number; height?: number }
  crop?: ImageCrop; hotspot?: ImageHotspot; onChange: (crop: ImageCrop | undefined, hotspot: ImageHotspot | undefined) => void
}) {
  const stage = useRef<HTMLDivElement>(null)
  const drag = useRef<{ id: number; part: Part; x: number; y: number; from: State; moved: boolean }>(undefined)
  const [loaded, setLoaded] = useState(size?.width && size.height ? { width: size.width, height: size.height } : undefined)
  const [locked, setLocked] = useState('Free')
  // Only while dragging. Each drag is one change of the document.
  const [draft, setDraft] = useState<State>()

  const { focus: _, ...stored } = croppedPart({ crop })
  const state: State = draft ?? { box: stored, point: hotspot && inside(hotspot, stored) }
  const { box } = state
  const point = pointOf(state)
  const ratio = loaded ? loaded.width / loaded.height : 1
  /** The shape of a box in parts of the image. */
  const shapeOf = (label: string) => { const shape = SHAPES.find(([l]) => l === label)?.[1]; return shape === 'original' ? 1 : shape && shape / ratio }
  const pixels = loaded && imageCrop({ asset: loaded, crop: toCrop(box) })

  const save = ({ box, point }: State) => {
    const next = toCrop(box)
    // Only rounded when it changes, so that an imported crop stays exactly as it was.
    onChange(next && JSON.stringify(next) === JSON.stringify(toCrop(stored)) ? crop : next, point && { x: round(point.x), y: round(point.y) })
  }
  /** Keeps the focal point inside what is left. */
  const withBox = (from: State, next: Box): State => ({ box: next, point: from.point && inside(from.point, next) })
  const change = (from: State, part: Part, dx: number, dy: number): State => {
    const { x, y } = pointOf(from)
    if (part === 'point') return { box: from.box, point: inside({ x: x + dx, y: y + dy }, from.box) }
    return withBox(from, part === 'area' ? moveBox(from.box, dx, dy) : resizeBox(from.box, part, dx, dy, shapeOf(locked)))
  }

  const moved = (e: PointerEvent) => {
    const { width, height } = stage.current!.getBoundingClientRect()
    return [(e.clientX - drag.current!.x) / width, (e.clientY - drag.current!.y) / height] as const
  }
  const down = (e: PointerEvent<HTMLDivElement>) => {
    const button = (e.target as Element).closest<HTMLElement>('[data-part]')
    if (!button || e.button || drag.current) return
    // Safari does not focus a button that is clicked.
    e.preventDefault()
    button.focus({ preventScroll: true })
    stage.current!.setPointerCapture(e.pointerId)
    drag.current = { id: e.pointerId, part: button.dataset.part as Part, x: e.clientX, y: e.clientY, from: state, moved: false }
  }
  const move = (e: PointerEvent) => {
    const now = drag.current
    if (now?.id !== e.pointerId) return
    now.moved ||= Math.hypot(e.clientX - now.x, e.clientY - now.y) > 3
    if (now.moved) setDraft(change(now.from, now.part, ...moved(e)))
  }
  const up = (e: PointerEvent) => {
    const now = drag.current
    if (now?.id !== e.pointerId) return
    if (now.moved) save(change(now.from, now.part, ...moved(e)))
    // A click, without moving, is for the focal point.
    else if (now.part === 'area') {
      const { left, top, width, height } = stage.current!.getBoundingClientRect()
      save({ box, point: inside({ x: (e.clientX - left) / width, y: (e.clientY - top) / height }, box) })
    }
    stop()
  }
  const stop = () => { drag.current = undefined; setDraft(undefined) }
  const keys = (e: KeyboardEvent<HTMLElement>) => {
    const part = (e.target as HTMLElement).dataset.part as Part | undefined
    const arrow = ARROWS[e.key]
    if (!part || !arrow || e.altKey || e.ctrlKey || e.metaKey) return
    e.preventDefault()
    const step = e.shiftKey ? 0.01 : 0.05
    save(change(state, part, arrow[0] * step, arrow[1] * step))
  }
  const choose = (label: string) => {
    setLocked(label)
    const shape = shapeOf(label)
    if (shape) save(withBox(state, fitBox(shape, point)))
  }
  const percent = (n: number) => `${n * 100}%`
  const result = { url, crop: toCrop(box), hotspot: point }

  return (
    <div className="space-y-4">
      <div role="group" aria-label="Shape" className="flex flex-wrap items-center justify-center gap-1">
        {SHAPES.map(([label]) => <Button key={label} mode="bleed" aria-pressed={locked === label} disabled={!loaded} onClick={() => choose(label)}>{label}</Button>)}
      </div>
      <div
        ref={stage} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={stop} onKeyDown={keys}
        className="relative mx-auto touch-none select-none" style={{ aspectRatio: ratio, width: `min(100%, 45dvh * ${ratio})` }}
      >
        <div className="absolute inset-0 overflow-hidden rounded-sm bg-hover">
          <img src={url} alt="" draggable={false} className="size-full" onLoad={({ currentTarget: i }) => { if (!loaded && i.naturalWidth) setLoaded({ width: i.naturalWidth, height: i.naturalHeight }) }} />
          <span aria-hidden className="absolute shadow-[0_0_0_9999px_rgb(0_0_0/0.6)]" style={{ left: percent(box.left), top: percent(box.top), width: percent(box.width), height: percent(box.height) }} />
        </div>
        <div className="absolute" style={{ left: percent(box.left), top: percent(box.top), width: percent(box.width), height: percent(box.height) }}>
          <button type="button" data-part="area" aria-label="Cropped area. Drag it, or use the arrow keys, to move it" className={`absolute inset-0 cursor-move! border-2 border-white outline-none focus-visible:shadow-[0_0_0_2px_black,0_0_0_4px_white] ${OUTLINE}`} />
          <button
            type="button" data-part="point" aria-label="Focal point. Drag it, or use the arrow keys, to choose what stays visible in every shape"
            className="group absolute grid size-10 -translate-x-1/2 -translate-y-1/2 cursor-grab! place-items-center rounded-full outline-none" style={{ left: percent((point.x - box.left) / box.width), top: percent((point.y - box.top) / box.height) }}
          ><span className={`grid size-6 place-items-center rounded-full border-2 border-white bg-black/20 ${OUTLINE} ${FOCUS}`}><span className="size-1 rounded-full bg-white" /></span></button>
          {EDGES.map(([part, label, place, bar]) => <button key={part} type="button" data-part={part} aria-label={`${label}. Drag it, or use the arrow keys, to crop`} className={`group absolute grid place-items-center outline-none ${place}`}><span className={`rounded-full bg-white ${OUTLINE} ${FOCUS} ${bar}`} /></button>)}
          {CORNERS.map(([part, place]) => <button key={part} type="button" data-part={part} tabIndex={-1} aria-hidden className={`absolute grid size-8 place-items-center ${place}`}><span className={`size-3 rounded-full bg-white ${OUTLINE}`} /></button>)}
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <p className="min-w-0 flex-1 basis-60 text-muted-foreground">Drag the edges to crop. Click the part that should stay visible in every shape.</p>
        <span aria-live="polite" className="tabular-nums text-muted-foreground">{pixels && `${pixels.width} × ${pixels.height}`}</span>
        <Button mode="bleed" icon={RotateCcwIcon} disabled={!result.crop && !state.point} onClick={() => { setLocked('Free'); onChange(undefined, undefined) }}>Reset</Button>
      </div>
      <div role="group" aria-label="Result" className="flex justify-center gap-2 border-t border-line pt-4 sm:gap-3">
        {[['3 / 4', '3:4'], ['1 / 1', 'Square'], ['16 / 9', '16:9'], ['21 / 9', 'Panorama']].map(([aspectRatio, label]) => (
          <figure key={label} className="text-center text-sm text-muted-foreground"><div className="mb-1 h-12 overflow-hidden rounded-md bg-hover sm:h-20" style={{ aspectRatio }}><CroppedImage {...result} /></div>{label}</figure>
        ))}
      </div>
    </div>
  )
}
