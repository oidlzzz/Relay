import { createServer } from 'node:http'
import { existsSync, readFileSync } from 'node:fs'
import { extname } from 'node:path'
import { configuration } from './config.js'
import { TaskQueue } from './queue.js'
import { createRunner } from './runner.js'
import { samples } from './seed.js'
import { api, reply, Updates } from './api.js'

const config = configuration()
const { port } = config
const dev = process.argv.includes('--dev')
const addresses = ['127.0.0.1:' + port, 'localhost:' + port]
const mime: Record<string, string> = {
  '.css': 'text/css',
  '.js': 'text/javascript',
  '.svg': 'image/svg+xml',
  '.html': 'text/html',
  '.woff2': 'font/woff2',
}
if (!dev && !existsSync('dist/index.html')) throw Error('Run npm run build first.')
const updates = new Updates()
let handle: ReturnType<typeof api> | undefined
let queue: TaskQueue | undefined

const server = createServer(async (req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Referrer-Policy', 'no-referrer')
  res.setHeader('X-Frame-Options', 'DENY')
  const host = req.headers.host || ''
  if (
    !addresses.includes(host) ||
    (req.headers.origin && req.headers.origin !== 'http://' + host) ||
    (req.headers['sec-fetch-site'] === 'cross-site' && req.headers['sec-fetch-mode'] !== 'navigate')
  ) {
    return reply(res, 403, { error: 'Relay only accepts local same-origin requests.' })
  }
  if (!handle) return reply(res, 503, { error: 'Starting up.' })
  try {
    const path = (req.url ?? '').split('?')[0]
    if (path === '/api/stop') {
      if (
        req.method !== 'POST' ||
        !req.headers.origin ||
        req.headers['content-type'] !== 'application/json'
      ) {
        return reply(res, 403, { error: 'Use the local Settings page to stop Relay.' })
      }
      if (queue?.list().some((t) => t.status === 'running' || t.status === 'queued')) {
        return reply(res, 409, {
          error: 'Wait for running and queued tasks to finish before stopping Relay.',
        })
      }
      handle = undefined
      res.once('finish', close)
      return reply(res, 200, { stopped: true })
    }
    if (path.startsWith('/api/')) return await handle(req, res, path)
    if (vite) return vite.middlewares(req, res)
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; connect-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'",
    )
    if (
      req.method !== 'GET' ||
      !/^\/(?:index\.html|relay\.svg|assets\/[a-zA-Z0-9_.-]+\.(?:js|css|woff2|svg))?$/.test(path)
    ) {
      return reply(res, 404, { error: 'Not found.' })
    }
    const file = path === '/' ? 'dist/index.html' : 'dist' + path
    if (!existsSync(file)) return reply(res, 404, { error: 'Not found.' })
    const data = readFileSync(file)
    res.writeHead(200, {
      'Content-Type': mime[extname(file)],
      'Cache-Control': path.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
    })
    res.end(data)
  } catch {
    if (!res.headersSent) reply(res, 500, { error: 'Workspace operation failed.' })
    else res.end()
  }
})
const vite = dev
  ? await (
      await import('vite')
    ).createServer({
      server: {
        middlewareMode: true,
        hmr: { server },
        fs: { deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', '**/*.sqlite*', '**/data/**'] },
      },
      appType: 'spa',
    })
  : undefined
server.once('error', (error) => {
  console.error(
    (error as NodeJS.ErrnoException).code === 'EADDRINUSE'
      ? 'Port ' + port + ' is in use. Check whether Relay is already open.'
      : 'Cannot start server.',
  )
  process.exit(1)
})
server.listen(port, '127.0.0.1', () => {
  queue = new TaskQueue({
    dbPath: config.dbPath,
    runner: createRunner(config),
    onChange: updates.change,
    concurrency: config.concurrency,
    seed: config.demo ? samples() : [],
  })
  handle = api(queue, config, updates)
  console.log('Relay is ready at http://127.0.0.1:' + port + '/')
})
function close() {
  handle = undefined
  updates.close()
  queue?.close()
  server.close()
  server.closeAllConnections()
  void vite?.close()
}
process.once('SIGINT', close)
process.once('SIGTERM', close)
