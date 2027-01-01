import { type ExprNode, type SchemaType as GroqSchema, typeEvaluate, type TypeNode } from 'groq-js'

/**
 * Finds fields and types that do not exist. For groq-js a missing field is simply `null`, so each
 * field in a query is asked for by itself, in the same place, to see if it can ever be something else.
 * All typing is still done by `typeEvaluate`; this only takes queries apart and builds smaller ones.
 */
type Node = Record<string, any> & { type: string }
type Wrap = (node: Node) => Node
export interface Missing { /** The name as it is in the query. */ name: string; message: string }

/** Not a name that a field can have. */
const MARK = '\0'
const THIS: Node = { type: 'This' }
const object = (values: Record<string, Node>): Node => ({ type: 'Object', attributes: Object.entries(values).map(([name, value]) => ({ type: 'ObjectAttributeValue', name, value })) })
const isNode = (value: unknown): value is Node => typeof value === 'object' && value !== null
const isTypeName = (node: Node) => node.type === 'AccessAttribute' && node.name === '_type' && !node.base

/** The conditions of a filter that are only about the type. Others, such as `!defined(x)`, would hide that a field exists. */
function typeConditions(node: Node): Node | undefined {
  if (node.type === 'Group') return typeConditions(node.base)
  if (node.type === 'And') {
    const [left, right] = [typeConditions(node.left), typeConditions(node.right)]
    return left && right ? { ...node, left, right } : left ?? right
  }
  if (node.type === 'Or') {
    const [left, right] = [typeConditions(node.left), typeConditions(node.right)]
    return left && right ? { ...node, left, right } : undefined
  }
  return node.type === 'OpCall' && (isTypeName(node.left) || isTypeName(node.right)) ? node : undefined
}
function simplify(value: any): any {
  if (Array.isArray(value)) return value.map(simplify)
  if (!isNode(value)) return value
  const node = Object.fromEntries(Object.entries(value).map(([k, v]) => [k, simplify(v)])) as Node
  if (node.type === 'Filter') {
    const expr = typeConditions(node.expr)
    return expr ? { ...node, expr } : { type: 'ArrayCoerce', base: node.base }
  }
  if (node.type === 'SelectAlternative' || node.type === 'ObjectConditionalSplat') return { ...node, condition: typeConditions(node.condition) ?? { type: 'Parameter', name: 'any' } }
  return node
}

/** Every shape that is found at `key`, anywhere in a type. */
function shapesAt(node: TypeNode, key: string): TypeNode[] {
  if (node.type === 'union') return node.of.flatMap((n) => shapesAt(n, key))
  if (node.type === 'array') return shapesAt(node.of, key)
  if (node.type !== 'object') return []
  return node.attributes[key] ? [node.attributes[key].value] : Object.values(node.attributes).flatMap((a) => shapesAt(a.value, key))
}
const members = (node: TypeNode): TypeNode[] => (node.type === 'union' ? node.of.flatMap(members) : [node])
const nothing = (nodes: TypeNode[]) => nodes.every((n) => n.type === 'null')

/** The name that was probably meant: at most two letters off, and one in very short names. */
function closest(name: string, names: string[]): string | undefined {
  const distance = (a: string, b: string) => {
    let row = Array.from({ length: b.length + 1 }, (_, i) => i)
    for (let i = 1; i <= a.length; i++) row = row.reduce<number[]>((next, above, j) => [...next, j ? Math.min(above + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)) : i], [])
    return row[b.length]
  }
  return names.map((n) => [distance(name.toLowerCase(), n.toLowerCase()), n] as const).filter(([d]) => d <= (name.length < 4 ? 1 : 2)).sort(([a], [b]) => a - b)[0]?.[1]
}

