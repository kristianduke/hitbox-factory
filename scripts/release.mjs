// Publishes an update: builds the Windows installer with the update feed built in, signs it, and uploads it to
// the B2 bucket with the feed the app checks (src-tauri/src/updates.rs).
//
//   npm run release -- --notes "What's new"
//   npm run release -- --notes-file notes.md
//   options: --bump patch|minor|major (set the version one step above what the feed has)
//            --no-upload (build and write the feed locally only)
//            --skip-build (upload the installer already built for this version, after a failed upload)
//
// The version is tauri.conf.json's `version`. It must be newer than what the feed has: bump it by hand, or pass
// --bump. --bump goes from the feed's version, and does nothing when the local one is already ahead, so a rerun
// after a failed upload releases the same version again rather than skipping one.
//
// Settings (environment or .env.local):
//   B2_BUCKET            the bucket. The feed folder is <bucket>/stable (HF_UPDATE_FOLDER to change it), on
//                        the account's download host. Or give the whole URL as HF_UPDATE_URL
//                        (https://<host>/file/<bucket>/<folder>). Built in.
//   HF_UPDATE_KEY_ID, HF_UPDATE_APP_KEY
//                        for a PRIVATE bucket: a read-only B2 key limited to it. Built in; anyone with the
//                        installer can extract it, so give it nothing but readFiles on that bucket. Leave
//                        both unset for a public bucket.
//   B2_KEY_ID, B2_APP_KEY a B2 key that can write to the bucket (never built in)
//   TAURI_SIGNING_PRIVATE_KEY_PATH   default ~/.tauri/hitbox-factory-updater.key (password, if it has one:
//                        TAURI_SIGNING_PRIVATE_KEY_PASSWORD)
//
// In the feed folder: <product>_<version>_x64-setup.exe (+ .sig) and latest.json. The feed goes up last, so
// nobody is offered a file that isn't there yet. Local copies go to src-tauri/target/release-feed/.
// After a successful upload, the version bump (tauri.conf.json, Cargo.toml, Cargo.lock) is committed as
// "Release <version>"; nothing else is committed.
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'

const args = process.argv.slice(2)
const opt = (name) => {
  const i = args.indexOf(name)
  return i >= 0 ? args[i + 1] : undefined
}
const fail = (message) => {
  console.error(`\n✗ ${message}`)
  process.exit(1)
}

