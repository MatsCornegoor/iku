'use client'
import { createStudio, mediaTool, presentationTool, structureTool } from 'iku-cms/studio'
import config from './iku.config'

/** How the studio looks and works. The content model itself is in `schemas.ts`. */
export default createStudio(config, {
  plugins: [
    structureTool({
      structure: (S) => S.list().title('Content').items([
        S.documentTypeListItem('page').title('Pages'),
        S.divider(),
        S.singleton('siteSettings').title('Site settings'),
      ]),
    }),
    presentationTool(),
    mediaTool(),
  ],
})
