import { defineConfig } from 'iku-cms'
import { seo } from 'iku-cms/plugins/seo'
import { types } from './schemas'

/** The content model. `routes` says where documents live on the site. */
export default defineConfig({
  title: 'My site',
  types,
  routes: { page: '' },
  // A sitemap, and the fields under "Search and sharing". List new types with a page here too.
  plugins: [seo({ types: ['page'], settings: 'siteSettings' })],
})
