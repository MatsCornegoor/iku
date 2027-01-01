import { clamp, type ImageCrop } from '../core/image.js'

/** What stays of an image, in parts of its width and height. */
export interface Box { left: number; top: number; width: number; height: number }
/** The sides that move: `n` is the top edge, `se` the corner at the bottom right. */
export type Handle = 'n' | 'e' | 's' | 'w' | 'nw' | 'ne' | 'se' | 'sw'
/** Smaller than this is hard to get hold of again. */
const MIN = 0.05

const round = (n: number) => Math.round(n * 1e4) / 1e4
/** The crop to store, or nothing when everything stays. */
export function toCrop({ left, top, width, height }: Box): (ImageCrop & { _type: string }) | undefined {
  const crop = { top: round(top), bottom: round(1 - top - height), left: round(left), right: round(1 - left - width) }
  return Object.values(crop).some((side) => side > 0) ? { _type: 'sanity.imageCrop', ...crop } : undefined
}

export const moveBox = (box: Box, dx: number, dy: number): Box => ({ ...box, left: clamp(box.left + dx, 0, 1 - box.width), top: clamp(box.top + dy, 0, 1 - box.height) })

/** The largest box with a shape, around a point. The shape is that of the box in parts of the image, not in pixels. */
export function fitBox(shape: number, { x, y }: { x: number; y: number }): Box {
  const width = Math.min(1, shape)
  const height = width / shape
  return moveBox({ left: 0, top: 0, width, height }, x - width / 2, y - height / 2)
}

/** Moves an edge or a corner. With a shape, the opposite side stays in place and the rest follows. */
export function resizeBox(box: Box, handle: Handle, dx: number, dy: number, shape?: number): Box {
  const [north, east, south, west] = ['n', 'e', 's', 'w'].map((side) => handle.includes(side))
  const right = box.left + box.width
  const bottom = box.top + box.height
  if (!shape) {
    const left = west ? Math.max(0, Math.min(box.left + dx, right - MIN)) : box.left
    const top = north ? Math.max(0, Math.min(box.top + dy, bottom - MIN)) : box.top
    return {
      left, top,
      width: (east ? Math.min(1, Math.max(right + dx, left + MIN)) : right) - left,
      height: (south ? Math.min(1, Math.max(bottom + dy, top + MIN)) : bottom) - top,
    }
  }
  const byWidth = box.width + (east ? dx : -dx)
  const byHeight = (box.height + (south ? dy : -dy)) * shape
  const wanted = handle.length === 2 ? Math.max(byWidth, byHeight) : east || west ? byWidth : byHeight
  const room = Math.min(west ? right : east ? 1 - box.left : 1, (north ? bottom : south ? 1 - box.top : 1) * shape)
  const width = clamp(wanted, Math.max(MIN, MIN * shape), room)
  const height = width / shape
  return {
    left: west ? right - width : east ? box.left : clamp(box.left + (box.width - width) / 2, 0, 1 - width),
    top: north ? bottom - height : south ? box.top : clamp(box.top + (box.height - height) / 2, 0, 1 - height),
    width, height,
  }
}
