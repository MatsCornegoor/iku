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
    if (process.env.IKU_CHECK || (args[1] as { status?: number } | null)?.status === 404) return
    return super.set(...args)
  }
}
