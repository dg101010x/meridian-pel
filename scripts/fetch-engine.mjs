// Fetches the private estimation engine into ./engine at build time.
//
// The engine lives in a private repository and is never committed here. This script reads the commit to use
// from engine.version, downloads exactly that commit with a read-only token (ENGINE_REPO_TOKEN, set in the
// Vercel project), and leaves the files in ./engine for the Python functions under api/v1 to import.
//
//   no token set        -> skip (the app builds; /api/v1 answers "engine not installed")
//   token set, failure  -> exit 1 (a broken engine must not ship silently)
//
// Local testing: ENGINE_REPO_URL=file:///path/to/checkout and any ENGINE_REPO_TOKEN value.

import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')
const target = resolve(root, 'engine')
const token = process.env.ENGINE_REPO_TOKEN
const repoUrl = process.env.ENGINE_REPO_URL || 'https://github.com/dg101010x/laee-engine.git'

if (!token) {
  console.log('fetch-engine: ENGINE_REPO_TOKEN is not set, skipping the engine.')
  process.exit(0)
}

const sha = readFileSync(resolve(root, 'engine.version'), 'utf8').trim()
if (!/^[0-9a-f]{40}$/.test(sha)) {
  console.error('fetch-engine: engine.version must hold a full 40-character commit hash.')
  process.exit(1)
}

// The token goes in a request header, never in the URL, so it cannot appear in git's own messages.
const header = `AUTHORIZATION: basic ${Buffer.from(`x-access-token:${token}`).toString('base64')}`
const git = (args, cwd = target) => execFileSync('git', args, { cwd, stdio: ['ignore', 'pipe', 'pipe'] })

try {
  rmSync(target, { recursive: true, force: true })
  mkdirSync(target, { recursive: true })
  git(['init', '-q'])
  git(['remote', 'add', 'origin', repoUrl])
  git(['-c', `http.extraheader=${header}`, 'fetch', '-q', '--depth', '1', 'origin', sha])
  git(['checkout', '-q', 'FETCH_HEAD'])
  const got = git(['rev-parse', 'HEAD']).toString().trim()
  if (got !== sha) throw new Error(`fetched ${got}, expected ${sha}`)
  rmSync(resolve(target, '.git'), { recursive: true, force: true })
  if (!existsSync(resolve(target, 'src', 'laee'))) throw new Error('the fetched commit has no src/laee')
  console.log(`fetch-engine: installed engine commit ${sha.slice(0, 7)}.`)
} catch (error) {
  const message = String(error instanceof Error ? error.message : error).split(token).join('***')
  console.error(`fetch-engine: failed: ${message}`)
  process.exit(1)
}
