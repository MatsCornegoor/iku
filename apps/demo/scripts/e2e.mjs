// Runs the browser tests as three independent shards, from port E2E_PORT on. Arguments are passed on to Playwright.
import { spawn } from 'node:child_process'

const SHARDS = 3
const PORT = Number(process.env.E2E_PORT ?? 3111)
const { E2E_DATA } = process.env
const args = process.argv.slice(2)
const runs = Array.from({ length: SHARDS }, (_, i) => new Promise((done) => {
  const child = spawn('pnpm', ['exec', 'playwright', 'test', `--shard=${i + 1}/${SHARDS}`, '--pass-with-no-tests', ...args], { env: { ...process.env, E2E_PORT: String(PORT + i), ...(E2E_DATA && { E2E_DATA: `${E2E_DATA}/${PORT + i}` }) } })
  let output = ''
  child.stdout.on('data', (d) => { output += d })
  child.stderr.on('data', (d) => { output += d })
  // Printed in one piece, so shards do not interleave.
  child.on('close', (code) => { console.log(`--- shard ${i + 1}\n${output}`); done(code) })
}))
process.exitCode = (await Promise.all(runs)).some(Boolean) ? 1 : 0
