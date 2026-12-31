// Rebuilds the package while you edit it, next to the demo's own dev server. Arguments go to `next dev`.
import { spawn } from 'node:child_process'
import { existsSync, watch } from 'node:fs'

const start = (args, options) => spawn('pnpm', ['exec', ...args], { stdio: 'inherit', ...options })
if (!existsSync('packages/iku/dist/studio.css')) await new Promise((done) => spawn('pnpm', ['--filter', 'iku-cms', 'run', 'build'], { stdio: 'inherit' }).on('close', done))
const children = [
  start(['tsc', '--watch', '--preserveWatchOutput'], { cwd: 'packages/iku' }),
  start(['next', 'dev', ...process.argv.slice(2)], { cwd: 'apps/demo' }),
]
// Tailwind only has to look again when a class may have changed.
let timer
watch('packages/iku/src', { recursive: true }, (_event, file) => {
  if (!/\.(tsx|css)$/.test(file ?? '')) return
  clearTimeout(timer)
  timer = setTimeout(() => spawn('node', ['packages/iku/scripts/build.mjs', '--css'], { stdio: 'inherit' }), 300)
})
const stop = () => { for (const child of children) child.kill(); process.exit() }
process.on('SIGINT', stop)
process.on('SIGTERM', stop)
for (const child of children) child.on('exit', stop)
