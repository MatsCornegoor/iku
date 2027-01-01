import { type ContentResult, editable } from 'iku-cms'
import { CmsImage } from 'iku-cms/next'
import { CallToAction, RichText } from './content'

/** A page as `fetchContent` gives it, with the page that a button leads to in place of the reference. */
type Page = ContentResult<'page', 'sections.button.page'>

/** One `case` per section in `schemas.ts`. `edit` makes an element clickable in the preview. */
export function Sections({ page }: { page: Page }) {
  return page.sections?.map((section) => {
    const edit = (...path: string[]) => editable(page, 'sections', { _key: section._key }, ...path)
    switch (section._type) {
      case 'hero': return (
        <section key={section._key} {...edit()}>
          <h1 className="max-w-3xl text-balance text-4xl font-semibold leading-[1.1] tracking-tight sm:text-6xl" {...edit('heading')}>{section.heading}</h1>
          {section.intro && <p className="mt-5 max-w-xl text-pretty text-lg text-muted" {...edit('intro')}>{section.intro}</p>}
          <CallToAction value={section.button} className="mt-7 inline-flex h-11 items-center rounded-lg bg-ink px-5 font-medium text-bg hover:opacity-85" />
          {/* The frame decides the shape. The image fills it, around its focal point. */}
          {section.image?.asset && (
            <div className="relative mt-12 aspect-[4/3] overflow-hidden rounded-xl sm:aspect-[2/1]" {...edit('image')}>
              <CmsImage image={section.image} fill sizes="(min-width: 1024px) 60rem, 125vw" loading="eager" />
            </div>
          )}
        </section>
      )
      case 'text': return <section key={section._key} className="max-w-2xl" {...edit('body')}><RichText value={section.body} /></section>
      case 'columns': return (
        <section key={section._key} {...edit()}>
          {section.heading && <h2 className="mb-8 text-2xl font-semibold tracking-tight" {...edit('heading')}>{section.heading}</h2>}
          <ul className="grid gap-x-10 gap-y-8 sm:grid-cols-2 lg:grid-cols-3">
            {section.items?.map((item) => (
              <li key={item._key} className="border-t border-line pt-5">
                <h3 className="font-semibold">{item.title}</h3>
                <p className="mt-2 text-muted">{item.text}</p>
              </li>
            ))}
          </ul>
        </section>
      )
      default: return null
    }
  })
}
