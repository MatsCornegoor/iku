import { defineConfig } from 'iku-cms'
import { forms } from 'iku-cms/plugins/forms'
import { redirects } from 'iku-cms/plugins/redirects'
import { seo } from 'iku-cms/plugins/seo'
import { types } from './schemas'

export default defineConfig({
  title: 'Iku Store',
  types,
  indexedFields: ['publishedAt', 'featured'],
  routes: { page: '', product: 'shop', post: 'blog' },
  translations: { languages: [{ id: 'en', title: 'English' }, { id: 'nl', title: 'Nederlands' }], types: ['page', 'product', 'post', 'form'] },
  plugins: [redirects(), forms(), seo({ types: ['page', 'product', 'post'], settings: 'siteSettings' })],
})
