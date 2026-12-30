import { getAt, isObject, type Path } from '../paths.js'

export type Level = 'error' | 'warning' | 'info'
export interface CurrentUser { id: string; email: string; name: string; role: 'admin' | 'editor' }

export interface ValidationContext {
  document: Record<string, unknown>
  parent: unknown
  path: Path
  currentUser?: CurrentUser
}

/** `true` or nothing when fine, otherwise a message. As an object it can also set the level. */
export type CheckResult = boolean | string | undefined | null | void | { message: string; level?: Level }
export interface UriOptions { scheme?: string | RegExp | (string | RegExp)[]; allowRelative?: boolean; relativeOnly?: boolean }
type Check = (value: any, context: ValidationContext) => CheckResult | Promise<CheckResult>
/** Reference to a sibling field, for rules such as `rule.min(rule.valueOfField('start'))`. */
export interface FieldReference { __field: string }

const LABELS = new Set(['_type', '_key'])
/** Nothing filled in yet. An object counts as empty while it only has its own labels, and a slug while it has no text. */
export const isEmptyValue = (value: unknown): boolean =>
  value == null || value === '' || (Array.isArray(value) ? !value.length
    : isObject(value) && Object.keys(value).every((key) => LABELS.has(key) || (value._type === 'slug' && key === 'current' && !value.current)))

const measure = (value: unknown): number | string =>
  typeof value === 'number' ? value : Array.isArray(value) ? value.length : String(value)

export function checkUri(value: string, { scheme = ['http', 'https'], allowRelative, relativeOnly }: UriOptions = {}): true | string {
  const schemes = [scheme].flat()
  if ((allowRelative || relativeOnly) && /^(\/(?!\/)|#|\?)/.test(value)) return true
  if (relativeOnly) return 'Enter an address on this site, starting with /'
  try {
    const found = new URL(value).protocol.slice(0, -1)
    if (schemes.some((s) => (typeof s === 'string' ? s.toLowerCase() === found : s.test(found)))) return true
  } catch { /* reported below */ }
  return `Enter a full URL starting with ${schemes.map((s) => (typeof s !== 'string' ? String(s) : s.startsWith('http') ? `${s}://` : `${s}:`)).join(', ')}`
}

/** Chainable, immutable validation rule. Return one, or an array to mix errors and warnings. */
export class Rule {
  private checks: Check[] = []
  private isRequired = false
  private level: Level = 'error'
  private message?: string
  /** Set by `uri()`; replaces the default check of url fields. */
  uriOptions?: UriOptions

  private clone(change: Partial<Record<'checks' | 'isRequired' | 'level' | 'message' | 'uriOptions', unknown>>): Rule {
    return Object.assign(new Rule(), this, change)
  }
  private add(check: Check): Rule {
    return this.clone({ checks: [...this.checks, check] })
  }

  valueOfField(name: string): FieldReference { return { __field: name } }
  required() { return this.clone({ isRequired: true }) }
  optional() { return this.clone({ isRequired: false }) }
  reset() { return new Rule() }
  info(message?: string) { return this.clone({ level: 'info', message }) }
  error(message?: string) { return this.clone({ level: 'error', message }) }
  warning(message?: string) { return this.clone({ level: 'warning', message }) }
  custom<T = any>(check: (value: T, context: ValidationContext) => CheckResult | Promise<CheckResult>) {
    return this.add(check as Check)
  }

  private compare(limit: number | string | FieldReference, ok: (a: number | string, b: number | string) => boolean, text: string) {
    return this.add((value, context) => {
      if (isEmptyValue(value) && !Array.isArray(value)) return true
      const bound = isObject(limit) ? getAt(context.parent, [(limit as unknown as FieldReference).__field]) : limit
      if (typeof bound !== 'number' && typeof bound !== 'string') return true
      // Text length is compared against numbers; dates (ISO strings) against strings.
      const actual = typeof value === 'string' && typeof bound === 'number' ? value.length : measure(value)
      const unit = typeof value === 'string' && typeof bound === 'number' ? ' characters' : Array.isArray(value) ? ' items' : ''
      return ok(actual, bound) || `Must be ${text} ${bound}${unit}`
    })
  }
  min(limit: number | string | FieldReference) { return this.compare(limit, (a, b) => a >= b, 'at least') }
  max(limit: number | string | FieldReference) { return this.compare(limit, (a, b) => a <= b, 'at most') }
  length(limit: number | FieldReference) { return this.compare(limit, (a, b) => a === b, 'exactly') }
  greaterThan(limit: number | FieldReference) { return this.compare(limit, (a, b) => a > b, 'greater than') }
  lessThan(limit: number | FieldReference) { return this.compare(limit, (a, b) => a < b, 'less than') }

  integer() { return this.add((v) => v == null || Number.isInteger(v) || 'Must be a whole number') }
  positive() { return this.add((v) => v == null || v >= 0 || 'Must be zero or higher') }
  regex(pattern: RegExp, name?: string | { name?: string; invert?: boolean }, extra?: { name?: string; invert?: boolean }) {
    const options = typeof name === 'object' ? name : { name, ...extra }
    // `search` ignores lastIndex, so /g patterns behave.
    return this.add((v) => isEmptyValue(v) || String(v).search(pattern) >= 0 !== !!options.invert || `${options.invert ? 'Must not' : 'Must'} match ${options.name ?? 'the required format'}`)
  }
  negative() { return this.add((v) => v == null || v < 0 || 'Must be below zero') }
  precision(limit: number) { return this.add((v) => v == null || Number((v as number).toFixed(limit)) === v || `Must have at most ${limit} decimals`) }
  uppercase() { return this.add((v) => isEmptyValue(v) || v === String(v).toLocaleUpperCase() || 'Must be all uppercase') }
  lowercase() { return this.add((v) => isEmptyValue(v) || v === String(v).toLocaleLowerCase() || 'Must be all lowercase') }
  email() { return this.add((v) => isEmptyValue(v) || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(v)) || 'Enter a valid email address') }
  uri(options: UriOptions = {}) { return this.add((v) => isEmptyValue(v) || checkUri(String(v), options)).clone({ uriOptions: options }) }
  /** Every rule must pass. */
  all(rules: Rule[]) { return this.add(async (v, c) => (await Promise.all(rules.map((r) => r.run(v, c)))).flat()[0]?.message ?? true) }
  /** At least one rule must pass. */
  either(rules: Rule[]) {
    return this.add(async (v, c) => {
      const results = await Promise.all(rules.map((r) => r.run(v, c)))
      return results.some((r) => !r.length) || results.flat().map((r) => r.message).join(', or ')
    })
  }
  unique() {
    return this.add((v) => {
      if (!Array.isArray(v)) return true
      const seen = v.map((item) => {
        if (!isObject(item)) return JSON.stringify(item)
        const { _key, ...rest } = item
        return JSON.stringify(rest)
      })
      return new Set(seen).size === seen.length || 'Items must be unique'
    })
  }
  assetRequired() {
    return this.add((v) => (isObject(v) && isObject(v.asset) && !!v.asset._ref) || 'A file is required')
  }

  async run(value: unknown, context: ValidationContext): Promise<{ level: Level; message: string }[]> {
    if (this.isRequired && isEmptyValue(value)) return [{ level: this.level, message: this.message ?? 'Required' }]
    const found: { level: Level; message: string }[] = []
    for (const check of this.checks) {
      const result = await check(value, context)
      if (result === true || result === undefined || result === null) continue
      const details = typeof result === 'object' ? result : { message: result || 'Not valid' }
      found.push({ level: details.level ?? this.level, message: this.message ?? details.message })
    }
    return found
  }
}
