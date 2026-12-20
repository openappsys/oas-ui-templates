import { useState, useCallback, useMemo, useRef, useEffect } from 'react'
import type { Cycle, IssuePriority, IssueStatus, Member, Project } from './types'
import { ISSUE_PRIORITIES } from './types'
import { OMultiSelect, OSelect, OTabs } from './components/oas-wrappers'
import { FilterBar } from './components/FilterBar'
import { t, loadLang, setLang, statusLabel, priorityLabel, type Lang } from './i18n'
import { useSavedViews } from './components/BulkBar'
import { PRIORITY_TEXT } from './lib/colors'
import { useWorkflowStates, workflowStateColor, workflowStateLabel } from './lib/statuses'
import { buildAssigneeOptions } from './lib/assignee-options'
import { CYCLE_SIDEBAR_LIMIT, CURRENT_CYCLE, NO_CYCLE, currentCycleIds } from './lib/cycles'
import { byCreatedDesc, findActiveSavedView } from './lib/saved-views'
import {
  ALL_PROJECTS,
  BOARD_WINDOW,
  DEFAULT_FILTERS,
  LIST_WINDOW,
  LIST_WINDOW_STEP,
  TIMELINE_WINDOW,
  hasActiveFilters,
  NO_MILESTONE,
  NO_MODULE,
  parseFilters,
  toggleIn,
  UNASSIGNED,
  type Filters,
  type Grouping,
} from './lib/filters'
import { useProjectCounts } from './lib/hooks'
import { startAgentScheduler } from './lib/agent-runner'
import { useLabelSet } from './lib/labels'
import {
  loadFilterPlacement,
  loadTheme,
  showsSidebarFilters,
  showsTopbarFilters,
  storeFilterPlacement,
  storeTheme,
  type FilterPlacement,
  type CommentMode,
  type ThemePreference,
} from './lib/preferences'
import { applyTheme } from './lib/theme'
import { isOverlayOpen, registerKey } from './lib/keyboard'
import { useRepositories } from './data/context'
import { useObservable, useObservableState } from './data/use-observable'
import { activeDataSource, storeDataSource } from './data/source'
import { fetchMe, logout as logoutSession, type LoginResult } from './data/api/auth'
import { getToken, onApiError, onSessionExpired } from './data/api/session'
import { roleCan, isWorkspaceAction, type Action, type Ctx } from './permission/policy'
import { isBuiltinRole } from './lib/builtin-roles'
import { Avatar } from './components/Avatar'
import { SideList, type SideRow, type SideSection } from './components/SideList'
import { SettingsMenu, UserMenu } from './components/TopbarMenus'
import { ShortcutsHelp } from './components/ShortcutsHelp'
import { CommandPalette } from './components/CommandPalette'
import { ErrorBoundary } from './components/ErrorBoundary'
import { DashboardView } from './views/dashboard/DashboardView'
import { IssueListView } from './views/list/IssueListView'
import { KanbanBoard } from './views/board/KanbanBoard'
import { TimelineView } from './views/timeline/TimelineView'
import { ResourceView } from './views/resource/ResourceView'
import { ScheduleView } from './views/schedule/ScheduleView'
import { IssueDetailDrawer } from './views/issue/IssueDetailDrawer'
import { AdminView, type AdminTab } from './views/admin/AdminView'
import { LoginView } from './views/auth/LoginView'
import { NotificationBell, NotificationPanel } from './components/NotificationCenter'
import { ProfileDrawer } from './components/ProfileDrawer'

type View = 'dashboard' | 'issues' | 'board' | 'timeline' | 'resource' | 'schedule' | 'admin'

const ROUTE_VIEWS: View[] = [
  'dashboard',
  'issues',
  'board',
  'timeline',
  'resource',
  'schedule',
  'admin',
]

/** hash → 功能页（#/<view> 或 #/admin/<tab>）；未知路径返回 null（保持当前页） */
function parseViewHash(hash: string): { view: View; adminTab?: AdminTab } | null {
  const m = /^#\/([a-z]+)(?:\/([a-z-]+))?/.exec(hash)
  if (!m) return null
  const view = m[1] as View
  if (!ROUTE_VIEWS.includes(view)) return null
  return { view, adminTab: m[2] as AdminTab | undefined }
}

function hashForView(view: View, adminTab: AdminTab): string {
  return view === 'admin' ? `#/admin/${adminTab}` : `#/${view}`
}

/** 删除撤销窗口：提示条存活时长（超时后仍可从管理台回收站恢复） */
const UNDO_MS = 6000
/** 侧栏成员组最多铺 20 行；更多走「查看全部成员」可搜索多选 */
const MEMBER_SIDEBAR_LIMIT = 20

/** 数据窗口：compound index 取项目/状态维度最近 listLimit 条，再内存细筛；
 *  触底续载：滚动近底时 listLimit 递增（每批 LIST_WINDOW_STEP 条）。
 *  retryNonce 变化 = 重新订阅（API 模式首屏失败后的「重试」入口） */
function useIssueWindow(f: Filters, currentUser: string, listLimit: number, retryNonce: number) {
  const { issues } = useRepositories()
  return useObservableState(
    () =>
      issues.liveWindow(
        {
          projectId: f.projectId,
          statusFilter: f.statusFilter,
          assigneeFilter: f.assigneeFilter,
          priorityFilter: f.priorityFilter,
          search: f.search,
          myOnly: f.myOnly,
          reviewOnly: f.reviewOnly,
          sortBy: f.sortBy,
          cycleFilter: f.cycleFilter,
          milestoneFilter: f.milestoneFilter,
          moduleFilter: f.moduleFilter,
        },
        currentUser,
        listLimit,
      ),
    [
      f.projectId,
      f.statusFilter,
      f.assigneeFilter,
      f.priorityFilter,
      f.search,
      f.myOnly,
      f.reviewOnly,
      f.sortBy,
      f.cycleFilter,
      f.milestoneFilter,
      f.moduleFilter,
      currentUser,
      listLimit,
      retryNonce,
    ],
  )
}

function useMembers(): Member[] | undefined {
  const { members } = useRepositories()
  return useObservable(() => members.liveAll(), [members])
}

function useRoles() {
  const { roles } = useRepositories()
  return useObservable(() => roles.liveAll(), [roles])
}

function useProjectRoles() {
  const { projectRoles } = useRepositories()
  return useObservable(() => projectRoles.liveAll(), [projectRoles])
}

function useProjectMembers() {
  const { projectMembers } = useRepositories()
  return useObservable(() => projectMembers.liveAll(), [projectMembers])
}

function useProjects(): Project[] | undefined {
  const { projects } = useRepositories()
  return useObservable(() => projects.liveAll(), [projects])
}

/** 当前项目作用域下的迭代（startAt 倒序）；「全部项目」= 跨项目并集 */
function useCycles(projectId: string): Cycle[] | undefined {
  const { cycles } = useRepositories()
  return useObservable(() => cycles.liveAll(projectId), [cycles, projectId])
}

/** 当前项目作用域下的里程碑（dueAt 升序）；「全部项目」= 跨项目并集（甘特/侧栏组共用） */
function useMilestones(projectId: string) {
  const { milestones } = useRepositories()
  return useObservable(() => milestones.live(projectId), [milestones, projectId])
}

/** 当前项目作用域下的模块（名称升序）；「全部项目」跨项目并集 */
function useModules(projectId: string) {
  const { modules } = useRepositories()
  return useObservable(() => modules.live(projectId), [modules, projectId])
}

/** 模块组计数：moduleId → 该模块在库工作项数（侧栏角标用，软删行不计） */
function useModuleCountTotals(projectId: string) {
  const { modules } = useRepositories()
  const rows = useObservable(() => modules.liveModuleCounts(projectId), [modules, projectId])
  return useMemo(() => {
    const byModule = new Map<string, number>()
    for (const r of rows ?? []) byModule.set(r.moduleId, r.total)
    return byModule
  }, [rows])
}

/** 迭代组计数：cycleId → 该周期工作项总数（侧栏角标用）。
 *  全部迭代行不显示；「当前迭代」行是派生行，按当前周期集合求和 */
function useCycleCountTotals(projectId: string) {
  const { issues } = useRepositories()
  const rows = useObservable(() => issues.liveCycleCounts(projectId), [issues, projectId])
  return useMemo(() => {
    const byCycle = new Map<string, number>()
    for (const r of rows ?? []) if (r.cycleId) byCycle.set(r.cycleId, r.total)
    return byCycle
  }, [rows])
}

/** 成员全量计数（项目全量，不随列表窗口截断）：成员 id → 条数，UNASSIGNED 键为未分配。
 *  项目总量来自 liveCounts（索引计数），各成员来自 liveAssigneeWorkload（跳过未分配），
 *  两者都排除软删行——未分配 = 总量 − 已分配之和，不需要为此再扫一遍分配索引。 */
