import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import * as lucide from 'lucide-react'
import { describe, expect, it } from 'vitest'
import { convertSource, copySchemas } from '@/cli/from-sanity'
import { tempDir } from './helpers'

const project = (files: Record<string, string>) => {
  const root = tempDir()
  for (const [path, text] of Object.entries(files)) { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), text) }
  return root
}

describe('moving schemas from Sanity', () => {
  it('changes imports and keeps the names used in the code', () => {
    const { code, todo, lucide: icons } = convertSource(`import {defineType, defineField, type SchemaTypeDefinition} from 'sanity'
import { CogIcon, TagIcon as Label } from "@sanity/icons";
import {structureTool} from 'sanity/structure'
import groq from 'groq'
import {definePlugin, useCurrentUser} from 'sanity'
const text = "import {x} from 'sanity'"
`)
    expect(code).toBe(`import { defineType, defineField, type NamedDefinition as SchemaTypeDefinition } from 'iku-cms'
import { SettingsIcon as CogIcon, TagIcon as Label } from "lucide-react";
import { structureTool } from 'iku-cms/studio'
import { groq } from 'iku-cms'
import { definePlugin, useUser as useCurrentUser } from 'iku-cms/studio'
const text = "import {x} from 'sanity'"
`)
    expect(todo).toEqual([])
    expect(icons).toBe(true)
  })

  it('leaves what has no counterpart, and says where it is', () => {
    const { code, todo } = convertSource(`import {
  defineType,
  useClient,
} from 'sanity'
import {Card} from '@sanity/ui'
import {media} from 'sanity-plugin-media'
import {z} from 'zod'
`, 'a.ts')
    expect(code).toContain("import { defineType } from 'iku-cms'\nimport { useClient } from 'sanity'")
    expect(code).toContain("import {Card} from '@sanity/ui'")
    expect(todo.map((t) => [t.line, t.what])).toEqual([[1, 'useClient from sanity'], [5, '@sanity/ui'], [6, 'sanity-plugin-media']])
  })

  it('only points to icons that exist', () => {
    const source = readFileSync(join(import.meta.dirname, '../src/cli/from-sanity.ts'), 'utf8')
    const list = /ICONS = new Map\(`\n([^`]+)`/.exec(source)![1].trim().split(/\s+/)
    expect(list.length).toBeGreaterThan(100)
    expect(list.map((p) => `${p.split(':').at(-1)}Icon`).filter((name) => !(name in lucide))).toEqual([])
  })

  it('only points to names that this package exports', () => {
    const read = (f: string) => readFileSync(join(import.meta.dirname, '../src', f), 'utf8')
    const source = read('cli/from-sanity.ts')
    const targets = (list: string) => new RegExp(`${list} = names\\('([^']+)'\\)`).exec(source)![1].split(' ').map((p) => p.split(':').at(-1)!)
    const has = (code: string) => (name: string) => new RegExp(`(export [^\\n]*\\b${name}\\b)`).test(code)
    const model = ['index.ts', 'core/schema/index.ts', 'core/schema/types.ts', 'core/schema/rule.ts'].map(read).join('\n')
    const studio = ['studio/index.ts', 'studio/config.ts'].map(read).join('\n')
    expect(targets('MODEL').filter((n) => !has(model)(n))).toEqual([])
    expect(targets('STUDIO').filter((n) => !has(studio)(n))).toEqual([])
  })

  it('copies a project, writes the config, and never overwrites', async () => {
    const from = project({
      'sanity.config.ts': "export default defineConfig({ name: 'default', title: 'Old site' })",
      'sanity/schemas/index.ts': "import {post} from './post'\nexport const schemaTypes = [post]\n",
      'sanity/schemas/post.ts': "import {defineType} from 'sanity'\nimport {limits} from '../limits'\nexport const post = defineType({name: 'post', type: 'document', fields: []})\n",
      'sanity/schemas/node_modules/x/index.js': 'no', 'sanity/schemas/.env': 'SECRET=1',
    })
    const to = project({ 'src/app/page.tsx': '' })
    const copy = await copySchemas(from, to)
    expect(copy.written).toEqual(['src/schemas/index.ts', 'src/schemas/post.ts'])
    expect(copy.outside).toEqual(['src/schemas/post.ts: ../limits'])
    const config = readFileSync(join(to, 'src/iku.config.ts'), 'utf8')
    expect(config).toContain("import { schemaTypes } from './schemas'")
    expect(config).toContain('title: "Old site", types: schemaTypes')
    expect(existsSync(join(to, 'src/schemas/.env'))).toBe(false)

    writeFileSync(join(to, 'src/schemas/post.ts'), 'mine')
    const again = await copySchemas(from, to)
    expect(again).toMatchObject({ written: [], kept: ['src/schemas/index.ts', 'src/schemas/post.ts'] })
    expect(again.config).toBeUndefined()
    expect(readFileSync(join(to, 'src/schemas/post.ts'), 'utf8')).toBe('mine')
    expect(readFileSync(join(from, 'sanity/schemas/post.ts'), 'utf8')).toContain("from 'sanity'")
  })

  it('explains when there is nothing to copy', async () => {
    await expect(copySchemas(project({ 'sanity.config.ts': '' }), tempDir())).rejects.toThrow(/Give that folder itself/)
    await expect(copySchemas(join(tempDir(), 'nowhere'), tempDir())).rejects.toThrow(/not a folder/)
  })
})
