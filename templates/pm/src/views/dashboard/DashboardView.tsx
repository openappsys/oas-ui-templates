import { useMemo } from 'react'
import { useRepositories } from '@/data/context'
import { useObservable } from '@/data/use-observable'
import type { Cycle, IssueStatus, Member } from '@/types'
import { t } from '@/i18n'
import { STATUS_COLOR } from '@/lib/colors'
import { useWorkflowStates, workflowStateColor, workflowStateLabel } from '@/lib/statuses'
import { ALL_PROJECTS } from '@/lib/filters'
import { useProjectCounts } from '@/lib/hooks'
import { Chart } from '@/components/Chart'
import { toChartData } from '@/lib/chart-data'
import { currentCycleOf } from '@/lib/cycles'
import { buildBurndown, buildVelocity } from '@/lib/cycle-charts'
import { DashSkeleton } from '@/components/skeletons/DashSkeleton'

/** 燃尽图：周期内每个自然日一条「剩余未完成」序列 + 线性理想线（对全部工作项按索引直取，不受窗口截断） */
function BurndownChart({ projectId, cycle }: { projectId: string; cycle: Cycle }) {
  const { issues: issuesRepo } = useRepositories()
  const rows = useObservable(
    () => issuesRepo.liveCycleIssues(projectId, cycle.id),
    [issuesRepo, projectId, cycle.id],
  )
  const data = useMemo(() => {
    if (!rows) return undefined
    const burn = buildBurndown(cycle, rows)
    return {
      labels: burn.labels,
      series: [
        { name: t('burndownActual'), data: burn.actual },
        { name: t('burndownIdeal'), data: burn.ideal },
      ],
    }
  }, [rows, cycle])
  // 不传 options.colors：dist 的折线点（circle.dot）不吃 colors，只按序号取内置色板——
  // 自定义 colors 会让线与点异色（实测第二序列的点恒绿）。用内置色板保证线与点同色
  if (!data) {
    return <oas-skeleton rows="3" widths="90%,70%,80%" effect="pulse" />
  }
  return <Chart type="line" data={data} testid="chart-burndown" label={t('chartBurndownAria')} />
}

