import type {
  Activity,
  Comment,
  Cycle,
  Issue,
  IssuePriority,
  IssueStatus,
  Member,
  Milestone,
  Module,
  Workflow,
  Notification,
  Project,
  WorkflowState,
  Worklog,
  SavedView,
  Role,
  AuditEntry,
  ProjectRoleAssignment,
  ProjectMember,
} from '@/types'
import type { Observable } from './observable'

/** 窗口查询条件：每个维度多值（组内 OR），维度之间 AND；空数组 = 该维度不限。
 *  assigneeFilter 中的 '__none__'（lib/filters 的 UNASSIGNED）匹配未分配。 */
export interface IssueWindowFilters {
  projectId: string
  statusFilter: IssueStatus[]
  assigneeFilter: string[]
  priorityFilter: IssuePriority[]
  labelFilter?: string[]
  search: string
  myOnly: boolean
  /** 仅看 agent 交付待验收 */
  reviewOnly?: boolean
  sortBy: 'updatedAt' | 'priority' | 'createdAt'
  /** 迭代单选：null = 不限，'__current__' = 当前迭代（按 now 派生），'__none__' = 未入迭代，
   *  其他值为 cycleId。与 assignee/priority 同口径：窗口截断后再内存过滤 */
  cycleFilter: string | null
  /** 里程碑单选；缺省 = 不限（旧调用方无需感知该维度） */
  milestoneFilter?: string | null
  /** 模块单选：具体 moduleId / '__none__'（未分组哨兵）；缺省 = 不限 */
  moduleFilter?: string | null
}

export interface ProjectCounts {
  total: number
  byStatus: Record<IssueStatus, number>
  /** 全量优先级计数：筛选选项的计数后缀走全量口径（不受列表窗口截断影响） */
  byPriority: Record<IssuePriority, number>
}

/** 单个周期的工作项计数；cycleId = null 是「未入迭代」桶（管理端结转与侧栏角标用） */
export interface CycleIssueCount {
  cycleId: string | null
  total: number
  done: number
  cancelled: number
}

/** 创建趋势的单日计数：day = UTC 'MM-DD'（与视图坐标轴同键），仅含有数据的日期，零日由视图补齐 */
export interface CreatedDayCount {
  day: string
  count: number
}

export interface CreateIssueInput {
  projectId: string
  title: string
  /** 可选描述（纯文本）；缺省 '' —— 新建弹窗的描述域，详情抽屉可继续编辑 */
  description?: string
  status: IssueStatus
  priority: IssuePriority
  assigneeId: string | null
  reporterId: string
  parentId?: string | null
  /** 该 Issue 的评论嵌套模式（空 = 跟随成员/全局默认） */
  commentNesting?: 'flat' | 'thread' | 'nested' | null
  order?: number
}

export interface CreateCommentInput {
  issueId: string
  authorId: string
  body: string
  /** 回复目标：根评论 id（回复"回复"时自动归并到同一线程根） */
  parentId?: string | null
}

export interface CreateCycleInput {
  projectId: string
  name: string
  startAt: number
  endAt: number
  goal?: string
}

export interface ActivityInput {
  issueId: string
  actorId: string
  type: string
  field?: string
  from?: string
  to?: string
}

export interface IssueRepository {
  get(id: string): Promise<Issue | undefined>
  live(id: string): Observable<Issue | undefined>
  create(input: CreateIssueInput): Promise<Issue>
  update(id: string, changes: Partial<Issue>): Promise<void>
  /** 软删除：写 deletedAt，行留在库里（回收站可恢复；物理删除走 purge） */
  delete(id: string): Promise<void>
  /** 恢复软删行（清 deletedAt） */
  restore(id: string): Promise<void>
  /** 永久删除（仅回收站内可用，不可恢复） */
  purge(id: string): Promise<void>
  /** 回收站：已删除行，删除时间倒序（同刻按 id 倒序） */
  liveTrash(): Observable<Issue[]>
  liveWindow(filters: IssueWindowFilters, currentUser: string, limit?: number): Observable<Issue[]>
  liveCounts(projectId: string): Observable<ProjectCounts>
  /** 按周期聚合的工作项计数（含 cycleId = null 桶）；sort：null 桶在前，其余 cycleId 升序 */
  liveCycleCounts(projectId: string): Observable<CycleIssueCount[]>
  /** 单个周期的全部工作项（id 升序）。走迭代索引直取，已结束周期也不受 updatedAt 窗口截断 */
  liveCycleIssues(projectId: string, cycleId: string): Observable<Issue[]>
  liveSubIssues(parentId: string): Observable<Issue[]>
  liveRelationCandidates(projectId: string, limit: number): Observable<Issue[]>
  liveCreatedDailyCounts(sinceMs: number): Observable<CreatedDayCount[]>
  /** 指派给指定成员（agent 调度用）的在库 Issue；空数组返回空流 */
  liveAssignedTo(memberIds: string[]): Observable<Issue[]>
  listAll(limit: number): Promise<Issue[]>
  liveAssigneeWorkload(projectId: string): Observable<Array<{ memberId: string; count: number }>>
  /** 个人统计（仪表盘「我的」卡）：待办类在办数 / 逾期数（未完成且 dueAt 已过）/ 本周完成数 */
  liveMyStats(
    projectId: string,
    memberId: string,
  ): Observable<{ todo: number; overdue: number; doneThisWeek: number }>
  liveSubProgress(
    projectId: string,
  ): Observable<Array<{ parentId: string; done: number; total: number }>>
  bulkGet(ids: string[]): Promise<Array<Issue | undefined>>
  updateMany(updates: Array<{ id: string; changes: Partial<Issue> }>): Promise<void>
  bulkApply(
    ids: string[],
    patch: {
      status?: IssueStatus
      priority?: IssuePriority
      assigneeId?: string | null
      moduleId?: string | null
    },
    actorId: string,
  ): Promise<void>
  bulkDelete(ids: string[]): Promise<void>
  /** 合并重复 Issue：source 的评论/活动/子任务/关系/工时/关注者/标签迁移到 target，
   *  target 记 duplicate 关系，source 软删入回收站。返回 target（迁移后的最新行） */
  mergeInto(sourceId: string, targetId: string, actorId: string): Promise<Issue | undefined>
}

