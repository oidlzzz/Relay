import { useCallback, useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import {
  LayoutDashboard,
  ListTodo,
  Inbox,
  CalendarClock,
  Activity,
  PanelsTopLeft,
  Settings2,
  Plus,
  Search,
  Menu,
  Bell,
  X,
  ChevronRight,
  PanelLeft,
  Languages,
  Database,
  LoaderCircle,
  WifiOff,
  Cpu,
  CircleHelp,
} from 'lucide-react'
import '@fontsource-variable/inter'
import './style.css'
import { LangContext, Modal, request } from './common'
import type { View, Snapshot, Lang } from './common'
import type { Task, TaskInput } from '../shared/types'
import { Dashboard } from './Dashboard'
import type { Filter } from './Dashboard'
import { Activity as Events, Finder, TaskList } from './Tasks'
import { blank, Details, Editor, Settings, Templates } from './Forms'

const nav = {
  overview: [LayoutDashboard, 'Overview', '概览'],
  tasks: [ListTodo, 'All tasks', '全部任务'],
  approvals: [Inbox, 'Approvals', '待审批'],
  scheduled: [CalendarClock, 'Scheduled', '定时任务'],
  activity: [Activity, 'Activity', '活动日志'],
  templates: [PanelsTopLeft, 'Templates', '任务模板'],
  settings: [Settings2, 'Settings', '设置'],
} as const
function getView(): View {
  const v = location.hash.slice(1)
  return Object.hasOwn(nav, v) ? (v as View) : 'overview'
}

function App() {
  const [zh, setZh] = useState(localStorage.getItem('relay.language') === 'zh')
  const l: Lang = (en, cn) => (zh ? cn : en)
  const [view, page] = useState(getView)
  const [filter, setFilter] = useState<Filter>('all')
  const [mobile, menu] = useState(false)
  const [collapsed, collapse] = useState(false)
  const [modal, show] = useState<'editor' | 'find' | 'help' | null>(null)
  const [selected, choose] = useState('')
  const [draft, edit] = useState<TaskInput>(blank)
  const [app, update] = useState<Snapshot>()
  const [stopped, stop] = useState(false)
  const [connected, online] = useState(true)
  const serial = useRef(0)
  const [, tick] = useState(0)
  function language() {
    localStorage.setItem('relay.language', zh ? 'en' : 'zh')
    setZh(!zh)
  }
  function close() {
    show(null)
    choose('')
  }
  function create(t: TaskInput = blank) {
    choose('')
    edit(t)
    show('editor')
  }
  function go(v: View, f: Filter = 'all') {
    page(v)
    setFilter(f)
    menu(false)
    close()
    if (location.hash !== '#' + v) location.hash = v
    window.scrollTo(0, 0)
  }
  function detail(t: Task) {
    show(null)
    choose(t.id)
  }
  const refresh = useCallback(async () => {
    const seq = ++serial.current
    try {
      const result = await request<Snapshot>('state')
      if (seq === serial.current) {
        update(result)
        online(true)
      }
    } catch {
      if (seq === serial.current) online(false)
    }
  }, [])
  useEffect(() => {
    if (stopped) return
    let queued: number | undefined
    const events = new EventSource('/api/events')
    events.onmessage = () => {
      if (!queued)
        queued = window.setTimeout(() => {
          queued = undefined
          void refresh()
        }, 60)
    }
    events.onerror = () => online(false)
    const cycle = setInterval(() => {
      tick((t) => t + 1)
      if (events.readyState !== 1) void refresh()
    }, 20000)
    const hash = () => {
      close()
      menu(false)
      page(getView())
      window.scrollTo(0, 0)
    }
    const key = (ev: KeyboardEvent) => {
      if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'k') {
        ev.preventDefault()
        if (!document.querySelector('dialog[open]')) show('find')
      }
      if (ev.key === 'Escape') menu(false)
    }
    const focus = () => void refresh()
    window.addEventListener('hashchange', hash)
    window.addEventListener('keydown', key)
    window.addEventListener('focus', focus)
    void refresh()
    return () => {
      clearInterval(cycle)
      clearTimeout(queued)
      events.close()
      window.removeEventListener('hashchange', hash)
      window.removeEventListener('keydown', key)
      window.removeEventListener('focus', focus)
    }
  }, [refresh, stopped])
  const label = l(nav[view][1], nav[view][2])
  useEffect(() => {
    document.title = label + ' · Relay'
    document.documentElement.lang = zh ? 'zh-CN' : 'en'
  }, [zh, label])
  const tasks = app?.tasks ?? []
  const active = tasks.find((t) => t.id === selected)
  const pending = tasks.filter((t) => t.status === 'pending').length
  function entry(id: View) {
    const [Icon, en, cn] = nav[id]
    return (
      <button
        key={id}
        aria-current={view === id ? 'page' : undefined}
        className={'navItem ' + (view === id ? 'active' : '')}
        onClick={() => go(id)}
      >
        <Icon size={18} />
        {l(en, cn)}
        {id === 'approvals' && pending > 0 && <b>{pending}</b>}
      </button>
    )
  }
  const toggle = () => (window.innerWidth <= 820 ? menu(!mobile) : collapse(!collapsed))
  if (stopped)
    return (
      <div className="empty">
        <img width="48" src="/relay.svg" alt="Relay" />
        <h2>{l('Relay is stopped', 'Relay 服务已停止')}</h2>
        <p>{l('Start Relay again to reopen your workspace.', '重新启动 Relay 即可打开工作区。')}</p>
      </div>
    )
  return (
    <LangContext.Provider value={l}>
      <div className={'layout ' + (mobile ? 'mobileOpen ' : '') + (collapsed ? 'collapsed' : '')}>
        {mobile && <div className="overlay" onClick={() => menu(false)} />}
        <aside>
          <div className="brandRow">
            <button className="brand" onClick={() => go('overview')}>
              <img src="/relay.svg" alt="" />
              Relay
            </button>
            <button
              className="icon mobile"
              aria-label={l('Close navigation', '关闭菜单')}
              onClick={() => menu(false)}
            >
              <X size={18} />
            </button>
          </div>
          <nav>
            <h4>{l('Workspace', '工作区')}</h4>
            {(['overview', 'tasks', 'approvals', 'scheduled', 'activity'] as View[]).map(entry)}
            <h4>{l('Tools', '工具')}</h4>
            {entry('templates')}
            {entry('settings')}
          </nav>
          <div className="sidebarBottom">
            {!!app?.samples && (
              <button className="sample" onClick={() => go('settings')}>
                <Database size={15} />
                {l('Sample data', '示例数据')}
                <ChevronRight size={14} />
              </button>
            )}
            <button className="engine" onClick={() => go('settings')}>
              <span className="engineIcon">
                <Cpu size={20} />
              </span>
              <span>
                <b>{l('Local engine', '本地引擎')}</b>
                <small>
                  <i className={connected ? 'online' : ''} />
                  {connected ? l('Connected', '已连接') : l('Reconnecting', '重新连接中')}
                </small>
              </span>
            </button>
          </div>
        </aside>
        <div className="shell">
          <header>
            <div className="inline breadcrumb">
              <button aria-label={l('Toggle navigation', '切换导航栏')} className="icon" onClick={toggle}>
                <Menu size={20} className="mobile" />
                <PanelLeft size={18} className="desktop" />
              </button>
              <span className="vline" />
              <span className="desktop">{l('Workspace', '工作区')}</span>
              <ChevronRight className="desktop" size={14} />
              <b>{label}</b>
            </div>
            <div className="inline utilities">
              <button
                className="searchBox"
                onClick={() => show('find')}
                aria-label={l('Search tasks', '搜索任务')}
              >
                <Search size={16} />
                <span>{l('Search tasks…', '搜索任务…')}</span>
                <kbd>Ctrl K</kbd>
              </button>
              <button
                className="icon"
                title={l('切换到中文', 'Switch to English')}
                aria-label={l('切换到中文', 'Switch to English')}
                onClick={language}
              >
                <Languages size={19} />
              </button>
              <button
                className="icon help"
                title={l('Quick guide', '快速入门')}
                aria-label={l('Quick guide', '快速入门')}
                onClick={() => show('help')}
              >
                <CircleHelp size={18} />
              </button>
              <button
                className="icon bell"
                onClick={() => go('approvals')}
                aria-label={l('Open approvals', '打开待审批列表')}
                title={l('Open approvals', '打开待审批列表')}
              >
                <Bell size={18} />
                {pending > 0 && <i />}
              </button>
              <button
                className="avatar"
                onClick={() => go('settings')}
                aria-label={l('Workspace settings', '工作区设置')}
              >
                ZZ
              </button>
            </div>
          </header>
          <main>
            {!connected && (
              <div className="error inline reconnect">
                <WifiOff size={17} />
                {l('Reconnecting to your local server…', '正在重新连接本地服务…')}
                <button className="link" onClick={refresh}>
                  {l('Retry', '重试')}
                </button>
              </div>
            )}
            <div className="titleRow">
              <h1>{label}</h1>
              {view !== 'settings' && (
                <button className="primary" onClick={() => create()} disabled={!app || !connected}>
                  <Plus size={18} />
                  {l('New task', '新建任务')}
                </button>
              )}
            </div>
            {!app ? (
              <div className="loading">
                <LoaderCircle className="spin" />
                {l('Opening workspace…', '正在打开工作区…')}
              </div>
            ) : (
              <>
                {view === 'overview' && (
                  <>
                    <Dashboard tasks={tasks} filter={(f) => go(f === 'pending' ? 'approvals' : 'tasks', f)} />
                    <TaskList
                      tasks={tasks}
                      open={detail}
                      recent={() => go('tasks')}
                      filter="all"
                      setFilter={setFilter}
                    />
                  </>
                )}
                {['tasks', 'approvals', 'scheduled'].includes(view) && (
                  <TaskList
                    key={view}
                    tasks={tasks}
                    open={detail}
                    fixed={view !== 'tasks'}
                    scheduled={view === 'scheduled'}
                    filter={view === 'scheduled' ? 'scheduled' : view === 'approvals' ? 'pending' : filter}
                    setFilter={setFilter}
                  />
                )}
                {view === 'activity' && <Events tasks={tasks} open={detail} />}
                {view === 'templates' && (
                  <Templates info={app.info} start={create} settings={() => go('settings')} />
                )}
                {view === 'settings' && (
                  <Settings
                    info={app.info}
                    samples={app.samples}
                    refresh={refresh}
                    toggle={language}
                    stopped={() => stop(true)}
                  />
                )}
              </>
            )}
          </main>
        </div>
      </div>
      {modal === 'find' && (
        <Modal title={l('Search tasks', '搜索任务')} close={close}>
          <Finder tasks={tasks} open={detail} />
        </Modal>
      )}
      {modal === 'help' && (
        <Modal title={l('Quick guide', '快速入门')} close={close}>
          <div className="formBody guide">
            <h3>{l('1. Try a local tool', '1. 试用本地工具')}</h3>
            <p>
              {l(
                'Choose a template, edit its example text and create a task. The local engine uses text rules on your device. AI models are optional.',
                '选择模板并编辑示例，然后创建任务。本地引擎使用文本规则在你的设备上处理内容，也可以选配 AI 模型。',
              )}
            </p>
            <h3>{l('2. Keep control', '2. 管理执行时机')}</h3>
            <p>
              {l(
                'Schedule a task or require approval. Keep the server running for scheduled work. Open a task to approve, cancel or retry it.',
                '可设置定时或审批。定时任务需要服务保持运行。打开任务详情可批准、取消或重试。',
              )}
            </p>
            <h3>{l('3. Review the result', '3. 查看结果')}</h3>
            <p>
              {l(
                'The detail panel shows the input, result and run log. You can copy or download the result. Manage sample data in Settings.',
                '在详情中查看输入、结果和日志。支持复制与下载结果，可在设置中清除示例数据。',
              )}
            </p>
          </div>
          <footer>
            <button className="primary" onClick={() => go('templates')}>
              {l('Browse templates', '浏览模板')}
            </button>
          </footer>
        </Modal>
      )}
      {modal === 'editor' && app && (
        <Editor
          initial={draft}
          info={app.info}
          close={close}
          created={(t) => {
            update((prev) =>
              prev ? { ...prev, tasks: [t, ...prev.tasks.filter((x) => x.id !== t.id)] } : prev,
            )
            detail(t)
            void refresh()
          }}
        />
      )}
      {active && app && (
        <Details
          key={active.id}
          info={app.info}
          t={active}
          close={close}
          duplicate={() =>
            create({
              title: active.title,
              input: active.input,
              agent: active.agent,
              engine: active.engine,
              scheduledAt: null,
              approval: active.approval,
            })
          }
          refresh={refresh}
        />
      )}
    </LangContext.Provider>
  )
}
createRoot(document.getElementById('root')!).render(<App />)