function useFullAssigneeCounts(projectId: string, total: number | undefined) {
  const { issues } = useRepositories()
  const workload = useObservable(() => issues.liveAssigneeWorkload(projectId), [issues, projectId])
  return useMemo(() => {
    const map = new Map<string, number>()
    if (!workload) return map
    let assigned = 0
    for (const w of workload) {
      map.set(w.memberId, w.count)
      assigned += w.count
    }
    map.set(UNASSIGNED, Math.max(0, (total ?? assigned) - assigned))
    return map
  }, [workload, total])
}

/** 数据源徽标：DEV 下可点切换（写 localStorage + reload）；构建产物只读，
 *  公开 demo 永远本地模式，避免点到不存在的 /api */
function DataSourceBadge() {
  const source = activeDataSource()
  const label = source === 'api' ? t('dataApi') : t('dataLocal')
  const className = `tb-source${source === 'api' ? ' tb-source-api' : ''}`
  if (!import.meta.env.DEV) {
    return (
      <span className={className} data-testid="data-source-badge" title={t('dataSourceHint')}>
        {label}
      </span>
    )
  }
  return (
    <button
      type="button"
      className={`${className} tb-source-btn`}
      data-testid="data-source-badge"
      title={t('dataSourceHint')}
      onClick={() => {
        storeDataSource(source === 'api' ? 'dexie' : 'api')
        location.reload()
      }}
    >
      {label}
    </button>
  )
}

export function App() {
  const apiMode = activeDataSource() === 'api'
  // API 模式的会话先决：token 校验通过才挂载工作台（数据订阅在登录前后不空转）
  const [session, setSession] = useState<Member | null>(null)
  const [ready, setReady] = useState(!apiMode)
  const [notice, setNotice] = useState('')

  useEffect(() => {
    if (!apiMode) return
    if (!getToken()) {
      setReady(true)
      return
    }
    let alive = true
    fetchMe()
      .then((member) => {
        if (!alive) return
        setSession(member)
        setReady(true)
      })
      .catch((e) => {
        console.error('[session]', e)
        if (alive) setReady(true)
      })
    return () => {
      alive = false
    }
  }, [apiMode])

  // token 被服务端判失效（任何请求收到 401）：回登录页并说明原因
  useEffect(() => {
    if (!apiMode) return
    return onSessionExpired(() => {
      setSession(null)
      setNotice(t('sessionExpired'))
    })
  }, [apiMode])

  const signedIn = useCallback((result: LoginResult) => {
    localStorage.setItem('oas-pm-user', result.member.id)
    setNotice('')
    setSession(result.member)
  }, [])

  const signOut = useCallback(() => {
    setNotice('')
    setSession(null)
    void logoutSession()
  }, [])

  if (!ready) {
    return (
      <div className="login-page" data-testid="session-check">
        <p className="login-hint">{t('loginChecking')}</p>
      </div>
    )
  }
  if (apiMode && !session) return <LoginView notice={notice} onSignedIn={signedIn} />
  return <Workspace apiMode={apiMode} session={session} onSignOut={signOut} />
}

