import { type ContentResult, editable } from 'iku-cms'
import { CmsImage } from 'iku-cms/next'
import { CmsForm } from 'iku-cms/plugins/forms/site'
import { CallToAction, PostList, RichText } from './content'
import { FeaturedProducts, ProductList } from './shop'

type Page = ContentResult<'page', 'sections.button.page' | 'sections.products' | 'sections.form'>

/** The heading above a list. At the top of a page it is the title of that page. */
function Heading({ section, edit, first }: { section: { heading?: string }; edit: object; first: boolean }) {
  if (!section.heading) return null
  return first
    ? <h1 className="mb-8 text-balance text-5xl font-semibold leading-[1.04] tracking-[-0.03em] sm:text-7xl" {...edit}>{section.heading}</h1>
    : <h2 className="mb-7 text-2xl font-semibold tracking-tight sm:text-3xl" {...edit}>{section.heading}</h2>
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
