import '../styles/pages/logs.css'
import '@oas-ui/ui/data/virtual-list'
import '@oas-ui/ui/navigation/anchor'
import { message } from '@oas-ui/ui/feedback/message'
import { onLocaleChange, t } from '../i18n'
import { listLogs, type LogEntry, type LogLevel } from '../data/logs'

const LEVEL_VALUES: Array<LogLevel | 'all'> = ['all', 'info', 'warn', 'error']

const LEVEL_TAG: Record<LogLevel, string> = {
  info: 'default',
  warn: 'warning',
  error: 'danger',
}

function levelLabel(level: LogLevel | 'all'): string {
  return t(`logs.level.${level}`)
}

const LEVEL_OPTIONS = (): Array<{ label: string; value: LogLevel | 'all' }> =>
  LEVEL_VALUES.map((v) => ({ label: levelLabel(v), value: v }))

const ITEM_HEIGHT = 44

interface PageState {
  rows: LogEntry[]
  filtered: LogEntry[]
  level: LogLevel | 'all'
  keyword: string
  dateRange: [string, string] | null
  selected: LogEntry | null
}

function iso(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function formatTime(t: string): string {
  const d = new Date(t)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

function dateKey(t: string): string {
  return iso(new Date(t))
}

function anchorLabel(d: string): string {
  const today = iso(new Date())
  const yesterday = iso(new Date(Date.now() - 86400000))
  if (d === today) return t('logs.anchor.today')
  if (d === yesterday) return t('logs.anchor.yesterday')
  return t('logs.anchor.date', { month: d.slice(5, 7), day: d.slice(8, 10) })
}

interface DateGroup {
  date: string
  label: string
  index: number
}

function buildDateGroups(rows: LogEntry[]): DateGroup[] {
  const groups: DateGroup[] = []
  let lastDate = ''
  for (let i = 0; i < rows.length; i++) {
    const d = dateKey(rows[i].time)
    if (d !== lastDate) {
      groups.push({ date: d, label: anchorLabel(d), index: i })
      lastDate = d
    }
  }
  return groups
}

export function render(el: HTMLElement): () => void {
  const state: PageState = {
    rows: [],
    filtered: [],
    level: 'all',
    keyword: '',
    dateRange: null,
    selected: null,
  }

  el.innerHTML = `
    <div class="page">
      <div class="page-head">
        <div>
          <h1 class="page-title">${t('nav.logs')}</h1>
          <p class="page-subtitle">${t('logs.subtitle')}</p>
        </div>
      </div>
      <div class="logs-stats" id="logs-stats"></div>
      <oas-card class="logs-card" title="${t('logs.cardTitle')}">
        <div class="logs-toolbar" slot="extra">
          <oas-select data-testid="logs-level" placeholder="${t('logs.toolbar.level')}" clearable value="all"></oas-select>
          <oas-input data-testid="logs-keyword" placeholder="${t('logs.toolbar.keyword')}" clearable prefix-icon="search"></oas-input>
          <oas-date-picker data-testid="logs-date" type="daterange" placeholder="${t('logs.toolbar.dateRange')}"></oas-date-picker>
          <oas-button data-testid="logs-export" type="primary" icon="download">${t('logs.export')}</oas-button>
        </div>
        <div class="logs-main">
          <div class="logs-list-wrap">
            <div class="logs-header">
              <span class="logs-h-time">${t('logs.th.time')}</span>
              <span class="logs-h-level">${t('logs.th.level')}</span>
              <span class="logs-h-operator">${t('logs.th.operator')}</span>
              <span class="logs-h-action">${t('logs.th.action')}</span>
              <span class="logs-h-ip">${t('logs.th.ip')}</span>
            </div>
            <div class="logs-list-body">
              <oas-virtual-list data-testid="logs-list" id="logs-list" height="480" item-height="${ITEM_HEIGHT}" buffer="8"></oas-virtual-list>
              <div class="logs-empty" id="logs-empty" hidden>
                <oas-empty description="${t('logs.empty')}"></oas-empty>
              </div>
            </div>
          </div>
          <div class="logs-anchor-wrap">
            <oas-anchor data-testid="logs-anchor" id="logs-anchor" direction="vertical" hash="false"></oas-anchor>
          </div>
        </div>
      </oas-card>
      <oas-modal portal="off" portal="off" data-testid="logs-detail" id="logs-detail" title="${t('logs.detailTitle')}" no-footer>
        <div class="logs-detail-body" id="logs-detail-body"></div>
      </oas-modal>
    </div>`

  const vlist = el.querySelector<HTMLElement>('#logs-list')!
  const template = document.createElement('template')
  template.setAttribute('slot', 'item')
  template.innerHTML = `
    <style>
      .logs-cell {
        font-size: var(--oas-font-size-sm);
        color: var(--oas-color-text-primary);
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .logs-cell.mono {
        font-family: var(--app-mono);
      }
      .logs-cell.logs-time {
        color: var(--oas-color-text-secondary);
      }
      @media (max-width: 768px) {
        .logs-cell {
          font-size: var(--oas-font-size-xs);
        }
      }
    </style>
    <span class="logs-cell logs-time mono" data-col="time"></span>
    <span class="logs-cell logs-level" data-col="level"><oas-tag size="small"></oas-tag></span>
    <span class="logs-cell logs-operator"><oas-highlight data-col="operator"></oas-highlight></span>
    <span class="logs-cell logs-action"><oas-highlight data-col="action"></oas-highlight></span>
    <span class="logs-cell logs-ip mono"><oas-highlight data-col="ip"></oas-highlight></span>`
  vlist.appendChild(template)

  const levelSelect = el.querySelector<HTMLElement>('[data-testid="logs-level"]')!
  const keywordInput = el.querySelector<HTMLElement>('[data-testid="logs-keyword"]')!
  const datePicker = el.querySelector<HTMLElement>('[data-testid="logs-date"]')!
  const exportBtn = el.querySelector<HTMLElement>('[data-testid="logs-export"]')!
  const stats = el.querySelector<HTMLElement>('#logs-stats')!
  const anchor = el.querySelector<HTMLElement>('#logs-anchor')!
  const emptyOverlay = el.querySelector<HTMLElement>('#logs-empty')!
  const detailModal = el.querySelector<HTMLElement>('#logs-detail')!
  const detailBody = el.querySelector<HTMLElement>('#logs-detail-body')!

  const dateIndexMap = new Map<string, number>()
  const hrefDateMap = new Map<string, string>()

  function renderVirtualList(): void {
    ;(vlist as unknown as { items: LogEntry[] }).items = state.filtered
  }

  function renderEmpty(): void {
    const empty = state.filtered.length === 0
    emptyOverlay.hidden = !empty
    vlist.hidden = empty
  }

  function renderStats(): void {
    const today = iso(new Date())
    const todayCount = state.rows.filter((r) => dateKey(r.time) === today).length
    const errorCount = state.rows.filter((r) => r.level === 'error').length
    const warnCount = state.rows.filter((r) => r.level === 'warn').length
    stats.innerHTML = `
      <oas-card class="stat-card">
        <div class="stat-label">${t('logs.stat.today')}</div>
        <div class="stat-value mono">${todayCount}</div>
        <div class="stat-foot">${today}</div>
      </oas-card>
      <oas-card class="stat-card">
        <div class="stat-label">${t('logs.stat.errors')}</div>
        <div class="stat-value mono" style="color:var(--oas-color-danger)">${errorCount}</div>
        <div class="stat-foot">${t('logs.stat.errorLevel')}</div>
      </oas-card>
      <oas-card class="stat-card">
        <div class="stat-label">${t('logs.stat.warns')}</div>
        <div class="stat-value mono" style="color:var(--oas-color-warning)">${warnCount}</div>
        <div class="stat-foot">${t('logs.stat.warnLevel')}</div>
      </oas-card>`
  }

  function renderAnchor(): void {
    const groups = buildDateGroups(state.filtered)
    dateIndexMap.clear()
    hrefDateMap.clear()
    const items = groups.map((g) => {
      const href = `#logs-day-${g.date}`
      dateIndexMap.set(g.date, g.index)
      hrefDateMap.set(href, g.date)
      return { href, title: `${g.label} (${g.date.slice(5)})` }
    })
    anchor.setAttribute('items', JSON.stringify(items))
  }

  function scrollToIndex(index: number): void {
    const viewport = (
      vlist as unknown as { shadowRoot: ShadowRoot }
    ).shadowRoot.querySelector<HTMLElement>('.viewport')
    if (!viewport) return
    viewport.scrollTop = Math.max(0, index * ITEM_HEIGHT)
  }

  function resetScroll(): void {
    scrollToIndex(0)
  }

  function updateAnchorActive(): void {
    const viewport = (
      vlist as unknown as { shadowRoot: ShadowRoot }
    ).shadowRoot.querySelector<HTMLElement>('.viewport')
    if (!viewport) return
    const index = Math.min(state.filtered.length - 1, Math.floor(viewport.scrollTop / ITEM_HEIGHT))
    const row = state.filtered[index]
    if (!row) return
    const d = dateKey(row.time)
    anchor.setAttribute('active', `#logs-day-${d}`)
  }

  function openDetail(row: LogEntry): void {
    state.selected = row
    detailBody.innerHTML = `
      <oas-descriptions column="1">
        <oas-descriptions-item label="${t('logs.dl.id')}"><span class="mono">${row.id}</span></oas-descriptions-item>
        <oas-descriptions-item label="${t('logs.th.time')}"><span class="mono">${row.time}</span></oas-descriptions-item>
        <oas-descriptions-item label="${t('logs.th.level')}"><oas-tag type="${LEVEL_TAG[row.level]}">${levelLabel(row.level)}</oas-tag></oas-descriptions-item>
        <oas-descriptions-item label="${t('logs.th.operator')}">${row.operator}</oas-descriptions-item>
        <oas-descriptions-item label="${t('logs.th.action')}">${row.action}</oas-descriptions-item>
        <oas-descriptions-item label="${t('logs.th.ip')}"><span class="mono">${row.IP}</span></oas-descriptions-item>
      </oas-descriptions>`
    detailModal.setAttribute('visible', '')
  }

  async function applyFilter(): Promise<void> {
    const list = await listLogs({
      level: state.level,
      keyword: state.keyword,
      dateRange: state.dateRange ?? undefined,
    })
    state.filtered = list
    renderVirtualList()
    renderAnchor()
    renderStats()
    renderEmpty()
    resetScroll()
  }

  levelSelect.setAttribute('options', JSON.stringify(LEVEL_OPTIONS()))
  levelSelect.setAttribute('value', 'all')
  levelSelect.addEventListener('oas-change', (e) => {
    const value = (e as CustomEvent<{ value: string }>).detail.value
    state.level = (value || 'all') as LogLevel | 'all'
    applyFilter()
  })

  keywordInput.addEventListener('oas-input', (e) => {
    state.keyword = (e as CustomEvent<{ value: string }>).detail.value
    applyFilter()
  })
  keywordInput.addEventListener('oas-clear', () => {
    state.keyword = ''
    applyFilter()
  })

  datePicker.addEventListener('oas-change', (e) => {
    const value = (e as CustomEvent<{ value: string[] | string }>).detail.value
    if (Array.isArray(value) && value.length === 2 && value[0] && value[1]) {
      state.dateRange = [value[0], value[1]]
    } else {
      state.dateRange = null
    }
    applyFilter()
  })

  exportBtn.addEventListener('click', () => {
    if (state.filtered.length === 0) {
      message.info(t('logs.noExportable'))
      return
    }
    const header = t('logs.exportHeader')
    const body = state.filtered.map((r) =>
      [r.time, levelLabel(r.level), r.operator, r.action, r.IP].join(','),
    )
    const csv = `\ufeff${[header, ...body].join('\n')}`
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `logs-${Date.now()}.csv`
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
    setTimeout(() => URL.revokeObjectURL(url), 1000)
    message.success(t('logs.exported', { count: state.filtered.length }))
  })

  vlist.addEventListener('oas-item', (e) => {
    const { item, element } = (e as CustomEvent<{ item: LogEntry; element: HTMLElement }>).detail
    const row = item
    element.querySelector<HTMLElement>('[data-col="time"]')!.textContent = formatTime(row.time)
    const tag = element.querySelector('oas-tag')!
    tag.textContent = levelLabel(row.level)
    tag.setAttribute('type', LEVEL_TAG[row.level])
    // 关键词命中高亮（operator/action/IP 与过滤字段一致）：oas-highlight 属性通道，无注入风险
    const kw = state.keyword.trim()
    const paint = (col: string, text: string) => {
      const cell = element.querySelector<HTMLElement>(`[data-col="${col}"]`)!
      cell.setAttribute('text', text)
      if (kw) cell.setAttribute('highlight', kw)
      else cell.removeAttribute('highlight')
    }
    paint('operator', row.operator)
    paint('action', row.action)
    paint('ip', row.IP)
    element.addEventListener('click', () => openDetail(row))
  })

  vlist.addEventListener('oas-scroll', () => {
    updateAnchorActive()
  })

  anchor.addEventListener('oas-click', (e) => {
    const href = (e as CustomEvent<{ href: string }>).detail.href
    const d = hrefDateMap.get(href)
    if (d === undefined) return
    const index = dateIndexMap.get(d) ?? 0
    scrollToIndex(index)
    anchor.setAttribute('active', href)
  })

  detailModal.addEventListener('oas-cancel', () => {
    detailModal.removeAttribute('visible')
    state.selected = null
  })

  const mq = window.matchMedia('(max-width: 768px)')
  function syncAnchorDirection(): void {
    anchor.setAttribute('direction', mq.matches ? 'horizontal' : 'vertical')
  }
  syncAnchorDirection()
  mq.addEventListener('change', syncAnchorDirection)

  async function init(): Promise<void> {
    state.rows = await listLogs()
    await applyFilter()
  }
  function refreshText(): void {
    el.querySelector<HTMLElement>('h1.page-title')!.textContent = t('nav.logs')
    el.querySelector<HTMLElement>('p.page-subtitle')!.textContent = t('logs.subtitle')
    el.querySelector<HTMLElement>('.logs-card')!.setAttribute('title', t('logs.cardTitle'))
    levelSelect.setAttribute('placeholder', t('logs.toolbar.level'))
    levelSelect.setAttribute('options', JSON.stringify(LEVEL_OPTIONS()))
    keywordInput.setAttribute('placeholder', t('logs.toolbar.keyword'))
    el.querySelector<HTMLElement>('[data-testid="logs-date"]')!.setAttribute(
      'placeholder',
      t('logs.toolbar.dateRange'),
    )
    el.querySelector<HTMLElement>('[data-testid="logs-export"]')!.textContent = t('logs.export')
    const HEADERS: Array<[string, string]> = [
      ['.logs-h-time', 'logs.th.time'],
      ['.logs-h-level', 'logs.th.level'],
      ['.logs-h-operator', 'logs.th.operator'],
      ['.logs-h-action', 'logs.th.action'],
      ['.logs-h-ip', 'logs.th.ip'],
    ]
    for (const [sel, k] of HEADERS) {
      el.querySelector<HTMLElement>(sel)!.textContent = t(k)
    }
    el.querySelector<HTMLElement>('#logs-empty oas-empty')!.setAttribute(
      'description',
      t('logs.empty'),
    )
    el.querySelector<HTMLElement>('[data-testid="logs-detail"]')!.setAttribute(
      'title',
      t('logs.detailTitle'),
    )
    // 统计卡 + 虚拟列表行内级别标签随语言重渲；过滤条件/滚动位置不动
    renderStats()
    renderVirtualList()
  }

  init()

  const offLocale = onLocaleChange(refreshText)
  return () => {
    mq.removeEventListener('change', syncAnchorDirection)
    offLocale()
  }
}