function Workspace({
  apiMode,
  session,
  onSignOut,
}: {
  apiMode: boolean
  session: Member | null
  onSignOut: () => void
}) {
  const {
    issues: issuesRepo,
    activities: activitiesRepo,
    savedViews: savedViewsRepo,
    members: membersRepo,
  } = useRepositories()
  // agent 调度器需要的完整仓库集（Dexie/API 共用，写入走当前数据源的同一条管道）
  const allRepos = useRepositories()
  // 当前登录身份：API 模式取会话成员；Dexie 模式沿用 localStorage 演示身份（默认张伟，头像点击切换）
  const [currentUser, setCurrentUser] = useState(
    () => session?.id ?? localStorage.getItem('oas-pm-user') ?? 'member-1',
  )
  const [lang, setLangState] = useState<Lang>(loadLang())
  const toggleLang = useCallback(() => {
    const next: Lang = lang === 'zh' ? 'en' : 'zh'
    setLangState(next)
    setLang(next)
  }, [lang])
  const [themePref, setThemePref] = useState<ThemePreference>(loadTheme())
  // 评论嵌套默认模式（Admin 全局设置，settings 表；个人偏好在 member 表覆盖它）
  const { settings: settingsRepo } = useRepositories()
  const commentModeDefault = useObservable(
    () => settingsRepo.live<CommentMode>('comment-mode-default'),
    [settingsRepo],
  )
  const setCommentModeDefault = useCallback(
    (m: CommentMode) => void settingsRepo.set('comment-mode-default', m),
    [settingsRepo],
  )
  // 筛选位置：偏好持久化在 localStorage，切换即时生效（同一份 Filters，两处渲染天然同步）
  const [placement, setPlacement] = useState<FilterPlacement>(loadFilterPlacement)
  const changePlacement = useCallback((next: FilterPlacement) => {
    setPlacement(next)
    storeFilterPlacement(next)
  }, [])
  const sidebarFilters = showsSidebarFilters(placement)
  const topbarFilters = showsTopbarFilters(placement)
  const applyThemeAndStore = useCallback((next: ThemePreference) => {
    setThemePref(next)
    storeTheme(next)
    applyTheme(next)
  }, [])
  const cycleTheme = useCallback(() => {
    const next: ThemePreference =
      themePref === 'light' ? 'dark' : themePref === 'dark' ? 'system' : 'light'
    applyThemeAndStore(next)
  }, [themePref, applyThemeAndStore])
  const setLangAndApply = useCallback((next: Lang) => {
    setLangState(next)
    setLang(next)
  }, [])
  const themeLabel =
    themePref === 'light'
      ? t('themeLight')
      : themePref === 'dark'
        ? t('themeDark')
        : t('themeSystem')
  const savedViews = useSavedViews()
  // 工具栏下拉的选项序：创建时间倒序（侧栏组保持仓库的按名排序）
  const savedViewOptions = useMemo(() => byCreatedDesc(savedViews), [savedViews])
  const saveViewNameRef = useRef<HTMLElement & { value?: string }>(null)
  // 403 提示条：非 admin 触到管理端点时由服务端拒绝，前端给可见反馈（6s 自动收起）
  const [apiNotice, setApiNotice] = useState('')
  const apiNoticeTimer = useRef<number | undefined>(undefined)
  useEffect(() => {
    if (!apiMode) return
    return onApiError((status) => {
      if (status !== 403) return
      setApiNotice(t('apiForbidden'))
      window.clearTimeout(apiNoticeTimer.current)
      apiNoticeTimer.current = window.setTimeout(() => setApiNotice(''), 6000)
    })
  }, [apiMode])
  useEffect(() => () => window.clearTimeout(apiNoticeTimer.current), [])
  // 删除撤销：软删除后 6 秒内可一键恢复（超时提示收起，回收站仍可恢复）。
  // 只存 id 与 key，文案在渲染时取自 t()——切换语言提示条跟着变
  const [undo, setUndo] = useState<{ ids: string[]; key?: string } | null>(null)
  const undoTimer = useRef<number | undefined>(undefined)
  const showUndo = useCallback((ids: string[], key?: string) => {
    window.clearTimeout(undoTimer.current)
    setUndo({ ids, key })
    undoTimer.current = window.setTimeout(() => setUndo(null), UNDO_MS)
  }, [])
  useEffect(() => () => window.clearTimeout(undoTimer.current), [])
  const undoIds = useMemo(() => undo?.ids ?? [], [undo])
  const runUndo = useCallback(async () => {
    window.clearTimeout(undoTimer.current)
    setUndo(null)
    try {
      for (const id of undoIds) await issuesRepo.restore(id)
    } catch (e) {
      // 撤销失败（会话失效/行已被永久删除）：提示条已收起，回收站仍可手动恢复
      console.error('[undo: restore]', (e as Error)?.message ?? e)
    }
  }, [undoIds, issuesRepo])
  const applySavedView = useCallback((filtersJson: string) => {
    // 旧视图存的是单值/null：读取处归一为多选结构，不迁移存量数据
    const next = parseFilters(filtersJson)
    if (!next) return
    setFilters((prev) => ({ ...prev, ...next, search: '' }))
  }, [])
  const switchUser = useCallback((id: string) => {
    setCurrentUser(id)
    localStorage.setItem('oas-pm-user', id)
  }, [])
  // 功能页 ↔ URL hash（#/dashboard … #/admin/<tab>）：静态站点零服务端配置的通行做法。
  // 初始 hash 决定首屏；popstate/hashchange 应用后退/前进与手改地址
  const [view, setView] = useState<View>(
    () => parseViewHash(window.location.hash)?.view ?? 'issues',
  )
  const [adminTab, setAdminTab] = useState<AdminTab>(
    () => parseViewHash(window.location.hash)?.adminTab ?? 'overview',
  )
  const [filters, setFilters] = useState<Filters>(DEFAULT_FILTERS)
  // 项目工作流状态：筛选/侧栏/看板列/创建选择器/CSV 全部同源（Admin 可自定义）
  const workflowStates = useWorkflowStates(filters.projectId)
  const stateNameById = useMemo(
    () => new Map(workflowStates.map((s) => [s.id, workflowStateLabel(s)])),
    [workflowStates],
  )
  const [grouping, setGrouping] = useState<Grouping>('none')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [paletteOpen, setPaletteOpen] = useState(false)
  const aboutRef = useRef<HTMLElement>(null)
  const userPickRef = useRef<HTMLElement>(null)
  const memberPickerRef = useRef<HTMLElement>(null)
  const notifyRef = useRef<HTMLElement>(null)
  const saveViewRef = useRef<HTMLElement>(null)
  const createRef = useRef<HTMLElement>(null)

  const [listLimit, setListLimit] = useState(LIST_WINDOW)
  const extendList = useCallback(() => setListLimit((n) => n + LIST_WINDOW_STEP), [])
  // 窗口订阅失败的重试入口：改 nonce → 重新订阅（错误态复位为加载态）
  const [windowRetry, setWindowRetry] = useState(0)
  const retryWindow = useCallback(() => setWindowRetry((n) => n + 1), [])
  const issueWindow = useIssueWindow(filters, currentUser, listLimit, windowRetry)
  const issues = issueWindow.value
  // 看板/时间线独立窗口：不复用列表的触底续载窗口（拖拽定序与时间轴语义都不适合无限增长）
  const boardWindow = useIssueWindow(filters, currentUser, BOARD_WINDOW, windowRetry)
  const boardIssues = boardWindow.value
  const timelineWindow = useIssueWindow(filters, currentUser, TIMELINE_WINDOW, windowRetry)
  const timelineIssues = timelineWindow.value
  const counts = useProjectCounts(filters.projectId)
  const members = useMembers()
  const roles = useRoles()
  const projectRoles = useProjectRoles()
  const projectMembers = useProjectMembers()
  const projects = useProjects()
  const cycles = useCycles(filters.projectId)
  const cycleCounts = useCycleCountTotals(filters.projectId)
  const milestones = useMilestones(filters.projectId)
  const modules = useModules(filters.projectId)
  const moduleCounts = useModuleCountTotals(filters.projectId)
  const memberCounts = useFullAssigneeCounts(filters.projectId, counts?.total)
  const subProgressRows = useObservable(
    () => issuesRepo.liveSubProgress(filters.projectId),
    [issuesRepo, filters.projectId],
  )
  const subProgress = useMemo(
    () => new Map((subProgressRows ?? []).map((r) => [r.parentId, r])),
    [subProgressRows],
  )
  const memberMap = useMemo(() => new Map((members ?? []).map((m) => [m.id, m])), [members])
  // agent 调度器：存在 agent 成员即启动。以 id 串为依赖（成员表任何字段变化都会新数组，
  // 重启调度会让在途 run 重复派发——只有 agent 名册本身变化才值得重启）
  const agentKey = useMemo(
    () =>
      (members ?? [])
        .filter((m) => m.kind === 'agent' && !m.deactivatedAt)
        .map((m) => m.id)
        .join(','),
    [members],
  )
  useEffect(() => {
    if (!agentKey) return
    let fast = false
    try {
      fast = localStorage.getItem('oas-pm-agent-speed') === 'fast'
    } catch {
      // 隐私模式等 localStorage 不可用：按正常档跑
    }
    return startAgentScheduler({ repos: allRepos, agentIds: agentKey.split(','), fast })
  }, [allRepos, agentKey])
  const can = useCallback(
    (action: Action, ctx?: Ctx) => {
      // 角色取成员表；表被清空/未到时用会话快照，避免 admin 掉成 viewer
      const workspaceRoleId =
        members?.find((m) => m.id === currentUser)?.role ?? session?.role ?? 'viewer'
      // 项目级覆盖：只在具体项目内生效；工作区 admin 不被项目角色降级
      const projectId = ctx?.issue?.projectId ?? filters.projectId
      const override =
        isWorkspaceAction(action) || workspaceRoleId === 'admin' || projectId === ALL_PROJECTS
          ? undefined
          : projectRoles?.find((a) => a.projectId === projectId && a.memberId === currentUser)
              ?.roleId
      const roleId = override ?? workspaceRoleId
      const stored = roles?.find((r) => r.id === roleId)
      const wsStored = roles?.find((r) => r.id === workspaceRoleId)
      // 项目覆盖只认 project 作用域角色；旧数据里的工作区角色覆盖不得生效
      const role =
        override !== undefined && stored?.scope === 'project'
          ? stored
          : (wsStored ??
            (isBuiltinRole(workspaceRoleId)
              ? {
                  id: workspaceRoleId,
                  name: '',
                  description: '',
                  builtin: true,
                  permissions: [],
                }
              : undefined))
      return roleCan(role, currentUser, action, ctx)
    },
    [currentUser, filters.projectId, members, projectRoles, roles, session],
  )
  const labelSet = useLabelSet()
  const canCreateIssue = can('issue:create')
  // 管理区入口用 member:manage（最低权限）：只给「管理项目」的自定义角色不会打开全局管理
  const canManage = can('member:manage') || can('project:manage') || can('workspace:manage')
  const canManageProjects = can('project:manage')
  const canManageMembers = can('member:manage')
  const canManageWorkspace = can('workspace:manage')
  const roleName = useCallback(
    (id: string) => {
      if (id === 'admin') return t('adminRoleAdmin')
      if (id === 'member') return t('adminRoleMember')
      if (id === 'viewer') return t('adminRoleViewer')
      return roles?.find((r) => r.id === id)?.name ?? id
    },
    [roles],
  )
  const doSaveView = useCallback(async () => {
    if (!can('view:save')) return
    const name = (saveViewNameRef.current?.value ?? '').trim()
    if (!name) return
    const { search: _s, ...rest } = filters
    await savedViewsRepo.create(name, rest, currentUser)
    if (saveViewNameRef.current) saveViewNameRef.current.value = ''
    saveViewRef.current?.removeAttribute('visible')
  }, [filters, savedViewsRepo, can, currentUser])
  useEffect(() => {
    if (view === 'admin' && !canManage) setView('issues')
  }, [view, canManage])
  // 功能页变化写 hash（pushState：后退可回溯导航）；无权限 admin 由上面的守卫拉回
  useEffect(() => {
    const h = hashForView(view, adminTab)
    if (window.location.hash !== h) window.history.pushState(null, '', h)
  }, [view, adminTab])
  // 后退/前进与手改地址 → 应用到视图（admin 深链越权 tab 由 AdminView effectiveTab 兜底）
  useEffect(() => {
    const apply = () => {
      const p = parseViewHash(window.location.hash)
      if (!p) return
      setView(p.view)
      if (p.view === 'admin' && p.adminTab) setAdminTab(p.adminTab)
    }
    window.addEventListener('popstate', apply)
    window.addEventListener('hashchange', apply)
    return () => {
      window.removeEventListener('popstate', apply)
      window.removeEventListener('hashchange', apply)
    }
  }, [])
  const openProject = useCallback((projectId: string) => {
    // 换项目即离开原项目的迭代/里程碑：周期与里程碑 id 都不跨项目复用
    setFilters((prev) => ({
      ...prev,
      projectId,
      statusFilter: [],
      cycleFilter: null,
      milestoneFilter: null,
      moduleFilter: null,
    }))
    setView('issues')
  }, [])
  // 全部项目作用域下新建 Issue 必须落到一个真实项目（key 前缀来自项目）：
  // 记住「上次选中的真实项目」，缺省回退第一个项目；全部项目本身不是可写入的作用域
  const [lastProjectId, setLastProjectId] = useState('project-1')
  const [createProjectId, setCreateProjectId] = useState('project-1')
  const resolveCreateProject = useCallback(() => {
    if (filters.projectId !== ALL_PROJECTS) return filters.projectId
    const ids = (projects ?? []).map((p) => p.id)
    if (ids.length === 0) return lastProjectId
    return ids.includes(lastProjectId) ? lastProjectId : ids[0]
  }, [filters.projectId, lastProjectId, projects])
  const openCreate = useCallback(() => {
    setCreateProjectId(resolveCreateProject())
    createRef.current?.setAttribute('visible', '')
  }, [resolveCreateProject])
  const openCreateRef = useRef(openCreate)
  openCreateRef.current = openCreate
  const handleMemberDeleted = useCallback(
    (id: string) => {
      if (id !== currentUser) return
      // API 模式的身份由 token 决定：删掉自己不能「切到另一个演示身份」，否则界面身份与令牌分叉
      if (apiMode) return
      const next = (members ?? []).find((m) => m.role === 'admin' && m.id !== id)
      switchUser(next?.id ?? 'member-1')
    },
    [apiMode, currentUser, members, switchUser],
  )
  const canCreateRef = useRef(canCreateIssue)
  canCreateRef.current = canCreateIssue
  // biome-ignore lint/correctness/useExhaustiveDependencies: t() 读模块级语言态，lang 是语言切换时的重算触发器
  const memberOptions = useMemo(
    () => [
      { label: t('resourceUnassigned'), value: '__none__' },
      ...[...(members ?? [])].map((m) => ({
        label: m.kind === 'agent' ? `🤖 ${m.name}` : m.name,
        value: m.id,
      })),
    ],
    [members, lang],
  )
  // 工具条成员多选：成员名 + 全量计数后缀（项目全量，不随窗口变），「未分配」置首
  // 当前项目的成员子集：负责人候选/成员筛选只看项目成员；全部项目=全量目录
  const scopedMembers = useMemo(() => {
    if (!members) return []
    if (filters.projectId === ALL_PROJECTS) return members
    const ids = new Set(
      (projectMembers ?? [])
        .filter((a) => a.projectId === filters.projectId)
        .map((a) => a.memberId),
    )
    return members.filter((m) => ids.has(m.id))
  }, [members, projectMembers, filters.projectId])
  // 顶部筛选栏/侧栏共用同一批选项（含全量计数后缀）：两处控件文案必须同源
  // biome-ignore lint/correctness/useExhaustiveDependencies: t() 读模块级语言态，lang 是语言切换时的重算触发器
  const assigneeFilterOptions = useMemo(
    () => buildAssigneeOptions(scopedMembers, memberCounts, { unassigned: t('unassignedMember') }),
    [scopedMembers, memberCounts, lang],
  )
  // 侧栏成员组：全部成员 / 未分配 / 前 20 位（按工作量降序）；
  // 超过 20 位时追加「查看全部成员」，打开可搜索多选（1000 人目录不铺进侧栏）
  // biome-ignore lint/correctness/useExhaustiveDependencies: lang 是语言切换时的重算触发器
  const assigneeRows = useMemo<SideRow[]>(() => {
    const me = filters.assigneeFilter
    const rows: SideRow[] = [
      {
        value: 'assignee:all',
        kind: 'assignee',
        id: 'all',
        label: t('allMembers'),
        count: counts?.total != null ? counts.total.toLocaleString() : undefined,
        selected: me.length === 0,
        group: t('members'),
      },
      {
        value: `assignee:${UNASSIGNED}`,
        kind: 'assignee',
        id: UNASSIGNED,
        label: t('unassignedMember'),
        count: (memberCounts?.get(UNASSIGNED) ?? 0).toLocaleString(),
        selected: me.includes(UNASSIGNED),
        group: t('members'),
      },
    ]
    const sorted = [...scopedMembers].sort(
      (a, b) => (memberCounts?.get(b.id) ?? 0) - (memberCounts?.get(a.id) ?? 0),
    )
    for (const m of sorted.slice(0, MEMBER_SIDEBAR_LIMIT)) {
      rows.push({
        value: `assignee:${m.id}`,
        kind: 'assignee',
        id: m.id,
        label: m.kind === 'agent' ? `🤖 ${m.name}` : m.name,
        count: (memberCounts?.get(m.id) ?? 0).toLocaleString(),
        avatarText: m.name[0],
        avatarColor: m.avatarColor,
        selected: me.includes(m.id),
        group: t('members'),
      })
    }
    if (sorted.length > MEMBER_SIDEBAR_LIMIT) {
      rows.push({
        value: 'assignee:more',
        kind: 'member-more',
        label: t('viewAllMembers'),
        count: String(sorted.length),
        group: t('members'),
      })
    }
    return rows
  }, [scopedMembers, memberCounts, filters.assigneeFilter, counts?.total, lang])
  // 顶部筛选栏/侧栏共用同一批选项（含全量计数后缀）：两处控件文案必须同源，
  // 否则「同一筛选两处看」会读到不同计数。不 memo：量级 = 状态数（≤ 十几个），
  // 且 workflowStateLabel 读模块级语言态，随渲染重算才能在切语言时同步
  const statusFilterOptions = workflowStates.map((s) => ({
    label: `${workflowStateLabel(s)} (${counts?.byStatus[s.id] ?? 0})`,
    value: s.id,
  }))
  // biome-ignore lint/correctness/useExhaustiveDependencies: lang 是语言切换时的重算触发器
  const priorityFilterOptions = useMemo(
    () =>
      ISSUE_PRIORITIES.map((p) => ({
        label: `${priorityLabel(p)} (${counts?.byPriority[p] ?? 0})`,
        value: p,
      })),
    [counts, lang],
  )
  // 迭代下拉：全部 / 当前迭代（派生，无周期时不列）/ 各周期 / 无迭代（哨兵与 cycleFilter 直接对接）
  // biome-ignore lint/correctness/useExhaustiveDependencies: lang 是语言切换时的重算触发器
  const cycleFilterOptions = useMemo(
    () => [
      { label: t('allCycles'), value: 'all' },
      ...((cycles ?? []).length > 0 ? [{ label: t('currentCycle'), value: CURRENT_CYCLE }] : []),
      ...(cycles ?? []).map((c) => ({ label: c.name, value: c.id })),
      { label: t('noCycle'), value: NO_CYCLE },
    ],
    [cycles, lang],
  )
  // 里程碑/模块筛选下拉（FilterBar 用；与侧栏组同一数据源）
  // biome-ignore lint/correctness/useExhaustiveDependencies: t() 读模块级语言态，lang 是重算触发器
  const milestoneFilterOptions = useMemo(
    () => [
      { label: t('allMilestones'), value: 'all' },
      ...(milestones ?? []).map((m) => ({ label: m.name, value: m.id })),
      { label: t('milestoneNone'), value: NO_MILESTONE },
    ],
    [milestones, lang],
  )
  // biome-ignore lint/correctness/useExhaustiveDependencies: t() 读模块级语言态，lang 是重算触发器
  const moduleFilterOptions = useMemo(
    () => [
      { label: t('allModules'), value: 'all' },
      ...(modules ?? []).map((m) => ({ label: m.name, value: m.id })),
      { label: t('moduleNone'), value: NO_MODULE },
    ],
    [modules, lang],
  )
  // 新建 Issue 的项目下拉：只列真实项目（「全部项目」不是可写入作用域）
  const projectOptions = useMemo(
    () => (projects ?? []).map((p) => ({ label: p.name, value: p.id })),
    [projects],
  )
  // 标签筛选：从 labelSet 枚举 + 当前窗口计数（liveQuery 会随 labels 变更重算）
  const labelCounts = useMemo(() => {
    const m = new Map<string, number>()
    for (const i of issues ?? []) {
      if (i.deletedAt != null) continue
      for (const l of i.labels ?? []) m.set(l, (m.get(l) ?? 0) + 1)
    }
    return m
  }, [issues])
  const labelFilterOptions = useMemo(() => {
    const counter = new Map<string, number>()
    for (const i of issues ?? []) {
      if (i.deletedAt != null) continue
      for (const l of i.labels ?? []) counter.set(l, (counter.get(l) ?? 0) + 1)
    }
    return [...labelSet].sort().map((l) => ({ label: `${l} (${counter.get(l) ?? 0})`, value: l }))
  }, [issues, labelSet, lang])

  const setF = useCallback(<K extends keyof Filters>(k: K, v: Filters[K]) => {
    setFilters((prev) => ({ ...prev, [k]: v }))
  }, [])

  const canDeleteView = can('view:delete')
  // 保存视图可见性：个人视图（ownerId = 当前用户）+ 共享视图（ownerId 为空）
  const visibleSavedViews = useMemo(
    () =>
      (savedViews ?? []).filter(
        (v) => !v.ownerId || v.ownerId === currentUser || canManageWorkspace,
      ),
    [savedViews, currentUser, canManageWorkspace],
  )
  // 当前生效的保存视图：按筛选等价推导（用户手改筛选后高亮自然回落，不会留下名不副实的高亮）
  const activeSavedViewId = useMemo(
    () => findActiveSavedView(savedViews, filters),
    [savedViews, filters],
  )
  const filtersActive = hasActiveFilters(filters)
  const clearFilters = useCallback(() => {
    setFilters((prev) => ({
      ...prev,
      statusFilter: [],
      assigneeFilter: [],
      priorityFilter: [],
      labelFilter: [],
      cycleFilter: null,
      milestoneFilter: null,
      moduleFilter: null,
      search: '',
      myOnly: false,
      reviewOnly: false,
    }))
  }, [])

  // 个人资料：账号级自助（姓名/职位/时区/头像色），走 MemberRepository（Dexie/API 同接口）
  const [profileOpen, setProfileOpen] = useState(false)
  const saveProfile = useCallback(
    async (changes: Partial<Member>) => {
      await membersRepo.update(currentUser, changes)
    },
    [membersRepo, currentUser],
  )
  const openMyIssues = useCallback(() => {
    setView('issues')
    setF('myOnly', true)
    setProfileOpen(false)
  }, [setF])

  // 侧栏分区：导航（项目/视图/保存视图）在上，筛选（状态/优先级/迭代）在下。
  // 高亮分级：当前视图 = 实底（strong）；生效筛选 = 浅底 + 左色条（weak）；
  // 「全部 X」行有选中语义（aria-pressed）但不高亮——它表达的是「该维度不限」
  const statusRows: SideRow[] = [
    {
      value: 'status:all',
      kind: 'status',
      id: 'all',
      label: t('allStatuses'),
      count: counts?.total.toLocaleString() ?? '…',
      selected: filters.statusFilter.length === 0,
    },
    ...workflowStates.map(
      (s): SideRow => ({
        value: `status:${s.id}`,
        kind: 'status',
        id: s.id,
        label: workflowStateLabel(s),
        statusColor: workflowStateColor(s),
        count: counts?.byStatus[s.id]?.toLocaleString() ?? '…',
        selected: filters.statusFilter.includes(s.id),
        highlight: 'weak',
      }),
    ),
  ]
  const priorityRows: SideRow[] = [
    {
      value: 'priority:all',
      kind: 'priority',
      id: 'all',
      label: t('allPriorities'),
      count: counts?.total.toLocaleString() ?? '…',
      selected: filters.priorityFilter.length === 0,
    },
    ...ISSUE_PRIORITIES.map(
      (p): SideRow => ({
        value: `priority:${p}`,
        kind: 'priority',
        id: p,
        label: priorityLabel(p),
        iconColor: PRIORITY_TEXT[p],
        count: counts?.byPriority[p]?.toLocaleString() ?? '…',
        selected: filters.priorityFilter.includes(p),
        highlight: 'weak',
      }),
    ),
  ]
  const labelRows: SideRow[] = [
    {
      value: 'label:all',
      kind: 'label',
      id: 'all',
      label: t('allLabels'),
      selected: filters.labelFilter.length === 0,
      highlight: 'weak',
    },
    ...[...labelSet].sort().map(
      (l): SideRow => ({
        value: `label:${l}`,
        kind: 'label',
        id: l,
        label: l,
        count: (labelCounts.get(l) ?? 0).toLocaleString(),
        selected: filters.labelFilter.includes(l),
        highlight: 'weak',
      }),
    ),
  ]
  // 迭代组：单选（周期有序，多选无交集意义）。行 = 全部迭代 / 当前迭代（派生）/
  // 本项目周期（startAt 倒序，最多 CYCLE_SIDEBAR_LIMIT 个）。项目无周期时只留「全部迭代」，
  // 「当前迭代」指向必然为空的集合，不列入
  const currentCycleIdsNow = currentCycleIds(cycles ?? [], Date.now())
  const currentCycleTotal = [...currentCycleIdsNow]
    .reduce((n, id) => n + (cycleCounts.get(id) ?? 0), 0)
    .toLocaleString()
  const cycleRows: SideRow[] = [
    {
      value: 'cycle:all',
      kind: 'cycle',
      id: 'all',
      label: t('allCycles'),
      selected: filters.cycleFilter === null,
    },
    ...((cycles ?? []).length > 0
      ? [
          {
            value: `cycle:${CURRENT_CYCLE}`,
            kind: 'cycle' as const,
            id: CURRENT_CYCLE,
            label: t('currentCycle'),
            count: currentCycleTotal,
            selected: filters.cycleFilter === CURRENT_CYCLE,
            highlight: 'strong' as const,
          },
        ]
      : []),
    ...(cycles ?? []).slice(0, CYCLE_SIDEBAR_LIMIT).map(
      (c): SideRow => ({
        value: `cycle:${c.id}`,
        kind: 'cycle',
        id: c.id,
        label: c.name,
        count: (cycleCounts.get(c.id) ?? 0).toLocaleString(),
        selected: filters.cycleFilter === c.id,
        highlight: 'strong',
      }),
    ),
  ]

  // 里程碑组（M24）：单选语义同迭代——点行即选中，再点取消；「无里程碑」哨兵行兜底未归属
  const milestoneRows: SideRow[] = [
    {
      value: 'milestone:all',
      kind: 'milestone',
      id: 'all',
      label: t('allMilestones'),
      selected: filters.milestoneFilter === null,
    },
    ...(milestones ?? []).map(
      (m): SideRow => ({
        value: `milestone:${m.id}`,
        kind: 'milestone',
        id: m.id,
        label: m.name,
        count: m.dueAt ? new Date(m.dueAt).toLocaleDateString() : undefined,
        selected: filters.milestoneFilter === m.id,
        highlight: 'weak',
      }),
    ),
  ]

  // 「未分组」计数 = 项目总量 - 已归模块之和（两者都排除软删行，同口径相减）
  const noModuleCount = useMemo(() => {
    if (counts?.total == null) return undefined
    let assigned = 0
    for (const n of moduleCounts.values()) assigned += n
    return Math.max(counts.total - assigned, 0).toLocaleString()
  }, [counts?.total, moduleCounts])

  // 模块组（v18）：单选语义同里程碑；「未分组」哨兵行兜底无 moduleId 的 Issue（有计数）
  const moduleRows: SideRow[] = [
    {
      value: 'module:all',
      kind: 'module',
      id: 'all',
      label: t('allModules'),
      selected: filters.moduleFilter === null,
    },
    ...(modules ?? []).map(
      (m): SideRow => ({
        value: `module:${m.id}`,
        kind: 'module',
        id: m.id,
        label: m.name,
        count: (moduleCounts.get(m.id) ?? 0).toLocaleString(),
        selected: filters.moduleFilter === m.id,
        highlight: 'weak',
      }),
    ),
    {
      value: `module:${NO_MODULE}`,
      kind: 'module',
      id: NO_MODULE,
      label: t('moduleNone'),
      count: noModuleCount,
      selected: filters.moduleFilter === NO_MODULE,
      highlight: 'weak',
    },
  ]

  const sideSections: SideSection[] = [
    {
      key: 'projects',
      title: t('projects'),
      rows: [
        // Projects 组保持单选（项目 = 作用域）：首行「全部项目」是 workspace 级作用域
        {
          value: `project:${ALL_PROJECTS}`,
          kind: 'project',
          id: ALL_PROJECTS,
          label: t('allProjects'),
          selected: filters.projectId === ALL_PROJECTS,
          highlight: 'strong',
        },
        ...(projects ?? []).map(
          (p): SideRow => ({
            value: `project:${p.id}`,
            kind: 'project',
            id: p.id,
            label: p.name,
            selected: filters.projectId === p.id,
            highlight: 'strong',
          }),
        ),
      ],
    },
    {
      key: 'views',
      title: t('views'),
      rows: [
        {
          value: 'view:all',
          kind: 'view',
          id: 'all',
          label: t('allIssues'),
          selected: !filters.myOnly,
          highlight: 'strong',
        },
        {
          value: 'view:my',
          kind: 'view',
          id: 'my',
          label: t('myView').replace('{name}', memberMap.get(currentUser)?.name ?? ''),
          selected: filters.myOnly,
          highlight: 'strong',
        },
      ],
    },
  ]
  // 保存的视图：有才显示（空组连标题一起不出）。只显示共享视图 + 当前用户的个人视图
  if (visibleSavedViews.length > 0) {
    sideSections.push({
      key: 'saved',
      title: t('savedViews'),
      rows: visibleSavedViews.map(
        (v): SideRow => ({
          value: `savedview:${v.id}`,
          kind: 'savedview',
          id: v.id,
          label: v.name,
          savedFilters: v.filters,
          deletable: canDeleteView && (!v.ownerId || v.ownerId === currentUser),
          selected: activeSavedViewId === v.id,
          highlight: 'strong',
        }),
      ),
    })
  }
  // 筛选段：只在侧栏承载筛选时出现（位置 = 顶部时由内容区顶部筛选栏接管；两处同源）。
  // 「筛选」是分区标题（不折叠），状态/优先级/迭代三组各自独立折叠——避免两层折叠
  // 造成双重缩进与两个 chevron。末尾「清除筛选」仅在生效时出现。
  if (sidebarFilters) {
    sideSections.push({
      key: 'filters',
      title: t('filtersGroup'),
      divider: true,
      rows: [
        {
          value: 'filter:review',
          kind: 'review',
          label: t('reviewQueue'),
          selected: filters.reviewOnly,
          highlight: filters.reviewOnly ? 'weak' : undefined,
        },
        {
          value: 'group:status',
          kind: 'group',
          label: t('status'),
          collapseKey: 'status',
          children: statusRows,
        },
        {
          value: 'group:priority',
          kind: 'group',
          label: t('priority'),
          collapseKey: 'priority',
          children: priorityRows,
        },
        {
          value: 'group:cycles',
          kind: 'group',
          label: t('cycles'),
          collapseKey: 'cycles',
          children: cycleRows,
        },
        {
          value: 'group:milestones',
          kind: 'group',
          label: t('milestone'),
          collapseKey: 'milestones',
          children: milestoneRows,
        },
        {
          value: 'group:modules',
          kind: 'group',
          label: t('modules'),
          collapseKey: 'modules',
          children: moduleRows,
        },
        {
          value: 'group:members',
          kind: 'group',
          label: t('members'),
          count: String(scopedMembers.length),
          collapseKey: 'members',
          children: assigneeRows,
        },
        {
          value: 'group:labels',
          kind: 'group',
          label: t('labels'),
          count: String(labelRows.length - 1),
          collapseKey: 'labels',
          children: labelRows,
        },
      ],
    })
  }

  const handleSideRowClick = useCallback(
    (row: SideRow) => {
      switch (row.kind) {
        case 'project':
          // 点项目行 = 离开「全部项目」；点「全部项目」= 跨项目作用域（记住上次真实项目供新建 Issue）。
          // 换项目时迭代/里程碑筛选复位：周期与里程碑 id 只在本项目内有意义
          if (row.id && row.id !== ALL_PROJECTS) setLastProjectId(row.id)
          setFilters((prev) => ({
            ...prev,
            projectId: row.id ?? '',
            statusFilter: [],
            cycleFilter: null,
            milestoneFilter: null,
          }))
          break
        case 'view':
          setF('myOnly', row.id === 'my')
          break
        case 'review':
          // 待验收队列：toggle 开关（再点取消）
          setFilters((prev) => ({ ...prev, reviewOnly: !prev.reviewOnly }))
          break
        case 'status':
          // 组内 OR：点击行即 toggle；「全部」行清空该组
          setFilters((prev) => ({
            ...prev,
            statusFilter:
              row.id === 'all' ? [] : toggleIn(prev.statusFilter, row.id as IssueStatus),
          }))
          break
        case 'priority':
          setFilters((prev) => ({
            ...prev,
            priorityFilter:
              row.id === 'all' ? [] : toggleIn(prev.priorityFilter, row.id as IssuePriority),
          }))
          break
        case 'assignee':
          // 成员多选：组内 OR；「全部成员」清空该维度
          setFilters((prev) => ({
            ...prev,
            assigneeFilter: row.id === 'all' ? [] : toggleIn(prev.assigneeFilter, row.id as string),
          }))
          break
        case 'label':
          setFilters((prev) => ({
            ...prev,
            labelFilter: row.id === 'all' ? [] : toggleIn(prev.labelFilter, row.id as string),
          }))
          break
        case 'member-more':
          memberPickerRef.current?.setAttribute('visible', '')
          break
        case 'cycle': {
          // 单选切换：再点同一行取消（回到全部迭代）；「全部迭代」行直接清空
          const next = row.id === 'all' ? null : (row.id ?? null)
          setFilters((prev) => ({
            ...prev,
            cycleFilter: prev.cycleFilter === next ? null : next,
          }))
          break
        }
        case 'milestone': {
          // 单选切换（同迭代）：再点取消；「全部里程碑」行清空
          const next = row.id === 'all' ? null : (row.id ?? null)
          setFilters((prev) => ({
            ...prev,
            milestoneFilter: prev.milestoneFilter === next ? null : next,
          }))
          break
        }
        case 'module': {
          // 单选切换（同里程碑）：再点取消；「全部模块」行清空；
          // NO_MODULE 哨兵行 = 未分组（Issue.moduleId 为空桶）
          const next = row.id === 'all' ? null : (row.id ?? null)
          setFilters((prev) => ({
            ...prev,
            moduleFilter: prev.moduleFilter === next ? null : next,
          }))
          break
        }
        case 'savedview':
          if (row.savedFilters) applySavedView(row.savedFilters)
          break
        case 'clear':
          // 侧栏筛选区的「清除筛选」行：清掉全部筛选维度（项目作用域保留）
          clearFilters()
          break
        case 'group':
          // 分组头由 oas-sidebar 自己处理展开/收起，点行不改变筛选
          break
      }
    },
    [setF, applySavedView, clearFilters],
  )

  const handleDeleteSavedView = useCallback(
    (id: string) => {
      if (!can('view:delete')) return
      void savedViewsRepo.delete(id)
    },
    [savedViewsRepo, can],
  )

  const exportCsv = useCallback(() => {
    if (!issues?.length) return
    const esc = (s: string) => `"${s.replace(/"/g, '""')}"`
    const lines = [
      [t('key'), t('title'), t('status'), t('priority'), t('assignee'), t('createdAt')].join(','),
      ...issues.map((i) =>
        [
          i.key,
          esc(i.title),
          esc(stateNameById.get(i.status) ?? statusLabel(i.status)),
          esc(priorityLabel(i.priority)),
          esc(memberMap.get(i.assigneeId ?? '')?.name ?? ''),
          new Date(i.createdAt).toISOString().slice(0, 10),
        ].join(','),
      ),
    ]
    const blob = new Blob([`\uFEFF${lines.join('\n')}`], { type: 'text/csv;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `oas-pm-issues-${Date.now()}.csv`
    a.click()
    URL.revokeObjectURL(url)
  }, [issues, memberMap, stateNameById])

  const [createStatus, setCreateStatus] = useState<IssueStatus>('todo')
  const [createPriority, setCreatePriority] = useState<IssuePriority>('medium')
  const [createAssignee, setCreateAssignee] = useState('__none__')
  const createIssue = useCallback(async () => {
    const modal = createRef.current
    if (!modal) return
    const input = modal.querySelector('oas-input') as HTMLElement & { value?: string }
    const title = (input?.value ?? '').trim()
    const descEl = modal.querySelector('oas-textarea') as HTMLElement & { value?: string }
    const description = descEl?.value ?? ''
    const errEl = modal.querySelector<HTMLElement>('[data-testid="create-error"]')
    if (!title) {
      if (errEl) errEl.hidden = false
      return
    }
    if (errEl) errEl.hidden = true
    const status = createStatus
    const priority = createPriority
    const assigneeId = createAssignee === '__none__' ? '' : createAssignee
    const projectId = createProjectId
    const created = await issuesRepo.create({
      projectId,
      title,
      description,
      status,
      priority,
      assigneeId: assigneeId || null,
      reporterId: currentUser,
      // 评论嵌套不在此设置：创建走全局/个人默认，偏好留在抽屉与设置页
    })
    await activitiesRepo.log({ issueId: created.id, actorId: currentUser, type: 'create' })
    // 记下真实项目：全部项目作用域下下次新建默认落到同一个项目
    setLastProjectId(projectId)
    if (input) input.value = ''
    if (descEl) descEl.value = ''
    createRef.current?.removeAttribute('visible')
  }, [
    createProjectId,
    currentUser,
    createStatus,
    createPriority,
    createAssignee,
    issuesRepo,
    activitiesRepo,
  ])

  // 快捷键：C 新建（输入框聚焦时跳过）/ 聚焦搜索 / Esc 关抽屉 / ? 帮助
  const searchRef = useRef<HTMLElement & { value?: string }>(null)
  const [helpOpen, setHelpOpen] = useState(false)
  useEffect(() => {
    const el = searchRef.current
    if (!el) return
    if (filters.search === (el.value ?? '')) return
    el.value = filters.search
  }, [filters.search])
  useEffect(() => {
    const el = searchRef.current
    if (!el) return
    const h = (e: Event) => {
      const v = (e as CustomEvent<{ value: string }>).detail?.value ?? ''
      setF('search', v)
    }
    el.addEventListener('oas-input', h)
    return () => el.removeEventListener('oas-input', h)
  }, [setF])
  useEffect(() => {
    // Esc 无论焦点在哪都关抽屉（含评论输入框内）
    const openCreate = (e: KeyboardEvent) => {
      e.preventDefault()
      openCreateRef.current()
    }
    const whenCreate = () => canCreateRef.current
    const whenNoOverlay = () => !isOverlayOpen()
    const unsubs = [
      registerKey('Escape', () => setSelectedId(null)),
      registerKey(
        'k',
        (e) => {
          e.preventDefault()
          setPaletteOpen((v) => !v)
        },
        undefined,
        { mod: true },
      ),
      registerKey('c', openCreate, whenCreate),
      registerKey('C', openCreate, whenCreate),
      registerKey('/', (e) => {
        e.preventDefault()
        searchRef.current?.focus()
      }),
      registerKey('?', () => setHelpOpen(true), whenNoOverlay),
    ]
    return () => {
      for (const u of unsubs) u()
    }
  }, [])

  return (
    <div className="app-frame">
      {/* 顶栏三段式：左（品牌 + 数据源）/ 中（弹性搜索）/ 右（主操作 + 低频设置菜单 + 身份）。
          主题/语言/筛选位置/关于都收进设置菜单，常驻控件只留主路径 */}
      {/* 顶栏三段式（oas-app-bar）：leading 品牌 + 数据源 / title 弹性搜索 /
          actions 主操作 / trailing 设置与用户菜单（低频设置收进菜单） */}
      <oas-app-bar className="topbar" data-testid="pm-toolbar" elevated="">
        <div slot="leading" className="tb-left">
          {/* 品牌即整站首页入口：pm 以子路径挂在站点门户下，href 用站点根绝对路径 */}
          <a className="tb-brand" href="/" title={t('brandHomeTitle')}>
            <span className="tb-logo">OAS</span> PM
          </a>
          <DataSourceBadge />
        </div>
        <div slot="title" className="tb-mid">
          <div className="tb-search">
            <oas-input
              ref={searchRef}
              className="toolbar-search"
              data-testid="toolbar-search"
              placeholder={t('search')}
            />
          </div>
          {/* 视图切换是全局页面切换，放顶栏空档（侧栏只留导航/筛选）；testid 不变 */}
          <div className="tb-views">
            <OTabs
              testid="view-seg"
              ariaLabel={t('viewNav')}
              value={view}
              options={[
                { label: t('dashboard'), value: 'dashboard' },
                { label: t('list'), value: 'issues' },
                { label: t('board'), value: 'board' },
                { label: t('timeline'), value: 'timeline' },
                { label: t('resource'), value: 'resource' },
                { label: t('schedule'), value: 'schedule' },
              ]}
              onChange={(v) => setView(v as View)}
            />
          </div>
        </div>
        <div slot="actions" className="tb-actions">
          {canCreateIssue && (
            <oas-button type="primary" data-testid="toolbar-new" onClick={openCreate}>
              {t('newIssue')}
            </oas-button>
          )}
          {/* 导出：图标按钮 + title 提示（原 CSV 导出能力与 testid 不变） */}
          <oas-button
            type="text"
            size="small"
            className="tb-icon-btn"
            data-testid="toolbar-export"
            title={t('exportCsv')}
            aria-label={t('exportCsv')}
            onClick={exportCsv}
          >
            <oas-icon name="download" size={15} />
          </oas-button>
          <oas-button
            type="text"
            size="small"
            className="tb-icon-btn"
            data-testid="command-open"
            title={t('shortcutPalette')}
            aria-label={t('shortcutPalette')}
            onClick={() => setPaletteOpen(true)}
          >
            <oas-icon name="search" size={15} />
          </oas-button>
          <NotificationBell
            currentUser={currentUser}
            onOpen={() => notifyRef.current?.setAttribute('visible', '')}
          />
          {canManage && (
            <oas-button
              type="text"
              size="small"
              data-testid="admin-entry"
              onClick={() => setView('admin')}
            >
              {t('adminEntry')}
            </oas-button>
          )}
        </div>
        <div slot="trailing" className="tb-trailing">
          {/* 设置菜单（oas-dropdown）：主题 / 语言 / 筛选位置 / 关于 */}
          <SettingsMenu
            themeLabel={themeLabel}
            onCycleTheme={cycleTheme}
            lang={lang}
            onToggleLang={toggleLang}
            placement={placement}
            onPlacement={changePlacement}
            onAbout={() => aboutRef.current?.setAttribute('visible', '')}
          />
          {/* 用户菜单（oas-dropdown）：Dexie 模式切换身份，API 模式只给登出 */}
          <UserMenu
            member={memberMap.get(currentUser)}
            name={memberMap.get(currentUser)?.name ?? session?.name ?? ''}
            apiMode={apiMode}
            onProfile={() => setProfileOpen(true)}
            onSwitchUser={() => userPickRef.current?.setAttribute('visible', '')}
            onSignOut={onSignOut}
          />
        </div>
      </oas-app-bar>
      {apiNotice && (
        <oas-alert type="error" className="api-notice" data-testid="api-forbidden">
          {apiNotice}
        </oas-alert>
      )}
      {undo && (
        <oas-alert type="warning" size="small" className="undo-bar" data-testid="undo-bar">
          {undo.key
            ? t('undoDeleted').replace('{name}', undo.key)
            : t('undoDeletedMany').replace('{n}', String(undo.ids.length))}
          <oas-button
            slot="action"
            size="small"
            data-testid="undo-action"
            onClick={() => void runUndo()}
          >
            {t('undoAction')}
          </oas-button>
        </oas-alert>
      )}
      <div className="main">
        {view === 'admin' ? (
          <AdminView
            tab={adminTab}
            onTab={setAdminTab}
            onBack={() => setView('issues')}
            memberMap={memberMap}
            onOpenProject={openProject}
            currentUser={currentUser}
            onMemberDeleted={handleMemberDeleted}
            themePref={themePref}
            onSetTheme={applyThemeAndStore}
            lang={lang}
            onSetLang={setLangAndApply}
            commentModeDefault={commentModeDefault ?? 'thread'}
            onSetCommentModeDefault={setCommentModeDefault}
            canProject={canManageProjects}
            canMember={canManageMembers}
            canWorkspace={canManageWorkspace}
          />
        ) : (
          <>
            <aside className="side-panel" data-testid="side-panel">
              <SideList
                sections={sideSections}
                onRowClick={handleSideRowClick}
                onDeleteSavedView={handleDeleteSavedView}
                trailing={
                  // 「清除全部筛选」放在所有筛选组（含成员组）之后，作用于全部维度
                  sidebarFilters && filtersActive ? (
                    <button
                      type="button"
                      className="side-clear"
                      data-testid="side-filter-clear"
                      onClick={clearFilters}
                    >
                      <span className="side-clear-icon">
                        <oas-icon name="close" size={16} />
                      </span>
                      <span className="side-clear-text">{t('clearFilters')}</span>
                    </button>
                  ) : null
                }
              />
            </aside>
            <main
              className={`content${topbarFilters && view !== 'dashboard' ? ' has-filter-bar' : ''}`}
            >
              {/* 顶部筛选栏：位置偏好含顶部时接管四个筛选维度（列表/看板/时间线/资源/日程；仪表盘无筛选） */}
              {topbarFilters && view !== 'dashboard' && (
                <FilterBar
                  filters={filters}
                  setFilters={setFilters}
                  statusOptions={statusFilterOptions}
                  priorityOptions={priorityFilterOptions}
                  assigneeOptions={assigneeFilterOptions}
                  labelOptions={labelFilterOptions}
                  cycleOptions={cycleFilterOptions}
                  milestoneOptions={milestoneFilterOptions}
                  moduleOptions={moduleFilterOptions}
                />
              )}
              {view === 'dashboard' && (
                <ErrorBoundary key={view}>
                  <DashboardView
                    projectId={filters.projectId}
                    memberMap={memberMap}
                    currentUser={currentUser}
                  />
                </ErrorBoundary>
              )}
              {view === 'issues' && (
                <ErrorBoundary key={view}>
                  <IssueListView
                    issues={issues}
                    subProgress={subProgress}
                    error={issueWindow.error}
                    onRetry={retryWindow}
                    total={counts?.total}
                    filters={filters}
                    setFilters={setFilters}
                    grouping={grouping}
                    setGrouping={setGrouping}
                    memberMap={memberMap}
                    modules={modules}
                    onSelect={setSelectedId}
                    onSaveView={() => saveViewRef.current?.setAttribute('visible', '')}
                    savedViews={savedViewOptions}
                    onApplySavedView={applySavedView}
                    currentUser={currentUser}
                    can={can}
                    navActive={view === 'issues' && selectedId === null}
                    onNearBottom={extendList}
                    onDeleted={(ids) => showUndo(ids)}
                  />
                </ErrorBoundary>
              )}
              {view === 'board' && (
                <ErrorBoundary key={view}>
                  <KanbanBoard
                    issues={boardIssues ?? []}
                    subProgress={subProgress}
                    memberMap={memberMap}
                    onOpenIssue={setSelectedId}
                    can={can}
                    states={workflowStates}
                  />
                </ErrorBoundary>
              )}
              {view === 'timeline' && (
                <ErrorBoundary key={view}>
                  <TimelineView
                    issues={timelineIssues ?? []}
                    can={can}
                    projectId={filters.projectId}
                  />
                </ErrorBoundary>
              )}
              {view === 'resource' && (
                <ErrorBoundary key={view}>
                  <ResourceView issues={issues ?? []} can={can} onOpenIssue={setSelectedId} />
                </ErrorBoundary>
              )}
              {view === 'schedule' && (
                <ErrorBoundary key={view}>
                  <ScheduleView issues={issues ?? []} can={can} onOpenIssue={setSelectedId} />
                </ErrorBoundary>
              )}
            </main>
          </>
        )}
      </div>

      {/* 新建 Issue */}
      <oas-modal portal="off" ref={createRef} no-footer data-testid="modal-create">
        <div className="create-body">
          <div className="create-field">
            <label htmlFor="create-title">{t('title')}</label>
            <oas-input data-testid="create-title" placeholder={t('createTitlePlaceholder')} />
            <p className="create-error" data-testid="create-error" hidden>
              {t('titleRequired')}
            </p>
          </div>
          <div className="create-field">
            <label htmlFor="create-desc">{t('description')}</label>
            {/* 纯文本多行描述（与抽屉编辑器一致；富文本归 oas-editor），可选，缺省 '' */}
            <oas-textarea
              data-testid="create-desc"
              placeholder={t('createDescPlaceholder')}
              style={{ minHeight: 72 }}
            />
          </div>
          <div className="create-row">
            <div className="create-field">
              <label htmlFor="create-project">{t('project')}</label>
              {/* 全部项目作用域下必须选一个真实项目：key 前缀与项目计数器都来自项目 */}
              <OSelect
                testid="create-project"
                value={createProjectId}
                options={projectOptions}
                onChange={setCreateProjectId}
              />
            </div>
            <div className="create-field">
              <label htmlFor="create-status">{t('status')}</label>
              <OSelect
                testid="create-status"
                value={createStatus}
                options={workflowStates.map((s) => ({ label: workflowStateLabel(s), value: s.id }))}
                onChange={(v) => setCreateStatus(v as IssueStatus)}
              />
            </div>
            <div className="create-field">
              <label htmlFor="create-priority">{t('priority')}</label>
              <OSelect
                testid="create-priority"
                value={createPriority}
                options={ISSUE_PRIORITIES.map((p) => ({ label: priorityLabel(p), value: p }))}
                onChange={(v) => setCreatePriority(v as IssuePriority)}
              />
            </div>
            <div className="create-field">
              <label htmlFor="create-assignee">{t('assignee')}</label>
              <OSelect
                testid="create-assignee"
                value={createAssignee}
                options={memberOptions}
                onChange={setCreateAssignee}
              />
              {/* 状态/优先级同样受控 */}
            </div>
          </div>
          <div className="quit-actions">
            <oas-button
              data-testid="create-cancel"
              onClick={() => {
                const modal = createRef.current
                if (!modal) return
                const input = modal.querySelector('oas-input') as HTMLElement & { value?: string }
                if (input) input.value = ''
                const descEl = modal.querySelector('oas-textarea') as HTMLElement & {
                  value?: string
                }
                if (descEl) descEl.value = ''
                const errEl = modal.querySelector<HTMLElement>('[data-testid="create-error"]')
                if (errEl) errEl.hidden = true
                modal.removeAttribute('visible')
              }}
            >
              {t('cancel')}
            </oas-button>
            <oas-button
              type="primary"
              data-testid="create-submit"
              onClick={() => void createIssue()}
            >
              {t('create')}
            </oas-button>
          </div>
        </div>
      </oas-modal>

      {/* Issue 详情抽屉 */}
      {selectedId && (
        <IssueDetailDrawer
          issueId={selectedId}
          memberMap={memberMap}
          currentUser={currentUser}
          commentModeDefault={commentModeDefault ?? 'thread'}
          onClose={() => setSelectedId(null)}
          onModeChange={(m) => void membersRepo.update(currentUser, { commentMode: m })}
          can={can}
          onDeleted={(issue) => showUndo([issue.id], issue.key)}
        />
      )}

      {/* 保存视图 */}
      <oas-modal portal="off" ref={saveViewRef} no-footer data-testid="modal-save-view">
        <div className="create-body">
          <div className="create-field">
            <label htmlFor="save-view-name">{t('viewName')}</label>
            <oas-input
              ref={saveViewNameRef}
              data-testid="save-view-name"
              placeholder={t('saveViewPlaceholder')}
            />
          </div>
          <div className="quit-actions">
            <oas-button
              data-testid="save-view-cancel"
              onClick={() => saveViewRef.current?.removeAttribute('visible')}
            >
              {t('cancel')}
            </oas-button>
            <oas-button type="primary" data-testid="save-view-ok" onClick={() => void doSaveView()}>
              {t('save')}
            </oas-button>
          </div>
        </div>
      </oas-modal>

      {/* 查看全部成员：1000 人目录不铺进侧栏，走可搜索多选 */}
      <oas-modal portal="off" ref={memberPickerRef} no-footer data-testid="member-picker-modal">
        <div className="member-picker">
          <h2 className="profile-title">{t('viewAllMembers')}</h2>
          <p className="profile-hint">{t('memberPickerHint')}</p>
          <OMultiSelect
            testid="member-picker"
            label={t('members')}
            searchLabel={t('searchMembers')}
            placeholder={t('allMembers')}
            maxTagCount={4}
            value={filters.assigneeFilter}
            options={assigneeFilterOptions}
            onChange={(v) => setF('assigneeFilter', v)}
          />
          <div className="profile-actions">
            <span className="profile-actions-gap" />
            <oas-button
              type="primary"
              size="small"
              data-testid="member-picker-done"
              onClick={() => memberPickerRef.current?.removeAttribute('visible')}
            >
              {t('memberPickerDone')}
            </oas-button>
          </div>
        </div>
      </oas-modal>

      {/* 个人资料（账号级自助：资料 / 我的 Issues） */}
      <ProfileDrawer
        open={profileOpen}
        member={memberMap.get(currentUser)}
        roleName={roles?.find((r) => r.id === (memberMap.get(currentUser)?.role ?? ''))?.name}
        lang={lang}
        onLang={setLangAndApply}
        onClose={() => setProfileOpen(false)}
        onSave={saveProfile}
        onMyIssues={openMyIssues}
      />

      {/* 通知中心（右侧面板：列表点击标已读并打开 Issue 详情） */}
      <NotificationPanel
        drawerRef={notifyRef}
        currentUser={currentUser}
        memberMap={memberMap}
        onOpenIssue={setSelectedId}
      />

      {/* 身份切换（Dexie 演示模式专用；API 模式换人 = 换 token，走登出） */}
      {!apiMode && (
        <oas-modal
          portal="off"
          ref={userPickRef}
          title={t('paletteSwitchUser')}
          no-footer
          data-testid="modal-user"
        >
          <div className="user-picker">
            {(members ?? []).map((m) => (
              <button
                key={m.id}
                className={`user-pick-item${m.id === currentUser ? ' is-current' : ''}`}
                type="button"
                data-testid={`pick-user-${m.id}`}
                onClick={() => {
                  switchUser(m.id)
                  userPickRef.current?.removeAttribute('visible')
                }}
              >
                <Avatar member={m} size={26} />
                <span>{m.name}</span>
                <span className="user-pick-role">{roleName(m.role)}</span>
              </button>
            ))}
          </div>
        </oas-modal>
      )}

      {/* 命令面板 */}
      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        can={can}
        onView={(v) => setView(v)}
        onNewIssue={openCreate}
        onExportCsv={exportCsv}
        onSaveView={() => saveViewRef.current?.setAttribute('visible', '')}
        onToggleTheme={cycleTheme}
        onToggleLang={toggleLang}
        onShortcuts={() => setHelpOpen(true)}
        onSwitchUser={apiMode ? onSignOut : switchUser}
        onOpenIssue={setSelectedId}
        lang={lang}
      />

      {/* 快捷键帮助 */}
      <ShortcutsHelp open={helpOpen} onClose={() => setHelpOpen(false)} />

      {/* 关于 */}
      <oas-modal portal="off" ref={aboutRef} no-footer data-testid="modal-about">
        <div className="about-body">
          <span className="about-logo">OAS</span>
          <p className="about-name">OAS PM</p>
          <p className="about-ver">v0.2.0 · oas-ui 2.6.1</p>
          <p className="about-desc">{t('aboutDesc')}</p>
          <div className="quit-actions">
            <oas-button
              type="primary"
              data-testid="about-close"
              onClick={() => aboutRef.current?.removeAttribute('visible')}
            >
              {t('know')}
            </oas-button>
          </div>
        </div>
      </oas-modal>
    </div>
  )
}
