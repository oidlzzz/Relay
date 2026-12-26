import { randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { Action, Runner, Task, TaskInput } from '../shared/types.js'

interface QueueOptions {
  dbPath: string
  runner: Runner
  onChange: () => void
  concurrency?: number
  seed?: Task[]
}

const terminal = new Set<Task['status']>(['completed', 'failed', 'cancelled'])
const decode = (row: { [key: string]: unknown }) => JSON.parse(row.snapshot as string) as Task

/**
 * A single local worker owns this database. Each snapshot includes its event log,
 * so a state transition and its explanation are always committed together.
 */
export class TaskQueue {
  private readonly db: DatabaseSync
  private readonly runner: Runner
  private readonly onChange: () => void
  private readonly concurrency: number
  // Key by execution, not task id. A cancelled runner can still be winding down
  // while the user retries the same task in another free slot.
  private readonly active = new Map<AbortController, string>()
  private wake?: NodeJS.Timeout
  private tickPending = false
  private closed = false

  constructor(options: QueueOptions) {
    this.concurrency = options.concurrency ?? 2
    if (!Number.isSafeInteger(this.concurrency) || this.concurrency < 1) {
      throw new Error('Concurrency must be a positive integer.')
    }
    this.runner = options.runner
    this.onChange = options.onChange
    if (options.dbPath !== ':memory:') mkdirSync(dirname(options.dbPath), { recursive: true })
    this.db = new DatabaseSync(options.dbPath)
    try {
      this.db.exec('PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; BEGIN IMMEDIATE')
      // Table existence, not row count, distinguishes a first visit from a
      // workspace that the user intentionally emptied.
      const exists = this.db.prepare("SELECT 1 FROM sqlite_schema WHERE name='tasks'").get()
      if (!exists) {
        this.db.exec(`
          CREATE TABLE tasks (
            id TEXT PRIMARY KEY,
            snapshot TEXT NOT NULL CHECK (json_valid(snapshot)),
            status TEXT AS (json_extract(snapshot, '$.status')),
            scheduled_at INTEGER AS (json_extract(snapshot, '$.scheduledAt')),
            created_at INTEGER AS (json_extract(snapshot, '$.createdAt')),
            ready_order INTEGER
          ) STRICT;
          CREATE INDEX by_schedule ON tasks(status, scheduled_at);
          CREATE INDEX by_queue ON tasks(status, ready_order);
          CREATE INDEX by_creation ON tasks(created_at);
        `)
        for (const task of options.seed ?? []) this.write(task)
      }
      // Never replay a possibly billable call after a crash. The user can
      // explicitly retry, including a new approval when one is required.
      const interrupted = this.db.prepare("SELECT snapshot FROM tasks WHERE status='running'").all()
      for (const task of interrupted.map(decode)) {
        task.status = 'failed'
        task.finishedAt = Date.now()
        task.error = 'The server stopped during this run. Retry to start a new attempt.'
        task.logs.push({ at: task.finishedAt, message: task.error })
        this.write(task)
      }
      this.db.exec('COMMIT')
      if (interrupted.length || (!exists && options.seed?.length)) {
        queueMicrotask(() => {
          if (!this.closed) this.onChange()
        })
      }
    } catch (error) {
      this.db.close()
      throw error
    }
    this.requestTick()
  }

  list(): Task[] {
    return this.db
      .prepare('SELECT snapshot FROM tasks ORDER BY created_at DESC, rowid DESC')
      .all()
      .map(decode)
  }

  count(): number {
    return Number(this.db.prepare('SELECT count(*) AS total FROM tasks').get()!.total)
  }

  clearSamples(matches: (task: Task) => boolean): number {
    let removed = 0
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const rows = this.db.prepare("SELECT snapshot FROM tasks WHERE status <> 'running'").all()
      const remove = this.db.prepare("DELETE FROM tasks WHERE id=? AND status <> 'running'")
      for (const row of rows) {
        const task = decode(row)
        if (matches(task)) removed += Number(remove.run(task.id).changes)
      }
      this.db.exec('COMMIT')
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
    if (removed) {
      this.onChange()
      this.requestTick()
    }
    return removed
  }

  get(id: string): Task | undefined {
    const row = this.db.prepare('SELECT snapshot FROM tasks WHERE id=?').get(id)
    return row && decode(row)
  }

  create(input: TaskInput): Task {
    const now = Date.now()
    const later = input.scheduledAt !== null && input.scheduledAt > now
    const task: Task = {
      ...input,
      id: randomUUID(),
      createdAt: now,
      attempt: 1,
      startedAt: null,
      finishedAt: null,
      output: '',
      error: '',
      logs: [],
      status: later ? 'scheduled' : input.approval ? 'pending' : 'queued',
    }
    this.record(
      task,
      later ? 'Scheduled for a later run.' : input.approval ? 'Waiting for approval.' : 'Task queued.',
    )
    this.requestTick()
    return task
  }

  action(id: string, action: Action): Task {
    const task = this.get(id)
    if (!task) throw new Error('Task not found.')
    if (action === 'approve' && task.status === 'pending') {
      task.status = 'queued'
      this.record(task, 'Approved and queued.')
    } else if (action === 'cancel' && !terminal.has(task.status)) {
      task.status = 'cancelled'
      task.finishedAt = Date.now()
      for (const [controller, runningId] of this.active) {
        if (runningId === id) controller.abort()
      }
      this.record(task, 'Cancelled by user.')
    } else if (action === 'retry' && (task.status === 'failed' || task.status === 'cancelled')) {
      task.attempt++
      task.status = task.approval ? 'pending' : 'queued'
      task.startedAt = task.finishedAt = task.scheduledAt = null
      task.output = task.error = ''
      this.record(
        task,
        `Retry ${task.approval ? 'awaiting approval' : 'queued'} for attempt ${task.attempt}.`,
      )
    } else {
      throw new Error(`Cannot ${action} a task with status ${task.status}.`)
    }
    this.requestTick()
    return task
  }

  remove(id: string): void {
    const task = this.get(id)
    if (!task) throw new Error('Task not found.')
    if (!terminal.has(task.status)) throw new Error('Cancel the task before deleting it.')
    this.db.prepare('DELETE FROM tasks WHERE id=?').run(id)
    this.onChange()
  }

  close(): void {
    if (this.closed) return
    this.closed = true
    clearTimeout(this.wake)
    for (const controller of this.active.keys()) controller.abort()
    this.db.close()
  }

  private write(task: Task) {
    // Assign order when a task actually joins the queue. A late approval or
    // retry goes to the back, even if system time moves backwards.
    this.db
      .prepare(
        `
      INSERT INTO tasks(id, snapshot, ready_order) VALUES (?, ?,
        CASE WHEN ?='queued' THEN
          (SELECT coalesce(max(ready_order), 0) + 1 FROM tasks WHERE status='queued')
        END
      )
      ON CONFLICT(id) DO UPDATE SET snapshot=excluded.snapshot, ready_order=excluded.ready_order
    `,
      )
      .run(task.id, JSON.stringify(task), task.status)
  }

  private record(task: Task, message: string) {
    task.logs.push({ at: Date.now(), message })
    this.write(task)
    this.onChange()
  }

  private requestTick() {
    if (this.closed || this.tickPending) return
    this.tickPending = true
    queueMicrotask(() => {
      this.tickPending = false
      if (!this.closed) this.tick()
    })
  }

  private tick() {
    clearTimeout(this.wake)
    const due = this.db
      .prepare(
        `
      SELECT snapshot FROM tasks WHERE status='scheduled' AND scheduled_at <= ?
      ORDER BY scheduled_at, rowid
    `,
      )
      .all(Date.now())
    for (const task of due.map(decode)) {
      task.status = task.approval ? 'pending' : 'queued'
      this.record(
        task,
        task.approval
          ? 'Scheduled time reached. Waiting for approval.'
          : 'Scheduled time reached. Task queued.',
      )
    }

    // One timer, always for the earliest deadline. Node limits timer delays
    // to a signed 32-bit value, so re-check far-future tasks in stages.
    const next = this.db
      .prepare(
        `
      SELECT scheduled_at FROM tasks WHERE status='scheduled' ORDER BY scheduled_at LIMIT 1
    `,
      )
      .get()
    if (next) {
      const delay = Math.min(2_147_483_647, Math.max(1, Number(next.scheduled_at) - Date.now()))
      this.wake = setTimeout(() => this.requestTick(), delay)
      this.wake.unref()
    }

    while (!this.closed && this.active.size < this.concurrency) {
      const row = this.db
        .prepare(
          `
        SELECT snapshot FROM tasks WHERE status='queued' ORDER BY ready_order LIMIT 1
      `,
        )
        .get()
      if (!row) break
      const task = decode(row)
      const controller = new AbortController()
      this.active.set(controller, task.id)
      task.status = 'running'
      task.startedAt = Date.now()
      this.record(task, `Attempt ${task.attempt} started.`)
      void this.execute(task, controller)
    }
  }

  private async execute(task: Task, controller: AbortController) {
    const { signal } = controller
    const live = () => !this.closed && !signal.aborted && this.active.has(controller)
    try {
      if (!live()) return
      let output: string
      try {
        const { title, input, agent, engine, approval, scheduledAt } = task
        output = await this.runner(
          { title, input, agent, engine, approval, scheduledAt },
          {
            signal,
            log: (message) => {
              if (live()) this.record(task, message)
            },
          },
        )
      } catch (error) {
        if (!live()) return
        task.error = error instanceof Error ? error.message : 'The agent failed to run.'
        task.status = 'failed'
        task.finishedAt = Date.now()
        this.record(task, task.error)
        return
      }
      if (!live()) return
      task.output = output
      task.status = 'completed'
      task.finishedAt = Date.now()
      this.record(task, 'Task completed.')
    } finally {
      this.active.delete(controller)
      this.requestTick()
    }
  }
}
