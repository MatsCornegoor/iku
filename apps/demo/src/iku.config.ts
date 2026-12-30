import { defineConfig } from 'iku-cms'
import { types } from './schemas'

export default defineConfig({
  title: 'Iku Journal',
  types,
  indexedFields: ['publishedAt', 'featured'],
  routes: { page: '', post: 'blog' },
  translations: { languages: [{ id: 'en', title: 'English' }, { id: 'nl', title: 'Nederlands' }], types: ['page', 'post'] },
})
