import { useState, useId } from 'react'
import { Layers, CircleCheckBig, Clock3, CircleAlert, ChevronDown } from 'lucide-react'
import { agents, kinds, useL } from './common'
import type { Status, Task } from '../shared/types'

export type Filter = Status | 'all'
const palette = ['#6254ee', '#14b8a6', '#f59b42', '#3f8bfa', '#df70ad']
const metrics = [
  { k: 'all', text: ['Total tasks', '任务总数'], icon: Layers, color: '#6254ee' },
  { k: 'completed', text: ['Completed', '已完成'], icon: CircleCheckBig, color: '#0ca979' },
  { k: 'pending', text: ['Needs approval', '待审批'], icon: Clock3, color: '#ea961b' },
  { k: 'failed', text: ['Failed', '失败'], icon: CircleAlert, color: '#ef6062' },
] as const
function dates(count: number) {
  return Array.from({ length: count }, (_, i) => {
    const d = new Date()
    d.setHours(0, 0, 0, 0)
    d.setDate(d.getDate() - count + i + 1)
    return d
  })
}
function series(tasks: Task[], days: Date[]) {
  return days.map(
    (day, i) =>
      tasks.filter((t) => t.createdAt >= +day && (!days[i + 1] || t.createdAt < +days[i + 1])).length,
  )
}
// Horizontal tangents at each sample keep the curve within its two endpoints.
function line(values: number[], width: number, height: number, max: number) {
  const step = width / (values.length - 1)
  const y = (v: number) => height - (height * v) / max
  return values
    .map((v, i) =>
      i === 0
        ? 'M0 ' + y(v)
        : 'C' +
          (i - 0.56) * step +
          ' ' +
          y(values[i - 1]) +
          ' ' +
          (i - 0.44) * step +
          ' ' +
          y(v) +
          ' ' +
          i * step +
          ' ' +
          y(v),
    )
    .join(' ')
}
function Sparkline({ data, color }: { data: number[]; color: string }) {
  const id = useId()
  const d = line(data, 110, 32, Math.max(1, ...data))
  return (
    <svg className="spark" aria-hidden="true" viewBox="-2 -4 114 43" preserveAspectRatio="none">
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <stop stopColor={color} stopOpacity=".20" />
          <stop offset="1" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={d + ' V39 H0 Z'} fill={'url(#' + id + ')'} />
      <path
        d={d}
        fill="none"
        stroke={color}
        strokeWidth="2.2"
        strokeLinecap="round"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  )
}
export function Dashboard({ tasks, filter }: { tasks: Task[]; filter: (status: Filter) => void }) {
  const l = useL()
  const [days, setDays] = useState(7)
  const [hover, setHover] = useState<number | null>(null)
  const axis = dates(days)
  const values = series(tasks, axis)
  const max = Math.max(4, Math.ceil(Math.max(...values) / 4) * 4)
  const d = line(values, 660, 144, max)
  const counts = kinds.map((k) => tasks.filter((t) => t.agent === k).length)
  const labels = axis.map((day) =>
    day.toLocaleDateString(l('en-US', 'zh-CN'), { month: 'short', day: 'numeric' }),
  )
  return (
    <>
      <div className="metrics">
        {metrics.map(({ k, text, icon: Icon, color }) => {
          const group = tasks.filter((t) => k === 'all' || t.status === k)
          return (
            <button className="panel metric" key={k} onClick={() => filter(k)}>
              <div className="inline metricLabel">
                <span className="metricIcon" style={{ backgroundColor: color + '16', color }}>
                  <Icon size={17} />
                </span>
                {l(text[0], text[1])}
              </div>
              <div className="metricValue">
                <strong>{group.length}</strong>
                <Sparkline data={series(group, dates(10))} color={color} />
              </div>
            </button>
          )
        })}
      </div>
      <section className="charts">
        <div className="panel chart">
          <div className="sectionTop">
            <h2>{l('Task activity', '任务趋势')}</h2>
            <label className="range">
              <select
                aria-label={l('Date range', '时间范围')}
                value={days}
                onChange={(e) => {
                  setHover(null)
                  setDays(+e.target.value)
                }}
              >
                {[7, 14, 30].map((n) => (
                  <option key={n} value={n}>
                    {l('Last ' + n + ' days', '过去 ' + n + ' 天')}
                  </option>
                ))}
              </select>
              <ChevronDown size={14} />
            </label>
          </div>
          <div className="legend">
            <i />
            {l('Tasks created', '新建任务')}
          </div>
          <div className="plot" aria-label={labels.map((lab, i) => lab + ' ' + values[i]).join(', ')}>
            {[0, 1, 2, 3, 4].map((i) => (
              <div key={i} className="tick" style={{ top: i * 25 + '%' }}>
                <span>{(max * (4 - i)) / 4}</span>
              </div>
            ))}
            <svg viewBox="0 0 660 144" preserveAspectRatio="none" aria-hidden="true">
              <defs>
                <linearGradient id="wash" x1="0" y1="0" x2="0" y2="1">
                  <stop stopColor="#6860fa" stopOpacity=".23" />
                  <stop offset="1" stopColor="#7166ff" stopOpacity=".018" />
                </linearGradient>
              </defs>
              <path d={d + ' V144 H0 Z'} fill="url(#wash)" />
              <path d={d} stroke="#6354f5" strokeWidth={2.8} vectorEffect="non-scaling-stroke" fill="none" />
            </svg>
            {values.map((v, i) => {
              const pos = (100 * i) / (days - 1)
              const show = Array.from({ length: 7 }, (_, j) => Math.round((j * (days - 1)) / 6)).indexOf(i)
              return (
                <div
                  key={i}
                  className={'point ' + (hover === i ? 'hovered' : '')}
                  style={{ left: pos + '%', width: 100 / (days - 1) + '%' }}
                  onMouseEnter={() => setHover(i)}
                  onMouseLeave={() => setHover(null)}
                  onClick={() => setHover(i)}
                >
                  {(days === 7 || hover === i) && <i style={{ bottom: (100 * v) / max + '%' }} />}
                  {show >= 0 && <span className={show % 2 === 0 ? 'wideGap' : 'narrowGap'}>{labels[i]}</span>}
                  {hover === i && (
                    <b
                      className="tip"
                      style={{
                        left: pos > 80 ? 'auto' : '50%',
                        right: pos > 80 ? '50%' : 'auto',
                        transform: pos > 80 ? 'none' : pos < 20 ? 'none' : 'translateX(-50%)',
                      }}
                    >
                      {labels[i]} · {v}
                    </b>
                  )}
                </div>
              )
            })}
          </div>
        </div>
        <div className="panel usage">
          <div className="sectionTop">
            <h2>{l('Agent usage', '智能体使用分布')}</h2>
            <span className="muted">{l('All time', '全部时间')}</span>
          </div>
          <div className="usageBody">
            <div className="ring">
              <svg viewBox="0 0 120 120" aria-hidden="true">
                {!tasks.length ? (
                  <circle cx="60" cy="60" r="50" stroke="#eeeef4" />
                ) : (
                  counts.map((n, i) => {
                    const portion = (n / tasks.length) * 100
                    const gap = portion < 100 ? Math.min(0.85, portion * 0.18) : 0
                    const offset = (counts.slice(0, i).reduce((a, b) => a + b, 0) / tasks.length) * 100
                    return (
                      n > 0 && (
                        <circle
                          key={i}
                          r="50"
                          cx="60"
                          cy="60"
                          stroke={palette[i]}
                          pathLength="100"
                          strokeDasharray={portion - gap + ' ' + (100 - portion + gap)}
                          strokeDashoffset={-offset - gap / 2}
                        />
                      )
                    )
                  })
                )}
              </svg>
              <div>
                <strong>{tasks.length}</strong>
                <span>{l('Tasks', '任务')}</span>
              </div>
            </div>
            <div className="breakdown">
              {kinds.map((k, i) => {
                const a = agents[k]
                return (
                  (!['custom', 'workflow'].includes(k) || counts[i] > 0) && (
                    <div key={k} className="legend">
                      <i style={{ background: palette[i] }} />
                      {l(a.name[0], a.name[1])}
                      <b>{counts[i]}</b>
                    </div>
                  )
                )
              })}
            </div>
          </div>
        </div>
      </section>
    </>
  )
}