export interface MilestoneRepository {
  all(projectId: string): Promise<Milestone[]>
  live(projectId: string): Observable<Milestone[]>
  get(id: string): Promise<Milestone | undefined>
  /** 里程碑进度聚合（面板进度条）：每里程碑 在库总数 / done 类别完成数 */
  liveMilestoneProgress(
    projectId: string,
  ): Observable<Array<{ milestoneId: string; total: number; done: number }>>
  create(input: {
    projectId: string
    name: string
    dueAt: number | null
    description?: string
  }): Promise<Milestone>
  update(id: string, changes: Partial<Milestone>): Promise<void>
  delete(id: string): Promise<void>
}

/** 模块（项目内 Issue 归类容器）：单选归属；删除须先解绑（cycle-repo 口径，同事务） */
export interface ModuleRepository {
  all(projectId: string): Promise<Module[]>
  live(projectId: string): Observable<Module[]>
  get(id: string): Promise<Module | undefined>
  /** 每模块在库 Issue 数（侧栏计数；软删行不计） */
  liveModuleCounts(projectId: string): Observable<Array<{ moduleId: string; total: number }>>
  /** 模块（项目内 Issue 归类容器）：单选归属；删除须先解绑（cycle-repo 口径，同事务） */
  create(input: {
    projectId: string
    name: string
    description?: string
    leadId?: string | null
    /** 排序值；缺省 = 追加到末尾 */
    order?: number
  }): Promise<Module>
  update(id: string, changes: Partial<Module>): Promise<void>
  /** 按给定 id 顺序重排（order = 下标；拖排与改数字共用一条通道） */
  reorder(orderedIds: string[]): Promise<void>
  delete(id: string): Promise<void>
}

export interface WorkflowRepository {
  /** 全部工作流（含默认与未绑定/闲置的） */
  live(): Observable<Workflow[]>
  all(): Promise<Workflow[]>
  /** 建工作流：input.projectId 绑定项目（null = 未绑定闲置）；绑定重复时实现方拒绝 */
  create(input: { name: string; projectId: string | null; order?: number }): Promise<Workflow>
  update(id: string, changes: { name?: string; projectId?: string | null }): Promise<void>
  /** 删除工作流：有绑定项目时拒绝；其状态可一并迁移到默认工作流 */
  remove(id: string): Promise<void>
}

export interface WorkflowStateRepository {
  /** projectId 语义（多工作流）：按项目解析其绑定工作流的状态；'全部'/未绑定项目 → 默认工作流 */
  live(projectId: string): Observable<WorkflowState[]>
  all(projectId: string): Promise<WorkflowState[]>
  /** 按工作流容器列状态（Admin 多工作流管理） */
  liveByWorkflow(workflowId: string): Observable<WorkflowState[]>
  ensureDefaults(projectId: string): Promise<void>
  create(input: {
    projectId: string
    name: string
    category: WorkflowState['category']
    color?: string
    /** 归属工作流（多工作流）；缺省 = 默认工作流 */
    workflowId?: string
    /** 排序值；缺省 = 追加到末尾（实现方取当前时间） */
    order?: number
  }): Promise<WorkflowState>
  update(id: string, changes: Partial<WorkflowState>): Promise<void>
  delete(id: string): Promise<void>
  reorder(orderedIds: string[]): Promise<void>
  /** 删除状态前的引用迁移：from 状态的全部 Issue 改挂到 to 状态 */
  migrateStatus(from: string, to: string): Promise<void>
}

