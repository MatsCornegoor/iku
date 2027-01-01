import { afterEach, expect, it, vi } from 'vitest'
import { defineConfig } from '@/index'
import { withIku } from '@/next/config'
import { createSite } from '@/next/site'

const stored = vi.hoisted(() => new Map<string, unknown>())
vi.mock('next/headers', () => ({ draftMode: async () => ({ isEnabled: false }) }))
vi.mock('next/cache', () => ({
  revalidateTag: () => {},
  unstable_cache: (read: (...args: unknown[]) => Promise<unknown>, keys: string[]) => async (...args: unknown[]) => {
    const key = JSON.stringify([keys, args])
    if (!stored.has(key)) stored.set(key, await read(...args))
    return stored.get(key)
  },
}))
afterEach(() => { vi.unstubAllEnvs(); stored.clear() })

it('keeps content until the next build, and always reads in development', async () => {
  let title = 'Old'
  const config = defineConfig({ title: 'x', types: [{ name: 'page', type: 'document', fields: [{ name: 'title', type: 'string' }] }] })
  const shown = async () => (await createSite(async () => ({ content: { query: async () => ({ items: [{ title }], total: 1 }) } }) as any, config).fetchContent({ type: 'page' })).items[0].title
  const build = () => { vi.stubEnv('IKU_BUILD', undefined); vi.stubEnv('IKU_BUILD', withIku().env!.IKU_BUILD) }

  vi.useFakeTimers({ now: 1 })
  build()
  expect(await shown()).toBe('Old')
  title = 'New'
  expect(await shown()).toBe('Old')
  vi.stubEnv('NODE_ENV', 'development')
  expect(await shown()).toBe('New')
  vi.stubEnv('NODE_ENV', 'production')
  vi.setSystemTime(2)
  build()
  vi.useRealTimers()
  expect(await shown()).toBe('New')
})
