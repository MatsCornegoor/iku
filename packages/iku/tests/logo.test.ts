import { expect, it } from 'vitest'
import { defineConfig } from '@/core/config'
import { createAdminMetadata } from '@/next/admin'

it('uses the logo of the project, and Iku without one', () => {
  const icon = (logo?: string) => (createAdminMetadata(defineConfig({ title: 'T', types: [], logo })).icons as { icon: string }).icon
  expect(icon('/logo.svg')).toBe('/logo.svg')
  expect(icon()).toMatch(/^data:image\/svg/)
  expect(() => icon('public/logo.svg')).toThrow('start with a slash')
})
