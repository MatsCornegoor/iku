'use client'
import { createStudio, mediaTool, presentationTool, structureTool } from 'iku-cms/studio'
import config from './iku.config'
import { plugins } from './plugins'

/** How the studio looks and works. The content model itself is in `iku.config.ts`. */
export default createStudio(config, {
  plugins: [
    structureTool({
      structure: (S) => S.list().title('Content').items([
        S.documentTypeListItem('product').title('Products'),
        S.divider(),
        S.documentTypeListItem('page').title('Pages'),
        S.documentTypeListItem('post').title('Posts'),
        S.divider(),
        S.documentTypeListItem('author').title('Authors'),
        S.documentTypeListItem('category').title('Categories'),
        S.divider(),
        S.singleton('siteSettings').title('Site settings'),
      ]),
    }),
    presentationTool(),
    mediaTool(),
    ...plugins,
  ],
})
