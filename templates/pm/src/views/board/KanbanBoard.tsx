import { useCallback, useEffect, useMemo, useRef } from 'react'
import { useRepositories } from '@/data/context'
import type { Issue, Member, WorkflowState } from '@/types'
import { getLang, t } from '@/i18n'
import { isDoneCategory, workflowStateLabel } from '@/lib/statuses'
import { betweenOrder } from '@/lib/order'
import { AVATAR_UNASSIGNED } from '@/lib/colors'
import type { Action, Ctx } from '@/permission/policy'

/* ── 看板（oas-kanban：拖拽/多选/键盘/触屏全部组件库内建） ── */
interface KanbanElement extends HTMLElement {
  columns?: unknown
  cards?: Array<Record<string, unknown>>
  renderCard?: ((card: Record<string, unknown>) => Node | string) | null
}

/* WIP 限制（提示语义）：各状态列的建议上限，超限列头计数转警示色 */
const WIP_LIMIT: Record<string, number> = {
  backlog: 60,
  todo: 40,
  in_progress: 30,
  done: 80,
  cancelled: 80,
}
/** 自定义状态（无内置 WIP 值）按类别给建议上限 */
const WIP_BY_CATEGORY: Record<WorkflowState['category'], number> = {
  todo: 40,
  started: 30,
  done: 80,
  cancelled: 80,
}

