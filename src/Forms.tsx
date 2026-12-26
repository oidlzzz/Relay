import { logText } from './logs'
import { useState } from 'react'
import {
  Check,
  CalendarClock,
  Copy,
  Play,
  Trash2,
  RotateCcw,
  ArrowUpRight,
  Download,
  FileText,
  ShieldCheck,
  Cpu,
  LoaderCircle,
} from 'lucide-react'
import type { Action, Agent, Task, TaskInput } from '../shared/types'
import { AgentIcon, agents, kinds, Badge, dateTime, Modal, request, useL } from './common'
import type { Info, Lang } from './common'

export const blank: TaskInput = {
  title: '',
  input: '',
  agent: 'summary',
  engine: 'local',
  scheduledAt: null,
  approval: false,
}
export function example(kind: Agent, l: Lang): TaskInput {
  const data = {
    summary: [
      l('Summarize planning notes', '整理产品规划摘要'),
      l(
        'The team is preparing a new mobile release. The release will include offline search and faster notifications. Early testers found that search was slow over cellular connections. A new search index cut loading time in half. Next week the team will test the release with a larger group.',
        '团队正在准备移动端新版本。新版本将支持离线搜索，并改进消息通知。首批试用用户发现移动网络下搜索偏慢。更新搜索索引后，加载时间缩短了一半。团队计划下周扩大新版本的测试范围。',
      ),
    ],
    checklist: [
      l('Prepare release handoff', '整理版本交接清单'),
      l(
        '[x] Update the changelog\n[ ] Verify the installer on Windows\n[ ] Send release notes to the support team\nTODO: Schedule a launch review',
        '[x] 更新变更日志\n[ ] 在 Windows 上验证安装程序\n[ ] 给支持团队发送发布说明\n待办：安排上线复盘',
      ),
    ],
    keywords: [
      l('Tag feedback themes', '提取反馈主题'),
      l(
        'Customers want faster search on mobile. Mobile search often resets the filter. Search and offline access are important for mobile users. Customers want offline access to recent notes.',
        '用户希望手机上的搜索更快。手机搜索经常重置筛选条件。搜索和离线访问对手机用户很重要。用户希望能离线访问最近的笔记。',
      ),
    ],
    workflow: [
      l('Turn a meeting into a brief', '整理会议简报'),
      l(
        'Write a short project update with key themes and an owner for each open action.\n\nThe mobile release is ready for early access. Beta testers reported a delay in search. Maya will check the search index on Tuesday. Ben will update the release notes. The desktop release has no blockers.',
        '根据会议内容提取重点，并在简报里列出每项行动和负责人。\n\n移动版准备开放试用。试用用户反馈搜索存在延时。小王负责周二检查搜索索引。小李负责更新发布说明。桌面版进展顺利。',
      ),
    ],
    custom: [
      l('Draft a release note', '撰写发布说明'),
      l(
        'Write a three-sentence release note for a calendar app. We added recurring reminders and fixed a bug where events could appear twice. Include one example of a recurring reminder.',
        '请用三句话介绍日历应用的新版本。我们加入了循环提醒功能，并解决了日程偶尔重复显示的问题。请举一个循环提醒的例子。',
      ),
    ],
  }
  return {
    ...blank,
    agent: kind,
    title: data[kind][0],
    input: data[kind][1],
    engine: ['custom', 'workflow'].includes(kind) ? 'ai' : 'local',
  }
}

