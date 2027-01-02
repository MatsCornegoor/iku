import { describe, expect, it } from 'vitest'
import { getAt, pathToString, setAt } from '@/core/paths'
import { compileSchema, defineType, initialValueOf, type NamedDefinition, SchemaError, validateDocument } from '@/core/schema'
import config from '../../../apps/demo/src/iku.config'

const messages = async (types: NamedDefinition[], doc: Record<string, unknown>) =>
  (await validateDocument(compileSchema(types), doc)).markers.map((m) => `${m.level} ${pathToString(m.path)}: ${m.message}`)
const doc = (fields: any[]): NamedDefinition => ({ name: 'thing', type: 'document', fields })

describe('paths', () => {
  const root = { list: [{ _key: 'a', n: 1 }, { _key: 'b', n: 2 }], other: {} }
  it('addresses array items by key', () => {
    const next = setAt(root, ['list', { _key: 'b' }, 'n'], 5)
    expect(getAt(next, ['list', { _key: 'b' }, 'n'])).toBe(5)
    expect(next.list[0]).toBe(root.list[0])
    expect(root.list[1].n).toBe(2)
  })
  it('removes keys and items when set to undefined', () => {
    expect(setAt({ a: 1, b: 2 }, ['a'], undefined)).toEqual({ b: 2 })
    expect(setAt(root, ['list', { _key: 'a' }], undefined).list).toEqual([{ _key: 'b', n: 2 }])
  })
  it('ignores writes to an item that was removed', () => {
    expect(setAt(root, ['list', { _key: 'gone' }, 'n'], 9)).toBe(root)
  })
  it('creates missing parents', () => expect(setAt({}, ['a', 'b'], 1)).toEqual({ a: { b: 1 } }))
})

describe('compileSchema', () => {
  it('accepts the example config', () => expect(config.schema.documentTypes.map((t) => t.name)).toContain('post'))
  it('reports every problem with its location', () => {
    const run = () => compileSchema([
      doc([{ name: 'a', type: 'nope' }, { name: 'a', type: 'string' }, { name: 'r', type: 'reference', to: { type: 'missing' } }, { name: 'l', type: 'array', of: [{ type: 'string' }, { type: 'image' }] }]),
    ])
    expect(run).toThrow(SchemaError)
    try { run() } catch (error) {
      expect((error as SchemaError).problems).toEqual([
        'thing.a: unknown type "nope"', 'thing.a: defined twice',
        'thing.r: reference target "missing" is not a document type', 'thing.l: an array holds either plain values or objects, not both',
      ])
    }
  })
  it('supports recursive types', () => {
    const schema = compileSchema([
      { name: 'node', type: 'object', fields: [{ name: 'label', type: 'string', initialValue: 'x' }, { name: 'children', type: 'array', of: [{ type: 'node' }] }] },
      doc([{ name: 'root', type: 'node' }]),
    ])
    const node = schema.getDocument('thing')!.fields[0].type
    expect(node.fields[1].type.of[0].fields[0].name).toBe('label')
    expect(initialValueOf(schema.getDocument('thing')!)).toEqual({ root: { label: 'x' } })
  })
  it('merges overrides on an alias without changing the original', () => {
    const schema = compileSchema([
      defineType({ name: 'short', type: 'string', title: 'Short', validation: (r) => r.max(3) }),
      doc([{ name: 'a', type: 'short', title: 'A', validation: (r: any) => r.required() }]),
    ])
    expect(schema.getDocument('thing')!.fields[0].type).toMatchObject({ title: 'A', kind: 'string' })
    expect(schema.getDocument('thing')!.fields[0].type.validation).toHaveLength(2)
    expect(schema.get('short')!.validation).toHaveLength(1)
  })
})

