import { beforeAll, describe, expect, it, vi } from 'vitest'
import { type ContentStore, createContentStore } from '@/core/content-store'
import { createGroq, type Groq } from '@/core/groq'
import { createMediaStore } from '@/core/media-store'
import { compileSchema } from '@/core/schema'
import { groqFor } from '@/server/queries'
import { testDb } from './helpers'

const thread = vi.hoisted(() => ({ broken: false }))
vi.mock('node:worker_threads', async (original) => {
  const real = await original<typeof import('node:worker_threads')>()
  return { ...real, Worker: class extends real.Worker { constructor(file: URL, options: object) { super(thread.broken ? new URL('./missing.js', file) : file, options) } } }
})

let groq: Groq
beforeAll(async () => {
  const db = await testDb()
  const content: ContentStore = createContentStore({ db, schema: compileSchema([{ name: 'post', type: 'document', fields: [{ name: 'title', type: 'string' }] }]) })
  const add = (id: string, draft: object) => ({ id, draft: draft as any, published: draft as any, createdAt: 1, updatedAt: 1 })
  await content.importMany([
    ...Array.from({ length: 300 }, (_, i) => add(`p${i}`, { _type: 'post', title: `Post ${i}`, rank: i % 7, tags: ['a', `b${i}`], body: [{ _type: 'block', children: [{ _type: 'span', text: `Text ${i}` }] }] })),
    ...Array.from({ length: 8 }, (_, i) => add(`loop${i}`, { _type: 'loop', related: Array.from({ length: 8 }, (_, n) => ({ _type: 'reference', _key: `k${n}`, _ref: `loop${n}` })) })),
  ])
  groq = createGroq({ content, assets: createMediaStore({ db, storage: { name: 'local' } as any }).getMany })
})

const TEN = '[0,1,2,3,4,5,6,7,8,9]'
const nested = (depth: number): string => (depth ? `${TEN}[count(${nested(depth - 1)}) >= 0]` : TEN)
/** Each step makes a value twice as large, out of itself. */
const grow = (start: string, step: string, times: number) => `[{"a": ${start}}]${`{"a": ${step}}`.repeat(times)}`
const follow = (times: number) => `*[_type == "loop"]${'{"r": related[]->'.repeat(times)}${'}'.repeat(times)}`

