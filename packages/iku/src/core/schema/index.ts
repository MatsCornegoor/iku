import type { ArrayMember, DocumentDefinition, FieldDefinition, NamedDefinition } from './types.js'

export * from './types.js'
export * from './rule.js'
export * from './compile.js'
export * from './validate.js'
export * from './permissions.js'

/** Identity helpers: they only add type checking and autocomplete. */
export const defineType = <const T extends NamedDefinition>(definition: T): T => definition
export const defineDocument = (definition: Omit<DocumentDefinition, 'type'>): DocumentDefinition => ({ type: 'document', ...definition })
export const defineField = <const T extends FieldDefinition>(definition: T): T => definition
export const defineArrayMember = <const T extends ArrayMember>(definition: T): T => definition
