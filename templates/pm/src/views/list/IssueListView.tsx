import { useState, useCallback, useMemo, useEffect, useRef } from 'react'
import type { Issue, Member, Module, SavedView } from '@/types'
import { OSelect, OCheckbox } from '@/components/oas-wrappers'
import { t, getLang, priorityLabel, statusLabel } from '@/i18n'
import { BulkBar } from '@/components/BulkBar'
import { Avatar } from '@/components/Avatar'
import { ListSkeleton } from '@/components/skeletons/ListSkeleton'
import type { Action, Ctx } from '@/permission/policy'
import {
  GROUP_PREVIEW,
  hasActiveFilters,
  type Filters,
  type SortBy,
  type Grouping,
} from '@/lib/filters'
import { useWorkflowStates } from '@/lib/statuses'
import { isOverlayOpen, registerKey } from '@/lib/keyboard'
import { selectionState, toggleAll } from '@/lib/selection'
import { VirtualIssueList } from './VirtualIssueList'

/* ── Issue 列表（筛选/排序/分组工具条） ── */
export function IssueListView({
  issues,
  subProgress,
  error,
  onRetry,
  total,
  filters,
  setFilters,
  grouping,
  setGrouping,
  memberMap,
  modules,
  onSelect,
  onSaveView,
  savedViews,
  onApplySavedView,
  currentUser,
  can,
  navActive,
  onNearBottom,
  onDeleted,
}: {
  issues: Issue[] | undefined
  subProgress?: Map<string, { done: number; total: number }>
  /** 窗口订阅失败（首次加载/重试失败）：有数据时保留旧表，无数据时显示错误态 */
  error?: unknown
  onRetry?: () => void
  /** 项目总量（liveCounts 全量计数，与窗口/筛选无关）；undefined = 计数未解析——
   *  不得回退到 issues.length（会把窗口 200 条伪装成总量，counts 解析后文案跳变） */
  total?: number
  filters: Filters
  setFilters: React.Dispatch<React.SetStateAction<Filters>>
  grouping: Grouping
  setGrouping: (g: Grouping) => void
  memberMap: Map<string, Member>
  /** 模块分组维度的名称解析（group-by=module 用） */
  modules?: Module[]
  onSelect: (id: string) => void
  onSaveView: () => void
  /** 保存视图（已按创建时间倒序，由宿主排序） */
  savedViews: SavedView[]
  /** 应用保存视图：宿主负责归一旧结构 JSON 并落 Filters */
  onApplySavedView: (filtersJson: string) => void
  currentUser: string
  can: (action: Action, ctx?: Ctx) => boolean
  navActive: boolean
  onNearBottom: () => void
  /** 批量删除成功：交给宿主弹「撤销」提示 */
  onDeleted?: (ids: string[]) => void
}) {
  const workflowStates = useWorkflowStates(filters.projectId)
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())
  const [cursorIndex, setCursorIndex] = useState(-1)
  const list = issues ?? []
  // 三重态：有错误且无数据 → 错误态；数据或总量计数未就绪 → 加载中；
  // 两者就绪 → 表格（错误只进 console，不闪空表）。
  // total 未就绪也判加载中：避免「窗口条数伪装总量」的回退读数（counts 解析后文案跳变，
  // e2e 与用户在回退窗口内会读到假稳定值）
  const failed = error !== undefined && issues === undefined
  const loading = (issues === undefined || total === undefined) && !failed
  const hasActiveFilter = hasActiveFilters(filters)
  const emptyText = hasActiveFilter ? t('emptyNoMatch') : t('emptyNoData')
  const canBulk = can('bulk:apply')
  const savedViewSelectRef = useRef<HTMLElement>(null)
  const savedViewOptions = useMemo(
    () => savedViews.map((v) => ({ label: v.name, value: v.id })),
    [savedViews],
  )
  const noSavedViews = savedViews.length === 0
  const applySavedViewPick = (id: string) => {
    const view = savedViews.find((v) => v.id === id)
    if (!view) return
    onApplySavedView(view.filters)
    // 复位到占位：选中态由 oas-select 自己维护，受控 value 恒为空不会再次写回；
    // 不复位就会一直显示刚应用的视图名，与用户随后手动改筛选的「自定义」状态矛盾
    const el = savedViewSelectRef.current
    if (el) (el as unknown as { value: string }).value = ''
  }
  const toggleSelect = useCallback((id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }, [])
  const clearSelection = useCallback(() => setSelectedIds(new Set()), [])
  // 表头全选：口径是「已加载窗口」（list），部分选中时表头显示 indeterminate；
  // 全选/取消只作用于这批 id（窗口外既有选择保留，避免滚动续载后越选越多）
  const loadedIds = useMemo(() => list.map((i) => i.id), [list])
  const selectState = selectionState(loadedIds, selectedIds)
  const toggleSelectAll = useCallback(() => {
    setSelectedIds((prev) => toggleAll(loadedIds, prev))
  }, [loadedIds])

  const navRef = useRef({ navActive, issues: list, cursorIndex, onSelect, can, toggleSelect })
  navRef.current = { navActive, issues: list, cursorIndex, onSelect, can, toggleSelect }

  useEffect(() => {
    setCursorIndex((i) => Math.min(i, list.length - 1))
  }, [list])

  useEffect(() => {
    const whenNav = () => navRef.current.navActive && !isOverlayOpen()
    const unsubs = [
      registerKey(
        'j',
        (e) => {
          if (e.ctrlKey || e.metaKey || e.altKey) return
          e.preventDefault()
          const len = navRef.current.issues.length
          if (len === 0) return
          setCursorIndex((i) => Math.min(i + 1, len - 1))
        },
        whenNav,
      ),
      registerKey(
        'k',
        (e) => {
          if (e.ctrlKey || e.metaKey || e.altKey) return
          e.preventDefault()
          const len = navRef.current.issues.length
          if (len === 0) return
          setCursorIndex((i) => Math.max(i - 1, 0))
        },
        whenNav,
      ),
      registerKey(
        'Enter',
        (e) => {
          const { issues: list, cursorIndex: idx, onSelect: open } = navRef.current
          const target = list[idx]
          if (!target) return
          e.preventDefault()
          open(target.id)
        },
        whenNav,
      ),
      registerKey(
        'x',
        (e) => {
          const {
            issues: list,
            cursorIndex: idx,
            can: check,
            toggleSelect: toggle,
          } = navRef.current
          const target = list[idx]
          if (!target || !check('bulk:apply')) return
          e.preventDefault()
          toggle(target.id)
        },
        whenNav,
      ),
    ]
    return () => {
      for (const u of unsubs) u()
    }
  }, [])

  const unassignedLabel = t('resourceUnassigned')
  const groups = useMemo(() => {
    if (grouping === 'none') return null
    if (grouping === 'module') {
      // 模块分组：按模块列表序（名称升序）排，「未分组」桶固定末尾——不能按首现序（滚动加载后漂移）
      const map = new Map<string, Issue[]>()
      for (const i of list) {
        const k = i.moduleId ?? ''
        const arr = map.get(k) ?? []
        arr.push(i)
        map.set(k, arr)
      }
      const order = new Map((modules ?? []).map((m, idx) => [m.id, idx]))
      return [...map.entries()].sort((a, b) => {
        const ai =
          a[0] === '' ? Number.MAX_SAFE_INTEGER : (order.get(a[0]) ?? Number.MAX_SAFE_INTEGER)
        const bi =
          b[0] === '' ? Number.MAX_SAFE_INTEGER : (order.get(b[0]) ?? Number.MAX_SAFE_INTEGER)
        return ai - bi
      })
    }
    const map = new Map<string, Issue[]>()
    for (const i of list) {
      const k = grouping === 'priority' ? i.priority : (i.assigneeId ?? unassignedLabel)
      const arr = map.get(k) ?? []
      arr.push(i)
      map.set(k, arr)
    }
    return [...map.entries()]
  }, [list, grouping, unassignedLabel, modules])

  // 分组标题：负责人桶显示成员姓名（memberMap），优先级桶走 i18n 词汇——
  // 原始 key 是 member-1/urgent 这类 id/枚举值，直接渲染是现存显示 bug
  const moduleNameById = useMemo(
    () => new Map((modules ?? []).map((m) => [m.id, m.name])),
    [modules],
  )
  const groupTitle = useCallback(
    (k: string) => {
      if (grouping === 'module') return k === '' ? t('moduleNone') : (moduleNameById.get(k) ?? k)
      if (grouping === 'priority') return priorityLabel(k)
      return memberMap.get(k)?.name ?? k
    },
    [grouping, moduleNameById, memberMap],
  )

  const cursorId = cursorIndex >= 0 && cursorIndex < list.length ? list[cursorIndex].id : null

  const rowEl = (i: Issue) => (
    // biome-ignore lint/a11y/useSemanticElements: 行内嵌多选框等交互子元素，不能换 <button>（button 不可嵌套交互控件）
    <div
      key={i.id}
      className={`issue-row${i.id === cursorId ? ' is-cursor' : ''}`}
      role="button"
      tabIndex={0}
      style={{
        display: 'grid',
        gridTemplateColumns: canBulk
          ? '22px 110px minmax(0, 1fr) 96px 70px 90px'
          : '110px minmax(0, 1fr) 96px 70px 90px',
        alignItems: 'center',
        gap: 12,
        height: 44,
        padding: '0 16px',
      }}
      onClick={() => onSelect(i.id)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') onSelect(i.id)
      }}
    >
      {canBulk && (
        <OCheckbox
          className="row-check"
          testid="row-check"
          ariaLabel={t('rowSelect').replace('{key}', i.key)}
          checked={selectedIds.has(i.id)}
          onChange={() => toggleSelect(i.id)}
        />
      )}
      <span className="issue-key">{i.key}</span>
      <span className="issue-title">
        {i.title}
        {Array.isArray(i.relations) && i.relations.some((r) => r.type === 'blocked-by') && (
          <span className="blocked-badge" title={t('blockedTooltip')}>
            ⛔
          </span>
        )}
        {i.reviewRequired === true && (
          <span className="review-badge" data-testid="review-badge">
            {t('reviewBadge')}
          </span>
        )}
        {subProgress?.get(i.id) && (
          <span className="sub-progress" style={{ marginLeft: 8 }}>
            <span
              className="sub-progress-bar"
              style={{ display: 'inline-block', verticalAlign: 'middle', marginRight: 4 }}
            >
              <span
                className="sub-progress-bar-fill"
                style={{
                  display: 'block',
                  height: '100%',
                  width: `${Math.round(
                    ((subProgress.get(i.id)?.done ?? 0) / (subProgress.get(i.id)?.total || 1)) *
                      100,
                  )}%`,
                  background: 'var(--oas-color-success, #16a34a)',
                }}
              />
            </span>
            {subProgress.get(i.id)?.done}/{subProgress.get(i.id)?.total}
          </span>
        )}
      </span>
      <span className="issue-assignee">
        <Avatar member={memberMap.get(i.assigneeId ?? '')} size={18} />
        <span className="issue-assignee-name">
          {memberMap.get(i.assigneeId ?? '')?.name ?? t('resourceUnassigned')}
        </span>
      </span>
      <span className={`issue-priority pri-${i.priority}`}>{priorityLabel(i.priority)}</span>
      <span className={`issue-status st-${i.status}`}>{statusLabel(i.status)}</span>
    </div>
  )

  return (
    <div className="issue-page">
      <div className="issue-header">
        <h1>Issues</h1>
        <span className="issue-total" data-testid="issue-total">
          {failed
            ? '—'
            : loading
              ? '…'
              : (total ?? 0) > list.length
                ? t('issueTotalMore')
                    .replace('{total}', (total ?? 0).toLocaleString())
                    .replace('{n}', list.length.toLocaleString())
                : t('issueTotal').replace('{total}', (total ?? 0).toLocaleString())}
        </span>
      </div>
      <div className="issue-toolbar" data-testid="issue-toolbar">
        <span className="issue-toolbar-label">{t('sort')}</span>
        <OSelect
          testid="sort-by"
          ariaLabel={t('sort')}
          value={filters.sortBy}
          options={[
            { label: t('recentUpdate'), value: 'updatedAt' },
            { label: t('priority'), value: 'priority' },
            { label: t('createdAt'), value: 'createdAt' },
          ]}
          onChange={(v) => setFilters((prev) => ({ ...prev, sortBy: v as SortBy }))}
        />
        <span className="issue-toolbar-label">{t('group')}</span>
        <OSelect
          testid="group-by"
          ariaLabel={t('group')}
          value={grouping}
          options={[
            { label: t('none'), value: 'none' },
            { label: t('byPriority'), value: 'priority' },
            { label: t('byAssignee'), value: 'assignee' },
            { label: t('byModule'), value: 'module' },
          ]}
          onChange={(v) => setGrouping(v as Grouping)}
        />
        {/* 筛选控件不在这里复制：状态/优先级/成员/迭代由侧栏筛选组（位置=侧栏/两者）或
            内容区顶部筛选栏（位置=顶部/两者）承载，同一份 Filters。工具条只留排序/分组/动作 */}
        {/* 动作按钮合成一组：容器吃掉 margin-left:auto，换行时整组一起换行（不留竖排按钮） */}
        <div className="issue-toolbar-actions">
          {/* 已保存视图入口：与侧栏组同源（同一批 savedViews），与「保存视图」按钮相邻，
              让「保存 → 再点开」成对出现。无视图时禁用并给悬停提示，避免点了没反应 */}
          <OSelect
            testid="saved-view-select"
            elRef={savedViewSelectRef}
            ariaLabel={t('savedViews')}
            placeholder={noSavedViews ? t('savedViewsEmpty') : t('savedViews')}
            title={noSavedViews ? t('saveViewFirst') : t('savedViewsHint')}
            disabled={noSavedViews}
            value=""
            options={savedViewOptions}
            onChange={applySavedViewPick}
          />
          {(filters.search ||
            filters.assigneeFilter.length > 0 ||
            filters.priorityFilter.length > 0 ||
            filters.cycleFilter !== null ||
            filters.myOnly) && (
            <button
              className="issue-toolbar-clear"
              type="button"
              data-testid="filter-clear"
              onClick={() =>
                setFilters((prev) => ({
                  ...prev,
                  search: '',
                  assigneeFilter: [],
                  priorityFilter: [],
                  cycleFilter: null,
                  myOnly: false,
                }))
              }
            >
              {t('clearFilters')}
            </button>
          )}
          {can('view:save') && (
            <button
              className="issue-toolbar-clear"
              type="button"
              data-testid="save-view-btn"
              onClick={onSaveView}
            >
              {t('saveView')}
            </button>
          )}
        </div>
      </div>
      {!failed && (
        <div className={`issue-thead${canBulk ? ' with-check' : ''}`}>
          {canBulk && (
            <OCheckbox
              className="thead-check"
              testid="select-all"
              ariaLabel={t('selectAll')}
              checked={selectState === 'all'}
              indeterminate={selectState === 'partial'}
              onChange={toggleSelectAll}
            />
          )}
          <span>{t('key')}</span>
          <span>{t('title')}</span>
          <span>{t('assignee')}</span>
          <span>{t('priority')}</span>
          <span>{t('status')}</span>
        </div>
      )}
      {failed ? (
        <div className="list-error" data-testid="list-error">
          <p className="list-error-title">{t('listErrorTitle')}</p>
          <p className="list-error-hint">{t('listErrorHint')}</p>
          {error instanceof Error && error.message !== '' && (
            <p className="list-error-detail" data-testid="list-error-detail">
              {error.message}
            </p>
          )}
          {onRetry && (
            <oas-button type="primary" data-testid="list-error-retry" onClick={onRetry}>
              {t('errorRetry')}
            </oas-button>
          )}
        </div>
      ) : loading ? (
        <ListSkeleton />
      ) : groups ? (
        <div className="issue-scroll">
          {groups.map(([k, arr]) => (
            <div key={k} className="issue-group">
              <p className="issue-group-title">
                {groupTitle(k)} <oas-badge>{String(arr.length)}</oas-badge>
              </p>
              {arr.slice(0, GROUP_PREVIEW).map(rowEl)}
              {arr.length > GROUP_PREVIEW && (
                <p className="board-col-more">
                  {t('groupMore').replace('{n}', String(arr.length - GROUP_PREVIEW))}
                </p>
              )}
            </div>
          ))}
          {groups.length === 0 && <oas-empty description={emptyText} data-testid="issues-empty" />}
        </div>
      ) : list.length === 0 ? (
        <div className="issue-scroll">
          <oas-empty description={emptyText} data-testid="issues-empty" />
        </div>
      ) : (
        <VirtualIssueList
          issues={list}
          onSelect={onSelect}
          memberMap={memberMap}
          selectedIds={selectedIds}
          toggleSelect={toggleSelect}
          showCheckbox={canBulk}
          cursorIndex={cursorIndex}
          onNearBottom={onNearBottom}
          lang={getLang()}
          states={workflowStates}
        />
      )}
      <BulkBar
        selectedIds={selectedIds}
        currentUser={currentUser}
        onDone={clearSelection}
        can={can}
        onDeleted={onDeleted}
        states={workflowStates}
        modules={modules}
      />
    </div>
  )
}
