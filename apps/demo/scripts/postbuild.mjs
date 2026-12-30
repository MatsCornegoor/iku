// The standalone server does not include static files by itself.
import { cpSync, existsSync, rmSync } from 'node:fs'

rmSync('.next/standalone/apps/demo/.next/static', { recursive: true, force: true })
cpSync('.next/static', '.next/standalone/apps/demo/.next/static', { recursive: true })
if (existsSync('public')) cpSync('public', '.next/standalone/apps/demo/public', { recursive: true })
