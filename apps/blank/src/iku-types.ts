/* eslint-disable */
// Made by `npx iku-cms types`. Do not edit: run it again after changing content types or queries.
//
// Fields of your own can always be missing, required ones too: previews show unfinished drafts.
// A reference that is followed can give null, for example in a draft or when it is weak.
import type { ImageCrop, ImageHotspot, Reference } from 'iku-cms'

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
    button?: CallToAction
    image?: {
      _type: "image"
      asset?: Reference<"sanity.imageAsset">
      hotspot?: ImageHotspot
      crop?: ImageCrop
      alt?: string
    }
    _key: string
  } | {
    _type: "text"
    body?: RichText
    _key: string
  } | {
    _type: "columns"
    heading?: string
    items?: {
      _type: "column"
      title?: string
      text?: string
      _key: string
    }[]
    _key: string
  })[]
  seo?: Seo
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
  footer?: string
  notFound?: {
    _type?: "object"
    heading?: string
    text?: string
  }
}

export type CallToAction = {
  _type?: "callToAction"
  label?: string
  page?: Reference<"page">
  url?: string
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

declare module 'iku-cms' {
  /** Document types, for `fetchContent({ type })`. */
  interface IkuDocuments {
    page: Page
    siteSettings: SiteSettings
  }
  /** Results of queries, for `fetchContent(query)` and `client.fetch(query)`. */
  interface IkuQueries {}
}
