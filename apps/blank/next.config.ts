import type { NextConfig } from 'next'
import { withIku } from 'iku-cms/config'

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // Its button would cover the user menu of the studio. Errors still show.
  devIndicators: false,
}

export default withIku(nextConfig)
