import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

const src = fileURLToPath(new URL('./src', import.meta.url))
export default defineConfig({
  // The demo's config is tested too, against the sources instead of the last build.
  resolve: { alias: [{ find: /^@\//, replacement: `${src}/` }, { find: /^iku-cms$/, replacement: `${src}/index.ts` }] },
  test: { include: ['tests/**/*.test.ts'], env: { LOG_LEVEL: 'silent' } },
})
