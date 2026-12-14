// Behaviour test for dsh-sidebar-lag-fix.
//
// It loads tests/behavior.html in a real headless Chrome/Edge through the
// Chrome DevTools Protocol and checks the fade-through state machine against
// computed styles. No dependencies are required; Node 22+ supplies WebSocket
// and fetch. Set CHROME_PATH to choose a browser explicitly.
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createServer } from 'node:net'

const here = dirname(fileURLToPath(import.meta.url))
const root = dirname(here)
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const fixture = pathToFileURL(join(here, 'behavior.html')).href

const candidates = [
  process.env.CHROME_PATH,
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/snap/bin/chromium',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
].filter(Boolean)
const browser = candidates.find((candidate) => existsSync(candidate))
if (!browser) {
  console.error('No Chrome/Edge found. Set CHROME_PATH to a Chromium-based browser executable.')
  process.exit(1)
}
if (typeof WebSocket === 'undefined') {
  console.error('This test needs Node.js 22 or newer (global WebSocket).')
  process.exit(1)
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const profile = mkdtempSync(join(tmpdir(), 'dsh-sidebar-lag-fix-test-'))
const freePort = () => new Promise((resolve, reject) => {
  const server = createServer()
  server.once('error', reject)
  server.listen(0, '127.0.0.1', () => {
    const { port } = server.address()
    server.close(() => resolve(port))
  })
})

let child
let ws
try {
  const port = await freePort()
  child = spawn(browser, [
    '--headless=new',
    '--disable-gpu',
    '--no-sandbox',
    '--disable-dev-shm-usage',
    '--no-first-run',
    '--no-default-browser-check',
    `--user-data-dir=${profile}`,
    `--remote-debugging-port=${port}`,
    'about:blank',
  ], { stdio: 'ignore', windowsHide: true })
  child.on('error', () => {})
  child.unref?.()

  let targets
  for (let i = 0; i < 120; i++) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/json/list`)
      if (response.ok) {
        targets = await response.json()
        if (targets.length > 0) break
      }
    } catch {}
    await sleep(100)
  }
  if (!targets?.length) throw new Error('Headless browser did not expose a CDP target')

  const page = targets.find((target) => target.type === 'page') ?? targets[0]
  ws = new WebSocket(page.webSocketDebuggerUrl)
  let nextId = 1
  const pending = new Map()
  ws.addEventListener('message', (event) => {
    const message = JSON.parse(event.data)
    if (!message.id || !pending.has(message.id)) return
    const entry = pending.get(message.id)
    pending.delete(message.id)
    if (message.error) entry.reject(new Error(JSON.stringify(message.error)))
    else entry.resolve(message.result)
  })
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true })
    ws.addEventListener('error', reject, { once: true })
  })
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = nextId++
    pending.set(id, { resolve, reject })
    ws.send(JSON.stringify({ id, method, params }))
  })
  await send('Runtime.enable')
  await send('Page.enable')
  await send('Page.navigate', { url: fixture })

  const evaluate = async (expression) => {
    const reply = await send('Runtime.evaluate', { expression, returnByValue: true })
    if (reply.exceptionDetails) throw new Error(reply.exceptionDetails.text || 'page exception')
    return reply.result?.value
  }

  let result
  for (let i = 0; i < 200; i++) {
    await sleep(100)
    const raw = await evaluate('window.__testResult === undefined ? "" : JSON.stringify(window.__testResult)')
    if (raw) {
      result = JSON.parse(raw)
      break
    }
  }
  if (!result) {
    const pageOutput = await evaluate('document.getElementById("out")?.textContent || "(missing #out)"')
    throw new Error('The fixture did not finish.\n' + pageOutput)
  }
  if (!Array.isArray(result)) throw new Error('Fixture error: ' + JSON.stringify(result))

  const byLabel = new Map(result.map((row) => [row.label, row]))
  const failures = []
  const check = (condition, message) => { if (!condition) failures.push(message) }
  const num = (value) => Number(value)
  const row = (label) => byLabel.get(label) ?? {}

  const seeded = row('seeded closed')
  const open30 = row('open +30ms')
  const open120 = row('open +120ms')
  const open230 = row('open +230ms')
  const open350 = row('open +350ms')
  const open650 = row('open +650ms')
  const close30 = row('close +30ms')
  const close730 = row('close +730ms')
  const left = row('left toggle +30ms')
  const rapidOpen = row('rapid open +20ms')
  const rapidClose = row('rapid close +30ms')
  const rapidSettled = row('rapid close +330ms')
  const slow260 = row('slow open +260ms')
  const slow1010 = row('slow open +1010ms')
  const slowSettled = row('slow settled')
  const disposed = row('disposed')

  check(result.length === 17, 'expected 17 state records, got ' + result.length)
  check(result.every((entry) => entry.id === pkg.name), 'client module id must equal package name')

  check(seeded.hold === false && seeded.fade === null && seeded.marker === false && seeded.animating === false,
    'seeded closed should be untouched')
  check(seeded.collapsed === true && seeded.opacity === '1' && seeded.stylePresent === true,
    'seeded closed should have opacity 1 and the style installed')
  check(seeded.headerOpacity === '1' && seeded.composerOpacity === '1',
    'seeded closed should leave non-chat center content untouched')
  check(seeded.filter === 'none', 'seeded closed should not blur the center')

  const smallGrid = seeded.grid
  const wideGrid = open650.grid
  check(wideGrid !== smallGrid, 'opening must produce a different grid width')

  check(open30.hold === true && open30.fade === 'out' && open30.marker === true && open30.animating === true,
    'opening should hold the old grid, fade out, and carry the marker')
  check(open30.grid === smallGrid && open30.duration === '0.001s' && open30.property === 'grid-template-columns',
    'opening should still show the old grid width with the 1ms track override')
  check(num(open30.opacity) > 0 && num(open30.opacity) < 1, 'opening should be mid-fade at +30ms')
  const open120StillOut = open120.fade === 'out'
  check((open120StillOut && num(open120.opacity) <= 0.02 &&
    (open120.hold ? open120.grid === smallGrid : open120.grid === wideGrid)) ||
    (open120.fade === 'in' && open120.grid === wideGrid),
    'opening should be invisible at +120ms (old width while held, new width after release)')
  check(!open120StillOut || (num(open120.headerOpacity) <= 0.02 && num(open120.composerOpacity) <= 0.02),
    'the whole center column, not just chat text, must fade out')
  check(!open120StillOut || open120.filter === 'blur(4px)',
    'opening should blur the whole center column while it is transparent')
  check(open230.hold === false && open230.fade === 'in' && open230.grid === wideGrid,
    'opening should release the hold and show the new grid at +230ms')
  check(open350.fade === null && open350.opacity === '1' && open350.grid === wideGrid,
    'opening should already be settled at +350ms with the faster timing')
  check(open650.fade === null && open650.opacity === '1' && open650.hold === false && open650.marker === false &&
    open650.animating === false && open650.grid === wideGrid && num(open650.headerOpacity) === 1 &&
    num(open650.composerOpacity) === 1 && open650.filter === 'none', 'opening should be settled at +650ms')

  check(close30.hold === true && close30.fade === 'out' && close30.grid === wideGrid &&
    num(close30.opacity) < 1, 'closing should start the same fade-through')
  check(close730.fade === null && close730.opacity === '1' && close730.hold === false &&
    close730.grid === smallGrid, 'closing should settle back on the old width')

  check(left.hold === false && left.fade === null && left.marker === false && left.animating === true,
    'a left-sidebar toggle must not be marked or held')
  check(left.duration === '0.3s' && left.property === 'grid-template-columns',
    'the left sidebar must keep the native 0.3s transition')
  check(left.grid === smallGrid && left.opacity === '1', 'left toggle must not fade the conversation')

  check(rapidOpen.hold === true && rapidOpen.fade === 'out' && rapidOpen.marker === true,
    'rapid open should begin the hold')
  check(rapidClose.hold === false && rapidClose.fade === null && rapidClose.opacity === '1' &&
    rapidClose.grid === smallGrid && rapidClose.marker === false && rapidClose.duration === '0.3s',
    'a second toggle must cancel the hold and release the 1ms snap override when the grid did not change')
  check(rapidSettled.hold === false && rapidSettled.fade === null && rapidSettled.opacity === '1' &&
    rapidSettled.grid === smallGrid, 'rapid toggle must leave no fade state behind')

  check(slow260.hold === true && slow260.grid === smallGrid && slow260.fade === 'out',
    'slow fade: the old width must stay held while the fade-out is still running')
  check(slow1010.hold === false && slow1010.grid === wideGrid && slow1010.fade === null &&
    slowSettled.hold === false && slowSettled.fade === null && slowSettled.opacity === '1' &&
    slowSettled.filter === 'none' && slowSettled.grid === wideGrid,
    'slow fade: the width release must wait until the center is fully transparent, then settle clean')

  check(disposed.stylePresent === false && disposed.hold === false && disposed.fade === null &&
    disposed.marker === false && disposed.opacity === '1' && disposed.grid === smallGrid,
    'dispose must remove the stylesheet and every marker')

  if (failures.length > 0) {
    console.error('FAIL (' + failures.length + ' checks)')
    for (const failure of failures) console.error(' - ' + failure)
    process.exitCode = 1
  } else {
    console.log('PASS: ' + (result.length) + ' state checkpoints; fade-through, left-sidebar isolation, rapid toggle and dispose all verified.')
  }
} catch (error) {
  console.error('FAIL: ' + (error?.stack || error))
  process.exitCode = 1
} finally {
  try { ws?.close() } catch {}
  try { child?.kill() } catch {}
  await sleep(300)
  try { rmSync(profile, { recursive: true, force: true }) } catch {}
}
