import files from 'next/dist/server/lib/incremental-cache/file-system-cache.js'

// A module from before `import` arrives inside an object.
const Files = ((files as any).default ?? files) as typeof files

/** The page cache of Next.js, without "not found" pages: anyone can make up addresses without end. */
export default class PageCache extends Files {
  async set(...args: Parameters<InstanceType<typeof Files>['set']>): Promise<void> {
    if ((args[1] as { status?: number } | null)?.status === 404) return
    return super.set(...args)
  }
}
