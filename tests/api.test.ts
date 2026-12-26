import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { test, type TestContext } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { api, Updates, validate } from '../server/api.js'
import type { Config } from '../server/config.js'
import { TaskQueue } from '../server/queue.js'
import { createRunner } from '../server/runner.js'
import { samples } from '../server/seed.js'
import type { Runner, Status, Task, TaskInput } from '../shared/types.js'

const example: TaskInput = {
  title: 'Prepare release',
  input: 'Publish the notes.',
  engine: 'local',
  agent: 'checklist',
  approval: true,
  scheduledAt: null,
}
const secret = 'fixture-api-key-do-not-return'
type State = { tasks: Task[]; info: Record<string, unknown>; samples: number }

// Use real HTTP parsing, storage, worker scheduling and event delivery without
// loading a developer's .env, opening their database or calling a provider.
async function fixture(t: TestContext, opts: { ai?: boolean; seed?: Task[]; runner?: Runner } = {}) {
  const config: Config = {
    port: 0,
    dbPath: ':memory:',
    demo: !!opts.seed,
    concurrency: 2,
    timeoutMs: 10000,
    apiKey: opts.ai ? secret : '',
    baseUrl: 'https://provider.invalid/private-route/v1',
    model: 'fixture',
  }
  const updates = new Updates()
  const queue = new TaskQueue({
    dbPath: config.dbPath,
    onChange: updates.change,
    concurrency: config.concurrency,
    seed: opts.seed,
    runner: opts.runner ?? createRunner({ localDelayMs: 0 }),
  })
  const route = api(queue, config, updates)
  const server = createServer((req, res) => {
    route(req, res, req.url!).catch((error) => res.destroy(error))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(async () => {
    updates.close()
    queue.close()
    const closed = once(server, 'close')
    server.close()
    server.closeAllConnections()
    await closed
  })
  const addr = server.address()
  assert.ok(addr && typeof addr === 'object')
  const base = 'http://127.0.0.1:' + addr.port + '/api'
  const call = async <T = unknown>(path: string, code: number, init?: RequestInit) => {
    const res = await fetch(base + path, { signal: AbortSignal.timeout(5000), ...init })
    const text = await res.text()
    assert.equal(res.status, code, path + ' returned HTTP ' + res.status)
    assert.match(res.headers.get('content-type')!, /^application\/json/)
    assert.equal(res.headers.get('cache-control'), 'no-store')
    assert.ok(!text.includes(secret) && !text.includes('private-route'))
    const body = JSON.parse(text)
    if (code >= 400) assert.equal(typeof body.error, 'string')
    return body as T
  }
  const post = <T = Task>(path: string, data: unknown = {}, code = 200) =>
    call<T>(path, code, {
      method: 'POST',
      body: JSON.stringify(data),
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
    })
  const state = () => call<State>('/state', 200)
  const waitFor = async (id: string, target: Status) => {
    const end = Date.now() + 3000
    for (;;) {
      const task = (await state()).tasks.find((item) => item.id === id)
      assert.ok(task)
      if (task.status === target) return task
      assert.ok(Date.now() < end, 'Expected ' + target + ', got ' + task.status)
      await delay(5)
    }
  }
  return { call, post, state, waitFor, base }
}

test('validation checks field types, agent compatibility and timestamp bounds', () => {
  for (const data of [undefined, null, {}, [], 1, 'not a task']) assert.throws(() => validate(data, true))
  for (const patch of [
    { title: 1 },
    { title: ' ' },
    { title: 'one\ntwo' },
    { title: 'a'.repeat(101) },
    { input: [] },
    { input: '' },
    { input: 'a'.repeat(24001) },
    { agent: 'unknown' },
    { agent: 'custom' },
    { engine: 'unknown' },
    { approval: 'true' },
    { scheduledAt: Date.now() - 1 },
    { scheduledAt: Infinity },
    { scheduledAt: 'tomorrow' },
    { scheduledAt: Date.now() + 1000.5 },
    { scheduledAt: 8640000000000001 },
  ])
    assert.throws(() => validate({ ...example, ...patch }, true))
  const max = { ...example, title: 't'.repeat(100), input: 'x'.repeat(24000) }
  assert.deepEqual(validate(max, false), max)
  assert.deepEqual(
    validate(
      {
        ...example,
        title: ' Prepare release ',
        input: ' Publish the notes.\n',
        status: 'completed',
        logs: [],
        id: 'fake',
        output: 'fake',
      },
      false,
    ),
    example,
  )
})

test('workflow requires the AI engine and a configured model', async (t) => {
  const { post, state } = await fixture(t, { ai: true })
  const workflow = { ...example, agent: 'workflow' }
  await post('/tasks', workflow, 400)
  const aiTask = { ...workflow, engine: 'ai' }
  assert.throws(() => validate(aiTask, false), /configure a model/i)
  const task = await post('/tasks', aiTask, 201)
  assert.equal(task.agent, 'workflow')
  assert.equal(task.status, 'pending')
  assert.deepEqual((await state()).tasks, [task])
})

test('health and public model configuration never return the API key or provider path', async (t) => {
  const { call, post, state } = await fixture(t, { ai: true })
  assert.deepEqual(await call('/health', 200), { app: 'relay' })
  const task = await post('/tasks', { ...example, engine: 'ai', agent: 'custom' }, 201)
  assert.equal(task.status, 'pending')
  const data = await state()
  assert.deepEqual(data.info, {
    aiEnabled: true,
    provider: 'provider.invalid',
    model: 'fixture',
    concurrency: 2,
    timeoutMs: 10000,
  })
  assert.deepEqual(data.tasks, [task])
})

test('malformed JSON, oversized bodies, unsupported requests and invalid data cannot create jobs', async (t) => {
  const { call, post, state } = await fixture(t)
  await call('/missing', 404)
  await post('/unknown', {}, 404)
  await post('/tasks/missing/retry', {}, 404)
  await call('/tasks', 415, { method: 'POST', body: '{}' })
  await call('/tasks', 415, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: '{}' })
  await call('/tasks', 400, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{' })
  await post('/tasks', { ...example, extra: 'x'.repeat(161000) }, 400)
  await post('/tasks', { ...example, agent: 'custom' }, 400)
  await post('/tasks', { ...example, engine: 'ai' }, 400)
  await post('/tasks', { ...example, title: '  ' }, 400)
  assert.deepEqual((await state()).tasks, [])
})

test('SSE sends refresh signals on connect and mutations without streaming task content', async (t) => {
  const { base, post } = await fixture(t)
  const response = await fetch(base + '/events', { signal: AbortSignal.timeout(5000) })
  assert.equal(response.status, 200)
  assert.match(response.headers.get('content-type')!, /^text\/event-stream/)
  assert.match(response.headers.get('cache-control')!, /no-cache/)
  const reader = response.body!.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  async function nextEvent() {
    while (!buffer.includes('\n\n')) {
      const { value, done } = await reader.read()
      assert.equal(done, false)
      buffer += decoder.decode(value, { stream: true })
    }
    const end = buffer.indexOf('\n\n')
    const event = buffer.slice(0, end)
    buffer = buffer.slice(end + 2)
    return event
  }
  try {
    assert.match(await nextEvent(), /^retry: \d+\ndata: refresh$/)
    const task = await post('/tasks', example, 201)
    assert.equal(await nextEvent(), 'data: refresh')
    await post('/tasks/' + task.id + '/cancel')
    assert.equal(await nextEvent(), 'data: refresh')
  } finally {
    await reader.cancel()
  }
})

test('local API approval runs the real agent and exposes output and logs before deletion', async (t) => {
  const { post, waitFor, state } = await fixture(t)
  const task = await post('/tasks', { ...example, status: 'running', id: 'fake' }, 201)
  assert.equal(task.status, 'pending')
  assert.notEqual(task.id, 'fake')
  const path = '/tasks/' + task.id
  await post(path + '/delete', {}, 409)
  assert.equal((await post(path + '/approve')).status, 'queued')
  await post(path + '/approve', {}, 409)
  const done = await waitFor(task.id, 'completed')
  assert.match(done.output, /- \[ \] Publish the notes\./)
  assert.ok(done.logs.some((log) => log.message.includes('locally')))
  await post(path + '/cancel', {}, 409)
  await post(path + '/retry', {}, 409)
  await post(path + '/invalid', {}, 404)
  assert.deepEqual(await post(path + '/delete'), { deleted: true })
  await post(path + '/delete', {}, 404)
  assert.deepEqual((await state()).tasks, [])
})

test('scheduled cancellation and failed retries retain approval requirements over HTTP', async (t) => {
  let runs = 0
  const { post, waitFor } = await fixture(t, {
    runner: async () => {
      if (++runs === 1) throw new Error('Test interruption')
      return 'Recovered'
    },
  })
  const task = await post('/tasks', { ...example, scheduledAt: Date.now() + 60_000 }, 201)
  const path = '/tasks/' + task.id
  assert.equal(task.status, 'scheduled')
  await post(path + '/approve', {}, 409)
  assert.equal((await post(path + '/cancel')).status, 'cancelled')
  assert.equal((await post(path + '/retry')).status, 'pending')
  assert.equal(runs, 0)
  await post(path + '/approve')
  assert.equal((await waitFor(task.id, 'failed')).error, 'Test interruption')
  assert.equal((await post(path + '/retry')).status, 'pending')
  await post(path + '/approve')
  const done = await waitFor(task.id, 'completed')
  assert.equal(done.attempt, 3)
  assert.equal(done.output, 'Recovered')
})

test('workspace without model configuration blocks retries of saved AI failures', async (t) => {
  const old: Task = { ...samples()[0]!, id: 'former-task', status: 'failed', engine: 'ai', output: '' }
  const { post, state } = await fixture(t, { seed: [old] })
  await post('/tasks/former-task/retry', {}, 409)
  assert.deepEqual((await state()).tasks, [old])
})

test('removing credentials blocks approval of a pending AI task without consuming its approval', async (t) => {
  const before = await fixture(t, { ai: true })
  const pending = await before.post('/tasks', { ...example, engine: 'ai', agent: 'workflow' }, 201)
  let calls = 0
  const after = await fixture(t, {
    seed: [pending],
    runner: async () => {
      calls++
      return 'unexpected'
    },
  })
  const path = '/tasks/' + pending.id
  const error = await after.post<{ error: string }>(path + '/approve', {}, 409)
  assert.match(error.error, /configure a model/i)
  assert.deepEqual((await after.state()).tasks, [pending])
  assert.equal(calls, 0)
  assert.equal((await after.post(path + '/cancel')).status, 'cancelled')
})

test('demo cleanup spares real tasks and examples the user has interacted with', async (t) => {
  const seed = samples()
  const { post, state } = await fixture(t, { seed })
  assert.equal((await state()).samples, seed.length)
  const changed = seed.find((task) => task.status === 'pending')!
  await post('/tasks/' + changed.id + '/cancel')
  const mine = await post('/tasks', { ...example, title: changed.title }, 201)
  assert.deepEqual(await post('/clear-samples'), { removed: seed.length - 1 })
  assert.deepEqual(await post('/clear-samples'), { removed: 0 })
  const after = await state()
  assert.equal(after.samples, 0)
  assert.deepEqual(after.tasks.map((task) => task.id).sort(), [mine.id, changed.id].sort())
})

test('capacity rejection is lifted after deleting an old task', async (t) => {
  const completed = samples().find((task) => task.status === 'completed')!
  const seed = Array.from({ length: 400 }, (_, i) => ({ ...completed, id: 'old-' + i }))
  const { post, state } = await fixture(t, { seed })
  await post('/tasks', example, 409)
  await post('/tasks/old-0/delete')
  await post('/tasks', example, 201)
  assert.equal((await state()).tasks.length, 400)
})
