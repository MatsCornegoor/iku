import type { ComponentType, ReactNode } from 'react'
import type { Path } from '../paths.js'
import type { CurrentUser, Rule } from './rule.js'

export interface ConditionalContext {
  document: Record<string, any>
  parent: any
  value: any
  currentUser?: CurrentUser
}
export type Conditional = boolean | ((context: ConditionalContext) => boolean)
export type ValidationBuilder = (rule: Rule) => Rule | Rule[] | undefined

/** Props given to a custom `components.input`. Call `renderDefault()` to wrap the built-in input. */
export interface InputProps<T = any> {
  id: string
  type: SchemaType
  value: T | undefined
  path: Path
  readOnly: boolean
  invalid: boolean
  onChange: (value: T | undefined) => void
  renderDefault: () => ReactNode
}

/** Wraps a whole field: label, description, messages and input. `children` is the input. */
export interface FieldProps {
  id: string
  name: string
  type: SchemaType
  value: any
  path: Path
  children: ReactNode
  renderDefault: () => ReactNode
}
/** Wraps one array item, as shown in its list. */
export interface ItemProps { type: SchemaType; value: any; path: Path; index: number; children: ReactNode; renderDefault: () => ReactNode }
export interface PreviewProps { type: SchemaType; value: any; title: string; subtitle?: string; imageUrl?: string; renderDefault: () => ReactNode }

/** Replace or wrap any part of the form. Works per type, and for the whole studio through `form.components`. */
export interface FormComponents {
  input?: ComponentType<InputProps>
  field?: ComponentType<FieldProps>
  item?: ComponentType<ItemProps>
  preview?: ComponentType<PreviewProps>
}

export interface BaseDefinition {
  title?: string
  description?: string
  hidden?: Conditional
  readOnly?: Conditional
  validation?: ValidationBuilder
  /** A value, or a function called with `{ currentUser }` when the document or item is created. */
  initialValue?: unknown
  components?: FormComponents
  /** An icon component, for example from `lucide-react`, or an emoji. */
  icon?: string | ComponentType<any>
}

export type ListOption = string | number | { title: string; value: string | number }
export interface PreviewValue { title?: string; subtitle?: string; media?: any }
export interface PreviewConfig {
  /** Field paths; one reference may be followed, e.g. `author.name`. */
  select?: Record<string, string>
  prepare?: (selection: Record<string, any>) => PreviewValue
}

interface FieldsShape {
  fields: FieldDefinition[]
  groups?: { name: string; title?: string; default?: boolean }[]
  fieldsets?: { name: string; title?: string; description?: string; options?: { columns?: 1 | 2; collapsible?: boolean; collapsed?: boolean } }[]
  preview?: PreviewConfig
}

export interface StringDefinition extends BaseDefinition { type: 'string'; options?: { list?: ListOption[]; layout?: 'radio' | 'dropdown'; placeholder?: string } }
export interface TextDefinition extends BaseDefinition { type: 'text'; rows?: number }
export interface NumberDefinition extends BaseDefinition { type: 'number'; options?: { list?: ListOption[]; layout?: 'radio' | 'dropdown'; step?: number } }
export interface SimpleDefinition extends BaseDefinition { type: 'boolean' | 'date' | 'datetime' | 'email' | 'geopoint'; options?: Record<string, unknown> }
export interface UrlDefinition extends BaseDefinition { type: 'url'; options?: { allowRelative?: boolean; schemes?: string[] } }
export interface SlugDefinition extends BaseDefinition { type: 'slug'; options?: {
  source?: string | ((doc: any) => string); maxLength?: number; slugify?: (input: string) => string
  /** Published slugs are unique per type. Name a field, such as `language`, to only compare documents with the same value there; `false` allows duplicates. */
  unique?: false | string
} }
export interface ImageDefinition extends BaseDefinition { type: 'image'; fields?: FieldDefinition[]; options?: { hotspot?: boolean; accept?: string } }
export interface FileDefinition extends BaseDefinition { type: 'file'; fields?: FieldDefinition[]; options?: { accept?: string } }
export interface ReferenceDefinition extends BaseDefinition { type: 'reference'; to: { type: string } | { type: string }[]; weak?: boolean; options?: {
  /** As JSON, or in GROQ with `filterParams`. */
  filter?: Filter | string; filterParams?: Record<string, unknown>
} }
export interface ObjectDefinition extends BaseDefinition, FieldsShape { type: 'object'; options?: { collapsible?: boolean; collapsed?: boolean; columns?: 1 | 2 } }
export interface ArrayDefinition extends BaseDefinition { type: 'array'; of: ArrayMember[]; options?: {
  list?: ListOption[]
  /** `grid` is accepted for Sanity schemas, but shows rows like `list`. */
  layout?: 'list' | 'tags' | 'grid'; sortable?: boolean
} }
export interface BlockDefinition extends BaseDefinition {
  type: 'block'
  styles?: { title: string; value: string }[]
  lists?: { title: string; value: string }[]
  marks?: { decorators?: { title: string; value: string }[]; annotations?: (ObjectDefinition & { name: string })[] }
  /** Inline objects. */
  of?: ArrayMember[]
}
/** Uses another named type from the schema, optionally overriding presentation and rules. */
export interface AliasDefinition extends BaseDefinition { type: string & {}; options?: Record<string, unknown> }

