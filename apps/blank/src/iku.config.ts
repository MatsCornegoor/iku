import { defineConfig } from 'iku-cms'
import { types } from './schemas'

/** The content model. `routes` says where documents live on the site. */
export default defineConfig({
  title: 'My site',
  types,
  routes: { page: '' },
})
