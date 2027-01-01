'use client'
import { InfoIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import type { ImageCrop, ImageHotspot } from '../../core/image.js'
import type { InputProps } from '../../core/schema/index.js'
import { definePlugin } from '../../studio/config.js'
import { useStudio } from '../../studio/context.js'
import { CroppedImage } from '../../studio/cropped-image.js'
import { useForm } from '../../studio/form.js'
import { Icon } from '../../studio/ui.js'
import { useAsset, useGroq } from '../../studio/use-data.js'
import { type SeoSettings, TYPE } from './index.js'
import { canShare, fallbacksOf, hintsOf, seoOf, siteOf } from './rules.js'

/** The same one as `fetchContent` gives the site. */
const SETTINGS = '*[_type == $type && (!defined($language) || !defined(language) || language == $language)] | order(_updatedAt desc)[0]'
/** Never found, when the site has no settings. */
const NONE = { type: '' }

const readable = (part: string) => { try { return decodeURIComponent(part) } catch { return part } }

const Part = ({ title, children }: { title: string; children: ReactNode }) => (
  <figure aria-label={title} className="min-w-0">
    <figcaption className="mb-1.5 text-muted-foreground">{title}</figcaption>
    <div className="overflow-hidden rounded-lg border border-line bg-raised">{children}</div>
  </figure>
)

function Preview({ types, settings }: SeoSettings) {
  const { document } = useForm()
  const { schema, title: name, productionUrl } = useStudio()
  const about = useGroq<Record<string, unknown> | null>(SETTINGS, settings ? { type: settings, language: document.language ?? null } : NONE, 'published')
  const address = URL.parse(productionUrl(document) ?? '', location.origin)
  const site = siteOf(name, about.data, fallbacksOf(schema.getDocument(settings ?? '')))
  const names = fallbacksOf(schema.getDocument(document._type), types.find((t) => t.name === document._type))
  const result = seoOf(document, address && address.pathname, names, site)
  const { title, description, image, noIndex } = result
  const asset = useAsset(image?.asset?._ref)
  const host = (address ?? location).host
  const steps = address?.pathname.split('/').filter(Boolean).map(readable) ?? []
  // Not with texts that change a moment later.
  const ready = !!about.error || about.data !== undefined
  const hints = ready ? hintsOf(result, asset?.mimeType) : []
  return (
    <section aria-label="Preview" className={`@container mb-6 ${ready ? '' : 'invisible'}`}>
      <div className="grid items-start gap-4 @lg:grid-cols-2">
        <Part title="In search results">
          {noIndex ? <p className="p-4 text-muted-foreground">Search engines leave this page out.</p> : (
            <div className="p-4 wrap-anywhere">
              <p className="truncate text-xs text-muted-foreground">{[host, ...steps].join(' › ')}</p>
              <p className="mt-1 line-clamp-2 text-lg/6 text-link">{title}</p>
              {description && <p className="mt-1 line-clamp-3 text-soft">{description}</p>}
            </div>
          )}
        </Part>
        <Part title="When shared">
          {/* Without an image, other sites show only the text. */}
          {image && canShare(asset?.mimeType) && (
            <div className="aspect-[1200/630] overflow-hidden border-b border-line bg-hover">
              {asset?.url && <CroppedImage url={asset.url} crop={image.crop as ImageCrop} hotspot={image.hotspot as ImageHotspot} />}
            </div>
          )}
          <div className="px-4 py-3">
            <p className="truncate text-xs text-muted-foreground">{host}</p>
            <p className="truncate font-medium text-ink">{title}</p>
            {description && <p className="truncate text-muted-foreground">{description}</p>}
          </div>
        </Part>
      </div>
      {hints.length > 0 && <ul aria-label="Tips" className="mt-3 space-y-1 text-muted-foreground">{hints.map((hint) => <li key={hint} className="flex gap-2"><Icon icon={InfoIcon} className="mt-0.5 size-4" />{hint}</li>)}</ul>}
    </section>
  )
}

/** Shows the preview above the search fields of a document. */
export const studio = (settings: SeoSettings) => definePlugin({
  name: 'seo',
  form: { components: { input: ({ type, path, renderDefault }: InputProps) => (path.length === 1 && path[0] === TYPE && type.name === TYPE ? <><Preview {...settings} />{renderDefault()}</> : renderDefault()) } },
})()