export type AnyDefinition =
  | StringDefinition | TextDefinition | NumberDefinition | SimpleDefinition | UrlDefinition | SlugDefinition
  | ImageDefinition | FileDefinition | ReferenceDefinition | ObjectDefinition | ArrayDefinition | BlockDefinition | AliasDefinition
export type FieldDefinition = AnyDefinition & {
  name: string; group?: string | string[]; fieldset?: string
  /** Keeps a field of a document away from the site: it is not in `fetchContent`, GROQ, the public API or search. Editors see it, the assistant and MCP do not. Not meant for references: `references` in a query still finds those. */
  private?: boolean
}
export type ArrayMember = AnyDefinition & { name?: string }

export interface DocumentDefinition extends BaseDefinition, FieldsShape {
  type: 'document'
  name: string
  orderings?: { name: string; title: string; by: { field: string; direction: 'asc' | 'desc' }[] }[]
  /** Set to false to keep this type out of the public content API. */
  publicApi?: boolean
  /** `false` keeps documents of this type away from the assistant and from apps that connect over MCP. For personal data. */
  ai?: boolean
}
export type NamedDefinition = DocumentDefinition | (AnyDefinition & { name: string })

export const KINDS = ['string', 'text', 'number', 'boolean', 'date', 'datetime', 'url', 'email', 'slug', 'geopoint', 'image', 'file', 'reference', 'object', 'array', 'block', 'document'] as const
export type Kind = (typeof KINDS)[number]

/** A definition with aliases resolved and defaults filled in. */
export interface SchemaType extends Omit<BaseDefinition, 'validation'> {
  name: string
  title: string
  kind: Kind
  validation: ValidationBuilder[]
  options: Record<string, any>
  fields: SchemaField[]
  groups: NonNullable<FieldsShape['groups']>
  fieldsets: NonNullable<FieldsShape['fieldsets']>
  of: SchemaType[]
  to: string[]
  weak: boolean
  rows?: number
  preview?: PreviewConfig
  orderings: NonNullable<DocumentDefinition['orderings']>
  publicApi: boolean
  ai: boolean
  styles: { title: string; value: string }[]
  lists: { title: string; value: string }[]
  decorators: { title: string; value: string }[]
  annotations: SchemaType[]
}
export interface SchemaField { name: string; groups: string[]; fieldset?: string; private: boolean; type: SchemaType }

export type FilterOperators = {
  eq?: Scalar; ne?: Scalar; gt?: Scalar; gte?: Scalar; lt?: Scalar; lte?: Scalar
  in?: Scalar[]; contains?: Scalar; match?: string; defined?: boolean
}
export type Scalar = string | number | boolean | null
/** `{ field: value }` or `{ field: { gte: 1 } }`. Conditions are combined with AND. */
export type Filter = Record<string, Scalar | FilterOperators>
