import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { setImmediate, setTimeout as delay } from 'node:timers/promises'
import { TaskQueue } from '../server/queue.js'
import type { RunContext, Runner, Status, Task, TaskInput } from '../shared/types.js'

const input: TaskInput = {
  title: 'Review release notes',
  input: 'Fix sign-in page layout',
  agent: 'summary',
  engine: 'local',
  approval: false,
  scheduledAt: null,
}

function deferredOutput() {
  let resolve!: (text: string) => void
  let reject!: (error: Error) => void
  const promise = new Promise<string>((accept, fail) => {
    resolve = accept
    reject = fail
  })
  return { promise, resolve, reject }
}

function queue(t: TestContext, runner: Runner, concurrency = 2) {
  const q = new TaskQueue({ dbPath: ':memory:', runner, onChange() {}, concurrency })
  t.after(() => q.close())
  return q
}

async function reached(q: TaskQueue, id: string, status: Status) {
  const deadline = Date.now() + 3_000
  for (;;) {
    const task = q.get(id)
    assert.ok(task)
    if (task.status === status) return task
    assert.ok(Date.now() < deadline, `Expected ${status}, got ${task.status}`)
    await delay(5)
  }
}

function persistent(t: TestContext) {
  const dbPath = join(tmpdir(), 'relay-' + randomUUID() + '.db')
  const instances: TaskQueue[] = []
  t.after(() => {
    for (const q of instances) q.close()
    for (const suffix of ['', '-shm', '-wal']) rmSync(dbPath + suffix, { force: true })
  })
  return (runner: Runner, seed?: Task[]) => {
    const q = new TaskQueue({ dbPath, runner, onChange() {}, concurrency: 1, seed })
    instances.push(q)
    return q
  }
}

test('subscribers see each persisted state change and intermediate log', async (t) => {
  const updates: Array<[Status, number]> = []
  let lateLog: RunContext['log'] | undefined
  const q = new TaskQueue({
    dbPath: ':memory:',
    onChange() {
      const current = q.list()[0]!
      updates.push([current.status, current.logs.length])
    },
    async runner(task, { log }) {
      lateLog = log
      log('Reading input.')
      return task.input
    },
  })
  t.after(() => q.close())
  const task = q.create(input)
  assert.equal(task.status, 'queued')
  const done = await reached(q, task.id, 'completed')
  assert.equal(done.output, input.input)
  assert.ok(done.startedAt && done.finishedAt && done.finishedAt >= done.startedAt)
  lateLog?.('Should be ignored.')
  assert.deepEqual(updates, [
    ['queued', 1],
    ['running', 2],
    ['running', 3],
    ['completed', 4],
  ])
  assert.throws(() => q.action(task.id, 'retry'))
  assert.throws(() => q.action(task.id, 'cancel'))
})

test('cancelled approvals require explicit approval again after retry', async (t) => {
  let calls = 0
  const q = queue(t, async () => {
    calls++
    return 'ok'
  })
  const { id } = q.create({ ...input, approval: true })
  assert.throws(() => q.action(id, 'retry'))
  assert.throws(() => q.remove(id))
  assert.equal(q.action(id, 'cancel').status, 'cancelled')
  assert.equal(q.action(id, 'retry').status, 'pending')
  await setImmediate()
  assert.equal(calls, 0)
  assert.equal(q.action(id, 'approve').status, 'queued')
  assert.throws(() => q.action(id, 'approve'))
  assert.equal((await reached(q, id, 'completed')).attempt, 2)
  assert.equal(calls, 1)
})

test('a new earlier deadline wakes the scheduler and respects approval', async (t) => {
  const calls: string[] = []
  const q = queue(t, async (task) => {
    calls.push(task.title)
    return 'ok'
  })
  const later = q.create({ ...input, scheduledAt: Date.now() + 60_000 })
  await setImmediate()
  const due = Date.now() + 25
  const early = q.create({ ...input, scheduledAt: due, approval: true })
  assert.equal(early.status, 'scheduled')
  assert.throws(() => q.action(early.id, 'approve'))
  await reached(q, early.id, 'pending')
  assert.ok(Date.now() >= due)
  assert.deepEqual(calls, [])
  q.action(later.id, 'cancel')
  q.action(early.id, 'approve')
  await reached(q, early.id, 'completed')
  assert.equal(q.get(later.id)?.status, 'cancelled')
  assert.equal(calls.length, 1)
})

test('concurrency is bounded, queued jobs are FIFO and queued cancellation never runs', async (t) => {
  const starts: string[] = []
  const release: Array<() => void> = []
  let count = 0
  let peak = 0
  const q = queue(
    t,
    async (task) => {
      starts.push(task.title)
      peak = Math.max(++count, peak)
      await new Promise<void>((resolve) => release.push(resolve))
      count--
      return 'done'
    },
    2,
  )
  const tasks = ['a', 'b', 'c', 'd', 'e'].map((title) => q.create({ ...input, title }))
  assert.deepEqual(
    q.list().map((task) => task.title),
    ['e', 'd', 'c', 'b', 'a'],
  )
  await setImmediate()
  assert.deepEqual(starts, ['a', 'b'])
  q.action(tasks[2]!.id, 'cancel')
  release.shift()!()
  await setImmediate()
  assert.deepEqual(starts, ['a', 'b', 'd'])
  release.shift()!()
  await setImmediate()
  assert.deepEqual(starts, ['a', 'b', 'd', 'e'])
  for (const finish of release) finish()
  await reached(q, tasks[4]!.id, 'completed')
  assert.equal(peak, 2)
})

