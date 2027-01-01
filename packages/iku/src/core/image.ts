/** How much is cut off each side, as a part of the image from 0 to 1. The same shape as in Sanity. */
export interface ImageCrop { _type?: 'sanity.imageCrop'; top: number; bottom: number; left: number; right: number }
/** The focal point, as a part of the whole image from 0 to 1. */
export interface ImageHotspot { _type?: 'sanity.imageHotspot'; x: number; y: number; width?: number; height?: number }
/** An image field, as content returns it. Ask for its file in GROQ: `cover { ..., asset-> }`. */
export interface ImageValue { asset?: any; crop?: Partial<ImageCrop> | null; hotspot?: Partial<ImageHotspot> | null; [field: string]: any }

/** What is left of an image: a rectangle in pixels of the original, and the focal point within it from 0 to 1. */
export interface CroppedArea { left: number; top: number; width: number; height: number; focus: ImageHotspot }

const number = (value: unknown, fallback: number) => (typeof value === 'number' && Number.isFinite(value) ? value : fallback)
export const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))

/** The same as `imageCrop`, with the rectangle in parts of the image, so that its size is not needed. */
export function croppedPart({ crop, hotspot }: Pick<ImageValue, 'crop' | 'hotspot'>): CroppedArea {
  let [top, bottom, left, right] = [crop?.top, crop?.bottom, crop?.left, crop?.right].map((side) => clamp(number(side, 0), 0, 1))
  // A crop that leaves nothing is a mistake.
  if (left + right > 0.999 || top + bottom > 0.999) top = bottom = left = right = 0
  const width = 1 - left - right
  const height = 1 - top - bottom
  const within = (point: unknown, start: number, length: number) => clamp((number(point, start + length / 2) - start) / length, 0, 1)
  return { left, top, width, height, focus: { x: within(hotspot?.x, left, width), y: within(hotspot?.y, top, height) } }
}

/** The size of the original, or nothing for a file without one. */
export function imageSize(image: ImageValue | null | undefined): { width: number; height: number } | undefined {
  const { width, height } = image?.asset?.metadata?.dimensions ?? image?.asset ?? {}
  return number(width, 0) > 0 && number(height, 0) > 0 ? { width, height } : undefined
}

/**
 * The part of an image to show, in pixels: `{ left, top, width, height, focus }`. For your own markup, or an image service.
 * With a `ratio`, such as `16 / 9`, it is the largest part with that shape, as close around the focal point as the crop allows.
 * Gives nothing when the size of the image is not known.
 */
export function imageCrop(image: ImageValue | null | undefined, ratio?: number): CroppedArea | undefined {
  const size = imageSize(image)
  if (!image || !size) return undefined
  const part = croppedPart(image)
  let [left, top, width, height] = [part.left * size.width, part.top * size.height, part.width * size.width, part.height * size.height]
  const x = left + part.focus.x * width
  const y = top + part.focus.y * height
  if (number(ratio, 0) > 0) {
    const [w, h] = [Math.min(width, height * ratio!), Math.min(height, width / ratio!)]
    left = clamp(x - w / 2, left, left + width - w)
    top = clamp(y - h / 2, top, top + height - h)
    ;[width, height] = [w, h]
  }
  // Whole pixels inside the image, and at least one.
  const pixels = (start: number, length: number, max: number) => {
    const from = Math.min(Math.round(start), Math.ceil(max) - 1)
    return [from, Math.max(1, Math.min(Math.round(start + length), Math.floor(max)) - from)]
  }
  const [l, w] = pixels(left, width, size.width)
  const [t, h] = pixels(top, height, size.height)
  return { left: l, top: t, width: w, height: h, focus: { x: clamp((x - left) / width, 0, 1), y: clamp((y - top) / height, 0, 1) } }
}

/** For the element around a cropped image. Its own size must come from elsewhere. */
export const FRAME = { overflow: 'hidden', containerType: 'size' } as const

/**
 * Makes an image cover its frame with only the cropped part, around the focal point. `object-fit` cannot do that,
 * because it does not know about the crop. The frame can have any shape: `cqw` and `cqh` are its width and height.
 */
export function coverStyle(image: Pick<ImageValue, 'crop' | 'hotspot'>, ratio: number) {
  const { left, top, width, height, focus } = croppedPart(image)
  const n = (value: number) => Number(value.toFixed(5))
  const shape = (ratio * width) / height
  // --w and --h are the size of the cropped part on the screen.
  const offset = (frame: string, size: string, point: number, cut: number) =>
    `calc(clamp(${frame} - ${size}, ${frame} / 2 - ${size} * ${n(point)}, 0px) - ${size} * ${n(cut)})`
  return {
    '--w': `max(100cqw, 100cqh * ${n(shape)})`, '--h': `max(100cqh, 100cqw * ${n(1 / shape)})`,
    position: 'absolute', maxWidth: 'none', maxHeight: 'none', width: `calc(var(--w) * ${n(1 / width)})`, height: `calc(var(--h) * ${n(1 / height)})`,
    left: offset('100cqw', 'var(--w)', focus.x, left / width), top: offset('100cqh', 'var(--h)', focus.y, top / height),
  } as const
}
