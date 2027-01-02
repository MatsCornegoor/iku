import type { Path } from './paths.js'

/** Messages between the site in the preview frame and the presentation tool around it. */
export interface EditTarget { id: string; type: string; path: Path }
export type PreviewMessage =
  | { source: 'iku-cms'; kind: 'page'; path: string; title: string; main: EditTarget | null; documents: { id: string; type: string }[]; /** What is marked, by `fieldKey`. */ fields: string[] }
  | { source: 'iku-cms'; kind: 'edit'; target: EditTarget }
export type StudioMessage =
  | { source: 'iku-cms'; kind: 'overlays'; on: boolean }
  /** What editors call the `fields` of the page. */
  | { source: 'iku-cms'; kind: 'titles'; titles: Record<string, string> }

/** One name for a field in all documents of a type and all items of a list, such as `page/sections/heading`. */
export const fieldKey = ({ type, path }: EditTarget) => [type, ...path.filter((p) => typeof p === 'string')].join('/')

/**
 * Marks an element as showing a field, so that clicking it in the presentation tool opens that field:
 * `<h1 {...editable(post, 'title')}>`. Adds nothing on published pages.
 */
export function editable(document: Record<string, any> | null | undefined, ...path: Path): { 'data-cms-edit'?: string } {
  if (!document?._editable) return {}
  return { 'data-cms-edit': JSON.stringify({ id: document._id, type: document._type, path } satisfies EditTarget) }
}

/** For pages without `editable`: which document a preview was opened for. Kept in the tab, only for that page. */
const PREVIEWED = 'iku.previewed'
export function rememberPreviewed(tab: Window, path: string, id: string) {
  try { tab.sessionStorage.setItem(PREVIEWED, JSON.stringify({ path: new URL(path, location.origin).pathname, id })) } catch { /* The bar then only says that these are drafts. */ }
}
export function previewed(pathname: string): string | undefined {
  try {
    const { path, id } = JSON.parse(sessionStorage.getItem(PREVIEWED) ?? '{}')
    return path === pathname && typeof id === 'string' ? id : undefined
  } catch { return undefined }
}
