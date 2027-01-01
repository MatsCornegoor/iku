import Image, { type ImageProps } from 'next/image'
import type { CSSProperties } from 'react'
import { coverStyle, croppedPart, FRAME, imageSize, type ImageValue } from '../core/image.js'

export interface CmsImageProps extends Omit<ImageProps, 'src' | 'alt' | 'width' | 'height' | 'priority' | 'overrideSrc' | 'layout' | 'objectFit' | 'objectPosition' | 'lazyBoundary' | 'lazyRoot' | 'onLoadingComplete'> {
  /** The value of an image field. Without a file, nothing is shown. */
  image: ImageValue | null | undefined
  /** Instead of the text in the content. Use an empty one for decoration. */
  alt?: string
  /** Fills the element around it, which needs a size and `position: relative`. Otherwise the image is as wide as its container, in its own shape. */
  fill?: boolean
  /** How wide the image is on the page, as in `next/image`. Cropping is added to it. */
  sizes?: string
  /** For the frame around the image. */
  className?: string
  style?: CSSProperties
}

/** Splits at commas or spaces, except inside brackets. */
function split(text: string, separator: RegExp): string[] {
  const parts = ['']
  let depth = 0
  for (const c of text.trim()) {
    if (c === '(') depth++
    if (c === ')') depth--
    if (!depth && separator.test(c)) parts.push('')
    else parts[parts.length - 1] += c
  }
  return parts.map((p) => p.trim()).filter(Boolean)
}
/** `sizes` for an image that is that many times wider than its frame, because a part is cut off. */
export const scaleSizes = (sizes: string, scale: number) => split(sizes, /,/).map((entry) => {
  const words = split(entry, /\s/)
  const length = words.pop()!
  return [...words, length === 'auto' ? length : `calc(${length} * ${Number(scale.toFixed(3))})`].join(' ')
}).join(', ')

/** Whether Next.js can make smaller versions of this file. `withIku` lists the addresses it may read. */
export function resizable(url: string, size: unknown): boolean {
  // Vector images need no other size, and animations and the rest come back unchanged. Next.js reads files up to 50 MB.
  if (/\.(svg|gif|ico|heic|tiff)$/i.test(url) || Number(size) > 50_000_000) return false
  const sources = process.env.IKU_IMAGE_SOURCES?.split(' ') ?? []
  if (sources.includes('*') || (url.startsWith('/') && !url.startsWith('//'))) return true
  return URL.canParse(url) && sources.some((source) => source && new URL(url).href.startsWith(source))
}

/**
 * An image from the content: cropped, around its focal point, and in a size that fits the screen. Other props go to
 * `next/image`, such as `loading="eager"`, `preload` and `quality`.
 */
export function CmsImage({ image, alt, fill, sizes = '100vw', className, style, ...props }: CmsImageProps) {
  const url = image?.asset?.url
  if (!image || typeof url !== 'string' || !url) {
    if (process.env.NODE_ENV !== 'production' && image?.asset) console.warn('CmsImage: this image has no address. Ask for its file in the query: image { ..., asset-> }')
    return null
  }
  const size = imageSize(image)
  const { left, top, width, height, focus } = croppedPart(image)
  // For the preview of drafts: its outline belongs around what is visible.
  const entries = Object.entries(props)
  const marks = Object.fromEntries(entries.filter(([name]) => name.startsWith('data-')))
  const shared = {
    unoptimized: !resizable(url, image.asset.size) || undefined,
    ...Object.fromEntries(entries.filter(([name]) => !name.startsWith('data-'))),
    src: url, alt: alt ?? [image.alt, image.asset.altText, image.asset.alt].find((text) => typeof text === 'string') ?? '',
  }
  const place: CSSProperties = fill ? { position: 'absolute', inset: 0 } : { position: 'relative' }
  if (!size) {
    // An older file without a known size cannot be cropped, so this shows all of it. The numbers only hold a place until it has loaded.
    return (
      <div {...marks} className={className} style={{ ...place, overflow: 'hidden', ...style }}>
        {fill ? <Image {...shared} fill sizes={sizes} style={{ objectFit: 'cover', objectPosition: `${(left + focus.x * width) * 100}% ${(top + focus.y * height) * 100}%` }} />
          : <Image {...shared} width={1200} height={800} sizes={sizes} style={{ display: 'block', width: '100%', height: 'auto' }} />}
      </div>
    )
  }
  const lazy = !props.preload && props.loading !== 'eager'
  return (
    <div {...marks} className={className} style={{ ...place, ...FRAME, ...(!fill && { aspectRatio: `${size.width * width} / ${size.height * height}` }), ...style }}>
      <Image
        {...shared} width={size.width} height={size.height}
        // With `auto`, browsers that know it measure the image itself. The others skip that word.
        sizes={lazy ? `auto, ${scaleSizes(sizes, 1 / width)}` : width < 1 ? scaleSizes(sizes, 1 / width) : sizes}
        style={coverStyle(image, size.width / size.height) as CSSProperties}
      />
    </div>
  )
}
