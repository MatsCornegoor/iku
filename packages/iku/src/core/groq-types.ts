import type { IkuDocuments, IkuQueries, SanityQueries } from '../index.js'
import type { ContentDocument } from './content-store.js'

/** The result type of a query that is listed in `IkuQueries` or `SanityQueries`, and `any` for others. */
export type GroqResult<Query extends string> = Query extends keyof IkuQueries ? IkuQueries[Query] : Query extends keyof SanityQueries ? SanityQueries[Query] : any

declare const target: unique symbol
/** A reference as it is stored. `To` only exists in types: the document types it can lead to. */
export interface Reference<To extends string = string, Type extends string = 'reference'> { _type: Type; _ref: string; _weak?: boolean; [target]?: To }

/** The part of an image to keep in view, and the part that is shown. Numbers from 0 to 1. */
export interface ImageHotspot { _type?: 'sanity.imageHotspot'; x: number; y: number; width?: number; height?: number }
export interface ImageCrop { _type?: 'sanity.imageCrop'; top: number; bottom: number; left: number; right: number }

/** What `fetchContent({ type })` adds to the `asset` of an image or file. */
export interface FileData {
  url: string; mimeType: string; size: number
  filename?: string; width?: number; height?: number; title?: string; alt?: string; description?: string; credit?: string; tags?: string[]
}

/** What is left of the paths once `Key` is passed. An empty text is the end of one. */
type After<Path extends string, Key> = Path extends Key ? '' : Path extends `${infer Head}.${infer Rest}` ? (Head extends Key ? Rest : never) : never
type Target<To extends string, Path extends string> = To extends keyof IkuDocuments ? Expanded<IkuDocuments[To], Exclude<Path, ''>> : ContentDocument

/** Stored content as the JSON form of `fetchContent` gives it: files with their address, and documents in place of the references at `Path`. */
export type Expanded<T, Path extends string = never> =
  T extends readonly (infer Item)[] ? Expanded<Item, Path>[]
    : T extends Reference<infer To, string>
      ? To extends 'sanity.imageAsset' | 'sanity.fileAsset' ? T & FileData
        : '' extends Path ? (T extends { _key: string } ? Target<To, Path> & { _key: string } : Target<To, Path>) | null : T
      : T extends object ? { [Key in keyof T as Exclude<Key, '_rev'>]: Expanded<T[Key], After<Path, Key>> } : T

/** One document from `fetchContent({ type, expand })`. Any fields, unless types were made and `type` and `expand` are written out. */
export type ContentResult<Type extends string, Path extends string = never> =
  string extends Path ? ContentDocument : Type extends keyof IkuDocuments ? Expanded<IkuDocuments[Type], Path> : ContentDocument
