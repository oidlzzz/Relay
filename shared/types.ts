export type Agent = 'summary' | 'keywords' | 'checklist' | 'custom' | 'workflow'
export type Engine = 'local' | 'ai'
export type Status = 'scheduled' | 'pending' | 'queued' | 'running' | 'completed' | 'failed' | 'cancelled'
export interface TaskInput {
  title: string
  input: string
  agent: Agent
  engine: Engine
  approval: boolean
  scheduledAt: number | null
}
export interface Task extends TaskInput {
  id: string
  status: Status
  createdAt: number
  startedAt: number | null
  finishedAt: number | null
  output: string
  error: string
  attempt: number
  logs: { at: number; message: string }[]
}
export interface RunContext {
  signal: AbortSignal
  log: (message: string) => void
}
export type Runner = (task: TaskInput, context: RunContext) => Promise<string>
export type Action = 'approve' | 'cancel' | 'retry'