export interface WorklogRepository {
  liveByIssue(issueId: string): Observable<Worklog[]>
  add(input: {
    issueId: string
    memberId: string
    minutes: number
    date: number
    note?: string
  }): Promise<void>
  remove(id: string): Promise<void>
  /** 成员工时合计（毫秒时间戳当天起） */
  liveMemberMinutes(projectId: string): Observable<Array<{ memberId: string; minutes: number }>>
}

export interface ProjectRepository {
  all(): Promise<Project[]>
  get(id: string): Promise<Project | undefined>
  liveAll(): Observable<Project[]>
  create(project: Project): Promise<void>
  update(id: string, changes: Partial<Project>): Promise<void>
  delete(id: string): Promise<void>
  allocateKey(projectId: string): Promise<number>
}

export interface MemberRepository {
  all(): Promise<Member[]>
  get(id: string): Promise<Member | undefined>
  liveAll(): Observable<Member[]>
  create(member: Member): Promise<void>
  update(id: string, changes: Partial<Member>): Promise<void>
  delete(id: string): Promise<void>
}

export interface CommentRepository {
  liveByIssue(issueId: string): Observable<Comment[]>
  add(input: CreateCommentInput): Promise<void>
  update(id: string, body: string): Promise<void>
  delete(id: string): Promise<void>
}

export interface ActivityRepository {
  log(entry: ActivityInput): Promise<void>
  liveByIssue(issueId: string): Observable<Activity[]>
  liveRecent(limit: number): Observable<Activity[]>
}

export interface SavedViewRepository {
  liveAll(): Observable<SavedView[]>
  create(name: string, filters: unknown, ownerId?: string | null): Promise<void>
  delete(id: string): Promise<void>
}

/** 站内通知：Dexie 按 memberId 直查；API 模式的身份来自 Bearer token（memberId 仅用于重订阅键） */
export interface NotificationRepository {
  liveFor(memberId: string, limit: number): Observable<Notification[]>
  unreadCount(memberId: string): Observable<number>
  markRead(id: string): Promise<void>
  markAllRead(memberId: string): Promise<void>
}

export interface CycleRepository {
  /** 本项目迭代，startAt 倒序（全部项目作用域 = 跨项目并集） */
  all(projectId: string): Promise<Cycle[]>
  liveAll(projectId: string): Observable<Cycle[]>
  create(input: CreateCycleInput): Promise<Cycle>
  update(id: string, changes: Partial<Cycle>): Promise<void>
  /** 删除迭代并解除其 Issue 的归属（不删 Issue） */
  delete(id: string): Promise<void>
}

export interface SettingsRepository {
  get<T>(key: string): Promise<T | undefined>
  set(key: string, value: unknown): Promise<void>
  live<T>(key: string): Observable<T | undefined>
}

export interface GlobalStats {
  projects: number
  members: number
  issues: number
  done: number
}

export interface MemberWorkload {
  memberId: string
  total: number
  todo: number
  inProgress: number
  done: number
}

export interface ProjectHealth {
  projectId: string
  name: string
  total: number
  overdue: number
  unassigned: number
  stale: number
}

export interface AdminRepository {
  liveGlobalStats(): Observable<GlobalStats>
  liveMemberWorkload(): Observable<MemberWorkload[]>
  liveProjectHealth(): Observable<ProjectHealth[]>
  exportAll(): Promise<string>
  importAll(json: string): Promise<void>
  resetDemo(): Promise<void>
  wipeAll(keepMemberId?: string): Promise<void>
}

export interface RoleRepository {
  all(): Promise<Role[]>
  liveAll(): Observable<Role[]>
  create(role: Role): Promise<void>
  update(id: string, changes: Partial<Role>): Promise<void>
  delete(id: string): Promise<void>
}

export interface AuditRepository {
  liveRecent(limit: number): Observable<AuditEntry[]>
  add(entry: AuditEntry): Promise<void>
}

export interface ProjectRoleRepository {
  liveAll(): Observable<ProjectRoleAssignment[]>
  /** roleId = null 表示清除项目覆盖（继承工作区角色） */
  set(projectId: string, memberId: string, roleId: string | null): Promise<void>
}

export interface ProjectMemberRepository {
  liveAll(): Observable<ProjectMember[]>
  /** 整组替换某项目的成员 */
  setMembers(projectId: string, memberIds: string[]): Promise<void>
}

export interface Repositories {
  /** 多工作流容器（v17）：一个项目至多绑一个工作流；null = 默认工作流 */
  milestones: MilestoneRepository
  modules: ModuleRepository
  workflows: WorkflowRepository
  workflowStates: WorkflowStateRepository
  worklogs: WorklogRepository
  issues: IssueRepository
  projects: ProjectRepository
  members: MemberRepository
  comments: CommentRepository
  activities: ActivityRepository
  savedViews: SavedViewRepository
  cycles: CycleRepository
  settings: SettingsRepository
  notifications: NotificationRepository
  roles: RoleRepository
  audit: AuditRepository
  projectRoles: ProjectRoleRepository
  projectMembers: ProjectMemberRepository
  admin: AdminRepository
}
