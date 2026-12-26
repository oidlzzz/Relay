import { createContext, useContext, useEffect, useRef } from 'react'
import type { ReactNode } from 'react'
import {
  AlignLeft,
  ListChecks,
  Hash,
  Workflow,
  Sparkles,
  CheckCircle2,
  Clock3,
  LoaderCircle,
  CalendarClock,
  CircleX,
  CirclePause,
  Ban,
  X,
} from 'lucide-react'
import type { Agent, Status, Task } from '../shared/types'

export type View = 'overview' | 'tasks' | 'approvals' | 'scheduled' | 'activity' | 'templates' | 'settings'
export type Info = {
  aiEnabled: boolean
  model: string
  provider: string
  concurrency: number
  timeoutMs: number
}
export type Snapshot = { info: Info; tasks: Task[]; samples: number }
export type Lang = (en: string, zh: string) => string
export const LangContext = createContext<Lang>((en) => en)
export const useL = () => useContext(LangContext)
export const agents = {
  summary: {
    icon: AlignLeft,
    name: ['Summarizer', '文本摘要'],
    desc: [
      'Pull key sentences from meeting notes, articles or reports.',
      '从会议纪要、文章或报告中提炼重点句子。',
    ],
  },
  checklist: {
    icon: ListChecks,
    name: ['Action items', '待办清单'],
    desc: ['Turn notes and open to-dos into a checklist.', '从工作记录中整理尚未完成的待办事项。'],
  },
  keywords: {
    icon: Hash,
    name: ['Keywords', '关键词'],
    desc: ['Find the most frequent terms in a document.', '提取文本中的高频词。'],
  },
  workflow: {
    icon: Workflow,
    name: ['AI workflow', '多步 AI 流程'],
    desc: [
      'Let a model pick local text tools and synthesize the results in up to two model calls.',
      '模型选择本地工具分析文本，再汇总结果。最多发起两次模型请求。',
    ],
  },
  custom: {
    icon: Sparkles,
    name: ['Custom prompt', '自定义指令'],
    desc: ['Give a connected language model your own instruction.', '使用已连接的语言模型执行你的文本指令。'],
  },
} as const
export const kinds = Object.keys(agents) as Agent[]
export const statuses = {
  completed: { name: ['Completed', '已完成'], icon: CheckCircle2 },
  running: { name: ['Running', '执行中'], icon: LoaderCircle },
  queued: { name: ['Queued', '排队中'], icon: Clock3 },
  pending: { name: ['Needs approval', '待审批'], icon: CirclePause },
  scheduled: { name: ['Scheduled', '已定时'], icon: CalendarClock },
  failed: { name: ['Failed', '失败'], icon: CircleX },
  cancelled: { name: ['Cancelled', '已取消'], icon: Ban },
} as const
export function AgentIcon({ kind }: { kind: Agent }) {
  const Icon = agents[kind].icon
  return (
    <span className={'agentIcon ' + kind}>
      <Icon size={18} strokeWidth={2.15} />
    </span>
  )
}
export function Badge({ status }: { status: Status }) {
  const s = statuses[status],
    l = useL()
  return (
    <span className={'badge ' + status}>
      <s.icon size={14} />
      {l(s.name[0], s.name[1])}
    </span>
  )
}
export function relTime(at: number, l: Lang) {
  const ms = at - Date.now(),
    delta = Math.abs(ms)
  const unit = delta < 3600000 ? 'minute' : delta < 86400000 ? 'hour' : 'day'
  if (delta < 60000) return ms <= 0 ? l('Just now', '刚刚') : l('In <1 min', '1 分钟内')
  const count = Math.floor(delta / (unit === 'minute' ? 60000 : unit === 'hour' ? 3600000 : 86400000))
  return new Intl.RelativeTimeFormat(l('en', 'zh'), { style: 'short' }).format(ms > 0 ? count : -count, unit)
}
export const dateTime = (at: number, l: Lang) =>
  new Date(at).toLocaleString(l('en-US', 'zh-CN'), {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
export function Modal({
  title,
  close,
  children,
  side = false,
  small = false,
}: {
  title: string
  close: () => void
  children: ReactNode
  side?: boolean
  small?: boolean
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const l = useL()
  useEffect(() => {
    const element = ref.current!
    element.showModal()
    element.querySelector<HTMLInputElement>('input:not([type="checkbox"])')?.focus()
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = ''
      element.close()
    }
  }, [])
  return (
    <dialog
      ref={ref}
      aria-label={title}
      className={side ? 'drawer' : small ? 'small' : ''}
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      onMouseDown={(e) => {
        if (e.target === ref.current) {
          const b = ref.current!.getBoundingClientRect()
          if (e.clientX < b.left || e.clientX > b.right || e.clientY < b.top || e.clientY > b.bottom) close()
        }
      }}
    >
      <div className="modalHeader">
        <h2>{title}</h2>
        <button className="icon" type="button" aria-label={l('Close', '关闭')} onClick={close}>
          <X size={19} />
        </button>
      </div>
      {children}
    </dialog>
  )
}
export async function request<T>(url: string, body?: unknown): Promise<T> {
  const response = await fetch('/api/' + url, {
    signal: AbortSignal.timeout(15000),
    ...(body !== undefined
      ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
      : {}),
  })
  const data = await response.json()
  if (!response.ok) throw Error(data.error || 'Could not reach Relay.')
  return data
}