/** A setting from the environment, else .env.local. */
const local = existsSync('.env.local')
  ? Object.fromEntries(
      readFileSync('.env.local', 'utf8')
        .split(/\r?\n/)
        .filter((l) => /^\s*[A-Z0-9_]+\s*=/.test(l))
        .map((l) => [l.slice(0, l.indexOf('=')).trim(), l.slice(l.indexOf('=') + 1).trim().replace(/^(['"])(.*)\1$/, '$2')]),
    )
  : {}
const setting = (name) => (process.env[name] ?? local[name] ?? '').trim()

const notes = opt('--notes-file') ? readFileSync(opt('--notes-file'), 'utf8').trim() : (opt('--notes') ?? '').trim()
const upload = !args.includes('--no-upload')
const skipBuild = args.includes('--skip-build')
const bump = opt('--bump')
if (bump && !['patch', 'minor', 'major'].includes(bump)) fail(`--bump takes patch, minor or major; got ${bump}.`)

const conf = JSON.parse(readFileSync('src-tauri/tauri.conf.json', 'utf8'))
const { productName } = conf
let { version } = conf
if (version.includes('-')) fail(`Releases need a plain version (like 0.2.0) in tauri.conf.json; it's ${version}.`)

const readKey = { id: setting('HF_UPDATE_KEY_ID'), key: setting('HF_UPDATE_APP_KEY') }
if (!!readKey.id !== !!readKey.key) fail('Set both HF_UPDATE_KEY_ID and HF_UPDATE_APP_KEY, or neither.')
const writeKey = { id: setting('B2_KEY_ID'), key: setting('B2_APP_KEY') }
let feedUrl = setting('HF_UPDATE_URL').replace(/\/+$/, '')
if ((upload || !feedUrl) && (!writeKey.id || !writeKey.key)) fail('Uploading needs B2_KEY_ID and B2_APP_KEY (or pass --no-upload with HF_UPDATE_URL).')
if (!feedUrl && !setting('B2_BUCKET')) fail('Set B2_BUCKET (or HF_UPDATE_URL).')

// --- B2 --------------------------------------------------------------------------------------------------------

async function authorize({ id, key }) {
  const res = await fetch('https://api.backblazeb2.com/b2api/v3/b2_authorize_account', {
    headers: { authorization: `Basic ${Buffer.from(`${id}:${key}`).toString('base64')}` },
  })
  if (!res.ok) return null
  return res.json()
}

/** A file from the feed folder, as the app will fetch it (with the read key's token when there is one). */
async function fetchFeedFile(name, token) {
  const res = await fetch(`${feedUrl}/${name}?t=${Date.now()}`, { headers: token ? { authorization: token } : {} }).catch(() => null)
  return res
}

let account = null
if (upload || !feedUrl) {
  account = await authorize(writeKey)
  if (!account) fail('B2 refused B2_KEY_ID / B2_APP_KEY.')
}
// The feed folder: given, or the bucket's folder on the account's download host.
if (!feedUrl) {
  feedUrl = `${account.apiInfo.storageApi.downloadUrl}/file/${setting('B2_BUCKET')}/${setting('HF_UPDATE_FOLDER') || 'stable'}`
}
const match = feedUrl.match(/^https:\/\/[^/]+\/file\/([^/]+)\/(.+)$/)
if (!match) fail('HF_UPDATE_URL must be the feed folder’s URL: https://<host>/file/<bucket>/<folder>.')
const [, bucket, folder] = match
console.log(`Feed: ${feedUrl}`)

let bucketId = null
if (upload) {
  const api = account.apiInfo.storageApi
  const res = await fetch(`${api.apiUrl}/b2api/v3/b2_list_buckets`, {
    method: 'POST',
    headers: { authorization: account.authorizationToken },
    body: JSON.stringify({ accountId: account.accountId, bucketName: bucket }),
  })
  const found = res.ok ? (await res.json()).buckets?.[0] : null
  if (!found) fail(`B2_KEY_ID can't see a bucket called ${bucket}.`)
  bucketId = found.bucketId
  // The app must be able to read what's published: a private bucket needs the built-in read key.
  if (found.bucketType !== 'allPublic' && !readKey.id) {
    fail(`${bucket} is private, so the app needs HF_UPDATE_KEY_ID / HF_UPDATE_APP_KEY (a read-only key for it) to fetch updates.`)
  }
}

let readToken = null
if (readKey.id) {
  const read = await authorize(readKey)
  if (!read) fail('B2 refused HF_UPDATE_KEY_ID / HF_UPDATE_APP_KEY.')
  const caps = read.apiInfo.storageApi.capabilities
  // B2's "Read Only" keys carry read*/list* capabilities (bucket settings too) and shareFiles; refuse anything else.
  const extra = caps.filter((c) => !/^(read|list)/.test(c) && c !== 'shareFiles')
  if (!caps.includes('readFiles')) fail('HF_UPDATE_KEY_ID needs readFiles to download updates.')
  if (extra.length) fail(`HF_UPDATE_KEY_ID is built into the app, so it must be read-only, but it can also ${extra.join(', ')}.`)
  if (read.apiInfo.storageApi.bucketName && read.apiInfo.storageApi.bucketName !== bucket) {
    fail(`HF_UPDATE_KEY_ID is limited to ${read.apiInfo.storageApi.bucketName}, not ${bucket}.`)
  }
  readToken = read.authorizationToken
}

// --- newer than what's out? -------------------------------------------------------------------------------------

const newer = (a, b) => {
  const [x, y] = [a, b].map((v) => v.split('-')[0].split('.').map(Number))
  for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0)
  return false
}
const bumped = (v, part) => {
  const [ma, mi, pa] = v.split('-')[0].split('.').map(Number)
  return part === 'major' ? `${ma + 1}.0.0` : part === 'minor' ? `${ma}.${mi + 1}.0` : `${ma}.${mi}.${pa + 1}`
}
/** Write `next` into tauri.conf.json and Cargo.toml (Cargo.lock follows on the build), keeping their formatting. */
const setVersion = (next) => {
  const edit = (file, pattern, line) => {
    const text = readFileSync(file, 'utf8')
    if (!pattern.test(text)) fail(`Couldn't find the version in ${file}.`)
    writeFileSync(file, text.replace(pattern, line))
  }
  edit('src-tauri/tauri.conf.json', /"version": "[^"]*"/, `"version": "${next}"`)
  // At the start of a line: the [package] version, not a dependency's.
  edit('src-tauri/Cargo.toml', /^version = "[^"]*"/m, `version = "${next}"`)
  console.log(`Bumped ${version} to ${next}.`)
  version = next
}
const current = await fetchFeedFile('latest.json', readToken)
if (current?.ok) {
  const out = (await current.json()).version
  if (out && !newer(version, out)) {
    if (!bump) fail(`The feed already has ${out}; bump the version in tauri.conf.json above it, or pass --bump.`)
    // Left uncommitted by --no-upload (the commit needs an upload), a bump would block Factory's merges.
    if (!upload) fail('--bump needs an upload: without one the bumped files stay uncommitted.')
    setVersion(bumped(out, bump))
  }
  console.log(`Feed has ${out}; releasing ${version}.`)
} else if (current && current.status !== 404) {
  // Not knowing what's out, a bump could skip a version or repeat one.
  if (bump) fail(`Couldn't read the current feed (${current.status}), so there's nothing to bump from.`)
  console.warn(`! Couldn't read the current feed (${current.status}); carrying on.`)
}

// --- build ------------------------------------------------------------------------------------------------------

const keyPath = setting('TAURI_SIGNING_PRIVATE_KEY_PATH') || join(homedir(), '.tauri', 'hitbox-factory-updater.key')
if (!existsSync(keyPath)) fail(`No updater signing key at ${keyPath}.`)
const releaseConf = join(tmpdir(), 'hitbox-factory-release.conf.json')
writeFileSync(releaseConf, JSON.stringify({ bundle: { createUpdaterArtifacts: true, targets: ['nsis'] } }))

if (skipBuild) console.log(`\n▶ using the ${version} build already made`)
else console.log(`\n▶ tauri build (${productName} ${version})`)
const built = skipBuild ? { status: 0 } : spawnSync('npx', ['tauri', 'build', '--config', releaseConf], {
  stdio: 'inherit',
  shell: process.platform === 'win32',
  env: {
    ...process.env,
    HF_UPDATE_URL: feedUrl,
    HF_UPDATE_KEY_ID: readKey.id,
    HF_UPDATE_APP_KEY: readKey.key,
    TAURI_SIGNING_PRIVATE_KEY: readFileSync(keyPath, 'utf8').trim(),
    TAURI_SIGNING_PRIVATE_KEY_PASSWORD: setting('TAURI_SIGNING_PRIVATE_KEY_PASSWORD'),
  },
})
if (built.status !== 0) fail('tauri build failed.')

const dir = join('src-tauri', 'target', 'release', 'bundle', 'nsis')
const setup = `${productName}_${version}_x64-setup.exe`
if (!existsSync(join(dir, setup)) || !existsSync(join(dir, `${setup}.sig`))) fail(`The build made no ${setup} and .sig in ${dir}.`)
const out = join('src-tauri', 'target', 'release-feed')
mkdirSync(out, { recursive: true })
for (const f of [setup, `${setup}.sig`]) copyFileSync(join(dir, f), join(out, f))

const platform = { signature: readFileSync(join(out, `${setup}.sig`), 'utf8').trim(), url: `${feedUrl}/${encodeURIComponent(setup)}` }
const feed = { version, notes, pub_date: new Date().toISOString(), platforms: { 'windows-x86_64': platform, 'windows-x86_64-nsis': platform } }
writeFileSync(join(out, 'latest.json'), JSON.stringify(feed, null, 2))

if (!upload) {
  console.log(`\n✓ Built ${version}; not uploaded. Files: ${out}`)
  process.exit(0)
}

// --- upload (B2's native API), the feed last -------------------------------------------------------------------

const api = account.apiInfo.storageApi
const files = [
  [setup, 'application/vnd.microsoft.portable-executable'],
  [`${setup}.sig`, 'text/plain'],
  ['latest.json', 'application/json'],
]
/**
 * One file up. B2 upload servers drop connections and answer 503 under load; its docs say to retry on a
 * fresh upload URL, so: up to six tries, backing off.
 */
async function put(name, type) {
  const body = readFileSync(join(out, name))
  const key = `${folder}/${name}`
  console.log(`↑ ${key} (${(body.length / 1048576).toFixed(1)} MB)`)
  let last = ''
  for (let attempt = 1; attempt <= 6; attempt++) {
    if (attempt > 1) {
      console.log(`  retrying (${attempt}/6) after: ${last}`)
      await new Promise((r) => setTimeout(r, 1000 * 2 ** (attempt - 2)))
    }
    try {
      const got = await fetch(`${api.apiUrl}/b2api/v3/b2_get_upload_url?bucketId=${bucketId}`, { headers: { authorization: account.authorizationToken } })
      if (!got.ok) {
        last = `upload URL refused (${got.status})`
        continue
      }
      const target = await got.json()
      const res = await fetch(target.uploadUrl, {
        method: 'POST',
        headers: {
          authorization: target.authorizationToken,
          'X-Bz-File-Name': key.split('/').map(encodeURIComponent).join('/'),
          'Content-Type': type,
          'X-Bz-Content-Sha1': createHash('sha1').update(body).digest('hex'),
          // The feed must never be cached: an old one would hide the update.
          ...(type === 'application/json' ? { 'X-Bz-Info-b2-cache-control': encodeURIComponent('no-cache, max-age=0') } : {}),
        },
        body,
      })
      if (res.ok) return
      last = `${res.status} ${await res.text()}`
      // A request B2 calls bad won't get better by asking again.
      if (res.status === 400 || res.status === 403) break
    } catch (e) {
      last = e.cause?.code ?? e.message
    }
  }
  fail(`Uploading ${key} failed: ${last}. Nothing newer was published; run again with --skip-build.`)
}

for (const [name, type] of files) await put(name, type)

// The app's view: can the feed be read the way it will read it?
const check = await fetchFeedFile('latest.json', readToken)
if (!check?.ok) fail(`Uploaded, but the feed can't be read back the way the app reads it (${check?.status}).`)
console.log(`\n✓ ${productName} ${version} is out.`)

// --- commit the version bump ------------------------------------------------------------------------------------

// Factory merges approved cards into this folder, and refuses while tracked files have uncommitted changes, so a
// version bump left lying around would block every approval. Commit just the version files, nothing else.
const versionFiles = ['src-tauri/tauri.conf.json', 'src-tauri/Cargo.toml', 'src-tauri/Cargo.lock']
const git = (...a) => spawnSync('git', a, { encoding: 'utf8' })
if (git('rev-parse', '--is-inside-work-tree').stdout.trim() === 'true') {
  const changed = git('status', '--porcelain', '--', ...versionFiles).stdout.trim()
  if (changed) {
    const done = git('commit', '-m', `Release ${version}`, '--', ...versionFiles)
    if (done.status === 0) console.log(`✓ Committed the version bump as "Release ${version}".`)
    else console.warn(`! Released, but committing the version bump failed; commit it by hand:\n${done.stderr.trim()}`)
  }
}