export function KanbanBoard({
  issues,
  subProgress,
  memberMap,
  onOpenIssue,
  can,
  states,
}: {
  issues: Issue[]
  subProgress?: Map<string, { done: number; total: number }>
  memberMap: Map<string, Member>
  onOpenIssue: (id: string) => void
  can: (action: Action, ctx?: Ctx) => boolean
  /** 项目工作流状态（App 传入，列序即 order 序） */
  states: WorkflowState[]
}) {
  const { issues: issuesRepo } = useRepositories()
  const boardRef = useRef<KanbanElement>(null)
  const onOpenIssueRef = useRef(onOpenIssue)
  onOpenIssueRef.current = onOpenIssue

  const lang = getLang()
  // biome-ignore lint/correctness/useExhaustiveDependencies: workflowStateLabel() 读模块级语言态，lang 是语言切换时的重算触发器
  const columns = useMemo(
    () =>
      states.map((s) => {
        // 列底合计（2.6.8 summary）：该列卡片估算之和（业务语义 = 剩余工作量）；
        // 无估算的卡不计，合计 0 时不传（组件对缺席不渲染合计行）
        const est = issues
          .filter((i) => i.status === s.id)
          .reduce((sum, i) => sum + (i.estimate ?? 0), 0)
        return {
          key: s.id,
          title: workflowStateLabel(s),
          // WIP 限制（提示语义非阻断）：单列卡片数超限 → 列头计数警示 + data-over-limit
          limit: WIP_LIMIT[s.id] ?? WIP_BY_CATEGORY[s.category],
          ...(est > 0 ? { summary: est } : {}),
        }
      }),
    [lang, states, issues],
  )

  // 列内显示顺序 = cards 数组序：按 order 升序铺入
  const cards = useMemo(
    () =>
      [...issues]
        .sort((a, b) => a.order - b.order)
        .map((i) => ({
          id: i.id,
          column: i.status,
          title: i.title,
          order: i.order,
          key: i.key,
          priority: i.priority,
          assigneeId: i.assigneeId ?? '',
          estimate: i.estimate ?? null,
        })),
    [issues],
  )

  const issueMap = useMemo(() => new Map(issues.map((i) => [i.id, i])), [issues])
  const gateRef = useRef({ can, issueMap })
  gateRef.current = { can, issueMap }
  // 拖拽落库读最新状态类别（completedAt 语义跟 done 类别走，不随 states 变化重挂监听）
  const statesRef = useRef(states)
  statesRef.current = states

  const canDragCard = useCallback((id: string): boolean => {
    const it = gateRef.current.issueMap.get(id)
    return it ? gateRef.current.can('issue:change-status', { issue: it }) : false
  }, [])

  // renderCard/数据走 property 通道；拖放后组件内存持有，宿主经 oas-change 落库
  useEffect(() => {
    const el = boardRef.current
    if (!el) return
    el.columns = columns
    el.cards = cards
    el.renderCard = (card) => {
      const wrap = document.createElement('div')
      wrap.className = 'kb-card'
      const draggable = canDragCard(String(card.id ?? ''))
      wrap.style.cursor = draggable ? 'pointer' : 'default'
      if (!draggable) {
        wrap.addEventListener('pointerdown', (e) => {
          e.preventDefault()
          e.stopPropagation()
        })
      }
      wrap.addEventListener('click', (e) => {
        e.stopPropagation()
        onOpenIssueRef.current(String(card.id ?? ''))
      })
      const top = document.createElement('div')
      top.className = 'board-card-top'
      const k = document.createElement('span')
      k.className = 'board-card-key'
      k.textContent = String(card.key ?? '')
      top.appendChild(k)
      const m = memberMap.get(String(card.assigneeId ?? ''))
      const av = document.createElement('oas-avatar')
      av.setAttribute('size', '18')
      if (m) {
        av.setAttribute('color', m.avatarColor)
        av.title = m.name
        av.setAttribute('text', m.name[0])
      } else {
        av.setAttribute('color', AVATAR_UNASSIGNED)
        av.title = t('resourceUnassigned')
      }
      top.appendChild(av)
      const title = document.createElement('p')
      title.className = 'board-card-title'
      title.textContent = String(card.title ?? '')
      const pr = document.createElement('span')
      pr.className = `issue-priority pri-${String(card.priority ?? '')}`
      pr.textContent = String(card.priority ?? '')
      const est = Number(card.estimate ?? 0)
      if (est > 0) {
        const badge = document.createElement('span')
        badge.className = 'estimate-badge'
        badge.textContent = `${est}h`
        badge.title = t('estimateLabel')
        top.appendChild(badge)
      }
      const sp = subProgress?.get(String(card.id ?? ''))
      const isBlocked =
        Array.isArray(card.relations) &&
        (card.relations as Array<{ type: string }>).some((r) => r.type === 'blocked-by')
      const isReview = card.reviewRequired === true
      if (isReview) {
        const b = document.createElement('span')
        b.className = 'review-badge'
        b.textContent = t('reviewBadge')
        wrap.append(top, title, pr, b)
      } else if (isBlocked) {
        const b = document.createElement('span')
        b.className = 'board-card-blocked'
        b.textContent = '⛔'
        b.title = t('blockedTooltip')
        wrap.append(top, title, pr, b)
      } else if (sp && sp.total > 0) {
        const chip = document.createElement('span')
        chip.className = 'sub-progress'
        chip.innerHTML = `<span class="sub-progress-bar"><span class="sub-progress-bar-fill" style="width:${Math.round((sp.done / sp.total) * 100)}%"></span></span>${sp.done}/${sp.total}`
        wrap.append(top, title, pr, chip)
      } else {
        wrap.append(top, title, pr)
      }
      return wrap
    }
  }, [columns, cards, memberMap, canDragCard, subProgress])

  // oas-change（from/to/index/ids）→ 落点前后卡 order 取中值落库（status 变更/列内排序统一）
  useEffect(() => {
    const el = boardRef.current
    if (!el) return
    const onChange = (e: Event) => {
      const d = (
        e as CustomEvent<{
          id: string
          from: string
          to: string
          index: number
          ids?: string[]
        }>
      ).detail
      if (!d?.id || !d.to) return
      const to = d.to as string
      const ids = (d.ids ?? [d.id]).filter((iid) => canDragCard(iid))
      if (ids.length === 0) return
      const colCards = (el.cards ?? []).filter((c) => c.column === to)
      const moving = colCards.filter((c) => ids.includes(String(c.id)))
      const rest = colCards.filter((c) => !ids.includes(String(c.id)))
      const finalArr = [...rest]
      finalArr.splice(Math.min(d.index, finalArr.length), 0, ...moving)
      const updates = ids.map((iid) => {
        const pos = finalArr.findIndex((c) => String(c.id) === iid)
        const prevOrder = pos > 0 ? (finalArr[pos - 1].order as number) : undefined
        const nextOrder =
          pos < finalArr.length - 1 ? (finalArr[pos + 1].order as number) : undefined
        return {
          id: iid,
          changes: {
            status: to,
            order: betweenOrder(prevOrder, nextOrder),
            completedAt: isDoneCategory(statesRef.current.find((s) => s.id === to))
              ? Date.now()
              : null,
          },
        }
      })
      void issuesRepo.updateMany(updates)
    }
    el.addEventListener('oas-change', onChange)
    return () => el.removeEventListener('oas-change', onChange)
  }, [canDragCard, issuesRepo.updateMany])

  return (
    <div className="board">
      {/* 看板自身没有可见标题（列标题来自组件）：给视图补一个只读屏可见的一级标题，避免 main 下无标题 */}
      <h1 className="sr-only">{t('board')}</h1>
      {/* collapsible + collapsed-columns（2.6.8）：已取消列默认折叠成窄条（纵向列名+卡数），
          点击展开；受控属性只做初始输入，用户折叠/展开不回写（会话内组件自持） */}
      <oas-kanban
        portal="off"
        ref={boardRef}
        data-testid="board"
        collapsible=""
        collapsed-columns='["cancelled"]'
      />
    </div>
  )
}
