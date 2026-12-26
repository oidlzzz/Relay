import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Action, TaskInput } from '../shared/types.js'
import type { Config } from './config.js'
import type { TaskQueue } from './queue.js'
import { untouched } from './seed.js'

export function validate(data: unknown, aiEnabled: boolean): TaskInput {
  if (!data || typeof data !== 'object') throw Error('Expected a task.')
  const { title, input, engine, agent, scheduledAt, approval } = data as TaskInput
  if (typeof title !== 'string' || !title.trim() || title.length > 100 || /[\r\n]/.test(title))
    throw Error('Use a title of 1 to 100 characters.')
  if (typeof input !== 'string' || !input.trim() || input.length > 24000)
    throw Error('Provide 1 to 24,000 characters of text.')
  if (
    !['local', 'ai'].includes(engine) ||
    !['summary', 'keywords', 'checklist', 'custom', 'workflow'].includes(agent)
  )
    throw Error('Unknown engine or agent.')
  if (engine === 'ai' && !aiEnabled) throw Error('Configure a model before using AI.')
  if (engine === 'local' && (agent === 'custom' || agent === 'workflow'))
    throw Error('This agent requires AI.')
  if (typeof approval !== 'boolean') throw Error('Specify approval as true or false.')
  if (
    scheduledAt !== null &&
    (!Number.isSafeInteger(scheduledAt) || scheduledAt <= Date.now() || scheduledAt > 8640000000000000)
  )
    throw Error('Schedule a time in the future.')
  return { title: title.trim(), input: input.trim(), engine, agent, approval, scheduledAt }
}

async function read(req: IncomingMessage) {
  const chunks: Buffer[] = []
  let total = 0
  for await (const chunk of req) {
    total += chunk.length
    if (total > 160_000) throw Error('Request too large.')
    chunks.push(chunk)
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}

export class Updates {
  private clients = new Set<ServerResponse>()
  private beat = setInterval(() => this.publish(': heartbeat\n\n'), 15000).unref()
  private publish(payload: string) {
    for (const client of this.clients) if (!client.writableNeedDrain) client.write(payload)
  }
  change = () => this.publish('data: refresh\n\n')
  connect(res: ServerResponse) {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      'X-Accel-Buffering': 'no',
    })
    this.clients.add(res)
    res.on('close', () => this.clients.delete(res))
    res.write('retry: 2000\ndata: refresh\n\n')
  }
  close() {
    clearInterval(this.beat)
    this.clients.forEach((client) => client.end())
  }
}

export function reply(res: ServerResponse, code: number, data: unknown) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
  res.end(JSON.stringify(data))
}

export function api(queue: TaskQueue, config: Config, updates: Updates) {
  const aiEnabled = !!config.apiKey
  const info = {
    aiEnabled,
    model: config.model,
    provider: new URL(config.baseUrl).host,
    concurrency: config.concurrency,
    timeoutMs: config.timeoutMs,
  }
  return async (req: IncomingMessage, res: ServerResponse, path: string) => {
    const fail = (status: number, error: string) => reply(res, status, { error })
    const ok = (data: unknown) => reply(res, 200, data)
    if (req.method === 'GET') {
      if (path === '/api/health') return ok({ app: 'relay' })
      if (path === '/api/events') return updates.connect(res)
      if (path === '/api/state') {
        const tasks = queue.list()
        return ok({ tasks, info, samples: tasks.filter(untouched).length })
      }
      return fail(404, 'Unknown endpoint.')
    }
    if (req.method !== 'POST' || req.headers['content-type']?.split(';')[0] !== 'application/json')
      return fail(415, 'Use POST with a JSON body.')
    let body
    try {
      body = await read(req)
    } catch {
      return fail(400, 'Invalid or oversized JSON.')
    }
    if (path === '/api/tasks') {
      if (queue.count() >= 400)
        return fail(409, 'This workspace holds 400 tasks. Remove older tasks to continue.')
      let data
      try {
        data = validate(body, aiEnabled)
      } catch (err) {
        return fail(400, (err as Error).message)
      }
      return reply(res, 201, queue.create(data))
    }
    if (path === '/api/clear-samples') return ok({ removed: queue.clearSamples(untouched) })
    const match = /^\/api\/tasks\/([a-z0-9-]+)\/(approve|retry|cancel|delete)$/.exec(path)
    if (!match) return fail(404, 'Unknown endpoint.')
    const [, id, action] = match
    const task = queue.get(id)
    if (!task) return fail(404, 'Task not found.')
    if ((action === 'retry' || action === 'approve') && task.engine === 'ai' && !aiEnabled)
      return fail(409, 'Configure a model before running this task.')
    try {
      if (action === 'delete') {
        queue.remove(id)
        return ok({ deleted: true })
      }
      return ok(queue.action(id, action as Action))
    } catch (error) {
      return fail(
        409,
        (error as Error).message.startsWith('Cannot ')
          ? (error as Error).message
          : 'This action is unavailable.',
      )
    }
  }
}
