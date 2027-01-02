import type { CSSProperties } from 'react'
import { type ContentResult, editable } from 'iku-cms'
import { CmsImage } from 'iku-cms/next'
import { CmsForm } from 'iku-cms/plugins/forms/site'
import { PauseIcon, PlayIcon } from 'lucide-react'
import { CallToAction, PostList, RichText } from './content'
import { Eyes } from './mark'
import { FeaturedProducts, ProductList } from './shop'

type Page = ContentResult<'page', 'sections.button.page' | 'sections.products' | 'sections.form'>

/** The heading above a list. At the top of a page it is the title of that page. */
function Heading({ section, edit, first }: { section: { heading?: string }; edit: object; first: boolean }) {
  if (!section.heading) return null
  return first
    ? <h1 className="mb-8 text-balance text-5xl font-semibold leading-[1.04] tracking-[-0.03em] sm:text-7xl" {...edit}>{section.heading}</h1>
    : <h2 className="mb-7 text-2xl font-semibold tracking-tight sm:text-3xl" {...edit}>{section.heading}</h2>
}

/** Short texts that pass by without end, in CSS only. People who prefer less motion see them once, standing still. */
function TextStrip({ texts }: { texts: string[] }) {
  const length = texts.join('').length
  if (!length) return null
  // Every list moves as far as it is wide. There are enough of them to fill a very wide screen while the first one leaves.
  const lists = 1 + Math.ceil(100 / length)
  return (
    <div className="strip" style={{ '--strip-time': `${Math.max(12, length * 0.6)}s` } as CSSProperties}>
      <div className="strip-texts">
        {Array.from({ length: lists }, (_, i) => (
          <ul key={i} aria-hidden={i > 0 || undefined}>
            {texts.map((text, j) => <li key={j}>{text}<Eyes /></li>)}
          </ul>
        ))}
      </div>
      <label className="strip-pause"><input type="checkbox" className="sr-only" /><span className="sr-only">Pause the moving text</span><PauseIcon aria-hidden /><PlayIcon aria-hidden /></label>
    </div>
  )
}

/** One component per section type in the page builder. */
export function Sections({ page }: { page: Page }) {
  return (
    <div className="space-y-24 sm:space-y-32">
      {page.sections?.map((section, i) => {
        const edit = (...path: string[]) => editable(page, 'sections', { _key: section._key }, ...path)
        switch (section._type) {
          case 'hero': return (
            <section key={section._key} {...edit()}>
              <div className="grid items-end gap-x-16 gap-y-6 lg:grid-cols-[1fr_24rem]">
                <h1 className="max-w-3xl text-balance text-[3.25rem] font-semibold leading-none tracking-[-0.04em] sm:text-7xl xl:text-8xl" {...edit('heading')}>{section.heading}</h1>
                <div className="lg:pb-2">
                  {section.intro && <p className="max-w-xl text-pretty text-lg text-muted" {...edit('intro')}>{section.intro}</p>}
                  <CallToAction value={section.button} className="button mt-6" />
                </div>
              </div>
              {/* On a phone the sides are cut off, so the image is wider than the screen there. */}
              {section.image?.asset && <div className="relative mt-10 aspect-square overflow-hidden rounded-3xl sm:mt-14 sm:aspect-[2/1] sm:rounded-[2.5rem]"><CmsImage image={section.image} fill sizes="(min-width: 1280px) 1216px, (min-width: 640px) 100vw, 200vw" loading="eager" /></div>}
            </section>
          )
          case 'textSection': return <div key={section._key} className="max-w-2xl" {...edit('body')}><RichText value={section.body} /></div>
          case 'imageWithText': {
            const Label = i ? 'h2' : 'h1'
            return (
              <section key={section._key} className="grid gap-4 sm:gap-6 md:grid-cols-2" {...edit()}>
                <div className={`relative aspect-[4/3] overflow-hidden rounded-3xl bg-tint sm:rounded-[2.5rem] md:aspect-auto ${section.side === 'right' ? 'md:order-last' : ''}`} {...edit('image')}>
                  <CmsImage image={section.image} fill sizes="(min-width: 1280px) 596px, (min-width: 768px) 50vw, 100vw" loading={i ? 'lazy' : 'eager'} />
                </div>
                <div className="flex flex-col items-start justify-between gap-10 rounded-3xl bg-tint p-7 sm:rounded-[2.5rem] md:aspect-square sm:p-10 xl:p-14">
                  {section.label && <Label className="font-medium text-muted" {...edit('label')}>{section.label}</Label>}
                  <div className="mt-auto">
                    <p className="whitespace-pre-line text-pretty text-[1.625rem] font-semibold leading-[1.2] tracking-[-0.02em] lg:text-4xl lg:leading-[1.15]" {...edit('text')}>{section.text}</p>
                    <CallToAction value={section.button} className="button mt-8" />
                  </div>
                </div>
              </section>
            )
          }
          case 'textStrip': return <section key={section._key} {...edit('texts')}><TextStrip texts={(section.texts ?? []).filter(Boolean)} /></section>
          case 'featuredProducts': return (
            <section key={section._key} {...edit()}>
              <div className="flex flex-wrap items-baseline justify-between gap-x-8">
                <Heading section={section} edit={edit('heading')} first={!i} />
                <CallToAction value={section.button} className="mb-7 text-muted underline decoration-line underline-offset-4 hover:text-ink hover:decoration-current" />
              </div>
              <FeaturedProducts products={section.products} />
            </section>
          )
          case 'productList': return <section key={section._key} {...edit()}><Heading section={section} edit={edit('heading')} first={!i} /><ProductList language={page.language} /></section>
          case 'latestPosts': return <section key={section._key} {...edit()}><Heading section={section} edit={edit('heading')} first={!i} /><PostList count={section.count} language={page.language} /></section>
          case 'contactForm': return (
            <section key={section._key} className="grid items-start gap-x-16 gap-y-2 lg:grid-cols-2" {...edit()}>
              <div>
                <Heading section={section} edit={edit('heading')} first={!i} />
                {section.intro && <p className="mb-8 max-w-md whitespace-pre-line text-pretty text-lg text-muted" {...edit('intro')}>{section.intro}</p>}
              </div>
              <CmsForm form={section.form} className="form" classNames={{ button: 'button', success: 'form-success' }} />
            </section>
          )
          default: return null
        }
      })}
    </div>
  )
}
