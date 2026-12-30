// Compiles TypeScript file by file, so 'use client' stays where it is, and builds the studio's CSS.
import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import postcss from 'postcss'

process.chdir(fileURLToPath(new URL('..', import.meta.url)))
const run = (command, args) => promisify(execFile)('npx', ['--no-install', command, ...args]).catch((error) => { throw new Error(`${command} failed:\n${error.stdout}${error.stderr}`) })
const SCOPE = ':is(.studio, .studio *)'

/** Limits a selector to the studio, so that none of this CSS can reach the site around it. */
function scope(selector, base) {
  if (/^\.studio\b|^body:has\(/.test(selector)) return selector
  if (/^(:root|:host|html|body)\b/.test(selector)) return '.studio'
  // Resets are stronger than a site's own `h1 { … }`, but weaker than any class, so that a project can style its own components.
  if (base && /^(\*|[a-z][\w-]*)(::?[\w-]+)?$/.test(selector)) return selector.replace(/^(\*|[\w-]+)/, 'html body $1:where(.studio, .studio *)')
  // The scope belongs to the last element, before any ::pseudo-element.
  const [, element, pseudo] = selector.match(/^(.*?)((?<!\\)(?:::[\w-]+|:(?:before|after|first-line|first-letter)\b).*)?$/s)
  return `${element}${SCOPE}${pseudo ?? ''}`.replace(/(^|[\s>+~])(?=:is\(\.studio)/, '$1*')
}

/** The same names, for the CSS of a project's own studio components. */
async function theme() {
  const [names, shadcn] = await Promise.all(['src/studio/theme.css', 'src/ui/shadcn.css'].map((f) => readFile(f, 'utf8')))
  await writeFile('dist/theme.css', names.replace('@import "../ui/shadcn.css";', () => shadcn))
}

async function css() {
  // In a folder of its own, because the dev server may be building at the same time. Reading the other's result would limit it twice.
  const folder = await mkdtemp(join(tmpdir(), 'iku-css-'))
  await run('tailwindcss', ['-i', 'src/studio/studio.css', '-o', join(folder, 'studio.css'), '--minify'])
  const root = postcss.parse(await readFile(join(folder, 'studio.css'), 'utf8'))
  await rm(folder, { recursive: true, force: true })
  root.walkRules((rule) => {
    if (rule.parent.type === 'atrule' && /keyframes$/.test(rule.parent.name)) return
    if (rule.parent.type === 'rule') return
    rule.selectors = [...new Set(rule.selectors.map((s) => scope(s.trim(), rule.parent.type === 'atrule' && rule.parent.params === 'base')))]
  })
  // Tailwind repeats a token named like its theme key as a reference to itself, which would undo it.
  root.walkDecls(/^--/, (d) => { if (d.value.replace(/\s/g, '') === `var(${d.prop})`) d.remove() })
  // Without layers, the studio wins from any CSS of the site. The order already decides the rest.
  root.walkAtRules('layer', (layer) => { if (layer.nodes) layer.replaceWith(layer.nodes); else layer.remove() })
  await writeFile('dist/studio.css', `@import "@fontsource-variable/inter";\n${root.toString()}`)
}

if (process.argv.includes('--css')) await css()
else {
  await rm('dist', { recursive: true, force: true })
  await mkdir('dist')
  await Promise.all([run('tsc', []), css()])
  await theme()
}
