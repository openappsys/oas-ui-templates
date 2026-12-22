import { currentLocale, onLocaleChange, t } from '../i18n'
import { screenData, tickScreenData } from '../data/screen'
import type { CountrySales, ScreenData } from '../data/screen'
import type { CategorySlice, ChannelSeries } from '../data/board'
import type { OASChart } from '@oas-ui/ui/data/chart'
import '../styles/pages/screen.css'
import { initMap } from './map'
import { createLiquidRing } from './liquid-ring'
import type { LiquidRingHandle } from './liquid-ring'

const KPI_KEYS = [
  'screen.kpi.gmv',
  'screen.kpi.orders',
  'screen.kpi.users',
  'screen.kpi.conversion',
]
// 顺序必须与 draw() 中 .chart-card 面板 DOM 序一致（bar → stacked → donut），
// refreshText() 靠位置索引回填标题
const CHART_KEYS = [
  'screen.chart.monthRevenue',
  'screen.chart.channelTrend',
  'screen.chart.categoryShare',
]
// 月度标签复用 data-board 的 board.month1..6（monthRevenue 柱状图 6 个月；
// channel 堆叠图同样取这些键，但 CHANNEL_SERIES 只有 4 个数据点，只用前 4 个）
const MONTH_KEYS = [
  'board.month1',
  'board.month2',
  'board.month3',
  'board.month4',
  'board.month5',
  'board.month6',
]

// 霓虹色板（青→蓝→紫→绿→金），oas-chart options.colors 消费
const NEON = ['#22d3ee', '#38bdf8', '#a78bfa', '#34d399', '#fbbf24']

const EXPAND_ICON = `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M2 5V3.5A1.5 1.5 0 0 1 3.5 2H5"/><path d="M11 2h1.5A1.5 1.5 0 0 1 14 3.5V5"/><path d="M14 11v1.5a1.5 1.5 0 0 1-1.5 1.5H11"/><path d="M5 14H3.5A1.5 1.5 0 0 1 2 12.5V11"/></svg>`
const COMPRESS_ICON = `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M2 5h3V2"/><path d="M14 5h-3V2"/><path d="M14 11h-3v3"/><path d="M2 11h3v3"/></svg>`

// 榜单细粒度 reconcile：按 data-country key 复用已有行（增/删/重排/在位更新），
// tick 后 DOM 节点 identity 保留，rank-bar 宽度变化交给 CSS transition 平滑补间。
// top 须由调用方按 value 降序排序（首帧 rankHtml 内部排序仅 draw 用）。
export function reconcileRank(
  list: HTMLElement,
  top: CountrySales[],
  fmtValue: (value: number) => string,
): void {
  const max = top[0]?.value ?? 1
  const stale = new Map<string, HTMLElement>()
  for (const row of Array.from(list.children) as HTMLElement[]) {
    const key = row.dataset.country
    if (key) stale.set(key, row)
  }
  top.forEach((c, i) => {
    const pct = Math.max(6, Math.round((c.value / max) * 100))
    let row = stale.get(c.key)
    stale.delete(c.key)
    if (!row) {
      // 新进入 top：结构同 rankHtml 行
      row = document.createElement('div')
      row.className = 'rank-item'
      row.dataset.country = c.key
      row.innerHTML =
        '<span class="rank-no"></span><span class="rank-name"></span>' +
        '<div class="rank-bar"><i></i></div><span class="rank-val"></span>'
    }
    if (list.children[i] !== row) {
      list.insertBefore(row, list.children[i] ?? null)
    }
    const no = row.querySelector<HTMLElement>('.rank-no')!
    no.textContent = String(i + 1)
    no.className = `rank-no rank-no-${i + 1}`
    row.querySelector<HTMLElement>('.rank-name')!.textContent = c.name
    row.querySelector<HTMLElement>('.rank-val')!.textContent = fmtValue(c.value)
    row.querySelector<HTMLElement>('.rank-bar i')!.style.width = `${pct}%`
  })
  // top 里已不存在的旧行收尾删除
  for (const row of stale.values()) row.remove()
}

