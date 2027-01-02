import { startCase } from '../core/names.js'
import type { Schema } from '../core/schema/index.js'

/** What editors call the fields that are marked in the website, by `fieldKey`. */
export function titlesOf(schema: Schema, keys: string[]): Record<string, string> {
  return Object.fromEntries(keys.flatMap((key) => {
    const title = titleOf(schema, key)
    return title ? [[key, title]] : []
  }))
}

function titleOf(schema: Schema, key: string): string | undefined {
  const [name, ...path] = key.split('/')
  const document = schema.getDocument(name)
  let title = document?.title
  let types = document ? [document] : []
  for (const step of path) {
    const fields = types.flatMap((t) => (t.kind === 'array' ? t.of : [t])).flatMap((t) => t.fields).filter((f) => f.name === step)
    // Such as the file of an image: editors see that as one field.
    if (!fields.length) break
    // The address does not say which kind of item it is in, and those may have other titles for it.
    title = fields.every((f) => f.type.title === fields[0].type.title) ? fields[0].type.title : startCase(step)
    types = fields.map((f) => f.type)
  }
  return title
}
