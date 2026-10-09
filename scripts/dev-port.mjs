// `tauri dev` on the port in $PORT, so a run profile can start a card's worktree build beside the main one.
// vite.config.ts already serves on $PORT; this points the app window at it. The override goes in a temp file
// passed as --config: a JSON string on the command line doesn't survive cmd.exe and npm's quoting.
//
//   PORT=1499 npm run dev:port
import { spawnSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const port = Number(process.env.PORT) || 1420
const conf = join(tmpdir(), `factory-dev-${port}.conf.json`)
writeFileSync(conf, JSON.stringify({ build: { devUrl: `http://localhost:${port}` } }))
const r = spawnSync('npx', ['tauri', 'dev', '--config', conf], { stdio: 'inherit', shell: process.platform === 'win32' })
process.exit(r.status ?? 1)
