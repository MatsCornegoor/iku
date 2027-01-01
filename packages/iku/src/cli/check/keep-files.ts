/**
 * Loaded into the Next.js that `check` starts. `next dev` also writes to files of the project itself: AGENTS.md,
 * tsconfig.json and next-env.d.ts. A check only reads, so those writes are left out. Everything in .next goes on as usual.
 */
import fs from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { dirname, resolve } from 'node:path'

const root = process.env.IKU_CHECK
const kept = (file: unknown) => !!root && typeof file === 'string' && dirname(resolve(file)) === resolve(root)
const { writeFileSync, promises: { writeFile } } = fs
fs.writeFileSync = (...args: Parameters<typeof writeFileSync>) => { if (!kept(args[0])) writeFileSync(...args) }
fs.promises.writeFile = async (...args: Parameters<typeof writeFile>) => { if (!kept(args[0])) await writeFile(...args) }
syncBuiltinESMExports()

// When `check` itself is killed, it cannot stop this site or remove the copy of the content any more.
const { IKU_CHECK_PID: parent, IKU_CHECK_FOLDER: folder } = process.env
if (parent && folder && parent === String(process.ppid) && process.platform !== 'win32') setInterval(() => {
  if (parent === String(process.ppid)) return
  fs.rmSync(folder, { recursive: true, force: true })
  process.kill(0, 'SIGKILL')
}, 1000).unref()
