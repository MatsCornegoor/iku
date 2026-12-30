import { readingTime } from './reading-time'

/** The plugins of this project. Add a file to this folder and list it here to turn it on. */
export const plugins = [
  readingTime({ field: 'body' }),
]
