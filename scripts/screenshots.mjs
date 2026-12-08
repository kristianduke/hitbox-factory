// Renders the README screenshots in docs/images from the Readme stories (in-memory demo backend).
// Usage: npm run build-storybook && npm run screenshots. Uses installed Edge; set PW_CHANNEL=chrome for Chrome.
import { createServer } from 'node:http'
import { readFile, mkdir } from 'node:fs/promises'
import { extname, join, resolve } from 'node:path'
import { chromium } from 'playwright'

const root = resolve('storybook-static')
const out = resolve('docs/images')

const shots = [
  ['board', 'readme--board', 'dark', { width: 1920, height: 560 }],
  ['board-light', 'readme--board', 'light', { width: 1920, height: 560 }],
  ['projects', 'readme--projects', 'dark'],
  ['agents-grid', 'readme--agents-grid', 'dark'],
  ['agents-list', 'readme--agents-list', 'dark'],
  ['card-review', 'readme--card-review', 'dark'],
  ['card-needs-input', 'readme--card-needs-input', 'dark'],
  ['inbox', 'readme--inbox', 'dark'],
  ['usage', 'readme--usage', 'dark'],
]

const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.png': 'image/png', '.mp3': 'audio/mpeg', '.wav': 'audio/wav' }
const server = createServer(async (req, res) => {
  const path = decodeURIComponent(new URL(req.url, 'http://x').pathname)
  try {
    const body = await readFile(join(root, path === '/' ? 'index.html' : path))
    res.writeHead(200, { 'content-type': types[extname(path)] ?? 'application/octet-stream' })
    res.end(body)
  } catch {
    res.writeHead(404).end()
  }
}).listen(0)
const port = server.address().port

await mkdir(out, { recursive: true })
const browser = await chromium.launch({ channel: process.env.PW_CHANNEL ?? 'msedge' })
const page = await browser.newPage({ viewport: { width: 1680, height: 1050 }, deviceScaleFactor: 1.5 })
for (const [name, id, theme, size = { width: 1680, height: 1050 }] of shots) {
  await page.setViewportSize(size)
  await page.goto(`http://localhost:${port}/iframe.html?id=${id}&viewMode=story&globals=theme:${theme}`)
  await page.waitForSelector('#storybook-root > *')
  await page.waitForTimeout(1500)
  const file = join(out, `${name}.png`)
  await page.screenshot({ path: file })
  console.log(file)
}
await browser.close()
server.close()
