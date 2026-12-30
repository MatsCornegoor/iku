import { definePlugin } from 'iku-cms/studio'

const words = (value: unknown): number =>
  Array.isArray(value) ? value.reduce((n: number, item) => n + words(item), 0)
    : value && typeof value === 'object' ? words((value as { children?: unknown }).children) + ((value as { text?: string }).text?.split(/\s+/).filter(Boolean).length ?? 0) : 0

/** Shows how long a text takes to read, at the bottom of the document. `readingTime({ field: 'body' })` */
export const readingTime = definePlugin(({ field, wordsPerMinute = 200 }: { field: string; wordsPerMinute?: number }) => ({
  name: 'reading-time',
  document: {
    badges: [({ draft }) => {
      const count = words(draft[field])
      return count ? { label: `${Math.max(1, Math.round(count / wordsPerMinute))} min read`, title: `${count} words` } : null
    }],
  },
}))
