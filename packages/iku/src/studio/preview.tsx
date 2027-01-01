'use client'
import type { ImageCrop, ImageHotspot } from '../core/image.js'
import type { SchemaType } from '../core/schema/index.js'
import { Chain, useStudio } from './context.js'
import { type IconType, Thumb } from './ui.js'

/** Image, title and subtitle of a document or item. Can be replaced per type with `components.preview`. */
export function Preview({ type, value, title, subtitle, imageUrl, crop, hotspot, icon, small }: {
  type?: SchemaType; value: any; title: string; subtitle?: string; imageUrl?: string; crop?: ImageCrop; hotspot?: ImageHotspot; icon?: IconType; small?: boolean
}) {
  const { formComponents } = useStudio()
  const custom = type?.components?.preview
  const base = (
    <span className="flex min-w-0 flex-1 items-center gap-2">
      <Thumb url={imageUrl} crop={crop} hotspot={hotspot} icon={icon ?? type?.icon} small={small} />
      <span className="min-w-0">
        <span className="block truncate font-medium">{title}</span>
        {subtitle && !small && <span className="block truncate text-sm leading-5 opacity-75">{subtitle}</span>}
      </span>
    </span>
  )
  return type ? <Chain components={[...(custom ? [custom] : []), ...formComponents.preview]} props={{ type, value, title, subtitle, imageUrl }}>{base}</Chain> : base
}