/* ── 仪表盘 ── */
export function DashboardView({
  projectId,
  memberMap,
  currentUser,
}: {
  projectId: string
  memberMap: Map<string, Member>
  currentUser: string
}) {
  const { issues: issuesRepo, members: membersRepo, cycles: cyclesRepo, admin } = useRepositories()
  const counts = useProjectCounts(projectId)
  const states = useWorkflowStates(projectId)
  const members = useObservable(() => membersRepo.liveAll(), [membersRepo])
  const cycles = useObservable(() => cyclesRepo.liveAll(projectId), [cyclesRepo, projectId])
  const cycleCounts = useObservable(
    () => issuesRepo.liveCycleCounts(projectId),
    [issuesRepo, projectId],
  )
  const workload = useObservable(
    () => issuesRepo.liveAssigneeWorkload(projectId),
    [issuesRepo, projectId],
  )
  // 「我的」卡：个人待办/逾期/本周完成（repo 直取，done 语义跟状态类别走）
  const myStats = useObservable(
    () => issuesRepo.liveMyStats(projectId, currentUser),
    [issuesRepo, projectId, currentUser],
  )
  // 健康信号：复用管理总览同口径（逾期/无负责人，全项目聚合行）
  const healthRows = useObservable(() => admin.liveProjectHealth(), [admin])
  const health = useMemo(
    () =>
      projectId === ALL_PROJECTS
        ? (healthRows ?? []).reduce(
            (acc, h) => ({
              overdue: acc.overdue + h.overdue,
              unassigned: acc.unassigned + h.unassigned,
            }),
            { overdue: 0, unassigned: 0 },
          )
        : (healthRows ?? []).find((h) => h.projectId === projectId),
    [healthRows, projectId],
  )
  const topAssignees = useMemo(() => {
    if (!members || !workload) return undefined
    const countByMemberId = new Map(workload.map((r) => [r.memberId, r.count]))
    return members
      .map((m) => ({ label: m.name, value: countByMemberId.get(m.id) ?? 0 }))
      .sort((a, b) => b.value - a.value)
      .slice(0, 6)
  }, [members, workload])

  const statusData = states.map((s) => ({
    label: workflowStateLabel(s),
    value: counts?.byStatus[s.id] ?? 0,
  }))
  // 环形图 4 色调色板循环会让「已完成/已取消」错色：按 series 顺序显式给每段状态色
  const statusChartOptions = useMemo(
    // label: true——donut 外置「值 (xx%)」标签；value 是真实计数，原生文案恰当无需 formatter
    () => ({ colors: states.map((s) => workflowStateColor(s)), label: true }),
    [states],
  )
  // 核心三卡（待办/进行/已完成）按类别聚合：自定义同类状态并入内置统计口径
  const statValue = (id: IssueStatus) => {
    const st = states.find((s) => s.id === id)
    if (!st) return counts?.byStatus[id] ?? 0
    return states
      .filter((x) => x.category === st.category)
      .reduce((sum, x) => sum + (counts?.byStatus[x.id] ?? 0), 0)
  }
  // 近 30 天创建趋势（createdAt 索引键按天计数，不物化完整行；零日由视图按坐标轴补齐）
  const trendFrom = useMemo(() => Date.now() - 30 * 86400000, [])
  const trendCounts = useObservable(
    () => issuesRepo.liveCreatedDailyCounts(trendFrom),
    [issuesRepo, trendFrom],
  )
  const trend = useMemo(() => {
    if (!trendCounts) return undefined
    const day = 86400000
    const byDay = new Map(trendCounts.map((r) => [r.day, r.count]))
    const out: Array<{ label: string; value: number }> = []
    for (let i = 30; i >= 0; i--) {
      const label = new Date(Date.now() - i * day).toISOString().slice(5, 10)
      out.push({ label, value: byDay.get(label) ?? 0 })
    }
    return out
  }, [trendCounts])
  // 趋势侧栏统计：总创建/日均/峰值（填限宽留白，信息增值）
  const trendStats = useMemo(() => {
    if (!trend || trend.length === 0) return undefined
    const total = trend.reduce((s, p) => s + p.value, 0)
    const avg = Math.round(total / trend.length)
    const peakPoint = trend.reduce((m, p) => (p.value > m.value ? p : m), trend[0])
    return { total, avg, peak: peakPoint.value, peakLabel: peakPoint.label }
  }, [trend])

  // 迭代两张卡：当前迭代燃尽 + 近 6 期完成量（口径见 lib/cycle-charts）。
  // 不 memo：数据量是周期级（≤ 十几个），且 now 每次渲染都要取真时钟，缓存反而拦了时钟推进
  const now = Date.now()
  const currentCycle = currentCycleOf(cycles ?? [], now)
  const velocity = buildVelocity(cycles ?? [], cycleCounts ?? [], now)

  if (counts === undefined) {
    return (
      <div className="dash-page" data-testid="dashboard">
        <h1 className="page-h1">{t('dashboard')}</h1>
        <DashSkeleton />
        <p className="dash-note" data-testid="dashboard-member-note">
          {t('dashNote').replace('{name}', memberMap.get(currentUser)?.name ?? '')}
        </p>
      </div>
    )
  }

  return (
    <div className="dash-page" data-testid="dashboard">
      <h1 className="page-h1">{t('dashboard')}</h1>
      <div className="dash-cards">
        <oas-statistic className="dash-card" data-testid="stat-total" title={t('dashStatAll')}>
          <span slot="value">{counts?.total.toLocaleString() ?? '…'}</span>
        </oas-statistic>
        {/* 标题用「类」口径（类别聚合：待办类=待规划+待办…），与图例单状态计数区分——
            同屏两个「待办」不同数的困惑修复 */}
        {(
          [
            ['todo', t('catTodo')],
            ['in_progress', t('catStarted')],
            ['done', t('catDone')],
          ] as Array<[IssueStatus, string]>
        ).map(([s, label]) => (
          <oas-statistic key={s} className="dash-card" data-testid={`stat-${s}`} title={label}>
            <span slot="value" style={{ color: STATUS_COLOR[s] }}>
              {statValue(s).toLocaleString()}
            </span>
          </oas-statistic>
        ))}
      </div>
      {/* 「我的」+ 健康信号：个人视角（待办/逾期/本周完成）+ 团队信号（逾期红/无负责人橙） */}
      <div className="dash-cards dash-cards-my">
        <oas-statistic className="dash-card" data-testid="stat-my-todo" title={t('myTodo')}>
          <span slot="value">{myStats?.todo.toLocaleString() ?? '…'}</span>
        </oas-statistic>
        <oas-statistic className="dash-card" data-testid="stat-my-overdue" title={t('myOverdue')}>
          <span
            slot="value"
            style={{
              color: (myStats?.overdue ?? 0) > 0 ? 'var(--oas-color-danger, #dc2626)' : undefined,
            }}
          >
            {myStats?.overdue.toLocaleString() ?? '…'}
          </span>
        </oas-statistic>
        <oas-statistic className="dash-card" data-testid="stat-done-week" title={t('doneThisWeek')}>
          <span slot="value" style={{ color: STATUS_COLOR.done }}>
            {myStats?.doneThisWeek.toLocaleString() ?? '…'}
          </span>
        </oas-statistic>
        <oas-statistic className="dash-card" data-testid="stat-overdue" title={t('overdueCount')}>
          <span
            slot="value"
            style={{
              color: (health?.overdue ?? 0) > 0 ? 'var(--oas-color-danger, #dc2626)' : undefined,
            }}
          >
            {health?.overdue.toLocaleString() ?? '…'}
          </span>
        </oas-statistic>
        <oas-statistic
          className="dash-card"
          data-testid="stat-unassigned"
          title={t('unassignedCount')}
        >
          <span
            slot="value"
            style={{
              color:
                (health?.unassigned ?? 0) > 0 ? 'var(--admin-health-warn, #b45309)' : undefined,
            }}
          >
            {health?.unassigned.toLocaleString() ?? '…'}
          </span>
        </oas-statistic>
      </div>
      <div className="dash-charts">
        <div className="dash-chart-box">
          <p className="dash-chart-title">{t('chartStatus')}</p>
          <Chart
            type="donut"
            data={toChartData(t('chartStatus'), statusData)}
            options={statusChartOptions}
            testid="chart-status"
            label={t('chartStatusAria')}
          />
          {/* 图例（宿主自绘）：2.6.7 的 renderLegend 仅对 series>1 渲染，donut 单 series
              不出图例（组件对 donut 图例的缺口）——若上游按数据点支持后再换官方通道 */}
          <div className="dash-chart-legend" data-testid="chart-status-legend">
            {states.map((s) => {
              const n = counts?.byStatus[s.id] ?? 0
              const pct = counts && counts.total > 0 ? Math.round((n / counts.total) * 100) : 0
              return (
                <span key={s.id} className="dash-legend-item">
                  <span className="dash-legend-dot" style={{ background: workflowStateColor(s) }} />
                  {workflowStateLabel(s)}
                  <b>{n.toLocaleString()}</b>
                  <span className="dash-legend-pct">{pct}%</span>
                </span>
              )
            })}
          </div>
        </div>
        <div className="dash-chart-box">
          <p className="dash-chart-title">{t('chartAssignee')}</p>
          <Chart
            type="bar"
            data={toChartData(t('chartAssignee'), topAssignees ?? [])}
            options={{ tooltip: true, label: true }}
            testid="chart-assignee"
            label={t('chartAssigneeAria')}
          />
        </div>
      </div>
      <div className="dash-chart-box dash-chart-wide" data-testid="trend-box">
        <p className="dash-chart-title">{t('chartTrend')}</p>
        <div className="dash-trend-layout">
          <Chart
            type="area"
            data={toChartData(t('chartTrend'), trend ?? [])}
            testid="chart-trend"
            label={t('chartTrendAria')}
          />
          {/* 右侧环比统计：填趋势图限宽留白（oas-chart 等比缩放限宽 720 防刻度放大），
              总创建/日均/峰值由 trend 数据派生 */}
          {trendStats && (
            <div className="dash-trend-stats" data-testid="trend-stats">
              <div className="dash-trend-stat">
                <span>{t('trendTotal')}</span>
                <b>{trendStats.total.toLocaleString()}</b>
              </div>
              <div className="dash-trend-stat">
                <span>{t('trendDailyAvg')}</span>
                <b>{trendStats.avg}</b>
              </div>
              <div className="dash-trend-stat">
                <span>{t('trendPeak')}</span>
                <b>
                  {trendStats.peak}（{trendStats.peakLabel}）
                </b>
              </div>
            </div>
          )}
        </div>
      </div>
      <div className="dash-charts">
        <div className="dash-chart-box" data-testid="burndown-box">
          <p className="dash-chart-title">
            {currentCycle ? `${t('chartBurndown')} · ${currentCycle.name}` : t('chartBurndown')}
          </p>
          {currentCycle ? (
            <BurndownChart projectId={projectId} cycle={currentCycle} />
          ) : (
            <oas-empty data-testid="burndown-empty" description={t('chartBurndownEmpty')} />
          )}
        </div>
        <div className="dash-chart-box" data-testid="velocity-box">
          <p className="dash-chart-title">{t('chartVelocity')}</p>
          {velocity.length > 0 ? (
            <Chart
              type="bar"
              data={toChartData(t('chartVelocity'), velocity)}
              options={{ label: true }}
              testid="chart-velocity"
              label={t('chartVelocityAria')}
            />
          ) : (
            <oas-empty data-testid="velocity-empty" description={t('chartVelocityEmpty')} />
          )}
        </div>
      </div>
      <p className="dash-note" data-testid="dashboard-member-note">
        {t('dashNote').replace('{name}', memberMap.get(currentUser)?.name ?? '')}
      </p>
    </div>
  )
}
