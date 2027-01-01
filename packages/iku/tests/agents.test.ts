import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { agentGuide } from '@/cli/agents'
import { init } from '@/cli/init'
import { tempDir } from './helpers'

const root = join(import.meta.dirname, '../../..')
const read = (...path: string[]) => readFileSync(join(...path), 'utf8')
const manual = read(root, 'packages/iku/README.md')
const commands = [...read(root, 'packages/iku/src/cli/index.ts').matchAll(/^ {2}'?([\w:]+)'?: \{$/gm)].map((m) => m[1])
const project = async (files: Record<string, string> = {}) => {
  const directory = tempDir()
  mkdirSync(join(directory, 'src/app'), { recursive: true })
  for (const [file, text] of Object.entries(files)) writeFileSync(join(directory, file), text)
  return { directory, result: await init(directory) }
}

describe('the instructions for AI agents', () => {
  it.each(['blank', 'store', 'init'] as const)('only name what there is: %s', async (kind) => {
    const site = kind === 'init' ? (await project()).directory : join(root, 'apps', kind === 'store' ? 'demo' : 'blank')
    const guide = agentGuide(kind)
    expect(guide.split('\n').length).toBeLessThan(80)
    const code = [...guide.matchAll(/`([^`\n]+)`/g)].map((m) => m[1])

    const paths = [...new Set(code)].filter((c) => /^(src|scripts|content)(\/[^ ]*)?$|^[\w./[\]()-]+\.(tsx?|css|json|md)$/.test(c) && !c.startsWith('node_modules/'))
    expect(paths.length).toBeGreaterThan(5)
    // The content folder is still to be made where there is none. Short names are of files in the folder of the pages.
    const missing = paths.filter((path) => !['', 'src', 'src/app/[[...slug]]'].some((folder) => existsSync(join(site, folder, path))))
    expect(missing.filter((path) => kind === 'blank' || !path.startsWith('content'))).toEqual(kind === 'init' ? ['src/iku-types.ts'] : [])

    const used = [...guide.matchAll(/iku-cms ([a-z]+(?::[a-z]+)?)/g)].map((m) => m[1])
    expect(used).toEqual(expect.arrayContaining(['content:model', 'content:apply', 'check']))
    expect(used.filter((command) => !commands.includes(command))).toEqual([])
    const { scripts } = kind === 'init' ? { scripts: {} } : JSON.parse(read(site, 'package.json'))
    expect([...guide.matchAll(/npm run ([\w:]+)/g)].map((m) => m[1]).filter((name) => !(name in scripts) && !(kind === 'init' && name === 'dev'))).toEqual([])

    const sections = [...guide.slice(guide.indexOf('## More')).matchAll(/"([^"]+)"/g)].map((m) => m[1])
    expect(sections.length).toBeGreaterThan(3)
    expect(sections.filter((name) => !manual.includes(`\n## ${name}\n`))).toEqual([])
  })

  it('come with init, in a project without them', async () => {
    const { directory, result } = await project()
    expect(result.written).toEqual(expect.arrayContaining(['AGENTS.md', 'CLAUDE.md']))
    expect(read(directory, 'AGENTS.md')).toBe(agentGuide('init'))
    expect(read(directory, 'CLAUDE.md')).toBe('@AGENTS.md\n')
    expect(await init(directory)).toMatchObject({ written: [], changed: [], advice: [] })
  })

  it('keep what was already there', async () => {
    const block = '<!-- BEGIN:nextjs-agent-rules -->\nNext\n<!-- END:nextjs-agent-rules -->\n'
    const { directory, result } = await project({ 'AGENTS.md': `# Ours\n\nUse tabs.\n\n${block}`, 'CLAUDE.md': '# Mine\n' })
    expect(result).toMatchObject({ changed: ['AGENTS.md'], advice: [expect.stringContaining('@AGENTS.md')] })
    expect(result.written).not.toContain('CLAUDE.md')
    expect(read(directory, 'AGENTS.md')).toBe(`# Ours\n\nUse tabs.\n\n${agentGuide('init')}\n${block}`)
    expect(read(directory, 'CLAUDE.md')).toBe('# Mine\n')
    await init(directory)
    expect(read(directory, 'AGENTS.md').match(/# Working on this website/g)).toHaveLength(1)
  })
})
