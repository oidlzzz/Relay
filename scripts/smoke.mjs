import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { createServer } from 'node:net'
import { createServer as httpServer } from 'node:http'
import { join, resolve } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'

const root = fileURLToPath(new URL('../', import.meta.url))

function browserPath() {
  if (process.env.CHROME_PATH) return resolve(process.env.CHROME_PATH)
  const dirs = [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA]
  const candidates = [
    ...dirs
      .filter(Boolean)
      .flatMap((dir) => [
        join(dir, 'Google/Chrome/Application/chrome.exe'),
        join(dir, 'Microsoft/Edge/Application/msedge.exe'),
      ]),
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/microsoft-edge',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/snap/bin/chromium',
    chromium.executablePath(),
  ]
  const executable = candidates.find((path) => existsSync(path))
  if (!executable) throw Error('Install Chrome or Edge, or set CHROME_PATH to a Chromium executable.')
  return executable
}

async function freePort() {
  const probe = createServer()
  probe.listen(0, '127.0.0.1')
  await once(probe, 'listening')
  const { port } = probe.address()
  await new Promise((resolve) => probe.close(resolve))
  return port
}

async function checkLayout(page, width) {
  const scrollWidth = await page.evaluate(async () => {
    await document.fonts.ready
    return document.documentElement.scrollWidth
  })
  assert.ok(scrollWidth <= width + 1, 'Page overflows at ' + width + 'px (content ' + scrollWidth + 'px)')
}

async function walkthrough(page, url) {
  page.setDefaultTimeout(12_000)
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  const dialog = page.getByRole('dialog')
  const button = (container, name) => container.getByRole('button', { name, exact: true })
  const title = 'Smoke test handoff'
  const state = async () => {
    const response = await page.request.get(url + '/api/state')
    assert.equal(response.status(), 200)
    const { tasks, info } = await response.json()
    assert.equal(info.aiEnabled, false)
    return tasks.find((t) => t.title === title)
  }

  await page.goto(url)
  await page.getByRole('heading', { name: 'Task activity' }).waitFor()
  await checkLayout(page, 1440)
  await page.setViewportSize({ width: 390, height: 844 })
  await checkLayout(page, 390)
  await page.setViewportSize({ width: 1440, height: 900 })
  await button(page, 'New task').first().click()
  await dialog.getByLabel(/Task title/i).fill(title)
  await dialog.getByRole('combobox', { name: /^Agent/i }).selectOption('checklist')
  await dialog.getByLabel(/Input text/i).fill('[x] Prepare slides\nTODO: Send the agenda')
  await dialog.getByRole('checkbox', { name: /Require approval/i }).check()
  await button(dialog, 'Create task').click()

  await button(dialog, 'Approve').waitFor()
  const pending = await state()
  assert.equal(pending.status, 'pending')
  assert.equal(pending.startedAt, null)
  assert.equal(pending.engine, 'local')
  await button(dialog, 'Cancel task').click()
  await button(dialog, 'Retry').click()
  await button(dialog, 'Approve').waitFor()
  const retried = await state()
  assert.equal(retried.attempt, 2)
  assert.equal(retried.status, 'pending')
  await button(dialog, 'Approve').click()
  await dialog.getByText('- [ ] Send the agenda', { exact: true }).waitFor()
  await button(dialog, 'Close').click()

  await page.keyboard.press('Control+k')
  await dialog.getByPlaceholder('Search titles and input text…').waitFor()
  await page.keyboard.type(title)
  await page.keyboard.press('Enter')
  await dialog.getByText('- [ ] Send the agenda', { exact: true }).waitFor()
  await button(dialog, 'Close').click()

  await page.reload()
  await page
    .getByRole('button', { name: /^All tasks\b/i })
    .first()
    .click()
  await page.getByRole('combobox', { name: 'Filter status' }).selectOption('completed')
  await page.getByPlaceholder('Search tasks...').fill(title)
  const row = page.getByRole('button', { name: /Smoke test handoff.*Completed/i })
  await row.waitFor()
  const saved = await state()
  assert.equal(saved.id, pending.id)
  assert.equal(saved.status, 'completed')
  assert.equal(saved.output, '- [ ] Send the agenda')
  await checkLayout(page, 1440)

  await page.setViewportSize({ width: 390, height: 844 })
  await page.getByText(title, { exact: true }).first().click()
  await dialog.waitFor()
  await checkLayout(page, 390)
  await button(dialog, 'Close').click()
  await checkLayout(page, 390)

  await page.setViewportSize({ width: 1440, height: 900 })
  await button(page, 'Settings').first().click()
  await button(page, '切换到中文').last().click()
  await page.getByRole('heading', { name: '界面语言' }).waitFor()
  await checkLayout(page, 1440)
  assert.deepEqual(errors, [], 'Uncaught errors in the browser')
}