test('late runner output and logs cannot overwrite a successful retry', async (t) => {
  const stale = deferredOutput()
  const prior: RunContext[] = []
  const q = queue(t, async (_, ctx) => {
    prior.push(ctx)
    return prior.length === 1 ? stale.promise : 'fresh'
  })
  const { id } = q.create(input)
  await reached(q, id, 'running')
  q.action(id, 'cancel')
  assert.ok(prior[0]!.signal.aborted)
  q.action(id, 'retry')
  await reached(q, id, 'completed')
  prior[0]!.log('stale log')
  stale.resolve('stale result')
  await setImmediate()
  assert.equal(q.get(id)?.output, 'fresh')
  assert.ok(!q.get(id)?.logs.some((log) => log.message === 'stale log'))
})

test('deleting a cancelled job while it winds down cannot resurrect it', async (t) => {
  const work = deferredOutput()
  const q = queue(t, async () => work.promise)
  const { id } = q.create(input)
  await reached(q, id, 'running')
  q.action(id, 'cancel')
  q.remove(id)
  work.reject(new Error('late rejection'))
  await setImmediate()
  assert.equal(q.get(id), undefined)
  assert.throws(() => q.remove(id), /not found/i)
  assert.throws(() => q.action(id, 'retry'), /not found/i)
})

test('retry clears prior error and timestamps but preserves the audit log', async (t) => {
  let count = 0
  const q = queue(t, async () => {
    if (++count === 1) throw new Error('provider unavailable')
    return 'success'
  })
  const { id } = q.create(input)
  const failed = await reached(q, id, 'failed')
  assert.equal(failed.error, 'provider unavailable')
  const retry = q.action(id, 'retry')
  assert.equal(retry.error, '')
  assert.equal(retry.startedAt, null)
  assert.equal(retry.finishedAt, null)
  assert.equal(retry.attempt, 2)
  const result = await reached(q, id, 'completed')
  assert.equal(result.output, 'success')
  assert.deepEqual(result.logs.slice(0, failed.logs.length), failed.logs)
})

test('restart preserves queued, pending and scheduled tasks without replaying in-flight work', async (t) => {
  const open = persistent(t)
  const old = deferredOutput()
  const first = open(async () => old.promise)
  const running = first.create(input)
  const queued = first.create({ ...input, title: 'next' })
  const pending = first.create({ ...input, approval: true })
  const scheduled = first.create({ ...input, scheduledAt: Date.now() + 75, title: 'scheduled' })
  await reached(first, running.id, 'running')
  first.close()
  const next = open(async (task) => task.title)
  old.resolve('stale')
  const interrupted = next.get(running.id)
  assert.equal(interrupted?.status, 'failed')
  assert.match(interrupted!.error, /server stopped/)
  assert.equal((await reached(next, queued.id, 'completed')).output, 'next')
  const done = await reached(next, scheduled.id, 'completed')
  assert.ok(done.startedAt! >= scheduled.scheduledAt!)
  assert.equal(next.get(pending.id)?.status, 'pending')
  assert.equal(next.get(running.id)?.status, 'failed')
})

test('sample tasks are seeded only once, even after the final task is deleted', (t) => {
  const open = persistent(t)
  const sample: Task = {
    ...input,
    id: 'seed',
    status: 'completed',
    output: 'sample',
    error: '',
    attempt: 1,
    createdAt: 1,
    startedAt: 1,
    finishedAt: 2,
    logs: [],
  }
  const q = open(async () => '', [sample])
  assert.deepEqual(q.list(), [sample])
  q.remove(sample.id)
  q.close()
  assert.deepEqual(open(async () => '', [sample]).list(), [])
})

test('approval joins the back of the queue even when timestamps are equal', async (t) => {
  const order: string[] = []
  const q = queue(
    t,
    async (task) => {
      order.push(task.title)
      return 'done'
    },
    1,
  )
  const fixed = Date.now()
  const clock = t.mock.method(Date, 'now', () => fixed)
  const prior = q.create({ ...input, title: 'approval', approval: true })
  q.create({ ...input, title: 'immediate' })
  q.action(prior.id, 'approve')
  clock.mock.restore()
  await reached(q, prior.id, 'completed')
  assert.deepEqual(order, ['immediate', 'approval'])
})

test('sample cleanup rolls back on failure, skips running jobs and only emits on change', async (t) => {
  let notifications = 0
  const work = deferredOutput()
  const q = new TaskQueue({
    dbPath: ':memory:',
    runner: () => work.promise,
    onChange() {
      notifications++
    },
  })
  t.after(() => q.close())
  const running = q.create({ ...input, title: 'sample' })
  q.create({ ...input, title: 'sample', approval: true })
  q.create({ ...input, title: 'sample', scheduledAt: Date.now() + 60_000 })
  const mine = q.create({ ...input, title: 'mine', approval: true })
  await reached(q, running.id, 'running')
  const initial = notifications
  let seen = 0
  assert.throws(
    () =>
      q.clearSamples(() => {
        if (++seen === 2) throw new Error('stop')
        return true
      }),
    /stop/,
  )
  assert.equal(q.count(), 4)
  assert.equal(notifications, initial)
  assert.equal(
    q.clearSamples((task) => task.title === 'sample'),
    2,
  )
  assert.equal(
    q.clearSamples((task) => task.title === 'sample'),
    0,
  )
  assert.equal(notifications, initial + 1)
  assert.equal(q.count(), 2)
  assert.equal(q.get(mine.id)?.status, 'pending')
  assert.equal(q.get(running.id)?.status, 'running')
  work.resolve('done')
  await reached(q, running.id, 'completed')
})
