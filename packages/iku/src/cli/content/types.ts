/** What reading a folder gives, for the steps after it. */
import type { Json } from '../../core/content-store.js'
import type { Path } from '../../core/paths.js'
import type { ImageSize } from '../image-size.js'

export interface ContentProblem {
  /** The path in the folder. */
  file: string
  /** The id of the document. */
  document?: string
  /** Where in the document, such as `sections[0].heading`. */
  path?: string
  message: string
  fix?: string
}
/** A file in the folder that a document uses. The id comes from what is in it. */
export interface ContentFile {
  id: string; file: string; path: string; mimeType: string; size: number; dimensions?: ImageSize; alt?: string
}
export interface FoundReference { path: string; id: string; to: string[]; weak: boolean }
export interface FoundAsset { id: string; path: string; image: boolean; own: boolean }
/** The alternative text of an image whose field has no place for it, so it belongs to the file. */
export interface FileText { asset: string; alt: string; path: string }
export interface FolderDocument {
  id: string; type: string; file: string
  /** As it is stored, apart from `_id`. */
  content: Json
  references: FoundReference[]; assets: FoundAsset[]; texts: FileText[]
  /** Where something is wrong already, so that it is reported once. */
  failed: string[]
  /** The place in the file of a place in `content`. */
  locate: (path: Path) => { path: string; markdown?: string }
}
export interface ContentFolder {
  root: string; documents: FolderDocument[]; files: Map<string, ContentFile>
  errors: ContentProblem[]; warnings: ContentProblem[]
}
