import Link from 'next/link'
import { type ContentResult, editable, pathFor } from 'iku-cms'
import { CmsImage } from 'iku-cms/next'
import { fetchContent } from '@/iku'
import config from '@/iku.config'
import { AddToCart } from './cart'
import { RichText } from './content'
import { ProductFilter } from './filter'
import { price } from './price'

type Product = ContentResult<'product'>

const allProducts = async (language?: string) =>
  (await fetchContent({ type: 'product', language, order: [{ field: 'title', direction: 'asc' }], limit: 200 })).items

/** What the cart needs to know: it only remembers ids, so prices are never old. The images are made on the server. */
export const catalogue = async () => (await allProducts()).map((product) => ({
  id: product._id, title: product.title ?? '', price: product.price ?? 0, soldOut: !!product.soldOut, href: pathFor(config, product) ?? '/', image: <CmsImage image={product.images?.[0]} alt="" fill sizes="6rem" />,
}))

/** Something you cannot buy needs no recommendation, so a product that is sold out has no label. */
const ProductLabel = ({ product }: { product: Product }) =>
  product.label && !product.soldOut ? <span className="max-w-full truncate rounded-full bg-spark px-2.5 py-0.5 text-xs font-medium text-on-spark sm:px-3 sm:py-1 sm:text-sm" {...editable(product, 'label')}>{product.label}</span> : null

function ProductCard({ product, large }: { product: Product; large?: boolean }) {
  return (
    <Link href={pathFor(config, product) ?? '#'} className="group flex h-full flex-col" {...editable(product, 'title')}>
      <div className={`relative overflow-hidden rounded-2xl bg-tint sm:rounded-3xl ${large ? 'aspect-square lg:aspect-auto lg:min-h-0 lg:flex-1' : 'aspect-square'}`}>
        <CmsImage image={product.images?.[0]} fill sizes={large ? '(min-width: 1280px) 656px, (min-width: 1024px) 50vw, 100vw' : '(min-width: 1280px) 286px, (min-width: 1024px) 25vw, 50vw'} className="transition-transform duration-700 ease-out group-hover:scale-[1.04] motion-reduce:transition-none" />
        <div className="absolute inset-x-2.5 top-2.5 flex sm:inset-x-4 sm:top-4"><ProductLabel product={product} /></div>
      </div>
      <div className="mt-3 flex flex-wrap justify-between gap-x-4 text-[15px] sm:mt-4 sm:text-base">
        <h3 className="font-medium tracking-tight decoration-1 underline-offset-4 group-hover:underline">{product.title}</h3>
        <p className="text-muted">{product.soldOut ? 'Sold out' : price(product.price)}</p>
      </div>
    </Link>
  )
}

const grid = 'grid grid-cols-2 gap-x-4 gap-y-8 sm:gap-x-6 sm:gap-y-10 lg:grid-cols-4'

/** Products picked by hand, with the first one large. */
export function FeaturedProducts({ products = [] }: { products?: ((Product & { _key: string }) | null)[] }) {
  return (
    <ul className={grid}>
      {products.filter((p) => p !== null).map((product, i) => <li key={product._key} className={i ? undefined : 'col-span-2 lg:row-span-2'}><ProductCard product={product} large={!i} /></li>)}
    </ul>
  )
}

/** Everything in the shop, with a filter. */
export async function ProductList({ language }: { language?: string }) {
  const products = await allProducts(language)
  return <ProductFilter className={grid} items={products.map((product) => ({ id: product._id, category: product.category, card: <ProductCard product={product} /> }))} />
}

export async function ProductPage({ product }: { product: Product }) {
  const others = (await allProducts(product.language)).filter((p) => p._id !== product._id && !p.soldOut)
  // The ones that come after this one, so that every product has other neighbours.
  const after = others.findIndex((p) => (p.title ?? '') > (product.title ?? ''))
  const more = [...others.slice(Math.max(0, after)), ...others.slice(0, Math.max(0, after))].slice(0, 4)
  const images = (product.images ?? []).filter((image) => image.asset)
  return (
    <>
      <article className="grid gap-x-16 gap-y-8 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
        {/* Side by side on a phone, below each other next to the text. */}
        <div role="group" aria-label="Pictures" className="-mx-5 flex snap-x snap-mandatory scroll-px-5 gap-3 overflow-x-auto px-5 [scrollbar-width:none] sm:-mx-8 sm:scroll-px-8 sm:px-8 lg:mx-0 lg:flex-col lg:gap-6 lg:overflow-visible lg:px-0" {...editable(product, 'images')}>
          {images.map((image, i) => <div key={image._key} className={`relative aspect-square snap-start overflow-hidden rounded-3xl bg-tint lg:w-full ${images.length > 1 ? 'w-[88%] shrink-0 sm:w-[70%]' : 'w-full'}`}><CmsImage image={image} fill sizes="(min-width: 1280px) 672px, (min-width: 1024px) 55vw, 100vw" loading={i ? 'lazy' : 'eager'} /></div>)}
        </div>
        <div className="lg:sticky lg:top-10 lg:self-start lg:py-4">
          <div className="flex flex-wrap items-center gap-3 text-sm text-muted">
            {product.category && <p {...editable(product, 'category')}>{product.category}</p>}
            <ProductLabel product={product} />
          </div>
          <h1 className="mt-3 text-balance text-4xl font-semibold leading-[1.05] tracking-[-0.03em] sm:text-5xl" {...editable(product, 'title')}>{product.title}</h1>
          <p className="mt-3 text-xl" {...editable(product, 'price')}>{price(product.price)}</p>
          {product.summary && <p className="mt-6 max-w-md text-pretty text-lg text-muted" {...editable(product, 'summary')}>{product.summary}</p>}
          <AddToCart id={product._id} soldOut={!!product.soldOut} options={(product.options ?? []).map((o) => ({ name: o.name ?? '', values: o.values ?? [] }))} />
          {!!product.details?.length && <div className="mt-10 max-w-md border-t border-line pt-8 text-[15px]" {...editable(product, 'details')}><RichText value={product.details} className="leading-relaxed" /></div>}
        </div>
      </article>
      {more.length > 0 && (
        <section className="mt-24 sm:mt-32">
          <h2 className="mb-7 text-2xl font-semibold tracking-tight">More to look at</h2>
          <ul className={grid}>{more.map((p) => <li key={p._id}><ProductCard product={p} /></li>)}</ul>
        </section>
      )}
    </>
  )
}