export function renderScreen(el: HTMLElement): () => void {
  let current = screenData()
  let exiting = false
  let exitTimer: ReturnType<typeof setTimeout> | undefined
  // conversion 卡的液体环句柄：draw() 后创建，cleanup 时 dispose
  let liquidRing: LiquidRingHandle | null = null

  function kpiCard(k: ScreenData['kpis'][number], idx: number): string {
    // conversion 卡由自绘液体环接管：draw 后由 createLiquidRing 填充 ringHost，
    // 数值+label 文本均在环容器内（e2e 断言 data-testid="screen-kpi-conversion" 可见）
    if (k.key === 'conversion') {
      return `<div class="panel kpi-card kpi-card-ring" data-ring-host="conversion"></div>`
    }
    const label = t(KPI_KEYS[idx] ?? '')
    const value = k.anim
      ? `<oas-number-animation data-testid="screen-kpi-${k.key}" value="${k.value}"></oas-number-animation>`
      : `<oas-statistic data-testid="screen-kpi-${k.key}" value="${k.value}" precision="0">${k.suffix ? `<span slot="suffix">${k.suffix}</span>` : ''}</oas-statistic>`
    return `
      <div class="panel kpi-card">
        <div class="kpi-label">${label}</div>
        <div class="kpi-value">
          ${k.prefix ? `<span class="kpi-prefix">${k.prefix}</span>` : ''}
          ${value}
        </div>
      </div>`
  }

  function barData(data: number[]): string {
    return JSON.stringify(data.map((v, i) => ({ label: t(MONTH_KEYS[i] ?? ''), value: v })))
  }

  function donutData(slices: CategorySlice[]): string {
    return JSON.stringify(slices.map((c) => ({ label: c.name, value: c.value })))
  }

  function stackedData(data: number[][], series: ChannelSeries[]): string {
    return JSON.stringify({
      labels: data[0]?.map((_, i) => t(MONTH_KEYS[i] ?? '')) ?? [],
      series: series.map((s, si) => ({ name: s.name, data: data[si] ?? [] })),
    })
  }

  // 榜单值按 locale 紧凑格式化（zh-CN→320万、en→3.2M），不再硬编码「万」
  function fmtRankValue(value: number): string {
    return new Intl.NumberFormat(currentLocale(), {
      notation: 'compact',
      maximumFractionDigits: 1,
    }).format(value)
  }

  function rankHtml(countries: CountrySales[]): string {
    const top = [...countries].sort((a, b) => b.value - a.value).slice(0, 5)
    const max = top[0]?.value ?? 1
    return top
      .map((c, i) => {
        const pct = Math.max(6, Math.round((c.value / max) * 100))
        return `
      <div class="rank-item" data-country="${c.key}">
        <span class="rank-no rank-no-${i + 1}">${i + 1}</span>
        <span class="rank-name">${c.name}</span>
        <div class="rank-bar"><i style="width:${pct}%"></i></div>
        <span class="rank-val">${fmtRankValue(c.value)}</span>
      </div>`
      })
      .join('')
  }

  function refreshText(): void {
    document.title = t('screen.title')
    el.querySelector<HTMLElement>('.screen-title')!.textContent = t('screen.title')
    el.querySelectorAll<HTMLElement>('.kpi-card .kpi-label').forEach((n, i) => {
      n.textContent = t(KPI_KEYS[i] ?? '')
    })
    // 面板标题（DOM 序 bar/stacked/donut 与 CHART_KEYS 位置索引一致）
    const titles = el.querySelectorAll<HTMLElement>('.chart-card .panel-title')
    titles.forEach((n, i) => {
      const k = CHART_KEYS[i]
      if (k) {
        n.textContent = t(k)
        n.closest('.chart-card')?.querySelector('oas-chart')?.setAttribute('aria-label', t(k))
      }
    })
    el.querySelector<HTMLElement>('.map-card .panel-title')!.textContent = t('screen.map.title')
    el.querySelector<HTMLElement>('.rank-card .panel-title')!.textContent = t('screen.rank.title')
    // 榜单值随 locale 紧凑格式化（万/M）：reconcile 保节点 identity，只重排/重写字段
    reconcileRank(
      el.querySelector<HTMLElement>('[data-testid="screen-rank"]')!,
      [...current.countries].sort((a, b) => b.value - a.value).slice(0, 5),
      fmtRankValue,
    )
    // 月度标签随 locale 变化，重挂 chart data
    el.querySelector<HTMLElement>('[data-chart="bar"]')?.setAttribute(
      'data',
      barData(current.monthRevenue),
    )
    el.querySelector<HTMLElement>('[data-chart="donut"]')?.setAttribute(
      'data',
      donutData(current.categoryShare),
    )
    el.querySelector<HTMLElement>('[data-chart="stacked"]')?.setAttribute(
      'data',
      stackedData(
        current.channel.series.map((s) => s.data),
        current.channel.series,
      ),
    )
    el.querySelector<HTMLElement>('[data-testid="screen-exit"]')!.textContent = t('screen.exit')
    el.querySelector<HTMLElement>('[data-testid="screen-fullscreen"] .fs-label')!.textContent =
      t('screen.fullscreen')
  }

  function tick(): void {
    current = tickScreenData(current)
    current.kpis.forEach((k) => {
      // conversion 的 testid 已挂在液体环容器上（setAttribute value 无意义），
      // 改走 setValue：当前值每帧向目标逼近 1%，液面与文本同步过渡
      if (k.key === 'conversion') {
        liquidRing?.setValue(k.value)
        return
      }
      el.querySelector<HTMLElement>(`[data-testid="screen-kpi-${k.key}"]`)?.setAttribute(
        'value',
        String(k.value),
      )
    })
    el.querySelector<HTMLElement>('[data-chart="bar"]')?.setAttribute(
      'data',
      barData(current.monthRevenue),
    )
    el.querySelector<HTMLElement>('[data-chart="stacked"]')?.setAttribute(
      'data',
      stackedData(
        current.channel.series.map((s) => s.data),
        current.channel.series,
      ),
    )
    reconcileRank(
      el.querySelector<HTMLElement>('[data-testid="screen-rank"]')!,
      [...current.countries].sort((a, b) => b.value - a.value).slice(0, 5),
      fmtRankValue,
    )

    // Update map labels
    mapCtl.update(current.countries)
  }

  function clock(): void {
    const now = new Date()
    const locale = currentLocale()
    el.querySelector<HTMLElement>('.clock-time')!.textContent = now.toLocaleTimeString(locale, {
      hour12: false,
    })
    el.querySelector<HTMLElement>('.clock-date')!.textContent = now.toLocaleDateString(locale, {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      weekday: 'long',
    })
  }

  function exit(): void {
    if (exiting) return
    exiting = true
    window.close()
    exitTimer = setTimeout(() => {
      if (!window.closed) location.href = './index.html'
    }, 500)
  }

  function toggleFullscreen(): void {
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => {})
    } else {
      void document.documentElement.requestFullscreen().catch(() => {})
    }
  }

  // 16:9 固定画布等比缩放（大屏通行范式）：1920×1080 设计稿，scale 适配任意屏幕
  function fitCanvas(): void {
    const scale = Math.min(window.innerWidth / 1920, window.innerHeight / 1080)
    el.style.setProperty('--screen-scale', scale.toFixed(4))
  }

  // oas-chart 是 shadow DOM：霓虹 glow 需注入 shadow 样式表（同 map-card 先例）。
  // 图形元素 fill/stroke 走 currentColor（options.colors 设 inline color），
  // drop-shadow(currentColor) 即按系列色发光。
  function ensureChartGlow(): void {
    el.querySelectorAll<HTMLElement>('oas-chart').forEach((c) => {
      const root = c.shadowRoot
      if (!root || root.querySelector('style[data-screen-glow]')) return
      const st = document.createElement('style')
      st.setAttribute('data-screen-glow', '')
      st.textContent = `
        .bar, .slice, .line-path, .area-path, .radar-area, .dot {
          filter: drop-shadow(0 0 6px currentColor);
        }
      `
      root.appendChild(st)
    })
  }

  function draw(): void {
    const data = current
    const kpis = data.kpis.map((k, i) => kpiCard(k, i)).join('')
    const bData = barData(data.monthRevenue)
    const dData = donutData(data.categoryShare)
    const sData = stackedData(
      data.channel.series.map((s) => s.data),
      data.channel.series,
    )
    el.innerHTML = `
      <div class="screen-canvas">
        <div class="screen">
          <header class="screen-header">
            <div class="screen-clock">
              <span class="clock-time" data-testid="screen-clock"></span>
              <span class="clock-date"></span>
            </div>
            <h1 class="screen-title">${t('screen.title')}</h1>
            <div class="screen-actions">
              <oas-button data-testid="screen-exit" type="text" icon="close">${t('screen.exit')}</oas-button>
              <oas-button data-testid="screen-fullscreen" type="text">
                <oas-icon size="14" class="fs-expand">${EXPAND_ICON}</oas-icon>
                <oas-icon size="14" class="fs-compress">${COMPRESS_ICON}</oas-icon>
                <span class="fs-label">${t('screen.fullscreen')}</span>
              </oas-button>
            </div>
          </header>
          <div class="screen-kpis">${kpis}</div>
          <div class="screen-main">
            <div class="chart-stack">
              <section class="panel chart-card">
                <div class="panel-title">${t('screen.chart.monthRevenue')}</div>
                <div class="panel-body">
                  <oas-chart data-chart="bar" type="bar" options='${JSON.stringify({ colors: [NEON[0]], label: true })}' data='${bData}' aria-label="${t('screen.chart.monthRevenue')}"></oas-chart>
                </div>
              </section>
              <section class="panel chart-card">
                <div class="panel-title">${t('screen.chart.channelTrend')}</div>
                <div class="panel-body">
                  <oas-chart data-chart="stacked" type="stacked-bar" options='${JSON.stringify({ colors: [NEON[0], NEON[1], NEON[2]], showLegend: true, label: { show: true, position: 'inside' } })}' data='${sData}' aria-label="${t('screen.chart.channelTrend')}"></oas-chart>
                </div>
              </section>
            </div>
            <section class="panel map-card">
              <div class="panel-title">${t('screen.map.title')}</div>
              <div class="panel-body">
                <div class="screen-map" data-testid="screen-map"></div>
              </div>
            </section>
            <div class="chart-stack">
              <section class="panel chart-card">
                <div class="panel-title">${t('screen.chart.categoryShare')}</div>
                <div class="panel-body">
                  <oas-chart data-chart="donut" type="donut" options='${JSON.stringify({ colors: [NEON[0], NEON[1], NEON[2]], label: true })}' data='${dData}' aria-label="${t('screen.chart.categoryShare')}"></oas-chart>
                </div>
              </section>
              <section class="panel rank-card">
                <div class="panel-title">${t('screen.rank.title')}</div>
                <div class="panel-body">
                  <div class="rank-list" data-testid="screen-rank">${rankHtml(data.countries)}</div>
                </div>
              </section>
            </div>
          </div>
        </div>
      </div>`
  }

  draw()
  ensureChartGlow()
  fitCanvas()
  clock()
  document.title = t('screen.title')

  // Initialize map after draw
  const mapContainer = el.querySelector<HTMLElement>('[data-testid="screen-map"]')!
  const mapCtl = initMap(mapContainer, current.countries)

  // conversion 卡：液体环 el 接管 data-testid="screen-kpi-conversion"。
  // 内层 label 补挂 .kpi-label，使 refreshText() 按 .kpi-card .kpi-label
  // 位置索引重写文案时能覆盖到环内 label（第 4 张卡，DOM 序不变）
  const conversionKpi = current.kpis.find((k) => k.key === 'conversion')
  const ringHost = el.querySelector<HTMLElement>('[data-ring-host="conversion"]')
  if (conversionKpi && ringHost) {
    liquidRing = createLiquidRing({
      value: conversionKpi.value,
      label: t('screen.kpi.conversion'),
      size: 120,
    })
    liquidRing.el.dataset.testid = 'screen-kpi-conversion'
    liquidRing.el.querySelector('.liquid-ring-label')?.classList.add('kpi-label')
    ringHost.appendChild(liquidRing.el)
  }

  // donut 常驻标签定制：原生文案是「40 (40%)」且不含品类名；占比图 value 即百分比
  // （CATEGORY_SHARE 合计 100），定制为「数码 40%」。labelFormatter 是 property 通道
  // （函数无法走 attribute），大屏整树重建后须重设——故放 renderScreen 内
  const donutChart = el.querySelector<OASChart>('[data-chart="donut"]')
  if (donutChart) {
    donutChart.labelFormatter = (ctx) => `${ctx.label} ${ctx.percent ?? ctx.value}%`
  }

  // 定时器 start/stop 成对管理：页面切后台（visibilitychange hidden）时暂停，
  // 回前台立即重启并补一次 tick/clock，避免恢复后看到 5s 前的旧数据
  let tickTimer: ReturnType<typeof setInterval> | undefined
  let clockTimer: ReturnType<typeof setInterval> | undefined
  function stopTimers(): void {
    if (tickTimer !== undefined) clearInterval(tickTimer)
    if (clockTimer !== undefined) clearInterval(clockTimer)
    tickTimer = undefined
    clockTimer = undefined
  }
  function startTimers(): void {
    stopTimers()
    tickTimer = setInterval(tick, 5000)
    clockTimer = setInterval(clock, 1000)
  }
  const visibilityHandler = (): void => {
    if (document.hidden) {
      stopTimers()
    } else {
      startTimers()
      tick()
      clock()
    }
  }
  document.addEventListener('visibilitychange', visibilityHandler)
  startTimers()

  const escHandler = (e: KeyboardEvent): void => {
    if (e.key === 'Escape') exit()
  }
  document.addEventListener('keydown', escHandler)
  el.querySelector<HTMLElement>('[data-testid="screen-exit"]')!.addEventListener('click', exit)

  const fsBtn = el.querySelector<HTMLElement>('[data-testid="screen-fullscreen"]')!
  if (!document.fullscreenEnabled) {
    fsBtn.hidden = true
  } else {
    fsBtn.addEventListener('click', toggleFullscreen)
  }
  const fsChange = (): void => {
    const active = document.fullscreenElement != null
    fsBtn.classList.toggle('is-fullscreen', active)
    fsBtn.setAttribute('aria-pressed', String(active))
  }
  // 挂载时初始化 aria-pressed / is-fullscreen（此前仅 fullscreenchange 时设置，
  // 首帧 aria-pressed 缺失）
  fsChange()
  document.addEventListener('fullscreenchange', fsChange)

  const resizeHandler = (): void => fitCanvas()
  // 优先 ResizeObserver（容器尺寸变化即缩放，含非 window resize 的场景）；
  // 不支持时回退 window resize
  const resizeObserver =
    typeof ResizeObserver === 'function' ? new ResizeObserver(() => fitCanvas()) : undefined
  if (resizeObserver) {
    resizeObserver.observe(el)
  } else {
    window.addEventListener('resize', resizeHandler)
  }

  const offLocale = onLocaleChange(refreshText)

  return () => {
    stopTimers()
    document.removeEventListener('visibilitychange', visibilityHandler)
    if (exitTimer !== undefined) clearTimeout(exitTimer)
    document.removeEventListener('keydown', escHandler)
    document.removeEventListener('fullscreenchange', fsChange)
    if (resizeObserver) {
      resizeObserver.disconnect()
    } else {
      window.removeEventListener('resize', resizeHandler)
    }
    offLocale()
    mapCtl.dispose()
    liquidRing?.dispose()
  }
}
