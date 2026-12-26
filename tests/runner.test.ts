import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer, type RequestListener } from 'node:http'
import { test, type TestContext } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { createRunner } from '../server/runner.js'
import type { TaskInput } from '../shared/types.js'

const task: TaskInput = {
  title: 'Weekly summary',
  input: 'State the goal.',
  agent: 'summary',
  engine: 'ai',
  approval: false,
  scheduledAt: null,
}
function runContext() {
  const controller = new AbortController()
  const logs: string[] = []
  return { controller, signal: controller.signal, logs, log: (message: string) => logs.push(message) }
}

// Only the ephemeral loopback server receives test requests.
async function provider(t: TestContext, handler: RequestListener, timeoutMs = 3000) {
  const server = createServer(handler)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => {
    server.closeAllConnections()
    server.close()
  })
  const address = server.address()
  assert(address && typeof address === 'object')
  return createRunner({
    apiKey: 'test-secret',
    model: 'test-model',
    timeoutMs,
    localDelayMs: 0,
    baseUrl: `http://127.0.0.1:${address.port}/v1/`,
  })
}

test('offline summaries extract recurring topics and keep source order', async () => {
  const ctx = runContext()
  const input = 'Flowers bloom.\nRelay processed requests.\nCoffee tastes good.\nRelay finished requests.'
  const run = createRunner({ localDelayMs: 0 })
  assert.equal(
    await run({ ...task, engine: 'local', input }, ctx),
    '- Relay processed requests.\n- Relay finished requests.',
  )
  assert.equal(ctx.logs.length, 3)
})

test('offline keyword counts and checklist extraction support Chinese and English', async () => {
  const run = createRunner({ localDelayMs: 0 })
  const keywords = await run(
    { ...task, engine: 'local', agent: 'keywords', input: 'Relay, relay, RELAY. 任务 任务' },
    runContext(),
  )
  assert.match(keywords, /relay +×3/)
  assert.match(keywords, /任务 +×2/)
  const input =
    '会议纪要\n待办：检查部署\nTODO: Draft email\n- [ ] Draft email\n- [x] Open review\n已完成测试'
  const list = await run({ ...task, engine: 'local', agent: 'checklist', input }, runContext())
  assert.equal(list, '- [ ] 检查部署\n- [ ] Draft email')
})

test('offline tasks support cancellation and cannot silently use a remote provider', async () => {
  const run = createRunner({ localDelayMs: 1000 })
  const ctx = runContext()
  const executing = run({ ...task, engine: 'local' }, ctx)
  ctx.controller.abort()
  await assert.rejects(executing, { name: 'AbortError' })
  await assert.rejects(
    run({ ...task, engine: 'local', agent: 'custom' }, runContext()),
    /require an AI model/,
  )
  await assert.rejects(run(task, runContext()), /API key/)
  const unsafe = createRunner({ apiKey: 'test-secret', baseUrl: 'http://example.invalid/v1' })
  await assert.rejects(unsafe(task, runContext()), /HTTPS/)
})

test('meeting paragraphs produce individual actions and ignore unrelated discussion', async () => {
  const run = createRunner({ localDelayMs: 0 })
  const input =
    'Maya will test the app. Send the report. The team met today.\n会议结束。请准备材料。确认时间。'
  const list = await run({ ...task, engine: 'local', agent: 'checklist', input }, runContext())
  assert.equal(
    list,
    '- [ ] Maya will test the app.\n- [ ] Send the report.\n- [ ] 请准备材料。\n- [ ] 确认时间。',
  )
})

test('chat request carries server config and handles fragmented SSE including a split UTF-8 character', async (t) => {
  const run = await provider(t, async (req, res) => {
    assert.equal(req.url, '/v1/chat/completions')
    assert.equal(req.method, 'POST')
    assert.equal(req.headers.authorization, 'Bearer test-secret')
    let text = ''
    for await (const chunk of req) text += chunk
    const payload = JSON.parse(text)
    assert.equal(payload.model, 'test-model')
    assert.equal(payload.stream, true)
    assert.equal(payload.messages[1].content, task.input)
    assert.match(payload.messages[0].content, /Summarize/)
    res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' })
    const frame = Buffer.from(': ping\r\n\r\ndata: {"choices":[{"delta":{"content":"你"}}]}\r\n\r\n')
    const split = frame.indexOf('你') + 1
    res.write(frame.subarray(0, split))
    await sleep(5)
    res.write(frame.subarray(split))
    res.end('data: {"choices":[{"delta":{"content":"好"}}]}\n\ndata: [DONE]\n\n')
  })
  const ctx = runContext()
  assert.equal(await run(task, ctx), '你好')
  assert.doesNotMatch(ctx.logs.join(' '), /test-secret|你好|State the goal/)
})

test('non-streaming JSON responses also work', async (t) => {
  const run = await provider(t, (_req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ choices: [{ message: { content: '  Done.  ' } }] }))
  })
  assert.equal(await run({ ...task, agent: 'custom' }, runContext()), 'Done.')
})

