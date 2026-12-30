import { handlers } from '@/iku'

export const { GET, POST, PUT, PATCH, DELETE } = handlers

/** In seconds. The assistant can take a while, where the host allows it. */
export const maxDuration = 300
