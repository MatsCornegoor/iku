/* eslint-disable */
// Made by `npx iku-cms types`. Do not edit: run it again after changing content types or queries.
//
// Fields of your own can always be missing, required ones too: previews show unfinished drafts.
// A reference that is followed can give null, for example in a draft or when it is weak.
import type { ImageCrop, ImageHotspot, Reference } from 'iku-cms'

export type Product = {
  _id: string
  _type: "product"
  _createdAt: string
  _updatedAt: string
  _publishedAt: string | null
  _rev: string
  title?: string
  slug?: {
    _type: "slug"
    current?: string
  }
  price?: number
  soldOut?: boolean
  label?: string
  summary?: string
  images?: {
    _type: "image"
    asset?: Reference<"sanity.imageAsset">
    hotspot?: ImageHotspot
    crop?: ImageCrop
    alt?: string
    _key: string
  }[]
  category?: "Desk" | "Paper" | "Wear"
  options?: {
    _type: "option"
    name?: string
    values?: string[]
    _key: string
  }[]
  details?: RichText
  seo?: Seo
  language?: "en" | "nl"
  translationGroup?: string
}

export type Page = {
  _id: string
  _type: "page"
  _createdAt: string
  _updatedAt: string
  _publishedAt: string | null
  _rev: string
  title?: string
  slug?: {
    _type: "slug"
    current?: string
  }
  sections?: ({
    _type: "hero"
    heading?: string
    intro?: string
    image?: {
      _type: "image"
      asset?: Reference<"sanity.imageAsset">
      hotspot?: ImageHotspot
      crop?: ImageCrop
      alt?: string
    }
    button?: CallToAction
    _key: string
  } | {
    _type: "featuredProducts"
    heading?: string
    products?: (Reference<"product"> & { _key: string })[]
    button?: CallToAction
    _key: string
  } | {
    _type: "productList"
    heading?: string
    _key: string
  } | {
    _type: "textSection"
    body?: RichText
    _key: string
  } | {
    _type: "imageWithText"
    image?: {
      _type: "image"
      asset?: Reference<"sanity.imageAsset">
      hotspot?: ImageHotspot
      crop?: ImageCrop
      alt?: string
    }
    side?: "left" | "right"
    label?: string
    text?: string
    button?: CallToAction
    _key: string
  } | {
    _type: "textStrip"
    texts?: string[]
    _key: string
  } | {
    _type: "latestPosts"
    heading?: string
    count?: number
    _key: string
  } | {
    _type: "contactForm"
    heading?: string
    intro?: string
    form?: Reference<"form">
    _key: string
  })[]
  seo?: Seo
  language?: "en" | "nl"
  translationGroup?: string
}

export type Post = {
  _id: string
  _type: "post"
  _createdAt: string
  _updatedAt: string
  _publishedAt: string | null
  _rev: string
  title?: string
  slug?: {
    _type: "slug"
    current?: string
  }
  excerpt?: string
  cover?: {
    _type: "image"
    asset?: Reference<"sanity.imageAsset">
    hotspot?: ImageHotspot
    crop?: ImageCrop
    alt?: string
  }
  body?: RichText
  author?: Reference<"author">
  categories?: (Reference<"category"> & { _key: string })[]
  tags?: string[]
  featured?: boolean
  publishedAt?: string
  revisedAt?: string
  seo?: Seo
  language?: "en" | "nl"
  translationGroup?: string
}

export type Author = {
  _id: string
  _type: "author"
  _createdAt: string
  _updatedAt: string
  _publishedAt: string | null
  _rev: string
  name?: string
  photo?: {
    _type: "image"
    asset?: Reference<"sanity.imageAsset">
    hotspot?: ImageHotspot
    crop?: ImageCrop
  }
  bio?: string
  website?: string
}

export type Category = {
  _id: string
  _type: "category"
  _createdAt: string
  _updatedAt: string
  _publishedAt: string | null
  _rev: string
  title?: string
  description?: string
}

export type SiteSettings = {
  _id: string
  _type: "siteSettings"
  _createdAt: string
  _updatedAt: string
  _publishedAt: string | null
  _rev: string
  title?: string
  description?: string
  navigation?: (CallToAction & { _type: "callToAction"; _key: string })[]
  footerLinks?: (CallToAction & { _type: "callToAction"; _key: string })[]
  address?: string
  email?: string
}

export type Redirect = {
  _id: string
  _type: "redirect"
  _createdAt: string
  _updatedAt: string
  _publishedAt: string | null
  _rev: string
  slug?: string
  target?: "page" | "url"
  page?: Reference<"page" | "post" | "product">
  url?: string
  permanent?: boolean
}

export type Form = {
  _id: string
  _type: "form"
  _createdAt: string
  _updatedAt: string
  _publishedAt: string | null
  _rev: string
  title?: string
  questions?: {
    _type: "question"
    label?: string
    type?: "text" | "long" | "name" | "email" | "phone" | "choice" | "checkbox"
    choices?: string[]
    help?: string
    required?: boolean
    _key: string
  }[]
  button?: string
  success?: string
  keepDays?: number
  language?: "en" | "nl"
  translationGroup?: string
}

export type RichText = ({
  _type: "block"
  children: {
    _type: "span"
    text: string
    marks?: string[]
    _key: string
  }[]
  style?: "normal" | "h1" | "h2" | "h3" | "h4" | "h5" | "h6" | "blockquote"
  listItem?: "bullet" | "number"
  level?: number
  markDefs?: {
    _type: "link"
    href?: string
    _key: string
  }[]
  _key: string
} | {
  _type: "image"
  asset?: Reference<"sanity.imageAsset">
  hotspot?: ImageHotspot
  crop?: ImageCrop
  alt?: string
  caption?: string
  _key: string
})[]

export type Seo = {
  _type?: "seo"
  title?: string
  description?: string
  image?: {
    _type: "image"
    asset?: Reference<"sanity.imageAsset">
    hotspot?: ImageHotspot
    crop?: ImageCrop
  }
  noIndex?: boolean
}

export type CallToAction = {
  _type?: "callToAction"
  label?: string
  target?: "page" | "url"
  page?: Reference<"page" | "post" | "product">
  url?: string
}

declare module 'iku-cms' {
  /** Document types, for `fetchContent({ type })`. */
  interface IkuDocuments {
    product: Product
    page: Page
    post: Post
    author: Author
    category: Category
    siteSettings: SiteSettings
    redirect: Redirect
    form: Form
  }
  /** Results of queries, for `fetchContent(query)` and `client.fetch(query)`. */
  interface IkuQueries {}
}
