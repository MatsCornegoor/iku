import { createIku } from 'iku-cms/next'
import config from './iku.config'

/** Only import this on the server. */
export const { adminMetadata, adminPage, fetchContent, fetchTranslations, handlers, isPreviewing, notFound } = createIku(config)
