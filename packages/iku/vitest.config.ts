import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

const src = fileURLToPath(new URL('./src', import.meta.url))
export default defineConfig({
  // The demo's config is tested too, against the sources instead of the last build.
  resolve: { alias: [{ find: /^@\//, replacement: `${src}/` }, { find: /^iku-cms$/, replacement: `${src}/index.ts` }, { find: /^iku-cms\/(plugins\/.+)$/, replacement: `${src}/$1/index.ts` }] },
  test: { include: ['tests/**/*.test.ts'], /* Hashing passwords is slow on purpose, and slower on a busy computer. */ testTimeout: 20_000, env: { LOG_LEVEL: 'silent' } },
})
