/** Array items are addressed by `_key`, so edits survive reordering. */
export type PathSegment = string | number | { _key: string }
export type Path = PathSegment[]

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

export function indexOfSegment(list: unknown[], segment: PathSegment): number {
  if (typeof segment === 'number') return segment
  if (typeof segment === 'string') return -1
  return list.findIndex((item) => isObject(item) && item._key === segment._key)
}

/** Reads the value at a path, or `undefined` where the path stops existing. */
export const getAt = (root: unknown, path: Path): unknown =>
  path.reduce<unknown>((value, segment) => {
    if (Array.isArray(value)) return value[indexOfSegment(value, segment)]
    return isObject(value) && typeof segment === 'string' ? value[segment] : undefined
  }, root)

/**
 * Immutable set; `undefined` removes the key. If the path runs through an array item that no
 * longer exists the root is returned unchanged, so late async writes (uploads) are dropped safely.
 */
export function setAt<T>(root: T, path: Path, value: unknown): T {
  if (path.length === 0) return value as T
  const [segment, ...rest] = path

  if (typeof segment !== 'string') {
    if (!Array.isArray(root)) return root
    const index = indexOfSegment(root, segment)
    if (index < 0 || index >= root.length) return root
    if (rest.length === 0 && value === undefined) return root.filter((_, i) => i !== index) as T
    const next = setAt(root[index], rest, value)
    return next === root[index] ? root : (root.with(index, next) as T)
  }

  const source: Record<string, unknown> = isObject(root) ? root : {}
  const next = setAt(source[segment], rest, value)
  if (next === source[segment] && isObject(root)) return root
  if (next === undefined) {
    const { [segment]: _removed, ...others } = source
    return others as T
  }
  return { ...source, [segment]: next } as T
}

export function pathToString(path: Path): string {
  return path.reduce<string>((out, segment) => {
    if (typeof segment === 'number') return `${out}[${segment}]`
    if (typeof segment === 'string') return out ? `${out}.${segment}` : segment
    return `${out}[_key=="${segment._key}"]`
  }, '')
}

export function randomKey(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => b.toString(16).padStart(2, '0')).join('')
}

export { isObject }
