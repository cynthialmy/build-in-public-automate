// Record one local desk tab in a new browser context. No desktop or microphone.
const { chromium } = require('playwright')
const { mkdirSync } = require('node:fs')
const { createInterface } = require('node:readline/promises')
const record = require('./recorder.cjs')

async function main() {
  const [dir, port = '4173'] = process.argv.slice(2)
  if (!dir || !/^\d{1,5}$/.test(port)) throw Error('Usage: node desk/record.cjs NEW_DIRECTORY [port]')
  const url = new URL('http://127.0.0.1:' + port)
  mkdirSync(dir, { mode: 0o700 })
  const browser = await chromium.launch({ headless: false, channel: 'chrome' })
  const terminal = createInterface({ input: process.stdin, output: process.stdout })
  try {
    const page = await browser.newPage({ serviceWorkers: 'block' })
    await page.route('**/*', route => new URL(route.request().url()).origin === url.origin
      ? route.continue() : route.abort())
    await page.goto(url.href)
    await page.locator('video').waitFor()
    const stop = await record(page, dir)
    await terminal.question('Recording this tab. Press Enter here to stop. ')
    await stop()
    console.log('Saved raw.mp4 and its local event file in', dir)
  } finally {
    terminal.close()
    await browser.close()
  }
}

main().catch(error => {
  console.error(error.message)
  process.exitCode = 1
})