test('progress extends the deadline for a long but healthy response', async (t) => {
  const run = await provider(
    t,
    async (_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' })
      for (let n = 0; n < 6; n++) {
        res.write('data: {"choices":[{"delta":{"content":"."}}]}\n\n')
        await sleep(75)
      }
      res.end('data: {"choices":[{"finish_reason":"stop"}]}\n\n')
    },
    300,
  )
  assert.equal(await run(task, runContext()), '......')
})

test('heartbeat comments cannot keep a stalled response alive', async (t) => {
  const run = await provider(
    t,
    (_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' })
      const pings = setInterval(() => res.write(': ping\n\n'), 15)
      res.on('close', () => clearInterval(pings))
    },
    150,
  )
  await assert.rejects(run(task, runContext()), /stopped making progress/)
})

test('cancelling an in-flight remote task aborts the fetch', async (t) => {
  const ctx = runContext()
  const run = await provider(t, (_req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/event-stream' })
    res.write(': hello\n\n')
    ctx.controller.abort()
  })
  await assert.rejects(run(task, ctx), { name: 'AbortError' })
})

test('provider failures exclude provider bodies from errors', async (t) => {
  const run = await provider(t, (_req, res) => {
    res.writeHead(401)
    res.end('Invalid key test-secret')
  })
  await assert.rejects(run(task, runContext()), (error: Error) => {
    assert.match(error.message, /HTTP 401/)
    assert.doesNotMatch(error.message, /test-secret/)
    return true
  })
})

test('reject truncated streams and oversized answers', async (t) => {
  const truncated = await provider(t, (_req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/event-stream' })
    res.end('data: {"choices":[{"delta":{"content":"partial"}}]}\n\n')
  })
  await assert.rejects(truncated(task, runContext()), /ended before completion/)
  const large = await provider(t, (_req, res) => {
    res.end(JSON.stringify({ choices: [{ message: { content: 'x'.repeat(32_001) } }] }))
  })
  await assert.rejects(large(task, runContext()), /size limit/)
})

const workflow: TaskInput = {
  ...task,
  agent: 'workflow',
  input: '发布前需要检查应用。\n待办：测试应用\n待办：更新应用',
}

test('workflow runs only the selected local tools and submits their findings once', async (t) => {
  const requests: string[] = []
  const plan = '```json\n{ "tools": ["checklist", "keywords"] }\n```'
  const run = await provider(t, async (req, res) => {
    req.setEncoding('utf8')
    let text = ''
    for await (const chunk of req) text += chunk
    requests.push(JSON.parse(text).messages[1].content)
    const content = requests.length === 1 ? plan : '测试并更新应用。'
    res.end(JSON.stringify({ choices: [{ message: { content } }] }))
  })
  const ctx = runContext()
  assert.equal(await run(workflow, ctx), '测试并更新应用。')
  assert.equal(requests.length, 2)
  assert.equal(requests[0], workflow.input)
  const { input, findings } = JSON.parse(requests[1])
  assert.equal(input, workflow.input)
  assert.deepEqual(Object.keys(findings), ['checklist', 'keywords'])
  assert.match(findings.checklist, /- \[ \] 测试应用/)
  assert.match(findings.keywords, /应用 +×3/)
  assert.match(ctx.logs.join(' '), /1\/2.*checklist, keywords.*2\/2/)
  assert.doesNotMatch(ctx.logs.join(' '), /测试应用/)
})

test('untrusted plans cannot trigger tools or a follow-up call', async (t) => {
  let calls = 0
  let content = ''
  const run = await provider(t, (_req, res) => {
    calls++
    res.end(JSON.stringify({ choices: [{ message: { content } }] }))
  })
  await assert.rejects(run({ ...workflow, engine: 'local' }, runContext()), /require an AI model/)
  assert.equal(calls, 0)
  for (const invalid of [
    'not a plan',
    '{"tools":[]}',
    '{"tools":["run"]}',
    '{"tools":[null]}',
    '{"tools":["summary","summary"]}',
    '{"tools":["custom"],"tools":["keywords"]}',
    '{"tools":["summary"],"args":"extra"}',
    '{"tools":["workflow"]}',
    '{"tools":[{"id":"summary"}]}',
    '{"tools":["summary"]} extra text',
  ]) {
    const before: number = calls
    content = invalid
    const ctx = runContext()
    await assert.rejects(run(workflow, ctx), /Invalid tool plan/)
    assert.equal(calls, before + 1)
    assert.doesNotMatch(ctx.logs.join(' '), /Running local tool/)
  }
})

test('cancelling during tool execution prevents the second request', async (t) => {
  let calls = 0
  const run = await provider(t, (_req, res) => {
    calls++
    res.end(JSON.stringify({ choices: [{ message: { content: '{"tools":["summary","keywords"]}' } }] }))
  })
  const ctx = runContext()
  await assert.rejects(
    run(workflow, {
      signal: ctx.signal,
      log(message) {
        if (message.includes('Running local tool: summary')) ctx.controller.abort()
      },
    }),
    { name: 'AbortError' },
  )
  assert.equal(calls, 1)
})
