import { logText } from './logs'
import { useState, useEffect } from 'react'
import {
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  ListFilter,
  Search,
  Inbox,
  Clock,
  History,
} from 'lucide-react'
import type { Task, Status } from '../shared/types'
import type { Filter } from './Dashboard'
import { AgentIcon, agents, kinds, Badge, useL, statuses, relTime, dateTime } from './common'

export type Selection = (task: Task) => void
function Empty() {
  const l = useL()
  return (
    <div className="empty">
      <Inbox />
      <b>{l('No tasks found', '暂无任务')}</b>
    </div>
  )
}
function matches(t: Task, q: string) {
  return [t.title, t.input].some((v) => v.toLowerCase().includes(q.trim().toLowerCase()))
}

type Props = {
  tasks: Task[]
  open: Selection
  recent?: () => void
  filter: Filter
  setFilter: (f: Filter) => void
  fixed?: boolean
  scheduled?: boolean
}
export function TaskList({ tasks, open, recent, filter, setFilter, fixed, scheduled }: Props) {
  const l = useL()
  const [q, query] = useState('')
  const [kind, setKind] = useState('all')
  const [page, setPage] = useState(0)
  useEffect(() => {
    setPage(0)
  }, [kind, q, filter])
  const filtered = tasks.filter(
    (t) => (filter === 'all' || filter === t.status) && (kind === 'all' || kind === t.agent) && matches(t, q),
  )
  if (scheduled) filtered.sort((a, b) => a.scheduledAt! - b.scheduledAt!)
  const current = Math.min(page, Math.max(0, Math.ceil(filtered.length / 10) - 1))
  const rows = recent ? filtered.slice(0, 6) : filtered.slice(current * 10, current * 10 + 10)
  return (
    <section className="panel tablePanel">
      {recent ? (
        <div className="sectionTop">
          <h2>{l('Recent tasks', '最近任务')}</h2>
          <button className="link" onClick={recent}>
            {l('View all', '查看全部')}
            <ArrowRight size={15} />
          </button>
        </div>
      ) : (
        <div className="filters">
          <label className="searchInput">
            <Search size={17} />
            <input
              placeholder={l('Search tasks...', '搜索任务…')}
              value={q}
              onChange={(e) => query(e.target.value)}
            />
          </label>
          <label className="filterSelect">
            <ListFilter size={16} />
            <select
              aria-label={l('Filter agent', '筛选智能体')}
              value={kind}
              onChange={(e) => setKind(e.target.value)}
            >
              <option value="all">{l('All agents', '所有智能体')}</option>
              {kinds.map((k) => (
                <option key={k} value={k}>
                  {l(agents[k].name[0], agents[k].name[1])}
                </option>
              ))}
            </select>
          </label>
          {!fixed && (
            <select
              aria-label={l('Filter status', '筛选状态')}
              value={filter}
              onChange={(e) => setFilter(e.target.value as Filter)}
            >
              <option value="all">{l('All statuses', '所有状态')}</option>
              {(Object.keys(statuses) as Status[]).map((k) => (
                <option value={k} key={k}>
                  {l(statuses[k].name[0], statuses[k].name[1])}
                </option>
              ))}
            </select>
          )}
        </div>
      )}
      <div className="table">
        <div className="tr th">
          <span>{l('Task name', '任务名称')}</span>
          <span>{l('Agent', '智能体')}</span>
          <span>{l('Status', '状态')}</span>
          <span>{scheduled ? l('Runs at', '计划时间') : l('Created', '创建时间')}</span>
          <span />
        </div>
        {rows.map((t) => (
          <button key={t.id} className="tr row" onClick={() => open(t)}>
            <span className="taskTitle">
              <AgentIcon kind={t.agent} />
              <span className="ellipsis">{t.title}</span>
            </span>
            <span className="agentName">{l(agents[t.agent].name[0], agents[t.agent].name[1])}</span>
            <span>
              <Badge status={t.status} />
            </span>
            <span className="time" title={dateTime(scheduled ? t.scheduledAt! : t.createdAt, l)}>
              {scheduled ? dateTime(t.scheduledAt!, l) : relTime(t.createdAt, l)}
            </span>
            <ChevronRight className="arrow" size={16} />
          </button>
        ))}
      </div>
      {!rows.length && <Empty />}
      {!recent && filtered.length > 10 && (
        <div className="pagination">
          <span>
            {current * 10 + 1}–{current * 10 + rows.length} / {filtered.length}
          </span>
          <button
            className="icon"
            aria-label={l('Previous page', '上一页')}
            disabled={!current}
            onClick={() => setPage(current - 1)}
          >
            <ChevronLeft size={17} />
          </button>
          <button
            className="icon"
            aria-label={l('Next page', '下一页')}
            disabled={current * 10 + 10 >= filtered.length}
            onClick={() => setPage(current + 1)}
          >
            <ChevronRight size={17} />
          </button>
        </div>
      )}
    </section>
  )
}
export function Activity({ tasks, open }: { tasks: Task[]; open: Selection }) {
  const l = useL()
  const [count, setCount] = useState(30)
  const events = tasks
    .flatMap((t) => t.logs.map((log, i) => ({ log, i, t })))
    .sort((a, b) => b.log.at - a.log.at || b.i - a.i)
  return (
    <section className="panel activity">
      <div className="sectionTop">
        <h2 className="inline">
          <History size={18} />
          {l('Event log', '事件日志')}
        </h2>
        <span className="muted">{l('Newest first', '最新在前')}</span>
      </div>
      {events.slice(0, count).map(({ t, i, log }) => (
        <button key={t.id + i} className="event" onClick={() => open(t)}>
          <AgentIcon kind={t.agent} />
          <span>
            <b>{t.title}</b>
            <span>{logText(log.message, l)}</span>
          </span>
          <time>{dateTime(log.at, l)}</time>
        </button>
      ))}
      {!events.length && <Empty />}
      {count < events.length && (
        <button className="link load" onClick={() => setCount(count + 30)}>
          {l('Show more', '显示更多')}
        </button>
      )}
    </section>
  )
}
export function Finder({ tasks, open }: { tasks: Task[]; open: Selection }) {
  const l = useL()
  const [q, query] = useState('')
  const rows = tasks.filter((t) => matches(t, q)).slice(0, 20)
  return (
    <div className="finder">
      <label className="searchInput">
        <Search size={18} />
        <input
          autoFocus
          value={q}
          placeholder={l('Search titles and input text…', '搜索标题与输入内容…')}
          onChange={(e) => query(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing && rows.length) {
              e.preventDefault()
              open(rows[0])
            }
          }}
        />
      </label>
      {!q && (
        <div className="inline muted">
          <Clock size={14} />
          {l('Recently created', '最近创建')}
        </div>
      )}
      {!rows.length && <Empty />}
      {rows.map((t) => (
        <button key={t.id} className="row resultRow" onClick={() => open(t)}>
          <AgentIcon kind={t.agent} />
          <span className="ellipsis">{t.title}</span>
          <Badge status={t.status} />
        </button>
      ))}
    </div>
  )
}