describe('validateDocument', () => {
  it('checks required, limits and levels', async () => {
    expect(await messages([doc([
      { name: 'a', type: 'string', validation: (r: any) => r.required() },
      { name: 'b', type: 'string', validation: (r: any) => [r.min(3), r.max(1).warning('Long')] },
      { name: 'c', type: 'array', of: [{ type: 'string' }], validation: (r: any) => r.unique().max(1) },
    ])], { _type: 'thing', b: 'xy', c: ['q', 'q'] })).toEqual([
      'error a: Required', 'error b: Must be at least 3 characters', 'warning b: Long', 'error c: Items must be unique', 'error c: Must be at most 1 items',
    ])
  })
  it('compares with sibling fields and runs async custom rules', async () => {
    expect(await messages([doc([
      { name: 'start', type: 'date' }, { name: 'end', type: 'date', validation: (r: any) => r.min(r.valueOfField('start')) },
      { name: 'x', type: 'number', validation: (r: any) => r.custom(async (v: number) => v === 1 || 'Not one') },
    ])], { _type: 'thing', start: '2026-05-02', end: '2026-05-01', x: 2 })).toEqual(['error end: Must be at least 2026-05-02', 'error x: Not one'])
  })
  it('refuses days that do not exist', async () => {
    const types = [doc([{ name: 'day', type: 'date' }, { name: 'moment', type: 'datetime' }])]
    expect(await messages(types, { _type: 'thing', day: '2026-02-31', moment: '2026-02-31T09:00:00.000Z' })).toEqual(['error day: Expected a date', 'error moment: Expected a date and time'])
    expect(await messages(types, { _type: 'thing', day: '2028-02-29', moment: '2026-12-31T23:30:00-05:00' })).toEqual([])
  })
  it('skips hidden fields and required fields inside an empty optional object', async () => {
    expect(await messages([doc([
      { name: 'mode', type: 'string' },
      { name: 'secret', type: 'string', hidden: ({ document }: any) => document.mode !== 'x', validation: (r: any) => r.required() },
      { name: 'box', type: 'object', fields: [{ name: 'must', type: 'string', validation: (r: any) => r.required() }, { name: 'opt', type: 'string' }] },
    ])], { _type: 'thing' })).toEqual([])
  })
  it('treats an object holding only its defaults as empty, unless it is a list item', async () => {
    const button = { name: 'button', type: 'object', fields: [{ name: 'kind', type: 'string', initialValue: 'page' }, { name: 'label', type: 'string', validation: (r: any) => r.required() }] }
    const types = [doc([button, { name: 'list', type: 'array', of: [button] }])]
    expect(await messages(types, { _type: 'thing', button: { kind: 'page' } })).toEqual([])
    expect(await messages(types, { _type: 'thing', button: { kind: 'url' }, list: [{ _type: 'button', _key: 'k', kind: 'page' }] }))
      .toEqual(['error button.label: Required', 'error list[_key=="k"].label: Required'])
  })
  it('rejects wrong shapes, unknown members and script URLs', async () => {
    expect(await messages([doc([
      { name: 'n', type: 'number' }, { name: 'u', type: 'url' }, { name: 's', type: 'slug' },
      { name: 'l', type: 'array', of: [{ name: 'known', type: 'object', fields: [{ name: 'x', type: 'string' }] }] },
      { name: 'body', type: 'array', of: [{ type: 'block' }] },
    ])], {
      _type: 'thing', n: '1', u: 'javascript:alert(1)', s: { _type: 'slug', current: 'Not A Slug' }, l: [{ _key: 'k', _type: 'other' }],
      body: [{ _type: 'block', _key: 'b', style: 'normal', children: [], markDefs: [{ _type: 'link', _key: 'm', href: 'javascript:alert(1)' }] }],
    })).toEqual([
      'error n: Expected a number', 'error u: Enter a full URL starting with http://, https://',
      'error s.current: Use no spaces, question marks or #', 'error l[_key=="k"]: "other" is not allowed here',
      'error body[_key=="b"].markDefs[_key=="m"].href: Enter a full URL starting with http://, https://, mailto:, tel:',
    ])
  })
})