export function findMissing(tree: ExprNode, schema: GroqSchema): Missing[] {
  const found = new Map<string, Missing>()
  const documents = schema.flatMap((s) => (s.type === 'document' ? [s.name] : []))
  /** Questions about the types that nodes can have where `wrap` puts them. Those for the same place are asked together. */
  const questions = new Map<Wrap, { nodes: Node[]; then: (...types: TypeNode[][]) => void }[]>()
  const ask = (wrap: Wrap, nodes: Node[], then: (...types: TypeNode[][]) => void) => { questions.set(wrap, [...(questions.get(wrap) ?? []), { nodes, then }]) }
  function answer() {
    for (const [wrap, asked] of questions) {
      const values = object(Object.fromEntries(asked.flatMap(({ nodes }, i) => nodes.map((n, j) => [`${i} ${j}`, n]))))
      const shapes = shapesAt(typeEvaluate(wrap(object({ [MARK]: values })) as ExprNode, schema), MARK).flatMap(members)
      const typesOf = (key: string) => shapes.flatMap((s) => (s.type === 'object' && s.attributes[key] ? members(s.attributes[key].value) : []))
      asked.forEach(({ nodes, then }, i) => then(...nodes.map((_, j) => typesOf(`${i} ${j}`))))
    }
  }

  function checkField(node: Node, value: TypeNode[], base: TypeNode[]) {
    // Without anything to take it from, the mistake is earlier in the query, or nothing is known.
    if (!value.length || !nothing(value) || nothing(base) || base.some((b) => b.type === 'unknown')) return
    const objects = base.flatMap((b) => (b.type === 'object' ? [b] : []))
    const names = [...new Set(objects.flatMap((o) => Object.keys(o.attributes)))]
    const types = [...new Set(objects.flatMap((o) => { const t = o.attributes._type?.value; return t?.type === 'string' && t.value ? [t.value] : [] }))]
    const isReference = objects.length > 0 && objects.every((o) => o.dereferencesTo !== undefined)
    const meant = closest(node.name, names)
    const where = !objects.length ? ': this is not an object' : types.length && types.length < 4 ? ` in ${types.map((t) => `"${t}"`).join(', ')}` : ' here'
    const advice = isReference ? `. Follow the reference first: ->${node.name}` : meant ? `. Did you mean "${meant}"?` : ''
    found.set(`${node.name} ${where}`, { name: node.name, message: `The field "${node.name}" does not exist${where}${advice}` })
  }

  function checkType(value: Node, types: TypeNode[]) {
    const wanted = (value.type === 'Array' ? value.elements.map((e: Node) => e.value) : [value]).flatMap((v: Node) => (v.type === 'Value' && typeof v.value === 'string' ? [v.value] : [])) as string[]
    if (!types.length || types.some((t) => t.type !== 'string' && t.type !== 'null') || types.some((t) => t.type === 'string' && t.value === undefined)) return
    const known = types.flatMap((t) => (t.type === 'string' ? [t.value!] : []))
    for (const name of wanted) {
      if (known.includes(name)) continue
      const meant = closest(name, known)
      const where = known.some((k) => documents.includes(k)) ? 'There is no document type' : 'Nothing here has the type'
      found.set(`_type ${name}`, { name, message: `${where} "${name}"${meant ? `. Did you mean "${meant}"?` : ''}` })
    }
  }

  /** `wrap` puts a node where this one is. `wide` does too, without limiting the types first. */
  function walk(node: unknown, wrap: Wrap, wide: Wrap = wrap) {
    if (Array.isArray(node)) { for (const n of node) walk(n, wrap, wide); return }
    if (!isNode(node)) return
    /** Once for each item of a list. */
    const each = (base: Node): Wrap => (e) => wrap({ type: 'Map', base: simplify(base), expr: { type: 'Projection', base: THIS, expr: e } })
    switch (node.type) {
      case 'AccessAttribute': { const field = simplify(node); ask(wrap, [field, field.base ?? THIS], (value, base) => checkField(node, value, base)); break }
      case 'OpCall':
        if (node.op === '==' || node.op === '!=' || node.op === 'in') {
          if (isTypeName(node.left)) ask(wide, [node.left], (types) => checkType(node.right, types))
          else if (isTypeName(node.right)) ask(wide, [node.right], (types) => checkType(node.left, types))
        }
        break
      case 'Filter': walk(node.base, wrap); walk(node.expr, each(node), each(node.base)); return
      case 'Map': case 'FlatMap': walk(node.base, wrap); walk(node.expr, (e) => wrap({ ...node, base: simplify(node.base), expr: e } as Node)); return
      case 'Projection': walk(node.base, wrap); walk(node.expr, (e) => wrap({ ...node, base: simplify(node.base), expr: e } as Node)); return
      case 'PipeFuncCall': walk(node.base, wrap); walk(node.args, each(node.base)); return
      case 'SelectAlternative': case 'ObjectConditionalSplat': {
        const { condition } = simplify(node)
        walk(node.condition, wrap)
        walk(node.value, (e) => wrap({ type: 'Select', alternatives: [{ type: 'SelectAlternative', condition, value: e }] }))
        return
      }
    }
    for (const child of Object.values(node)) walk(child, wrap, wide)
  }
  walk(tree, (e) => e)
  answer()
  return [...found.values()]
}