export function Editor({
  initial,
  info,
  close,
  created,
}: {
  initial: TaskInput
  info: Info
  close: () => void
  created: (t: Task) => void
}) {
  const l = useL()
  const [form, set] = useState(initial)
  const [later, schedule] = useState(false)
  const [when, time] = useState('')
  const [busy, wait] = useState(false)
  const [error, err] = useState('')
  const change = (patch: Partial<TaskInput>) => {
    set({ ...form, ...patch })
    err('')
  }
  async function save() {
    wait(true)
    try {
      const scheduledAt = later ? new Date(when).getTime() : null
      if (later && (!scheduledAt || scheduledAt <= Date.now()))
        throw Error(l('Choose a future time.', '请选择未来的时间。'))
      const result = await request<Task>('tasks', { ...form, scheduledAt })
      created(result)
    } catch (e) {
      err((e as Error).message)
    } finally {
      wait(false)
    }
  }
  const spec = agents[form.agent]
  return (
    <Modal
      title={l('New task', '新建任务')}
      close={() => {
        if (!busy) close()
      }}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (!busy) void save()
        }}
      >
        <div className="formBody">
          <label>
            {l('Task title', '任务标题')}
            <input
              autoFocus
              required
              maxLength={100}
              value={form.title}
              onChange={(e) => change({ title: e.target.value })}
              placeholder={l('What should this task be called?', '给任务起个名字')}
            />
          </label>
          <div className="split">
            <label>
              {l('Agent', '智能体')}
              <select
                aria-label={l('Agent', '智能体')}
                value={form.agent}
                onChange={(e) => {
                  const agent = e.target.value as Agent
                  change({ agent, ...(['custom', 'workflow'].includes(agent) ? { engine: 'ai' } : {}) })
                }}
              >
                {kinds.map((k) => (
                  <option key={k} value={k} disabled={['custom', 'workflow'].includes(k) && !info.aiEnabled}>
                    {l(agents[k].name[0], agents[k].name[1])}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {l('Engine', '引擎')}
              <select
                value={form.engine}
                onChange={(e) => change({ engine: e.target.value as TaskInput['engine'] })}
              >
                <option disabled={['custom', 'workflow'].includes(form.agent)} value="local">
                  {l('Local · offline', '本地 · 离线')}
                </option>
                <option disabled={!info.aiEnabled} value="ai">
                  {info.aiEnabled ? info.model : l('AI · setup required', 'AI · 需要配置')}
                </option>
              </select>
            </label>
          </div>
          <p className="hint">
            {form.engine === 'ai'
              ? l('This input will be sent to ', '执行时会将输入发送到 ') +
                info.provider +
                (form.agent === 'workflow' ? l('. Up to two model calls.', '，最多两次模型请求。') : '')
              : l(spec.desc[0], spec.desc[1]) +
                ' ' +
                l('Runs locally without a model.', '本地处理，无需模型。')}
          </p>
          <div className="inputArea">
            <div className="sectionTop">
              <label htmlFor="prompt">
                {form.agent === 'custom' ? l('Prompt', '指令') : l('Input text', '输入文本')}
              </label>
              <button
                type="button"
                className="link"
                disabled={!!form.input}
                onClick={() => {
                  const data = example(form.agent, l)
                  change({ title: form.title || data.title, input: data.input })
                }}
              >
                {l('Use example', '填入示例')}
              </button>
            </div>
            <textarea
              required
              maxLength={24000}
              id="prompt"
              value={form.input}
              onChange={(e) => change({ input: e.target.value })}
              placeholder={l('Paste the text you want to process…', '粘贴需要处理的文本…')}
            />
            <small>{form.input.length.toLocaleString()} / 24,000</small>
          </div>
          <label className="switchLine">
            <ShieldCheck size={17} />
            {l('Require approval', '执行前审批')}
            <input
              type="checkbox"
              checked={form.approval}
              onChange={(e) => change({ approval: e.target.checked })}
            />
          </label>
          <label className="switchLine">
            <CalendarClock size={17} />
            {l('Schedule for later', '定时执行')}
            <input type="checkbox" checked={later} onChange={(e) => schedule(e.target.checked)} />
          </label>
          {later && (
            <label>
              {l('Local date and time', '本地时间')}
              <input type="datetime-local" required value={when} onChange={(e) => time(e.target.value)} />
            </label>
          )}
          {later && form.approval && (
            <p className="hint">
              {l('When due, this task will wait for approval.', '到达预定时间后，任务会等待审批。')}
            </p>
          )}
          {error && (
            <div className="error" role="alert">
              {logText(error, l)}
            </div>
          )}
        </div>
        <footer>
          <button className="secondary" type="button" onClick={close} disabled={busy}>
            {l('Cancel', '取消')}
          </button>
          <button
            className="primary"
            disabled={
              busy || !form.title.trim() || !form.input.trim() || (form.engine === 'ai' && !info.aiEnabled)
            }
          >
            {busy ? <LoaderCircle className="spin" size={16} /> : <Play size={15} />}
            {l('Create task', '创建任务')}
          </button>
        </footer>
      </form>
    </Modal>
  )
}

function saveText(t: Task) {
  const url = URL.createObjectURL(new Blob([t.output], { type: 'text/plain;charset=utf-8' }))
  const a = document.createElement('a')
  a.href = url
  a.download = (t.title.replace(/[^\p{L}\d_-]/gu, '_') || 'relay') + '.txt'
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 500)
}
export function Details({
  t,
  close,
  duplicate,
  refresh,
  info,
}: {
  t: Task
  close: () => void
  duplicate: () => void
  refresh: () => Promise<void>
  info: Info
}) {
  const l = useL()
  const [busy, wait] = useState(false)
  const [error, err] = useState('')
  const [copied, copy] = useState(false)
  const [confirm, ask] = useState(false)
  const agent = agents[t.agent]
  const terminal = ['failed', 'cancelled', 'completed'].includes(t.status)
  async function act(action: Action | 'delete') {
    if (busy) return
    wait(true)
    err('')
    try {
      await request('tasks/' + t.id + '/' + action, {})
      if (action === 'delete') close()
      await refresh()
    } catch (e) {
      err((e as Error).message)
    } finally {
      wait(false)
    }
  }
  return (
    <Modal title={l('Task details', '任务详情')} close={close} side>
      <div className="detailBody">
        <div className="taskIdentity">
          <AgentIcon kind={t.agent} />
          <h2>{t.title}</h2>
        </div>
        <div className="inline">
          <Badge status={t.status} />
          <span className="muted">{l('Attempt ', '第 ') + t.attempt + l('', ' 次尝试')}</span>
        </div>
        <dl>
          <dt>{l('Agent', '智能体')}</dt>
          <dd>{l(agent.name[0], agent.name[1])}</dd>
          <dt>{l('Engine', '引擎')}</dt>
          <dd>{t.engine === 'ai' ? l('AI model', 'AI 模型') : l('Local · offline', '本地 · 离线')}</dd>
          <dt>{l('Created', '创建于')}</dt>
          <dd>{dateTime(t.createdAt, l)}</dd>
          {t.scheduledAt && (
            <>
              <dt>{l('Scheduled for', '计划时间')}</dt>
              <dd>{dateTime(t.scheduledAt, l)}</dd>
            </>
          )}
          {t.approval && (
            <>
              <dt>{l('Approval', '审批')}</dt>
              <dd>{l('Required before execution', '执行前需要审批')}</dd>
            </>
          )}
        </dl>
        {t.error && <p className="error">{logText(t.error, l)}</p>}
        {t.engine === 'ai' && !terminal && (
          <div className="hint">
            {l('AI input will be sent to ', 'AI 输入将发往 ') +
              info.provider +
              ' · ' +
              info.model +
              (t.agent === 'workflow' ? l(' · Up to two model calls', ' · 最多两次模型请求') : '')}
          </div>
        )}
        {t.output && (
          <section>
            <div className="sectionTop">
              <h3>{l('Result', '执行结果')}</h3>
              <div className="inline">
                <button
                  className="icon"
                  title={l('Copy', '复制')}
                  aria-label={l('Copy', '复制')}
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(t.output)
                      copy(true)
                      setTimeout(() => copy(false), 1800)
                    } catch {
                      err(l('Select the text and copy it manually.', '请选中文字手动复制。'))
                    }
                  }}
                >
                  {copied ? <Check size={16} /> : <Copy size={16} />}
                </button>
                <button
                  className="icon"
                  title={l('Download', '下载')}
                  aria-label={l('Download', '下载')}
                  onClick={() => saveText(t)}
                >
                  <Download size={16} />
                </button>
              </div>
            </div>
            <pre className="output">{t.output}</pre>
          </section>
        )}
        <section>
          <h3>{t.agent === 'custom' ? l('Prompt', '指令') : l('Input text', '输入文本')}</h3>
          <pre>{t.input}</pre>
        </section>
        <section>
          <h3>{l('Run log', '执行日志')}</h3>
          <ol className="log" aria-live="polite">
            {t.logs.map((item, i) => (
              <li key={i}>
                <time title={dateTime(item.at, l)}>{new Date(item.at).toLocaleTimeString('en-GB')}</time>
                {logText(item.message, l)}
              </li>
            ))}
          </ol>
        </section>
        {error && (
          <div className="error" role="alert">
            {logText(error, l)}
          </div>
        )}
      </div>
      <footer>
        {confirm ? (
          <>
            <span className="left">{l('Delete this task and its logs?', '删除此任务及日志？')}</span>
            <button className="secondary" onClick={() => ask(false)}>
              {l('Keep', '保留')}
            </button>
            <button className="danger" disabled={busy} onClick={() => act('delete')}>
              {l('Delete', '删除')}
            </button>
          </>
        ) : (
          <>
            <div className="inline left">
              {terminal && (
                <button
                  className="icon"
                  aria-label={l('Delete task', '删除任务')}
                  title={l('Delete task', '删除任务')}
                  onClick={() => ask(true)}
                >
                  <Trash2 size={17} />
                </button>
              )}
              <button className="link" onClick={duplicate}>
                <Copy size={15} />
                {l('Duplicate', '复制任务')}
              </button>
            </div>
            {!terminal && (
              <button className="secondary" disabled={busy} onClick={() => act('cancel')}>
                {l('Cancel task', '取消任务')}
              </button>
            )}
            {t.status === 'pending' && (
              <button className="primary" disabled={busy} onClick={() => act('approve')}>
                <Check size={16} />
                {l('Approve', '批准')}
              </button>
            )}
            {['failed', 'cancelled'].includes(t.status) && (
              <button className="primary" disabled={busy} onClick={() => act('retry')}>
                <RotateCcw size={16} />
                {l('Retry', '重试')}
              </button>
            )}
            {t.status === 'completed' && (
              <button className="primary" onClick={close}>
                {l('Done', '完成')}
              </button>
            )}
          </>
        )}
      </footer>
    </Modal>
  )
}

