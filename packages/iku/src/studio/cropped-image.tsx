'use client'
import { type CSSProperties, useState } from 'react'
import { coverStyle, croppedPart, FRAME, type ImageCrop, type ImageHotspot } from '../core/image.js'

/** An image the way the website shows it: only the cropped part, around the focal point. It covers the element around it, or fits inside it with `contain`. */
export function CroppedImage({ url, alt = '', crop, hotspot, contain, loading }: { url: string; alt?: string; crop?: ImageCrop | null; hotspot?: ImageHotspot | null; contain?: boolean; loading?: 'lazy' }) {
  // From the image itself, because older files have no size in the library.
  const [loaded, setLoaded] = useState<{ url: string; ratio: number }>()
  const measure = (image: HTMLImageElement | null) => {
    if (image?.complete && image.naturalHeight && loaded?.url !== url) setLoaded({ url, ratio: image.naturalWidth / image.naturalHeight })
  }
  const ratio = loaded?.url === url ? loaded.ratio : undefined
  const part = croppedPart({ crop, hotspot })
  const cropped = part.width < 1 || part.height < 1
  const plain = contain ? !cropped : !cropped && !hotspot
  const image = (
    <img
      ref={plain ? undefined : measure} onLoad={plain ? undefined : (e) => measure(e.currentTarget)} src={url} alt={alt} loading={loading}
      className={plain || !ratio ? `size-full ${contain ? 'object-contain' : 'object-cover'} ${cropped ? 'opacity-0' : ''}` : undefined}
      style={plain || !ratio ? undefined : coverStyle({ crop, hotspot }, ratio) as CSSProperties}
    />
  )
  if (plain) return image
  const shape = (ratio ?? 1) * part.width / part.height
  const frame = <span className="relative block size-full" style={{ ...FRAME, ...(contain && { width: `min(100cqw, 100cqh * ${shape})`, height: `min(100cqh, 100cqw / ${shape})` }) }}>{image}</span>
  return contain ? <span className="grid size-full place-items-center" style={{ containerType: 'size' }}>{frame}</span> : frame
}