// This is an isolated Chat Completions fixture. No task is sent to a live model.
async function checkWorkflow(browser) {
  const requests = []
  const provider = httpServer(async (req, res) => {
    let body = ''
    for await (const chunk of req) body += chunk
    requests.push(JSON.parse(body))
    const content =
      requests.length === 1 ? '{"tools":["summary","checklist"]}' : 'Owner: Maya. Deadline: Tuesday.'
    res.writeHead(200, { 'Content-Type': 'text/event-stream' })
    res.end('data: ' + JSON.stringify({ choices: [{ delta: { content } }] }) + '\n\ndata: [DONE]\n\n')
  })
  provider.listen(0, '127.0.0.1')
  await once(provider, 'listening')
  const port = await freePort()
  const base = 'http://127.0.0.1:' + port
  const child = spawn(process.execPath, ['build/server/index.js'], {
    cwd: root,
    windowsHide: true,
    stdio: 'inherit',
    env: {
      ...process.env,
      RELAY_PORT: String(port),
      RELAY_DB: ':memory:',
      RELAY_DEMO: '0',
      OPENAI_API_KEY: 'test-key',
      OPENAI_MODEL: 'mock',
      OPENAI_BASE_URL: 'http://127.0.0.1:' + provider.address().port + '/v1',
    },
  })
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 760 } })
    page.setDefaultTimeout(9000)
    for (let n = 0; n < 80; n++) {
      if ((await fetch(base + '/api/health').catch(() => null))?.ok) break
      await wait(100)
    }
    await page.goto(base + '/#templates')
    await page.locator('.template').filter({ hasText: 'AI workflow' }).getByRole('button').click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('checkbox', { name: 'Require approval' }).check()
    await dialog.getByRole('button', { name: 'Create task' }).click()
    await dialog.getByRole('button', { name: 'Approve' }).waitFor()
    assert.equal(requests.length, 0)
    await dialog.getByRole('button', { name: 'Approve' }).click()
    await dialog.getByText('Owner: Maya. Deadline: Tuesday.', { exact: true }).waitFor()
    assert.equal(requests.length, 2)
    const result = JSON.parse(requests[1].messages[1].content)
    assert.equal(result.input, requests[0].messages[1].content)
    assert.match(result.findings.checklist, /Maya will check/)
    assert.ok(result.findings.summary)
    assert.equal(await page.getByText(/Selected local tools: summary, checklist/).count(), 1)
    await page.close()
    console.log('Multi-step AI workflow verified with a loopback-only mock provider.')
  } finally {
    child.kill()
    provider.close()
    provider.closeAllConnections()
  }
}

for (const path of ['dist/index.html', 'build/server/index.js']) {
  if (!existsSync(join(root, path))) throw Error('Run npm run build before npm run smoke.')
}
const executablePath = browserPath()
const port = await freePort()
const url = 'http://127.0.0.1:' + port
// Explicit values take precedence over any developer .env in the checkout.
const server = spawn(process.execPath, ['build/server/index.js'], {
  cwd: root,
  windowsHide: true,
  stdio: ['ignore', 'inherit', 'inherit'],
  env: {
    ...process.env,
    RELAY_PORT: String(port),
    RELAY_DB: ':memory:',
    RELAY_DEMO: '1',
    RELAY_CONCURRENCY: '2',
    RELAY_TIMEOUT_MS: '60000',
    OPENAI_API_KEY: '',
    OPENAI_BASE_URL: 'http://127.0.0.1:1/v1',
    OPENAI_MODEL: 'offline-test',
  },
})
let browser
try {
  await once(server, 'spawn')
  const deadline = Date.now() + 12_000
  for (;;) {
    if (server.exitCode !== null || server.signalCode) throw Error('Test server exited before startup.')
    if (Date.now() >= deadline) throw Error('Test server startup timed out.')
    const response = await fetch(url + '/api/health', { signal: AbortSignal.timeout(1000) }).catch(() => null)
    if (response?.ok && (await response.json()).app === 'relay') break
    await wait(100)
  }
  browser = await chromium.launch({ executablePath, headless: true })
  const page = await browser.newPage({ locale: 'en-US', viewport: { width: 1440, height: 900 } })
  await walkthrough(page, url)
  await checkWorkflow(browser)
  console.log('Relay passed desktop, approval, retry, output, reload, search, mobile, and Chinese UI checks.')
} finally {
  server.kill()
  await browser?.close()
}