export function Templates({
  start,
  info,
  settings,
}: {
  start: (data: TaskInput) => void
  info: Info
  settings: () => void
}) {
  const l = useL()
  return (
    <div className="templates">
      {kinds.map((k) => {
        const a = agents[k]
        const setup = ['custom', 'workflow'].includes(k) && !info.aiEnabled
        return (
          <section key={k} className="panel template">
            <AgentIcon kind={k} />
            <h2>{l(a.name[0], a.name[1])}</h2>
            <p>{l(a.desc[0], a.desc[1])}</p>
            <div className="preview">
              <div className="inline muted">
                <FileText size={15} />
                {l('Example', '示例')}
              </div>
              <pre>{example(k, l).input}</pre>
            </div>
            <button className="link" onClick={() => (setup ? settings() : start(example(k, l)))}>
              {setup ? l('Set up AI', '配置 AI') : l('Use template', '使用模板')}
              <ArrowUpRight size={16} />
            </button>
          </section>
        )
      })}
    </div>
  )
}
export function Settings({
  info,
  samples,
  refresh,
  toggle,
  stopped,
}: {
  info: Info
  samples: number
  refresh: () => Promise<void>
  toggle: () => void
  stopped: () => void
}) {
  const l = useL()
  const [confirm, ask] = useState(false)
  const [error, err] = useState('')
  const [stop, showStop] = useState(false)
  async function shutDown() {
    try {
      await request('stop', {})
      stopped()
    } catch (e) {
      err((e as Error).message)
    }
  }
  async function clear() {
    try {
      await request('clear-samples', {})
      await refresh()
      ask(false)
    } catch (e) {
      err((e as Error).message)
    }
  }
  return (
    <div className="preferences">
      <section className="panel">
        <div className="sectionTop">
          <h2>{l('Display language', '界面语言')}</h2>
          <button className="secondary" onClick={toggle}>
            {l('切换到中文', 'Switch to English')}
          </button>
        </div>
      </section>
      <section className="panel">
        <h2 className="inline">
          <Cpu size={18} />
          {l('Execution', '执行引擎')}
        </h2>
        <dl>
          <dt>{l('Workspace', '工作区')}</dt>
          <dd>{l('Local SQLite database', '本地 SQLite 数据库')}</dd>
          <dt>{l('Parallel tasks', '并发上限')}</dt>
          <dd>{info.concurrency}</dd>
          <dt>{l('AI engine', 'AI 引擎')}</dt>
          <dd>{info.aiEnabled ? l('Configured', '已配置') : l('No API key configured', '未配置密钥')}</dd>
          <dt>{l('Provider', '模型服务')}</dt>
          <dd>{info.provider}</dd>
          <dt>{l('Model', '模型')}</dt>
          <dd>{info.model}</dd>
          <dt>{l('Idle timeout', '无进展超时')}</dt>
          <dd>{info.timeoutMs / 1000}s</dd>
        </dl>
        <p>
          {l(
            'The three local tools process text on this device. AI mode sends task input to your configured provider, which may charge for use.',
            '三个本地工具在这台设备上处理文本。AI 模式会将输入发送给已配置的模型服务，可能产生费用。',
          )}
        </p>
        <h3>{l('Connect a model', '连接模型')}</h3>
        <p>
          {l(
            'Copy .env.example to .env in the project folder. Set OPENAI_API_KEY and restart Relay. For a compatible provider, also set OPENAI_BASE_URL and OPENAI_MODEL. Keep the key private.',
            '在项目目录中复制 .env.example 并重命名为 .env，设置 OPENAI_API_KEY 后重启服务。使用其他兼容服务时，还需修改 OPENAI_BASE_URL 和 OPENAI_MODEL。不要分享密钥。',
          )}
        </p>
      </section>
      <section className="panel">
        <h2>{l('Sample data', '示例数据')}</h2>
        <p>
          {l(
            'Remove untouched examples. Your own tasks and any examples you acted on will stay.',
            '只清除未经操作的示例。你创建的任务和操作过的示例都会保留。',
          )}
        </p>
        {samples > 0 ? (
          <button className="secondary" onClick={() => ask(true)}>
            {l('Clear sample data', '清除示例数据')} ({samples})
          </button>
        ) : (
          <span className="muted">{l('No untouched samples left.', '没有未处理的示例。')}</span>
        )}
        {confirm && (
          <Modal title={l('Clear sample data?', '清除示例数据？')} close={() => ask(false)} small>
            <div className="formBody">
              {l(
                'This permanently removes untouched examples and their logs.',
                '这会永久删除未操作的示例及其日志。',
              )}
              {error && <p className="error">{error}</p>}
            </div>
            <footer>
              <button className="secondary" onClick={() => ask(false)}>
                {l('Cancel', '取消')}
              </button>
              <button className="danger" onClick={clear}>
                {l('Clear samples', '确认清除')}
              </button>
            </footer>
          </Modal>
        )}
      </section>
      <section className="panel">
        <h2>{l('Local server', '本地服务')}</h2>
        <p>
          {l(
            'Stop the server on this computer. Scheduled tasks will wait until Relay starts again.',
            '停止本机服务后，定时任务将等待下次启动。',
          )}
        </p>
        <button
          className="secondary"
          onClick={() => {
            err('')
            showStop(true)
          }}
        >
          {l('Stop server', '停止服务')}
        </button>
        {stop && (
          <Modal title={l('Stop Relay?', '停止 Relay？')} close={() => showStop(false)} small>
            <div className="formBody">
              {l(
                'All tabs will disconnect. Your saved tasks will stay on this computer.',
                '所有窗口都会断开连接，已保存的任务将保留在本机。',
              )}
              {error && <p className="error">{logText(error, l)}</p>}
            </div>
            <footer>
              <button className="secondary" onClick={() => showStop(false)}>
                {l('Cancel', '取消')}
              </button>
              <button className="danger" onClick={shutDown}>
                {l('Stop Relay', '确认停止')}
              </button>
            </footer>
          </Modal>
        )}
      </section>
    </div>
  )
}
