import { fileURLToPath } from 'node:url'
import type { NextConfig } from 'next'
import { withIku } from 'iku-cms/config'

const nextConfig: NextConfig = {
  output: 'standalone',
  poweredByHeader: false,
  // Its button would cover the user menu of the studio. Errors still show.
  devIndicators: false,
  // The packages of this monorepo are installed two folders up.
  outputFileTracingRoot: fileURLToPath(new URL('../..', import.meta.url)),
}

export default withIku(nextConfig)
