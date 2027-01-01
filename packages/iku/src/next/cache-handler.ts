import { FORWARDED } from '../core/plugins.js'
import files from 'next/dist/server/lib/incremental-cache/file-system-cache.js'

// A module from before `import` arrives inside an object.
const Files = ((files as any).default ?? files) as typeof files

/** The page cache of Next.js, without "not found" pages: anyone can make up addresses without end. */
export default class PageCache extends Files {
  /** `iku-cms check` starts a site of its own. It should see the content of now, and leave no answers behind. */
  async get(...args: Parameters<InstanceType<typeof Files>['get']>) {
    return process.env.IKU_CHECK ? null : super.get(...args)
  }
  async set(...args: Parameters<InstanceType<typeof Files>['set']>): Promise<void> {
    const page = args[1] as { status?: number; headers?: Record<string, unknown> } | null
    if (process.env.IKU_CHECK || page?.status === 404) return
    // Browsers keep a permanent redirect for good, and would go in circles once a page moves back. Next.js sends this first answer with the same headers.
    if (page?.status === 308 && String(page.headers?.['x-next-cache-tags']).split(',').includes(FORWARDED)) page.headers!['cache-control'] = 'public, max-age=0, must-revalidate'
    return super.set(...args)
  }
}
