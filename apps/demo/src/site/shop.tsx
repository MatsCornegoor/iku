import Link from 'next/link'
import { editable, pathFor } from 'iku-cms'
import { fetchContent } from '@/iku'
import config from '@/iku.config'
import { AddToCart } from './cart'
import { ContentImage, RichText } from './content'
import { ProductFilter } from './filter'
import { price } from './price'

type Content = Record<string, any>

const allProducts = async (language?: string) =>
  (await fetchContent({ type: 'product', language, order: [{ field: 'title', direction: 'asc' }], limit: 200 })).items

/** What the cart needs to know: it only remembers ids, so prices are never old. */
export const catalogue = async () => (await allProducts()).map((product) => ({
  id: product._id, title: product.title as string, price: product.price as number, soldOut: !!product.soldOut, href: pathFor(config, product) ?? '/', image: product.images?.[0]?.asset?.url as string | undefined,
}))

function ProductCard({ product, large }: { product: Content; large?: boolean }) {
  return (
    <Link href={pathFor(config, product) ?? '#'} className="group flex h-full flex-col" {...editable(product, 'title')}>
      <div className={`overflow-hidden rounded-2xl bg-tint sm:rounded-3xl ${large ? 'aspect-square lg:aspect-auto lg:min-h-0 lg:flex-1' : 'aspect-square'}`}>
        <ContentImage image={product.images?.[0]} className="size-full object-cover transition-transform duration-700 ease-out group-hover:scale-[1.04] motion-reduce:transition-none" />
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
export function FeaturedProducts({ products = [] }: { products?: (Content | null)[] }) {
  return (
    <ul className={grid}>
      {products.filter((p) => p !== null).map((product, i) => <li key={product._key ?? product._id} className={i ? undefined : 'col-span-2 lg:row-span-2'}><ProductCard product={product} large={!i} /></li>)}
    </ul>
  )
}

/** Everything in the shop, with a filter. */
export async function ProductList({ language }: { language?: string }) {
  const products = await allProducts(language)
  return <ProductFilter className={grid} items={products.map((product) => ({ id: product._id, category: product.category, card: <ProductCard product={product} /> }))} />
}

export async function ProductPage({ product }: { product: Content }) {
  const others = (await allProducts(product.language)).filter((p) => p._id !== product._id && !p.soldOut)
  // The ones that come after this one, so that every product has other neighbours.
  const after = others.findIndex((p) => p.title > product.title)
  const more = [...others.slice(Math.max(0, after)), ...others.slice(0, Math.max(0, after))].slice(0, 4)
  const images: Content[] = product.images ?? []
  return (
    <>
      <article className="grid gap-x-16 gap-y-8 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
        {/* Side by side on a phone, below each other next to the text. */}
        <div role="group" aria-label="Pictures" className="-mx-5 flex snap-x snap-mandatory scroll-px-5 gap-3 overflow-x-auto px-5 [scrollbar-width:none] sm:-mx-8 sm:scroll-px-8 sm:px-8 lg:mx-0 lg:flex-col lg:gap-6 lg:overflow-visible lg:px-0" {...editable(product, 'images')}>
          {images.map((image, i) => <ContentImage key={image._key} image={image} eager={!i} className={`aspect-square snap-start rounded-3xl bg-tint object-cover lg:w-full ${images.length > 1 ? 'w-[88%] shrink-0 sm:w-[70%]' : 'w-full'}`} />)}
        </div>
        <div className="lg:sticky lg:top-10 lg:self-start lg:py-4">
          {product.category && <p className="text-sm text-muted" {...editable(product, 'category')}>{product.category}</p>}
          <h1 className="mt-2 text-balance text-4xl font-semibold leading-[1.05] tracking-[-0.03em] sm:text-5xl" {...editable(product, 'title')}>{product.title}</h1>
          <p className="mt-3 text-xl" {...editable(product, 'price')}>{price(product.price)}</p>
          {product.summary && <p className="mt-6 max-w-md text-pretty text-lg text-muted" {...editable(product, 'summary')}>{product.summary}</p>}
          <AddToCart id={product._id} soldOut={!!product.soldOut} options={(product.options ?? []).map((o: Content) => ({ name: o.name ?? '', values: o.values ?? [] }))} />
          {product.details?.length > 0 && <div className="mt-10 max-w-md border-t border-line pt-8 text-[15px]" {...editable(product, 'details')}><RichText value={product.details} className="leading-relaxed" /></div>}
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
