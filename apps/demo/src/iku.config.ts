import { defineConfig } from 'iku-cms'
import { types } from './schemas'

export default defineConfig({
  title: 'Iku Store',
  types,
  indexedFields: ['publishedAt', 'featured'],
  routes: { page: '', product: 'shop', post: 'blog' },
  translations: { languages: [{ id: 'en', title: 'English' }, { id: 'nl', title: 'Nederlands' }], types: ['page', 'product', 'post'] },
})