describe('a query from outside', () => {
  it.each([
    ['lists of numbers in each other', `count(${nested(7)})`],
    ['match with many wildcards', `"${'a'.repeat(60)}" match "${'a*'.repeat(14)}b"`],
    ['a pattern made while it runs', `[{"p": "${'a*'.repeat(7)}", "t": "${'a'.repeat(60)}"}]{"m": t match (p + p + "b")}`],
    ['match on everything, for everything', 'count(*[count(*[title match "po*" && count(*[title match "po*"]) > 0]) > 0])'],
    ['order by a count of everything', '*[_type == "post"] | order(count(*[rank > ^.rank && count(*[rank > ^.rank]) > 0]) desc)'],
    ['select and functions', 'count(*{"a": select(count(*{"t": lower(pt::text(body)), "n": count(*[rank > 2])}) > 0 => 1, 2)})'],
    ['references that do not exist', 'count(*{"a": *{"d": {"_ref": _id + ^._id}->}})'],
    ['references that go round', follow(9)],
  ])('is stopped in time: %s', async (_, query) => {
    const start = performance.now()
    let held = 0, last = start
    const clock = setInterval(() => { const now = performance.now(); held = Math.max(held, now - last); last = now }, 5)
    await expect(groq(query, {}, { maxMs: 300 })).rejects.toMatchObject({ status: 400, message: expect.stringContaining('stopped after 0.3 seconds') })
    clearInterval(clock)
    expect(performance.now() - start).toBeLessThan(2000)
    // Meanwhile the server goes on with other work.
    expect(held).toBeLessThan(250)
  })

  it.each([
    ['a list, with +', grow('[1]', 'a + a', 30), 'list of more than 500,000 items'],
    ['a list, with ...', grow('[1]', '[...a, ...a, ...a, ...a, ...a, ...a, ...a, ...a, ...a, ...a]', 9), 'list of more than 500,000 items'],
    ['a text, with +', grow('"xxxxxxxx"', 'a + a', 40), 'text of more than 5,000,000 characters'],
    ['a text, in one sum', `${grow('"€€€€€€€€"', 'a + a', 16)}{"b": (${Array(250).fill('a').join('+')}) == "x"}`, 'text of more than 5,000,000 characters'],
    ['a text, with join', grow('"xxxxxxxx"', 'array::join([a, a], "")', 40), 'text of more than 5,000,000 characters'],
  ])('cannot fill the memory with %s', async (_, query, message) => {
    await expect(groq(query, {}, { maxMs: 10_000 })).rejects.toMatchObject({ status: 400, message: expect.stringContaining(message) })
  })

  it('has a maximum for the answer, also when it is small in memory', async () => {
    const tooLong = { status: 400, message: expect.stringContaining('answer is longer than') }
    await expect(groq(grow('{"x": 1}', '[a, a]', 30), {}, { maxMs: 10_000 })).rejects.toMatchObject(tooLong)
    await expect(groq(follow(4), {}, { maxMs: 10_000, maxSize: 100_000 })).rejects.toMatchObject(tooLong)
    // Characters that take more room as text.
    await expect(groq('$a', { a: '\u0001'.repeat(1000) }, { maxMs: 10_000, maxSize: 2000 })).rejects.toMatchObject(tooLong)
  })

  it('has a maximum for the question', async () => {
    const refused = async (query: string, message: string, params = {}) => {
      const start = performance.now()
      await expect(groq(query, params, { maxMs: 3000 })).rejects.toMatchObject({ status: 400, message: expect.stringContaining(message) })
      expect(performance.now() - start).toBeLessThan(500)
    }
    await refused(`"${'x'.repeat(10_000)}"`, 'longer than 10,000 characters')
    await refused('count(*[_id in $ids])', 'parameters of this GROQ query are longer', { ids: Array.from({ length: 30_000 }, (_, i) => `id${i}`) })
    await refused(`*[${Array(600).fill('_id in $ids').join(' && ')}]`, 'too often', { ids: Array.from({ length: 20_000 }, (_, i) => `i${i}`) })
    await refused(`[${Array(51).fill('*').join(',')}]`, 'more than 50 times')
    await refused(`${'('.repeat(4900)}1${')'.repeat(4900)}`, 'too many parts inside each other')
    // How deep these can go depends on the computer, but they never keep it busy for long.
    for (const query of [`1${'+1'.repeat(4900)}`, `a${'{a}'.repeat(3300)}`, `${'*[count('.repeat(600)}*${')>0]'.repeat(600)}`]) {
      const start = performance.now()
      await groq(query, {}, { maxMs: 3000 }).catch((error) => expect(error).toMatchObject({ status: 400 }))
      expect(performance.now() - start).toBeLessThan(1500)
    }
  })

  it('gives the same as one from the code of the site', async () => {
    for (const [query, params] of [
      ['*'], ['count(*[_type == "post"])'], ['*[_type == "post" && title match "post 12*"] | order(rank desc, title asc)[0...10]{title, rank}'],
      ['*[_id in $ids]{_id, "text": pt::text(body), "tags": array::join(tags, ", ") + "!"}', { ids: ['p1', 'p2', 'nope'] }],
      [follow(3)], ['*[_type == "post"][0...3]{"new": {"_ref": "loop" + string(rank)}->_id, "gone": {"_ref": "nope"}->}'],
      ['{"all": [...*[rank == 1].title, ...*[rank == 2].title], "sum": math::sum(*.rank), "when": dateTime("2026-01-31T09:00:00Z") + 60, "object": {"a": 1} + {"b": 2}}'],
      ['select(count(*) > 5 => "many", "few")'], ['*[_id == "nope"][0]'], ['$a', { a: null }], ['array::unique(*.rank)'],
    ] as [string, object?][]) expect(await groq(query, { ...params }, { maxMs: 10_000 }), query).toEqual(JSON.parse(JSON.stringify(await groq(query, { ...params }))))
  })

  it('never runs without its thread', async () => {
    thread.broken = true
    await expect(groq('1', {}, { maxMs: 3000 })).rejects.toMatchObject({ status: 500, code: 'groq_failed' })
    thread.broken = false
    expect(await groq('1', {}, { maxMs: 3000 })).toBe(1)
  })
})

it('does not limit the code of a site', async () => {
  expect(await groq(`count([${Array(60).fill('count(*[_type == "loop"])').join(',')}])`)).toBe(60)
  expect(await groq('count($ids)', { ids: Array.from({ length: 30_000 }, (_, i) => `id${i}`) })).toBe(30_000)
  expect(await groq(`length("${'x'.repeat(30_000)}")`)).toBe(30_000)
})

describe('the queries of one person', () => {
  const slow = (log: string[]) => ({ groq: async (query: string) => { log.push(`${query} starts`); await new Promise((done) => setTimeout(done, 5)); log.push(`${query} ends`); if (query === 'b') throw new Error('b fails'); return query } }) as any
  it('wait for each other, and not for those of someone else', async () => {
    const log: string[] = []
    const results = await Promise.allSettled([['ann', 'a'], ['ann', 'b'], ['ann', 'c'], ['bob', 'x']].map(([id, query]) => groqFor(slow(log), { id }, query)))
    expect(results.map((r) => r.status)).toEqual(['fulfilled', 'rejected', 'fulfilled', 'fulfilled'])
    expect(log.filter((l) => !l.startsWith('x'))).toEqual(['a starts', 'a ends', 'b starts', 'b ends', 'c starts', 'c ends'])
    expect(log.indexOf('x starts')).toBeLessThan(log.indexOf('a ends'))
  })
  it('do not wait in an endless line', async () => {
    const results = await Promise.allSettled(Array.from({ length: 60 }, () => groqFor(slow([]), { id: 'eve' }, 'a')))
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(50)
    expect(results.at(-1)).toMatchObject({ reason: { status: 429 } })
    expect(await groqFor(slow([]), { id: 'eve' }, 'a')).toBe('a')
  })
  it('stop when the minute is used up, also those that were waiting', async () => {
    let now = 0
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => now)
    const cms = { groq: async () => { now += 15_000; return 1 } } as any
    const results = await Promise.allSettled(Array.from({ length: 4 }, () => groqFor(cms, { id: 'dan' }, '1')))
    clock.mockRestore()
    expect(results.map((r) => r.status)).toEqual(['fulfilled', 'fulfilled', 'rejected', 'rejected'])
  })
})
