'use client'
import { CornerDownRightIcon } from 'lucide-react'
import { structureTool } from '../../studio/structure-tool.js'
import { TYPE } from './index.js'

/** A place of their own in the sidebar, whatever the structure of the site. */
export default structureTool({ name: 'redirects', title: 'Redirects', icon: CornerDownRightIcon, ownTypes: [TYPE], structure: (S) => S.documentTypeList(TYPE).title('Redirects') })
