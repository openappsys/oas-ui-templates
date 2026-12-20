import '../styles/pages/settings.css'
import '@oas-ui/ui/form/color-picker'
import '@oas-ui/ui/form/slider'
import '@oas-ui/ui/framework/theme-editor'
import { message } from '@oas-ui/ui/feedback/message'
import { modal } from '@oas-ui/ui/feedback/modal'
import { t, onLocaleChange } from '../i18n'
import { applyRouterMode, routerMode } from '../router/mode'
import {
  canPosition,
  navConfig,
  readSidebarAccordion,
  setMenuPosition,
  setMenuStyle,
  setSidebarAccordion,
} from '../layout-config'
import type { MenuPosition, MenuStyle } from '../layout-config'
import {
  DEFAULT_COLOR,
  DEFAULT_RADIUS,
  DENSITY_KEY,
  FONT_SIZE_KEY,
  FONT_SIZE_OPTIONS,
  FORM_MODE_KEY,
  GLASS_KEY,
  NOTIF_PREFIX,
  PAGE_SIZE_KEY,
  RADIUS_KEY,
  SKINS,
  SKIN_KEY,
  TABS_BAR_KEY,
  THEME_PREFIX,
  type Density,
  type FontSize,
  type FormMode,
  applyDensity,
  applyGlass,
  applySkin,
  applyFontSize,
  applySettings,
  currentTheme,
  readBool,
  readColor,
  readDensity,
  readFontSize,
  readFormMode,
  readGlass,
  readPageSize,
  readRadius,
  readSkin,
  readTabsBar,
  CUSTOM_TOKENS_KEY,
  type Skin,
} from '../settings-init'

const FONT_SIZE_MAP: Record<FontSize, string> = {
  xs: 'settings.fontSize.xs',
  sm: 'settings.fontSize.sm',
  md: 'settings.fontSize.md',
  lg: 'settings.fontSize.lg',
  xl: 'settings.fontSize.xl',
}

const FONT_SIZE_ITEMS = (): Array<{ label: string; value: FontSize }> =>
  FONT_SIZE_OPTIONS.map((o) => ({ label: t(FONT_SIZE_MAP[o.value]), value: o.value }))

const SKIN_LABEL_KEYS: Record<Skin, string> = {
  '': 'settings.skin.default',
  violet: 'settings.skin.violet',
  emerald: 'settings.skin.emerald',
  rose: 'settings.skin.rose',
  amber: 'settings.skin.amber',
  graphite: 'settings.skin.graphite',
  teal: 'settings.skin.teal',
}

const SKIN_ITEMS = (): Array<{ label: string; value: Skin }> =>
  SKINS.map((s) => ({ label: t(SKIN_LABEL_KEYS[s]), value: s }))

const FORM_MODE_OPTIONS = (): Array<{ label: string; value: FormMode; desc: string }> => [
  {
    label: t('settings.formMode.dialog'),
    value: 'dialog',
    desc: t('settings.formMode.dialogDesc'),
  },
  {
    label: t('settings.formMode.drawer'),
    value: 'drawer',
    desc: t('settings.formMode.drawerDesc'),
  },
  { label: t('settings.formMode.page'), value: 'page', desc: t('settings.formMode.pageDesc') },
]

const DENSITY_OPTIONS = (): Array<{ label: string; value: Density }> => [
  { label: t('settings.density.compact'), value: 'compact' },
  { label: t('settings.density.default'), value: 'default' },
  { label: t('settings.density.large'), value: 'large' },
]

const PAGE_SIZE_OPTIONS = (): Array<{ label: string; value: string }> =>
  [5, 10, 20, 50].map((n) => ({
    label: t('settings.pageSizeItem', { count: n }),
    value: String(n),
  }))

const ROUTER_MODE_OPTIONS = (): Array<{ label: string; value: string }> => [
  { label: t('settings.general.routerModeHash'), value: 'hash' },
  { label: t('settings.general.routerModeHistory'), value: 'history' },
]

const MENU_STYLES_META: Array<{ value: MenuStyle; label: string }> = [
  { value: 'sidebar', label: 'menuStyleSidebar' },
  { value: 'menubar', label: 'menuStyleMenubar' },
  { value: 'navigation', label: 'menuStyleNavigation' },
]

/** 主题预设色板（theme 11 预设的常用子集，色值与 --oas-preset-* 一致） */
const PRIMARY_SWATCHES = [
  '#1677ff',
  '#2f54eb',
  '#722ed1',
  '#13c2c2',
  '#52c41a',
  '#faad14',
  '#fa541c',
  '#f5222d',
]
const MENU_POSITIONS_META: Array<{ value: MenuPosition; label: string }> = [
  { value: 'left', label: 'menuLeft' },
  { value: 'right', label: 'menuRight' },
  { value: 'top', label: 'menuTop' },
  { value: 'top-head', label: 'menuTopHead' },
]

/** 9 宫格菜单矩阵表头（位置列名） */
const MENU_MATRIX_HEADER = `<div class="menu-matrix-corner"></div>${MENU_POSITIONS_META.map(
  (p) => `<div class="menu-matrix-head">${t(`settings.general.${p.label}`)}</div>`,
).join('')}`

/** 9 宫格菜单矩阵行：行=形态、列=位置；sidebar+top 不可选（禁用） */
const MENU_MATRIX_ROWS = (): string =>
  MENU_STYLES_META.map(
    (s) =>
      `<div class="menu-matrix-rowlabel">${t(`settings.general.${s.label}`)}</div>${MENU_POSITIONS_META.map(
        (p) => {
          const ok = canPosition(s.value, p.value)
          return `<button type="button" class="menu-matrix-cell${ok ? '' : ' is-disabled'}" role="radio" data-style="${s.value}" data-position="${p.value}"${ok ? '' : ' disabled'} aria-label="${t(`settings.general.${s.label}`)} · ${t(`settings.general.${p.label}`)}"></button>`
        },
      ).join('')}`,
  ).join('')

/** 9 宫格菜单矩阵：行=形态、列=位置；sidebar+top 不可选（禁用），见 MENU_MATRIX_ROWS/HEADER */

const NOTIF_ROWS = (): Array<{ key: string; label: string }> => [
  { key: 'orders', label: t('settings.notif.orders') },
  { key: 'inventory', label: t('settings.notif.inventory') },
  { key: 'system', label: t('settings.notif.system') },
]
const NOTIF_CHANNELS = (): Array<{ key: string; label: string }> => [
  { key: 'inapp', label: t('settings.notif.inapp') },
  { key: 'email', label: t('settings.notif.email') },
]

const TAB_LAYOUT_OPTIONS = (): Array<{ label: string; value: string }> => [
  { label: t('settings.tabsLayout.horizontal'), value: 'horizontal' },
  { label: t('settings.tabsLayout.vertical'), value: 'vertical' },
]

function draw(el: HTMLElement): () => void {
  const tabsLayoutKey = 'oas-admin.settings.tabs-layout'
  const readTabLayout = (): 'horizontal' | 'vertical' =>
    localStorage.getItem(tabsLayoutKey) === 'vertical' ? 'vertical' : 'horizontal'
  const tabs = document.createElement('oas-tabs')
  tabs.setAttribute('data-testid', 'settings-tabs')
  tabs.setAttribute('id', 'settings-tabs')
  function setTabsLayout(layout: 'horizontal' | 'vertical'): void {
    // 用 oas-tabs 官方 tab-position（top/left/right）驱动 tab 位置布局——组件自动切换 internal class（vertical/left/right）
    if (layout === 'vertical') tabs.setAttribute('tab-position', 'left')
    else tabs.removeAttribute('tab-position')
  }
  setTabsLayout(readTabLayout())

  function panel(value: string): { node: HTMLDivElement; set: (html: string) => void } {
    const node = document.createElement('div')
    node.className = 'settings-panel'
    node.dataset.panel = value
    return {
      node,
      set: (html: string) => {
        node.innerHTML = html
      },
    }
  }

  const appearance = panel('appearance')
  const layout = panel('layout')
  const data = panel('data')
  const notification = panel('notification')

  el.innerHTML = `
    <div class="page settings-page">
      <div class="page-head">
        <div>
          <h1 class="page-title">${t('nav.settings')}</h1>
          <p class="page-subtitle">${t('settings.subtitle')}</p>
        </div>
        <oas-segmented id="settings-tabs-layout" data-testid="settings-tabs-layout" value="${readTabLayout()}" options='${JSON.stringify(TAB_LAYOUT_OPTIONS())}'></oas-segmented>
      </div>
      <oas-card class="settings-card"></oas-card>
    </div>`

  const card = el.querySelector<HTMLElement>('.settings-card')!
  card.appendChild(tabs)
  // 标准 oas-tabs 结构：内容作为 oas-tab-panel 子元素（slot 投射），oas-tabs 自动管理 tab 头部 + 面板显隐 + 位置（left/right）
  const defs = [
    { value: 'appearance', node: appearance.node, titleKey: 'settings.tab.appearance' },
    { value: 'layout', node: layout.node, titleKey: 'settings.tab.layout' },
    { value: 'data', node: data.node, titleKey: 'settings.tab.data' },
    { value: 'notification', node: notification.node, titleKey: 'settings.tab.notification' },
  ]
  for (const d of defs) {
    const tabPanel = document.createElement('oas-tab-panel')
    tabPanel.setAttribute('label', t(d.titleKey))
    tabPanel.setAttribute('value', d.value)
    tabPanel.appendChild(d.node)
    tabs.appendChild(tabPanel)
  }
  tabs.setAttribute('active', 'appearance')
  setTabsLayout(readTabLayout())

  const tabsLayout = el.querySelector<HTMLElement>('#settings-tabs-layout')!
  tabsLayout.addEventListener('oas-change', (e) => {
    const v = (e as CustomEvent<{ value: string }>).detail.value
    if (v !== 'vertical' && v !== 'horizontal') return
    // 即时生效的布局切换，无需 toast
    localStorage.setItem(tabsLayoutKey, v)
    setTabsLayout(v)
  })

  // 外观：主题色/圆角/字体大小/表格密度/主题编辑器/重置
  appearance.set(`
    <div class="setting-group">
      <div class="setting-row">
        <div>
          <div class="setting-label">${t('settings.appearance.primaryLabel')}</div>
          <div class="setting-hint">${t('settings.appearance.primaryHint')}</div>
        </div>
        <oas-color-picker portal="off" portal="off" data-testid="appearance-color" id="appearance-color" value="${readColor()}"></oas-color-picker>
      </div>
      <div class="setting-row">
        <div>
          <div class="setting-label">${t('settings.appearance.primaryLabel')}</div>
          <div class="setting-hint">${t('settings.appearance.swatchHint')}</div>
        </div>
        <oas-swatch-group data-testid="appearance-swatch" id="appearance-swatch" value="${readColor()}">
          ${PRIMARY_SWATCHES.map((c) => `<oas-swatch color="${c}"></oas-swatch>`).join('')}
        </oas-swatch-group>
      </div>
      <div class="setting-row">
        <div>
          <div class="setting-label">${t('settings.appearance.glassLabel')}</div>
          <div class="setting-hint">${t('settings.appearance.glassHint')}</div>
        </div>
        <oas-switch data-testid="appearance-glass" id="appearance-glass"${readGlass() ? ' checked' : ''}></oas-switch>
      </div>
      <div class="setting-row">
        <div>
          <div class="setting-label">${t('settings.appearance.skinLabel')}</div>
          <div class="setting-hint">${t('settings.appearance.skinHint')}</div>
        </div>
        <div class="radio-group inline" data-testid="skin-group" id="skin-group">
          ${SKIN_ITEMS()
            .map(
              (o) =>
                `<oas-radio name="skin" value="${o.value}"${readSkin() === o.value ? ' checked' : ''}>${o.label}</oas-radio>`,
            )
            .join('')}
        </div>
      </div>
    </div>
    <div class="setting-group">
      <div class="setting-row">
        <div>
          <div class="setting-label">${t('settings.appearance.radiusLabel')}</div>
          <div class="setting-hint">${t('settings.appearance.radiusHint')}</div>
        </div>
        <div class="radius-control">
          <oas-slider data-testid="appearance-radius" id="appearance-radius" min="1" max="12" step="1" value="${readRadius()}"></oas-slider>
          <span id="radius-value" class="mono">${readRadius()}px</span>
        </div>
      </div>
    </div>
    <div class="setting-group">
      <div class="setting-group-title">${t('settings.general.fontSizeTitle')}</div>
      <div class="radio-group inline" data-testid="font-size-group" id="font-size-group">
        ${FONT_SIZE_ITEMS()
          .map(
            (o) =>
              `<oas-radio name="fontSize" value="${o.value}"${readFontSize() === o.value ? ' checked' : ''}>${o.label}</oas-radio>`,
          )
          .join('')}
      </div>
    </div>
    <div class="setting-group">
      <div class="setting-group-title">${t('settings.general.densityTitle')}</div>
      <div class="radio-group inline" data-testid="density-group" id="density-group">
        ${DENSITY_OPTIONS()
          .map(
            (o) =>
              `<oas-radio name="density" value="${o.value}"${readDensity() === o.value ? ' checked' : ''}>${o.label}</oas-radio>`,
          )
          .join('')}
      </div>
    </div>
    <div class="setting-group">
      <div class="setting-group-title">${t('settings.appearance.themeEditorTitle')}</div>
      <div class="setting-hint">${t('settings.appearance.themeEditorHint')}</div>
      <oas-theme-editor data-testid="settings-theme-editor" id="settings-theme-editor"></oas-theme-editor>
    </div>
    <div class="setting-group">
      <oas-button data-testid="appearance-reset" type="default">${t('settings.appearance.reset')}</oas-button>
    </div>`)

  // 布局与导航：菜单形态矩阵（置顶）/多页签栏/路由模式（开发者选项，底部）
  layout.set(`
    <div class="setting-group">
      <div class="setting-label setting-group-title">${t('settings.general.menuStyleLabel')}</div>
      <div class="setting-hint">${t('settings.general.menuStyleHint')}</div>
      <div class="menu-matrix" data-testid="menu-matrix" role="radiogroup" aria-label="${t('settings.general.menuStyleLabel')}">
        ${MENU_MATRIX_HEADER}
        ${MENU_MATRIX_ROWS()}
      </div>
    </div>
    <div class="setting-group">
      <div class="setting-row">
        <div>
          <div class="setting-label">${t('settings.general.sidebarAccordionLabel')}</div>
          <div class="setting-hint">${t('settings.general.sidebarAccordionHint')}</div>
        </div>
        <oas-switch data-testid="sidebar-accordion-toggle"${readSidebarAccordion() ? ' checked' : ''}></oas-switch>
      </div>
    </div>
    <div class="setting-group">
      <div class="setting-row">
        <div>
          <div class="setting-label">${t('settings.general.tabsBarLabel')}</div>
          <div class="setting-hint">${t('settings.general.tabsBarHint')}</div>
        </div>
        <oas-switch data-testid="tabs-bar-toggle"${readTabsBar() ? ' checked' : ''}></oas-switch>
      </div>
    </div>
    <div class="setting-group">
      <div class="setting-row">
        <div>
          <div class="setting-label">${t('settings.general.routerModeLabel')}</div>
          <div class="setting-hint">${t('settings.general.routerModeHint')}</div>
        </div>
        <oas-select data-testid="router-mode" options='${JSON.stringify(ROUTER_MODE_OPTIONS())}' value="${routerMode()}"></oas-select>
      </div>
    </div>`)

  // 数据与列表：表单呈现方式/每页条数
  data.set(`
    <div class="setting-group">
      <div class="setting-group-title">${t('settings.general.formModeTitle')}</div>
      <div class="form-hint">${t('settings.general.formModeHint')}</div>
      <div class="radio-group" data-testid="form-mode-group" id="form-mode-group">
        ${FORM_MODE_OPTIONS()
          .map(
            (o) =>
              `<oas-radio name="formMode" value="${o.value}"${readFormMode() === o.value ? ' checked' : ''}><span class="radio-item"><span class="radio-label">${o.label}</span><span class="radio-desc">${o.desc}</span></span></oas-radio>`,
          )
          .join('')}
      </div>
    </div>
    <div class="setting-group">
      <div class="setting-row">
        <div>
          <div class="setting-label">${t('settings.general.pageSizeLabel')}</div>
          <div class="setting-hint">${t('settings.general.pageSizeHint')}</div>
        </div>
        <oas-select data-testid="page-size" options='${JSON.stringify(PAGE_SIZE_OPTIONS())}' value="${readPageSize()}"></oas-select>
      </div>
    </div>`)

  notification.set(`
    <div class="setting-group">
      <div class="setting-group-title">${t('settings.notif.title')}</div>
      <div class="notif-matrix" data-testid="notif-matrix" id="notif-matrix">
        <div class="notif-row notif-head">
          <span>${t('settings.notif.type')}</span>
          ${NOTIF_CHANNELS()
            .map((c) => `<span class="notif-col">${c.label}</span>`)
            .join('')}
        </div>
        ${NOTIF_ROWS()
          .map(
            (row) => `
          <div class="notif-row">
            <span class="notif-channel">${row.label}</span>
            ${NOTIF_CHANNELS()
              .map(
                (c) =>
                  `<span class="notif-col"><oas-switch data-testid="notif-${row.key}-${c.key}" data-key="${row.key}.${c.key}"${readBool(`${NOTIF_PREFIX + row.key}.${c.key}`, true) ? ' checked' : ''}></oas-switch></span>`,
              )
              .join('')}
          </div>`,
          )
          .join('')}
      </div>
    </div>`)

  const formModeGroup = data.node.querySelector<HTMLElement>('#form-mode-group')!
  const densityGroup = appearance.node.querySelector<HTMLElement>('#density-group')!
  const fontSizeGroup = appearance.node.querySelector<HTMLElement>('#font-size-group')!
  const pageSize = data.node.querySelector<HTMLElement>('[data-testid="page-size"]')!
  const tabsBarToggle = layout.node.querySelector<HTMLElement>('[data-testid="tabs-bar-toggle"]')!
  const notifMatrix = notification.node.querySelector<HTMLElement>('#notif-matrix')!
  const colorPicker = appearance.node.querySelector<HTMLElement>('#appearance-color')!
  const radiusSlider = appearance.node.querySelector<HTMLElement>('#appearance-radius')!
  const radiusValue = appearance.node.querySelector<HTMLElement>('#radius-value')!
  const resetBtn = appearance.node.querySelector<HTMLElement>('[data-testid="appearance-reset"]')!
  const themeEditor = appearance.node.querySelector<HTMLElement>('#settings-theme-editor')!

  // 主题编辑器：每次修改把 token 持久化，重启后由 settings-init.applyCustomTokens 重放
  themeEditor?.addEventListener('oas-change', (e) => {
    const { token, value } = (e as CustomEvent<{ token: string; value: string }>).detail
    if (typeof token !== 'string' || !token.startsWith('--')) return
    try {
      const raw = localStorage.getItem(CUSTOM_TOKENS_KEY)
      const map = raw ? (JSON.parse(raw) as Record<string, string>) : {}
      if (value == null || value === '') delete map[token]
      else map[token] = value
      localStorage.setItem(CUSTOM_TOKENS_KEY, JSON.stringify(map))
    } catch {
      /* ignore */
    }
  })

  formModeGroup.addEventListener('oas-change', (e) => {
    const radio = e.composedPath()[0] as HTMLElement
    if (!radio.hasAttribute('checked')) return
    const v = radio.getAttribute('value') as FormMode
    if (!v) return
    localStorage.setItem(FORM_MODE_KEY, v)
    message.success(t('common.saved'))
  })

  densityGroup.addEventListener('oas-change', (e) => {
    const radio = e.composedPath()[0] as HTMLElement
    if (!radio.hasAttribute('checked')) return
    const v = radio.getAttribute('value')
    if (!v) return
    localStorage.setItem(DENSITY_KEY, v)
    applyDensity()
    message.success(t('common.saved'))
  })

  fontSizeGroup.addEventListener('oas-change', (e) => {
    const radio = e.composedPath()[0] as HTMLElement
    if (!radio.hasAttribute('checked')) return
    const v = radio.getAttribute('value') as FontSize
    if (!v) return
    localStorage.setItem(FONT_SIZE_KEY, v)
    applyFontSize()
    message.success(t('common.saved'))
  })

  pageSize.addEventListener('oas-change', (e) => {
    const v = (e as CustomEvent<{ value: string }>).detail.value
    if (!v) return
    localStorage.setItem(PAGE_SIZE_KEY, v)
    message.success(t('common.saved'))
  })

  tabsBarToggle.addEventListener('oas-change', (e) => {
    const checked = (e as CustomEvent<{ checked: boolean }>).detail.checked
    localStorage.setItem(TABS_BAR_KEY, String(checked))
    applySettings()
    message.success(t('common.saved'))
  })

  appearance.node
    .querySelector<HTMLElement>('#appearance-glass')!
    .addEventListener('oas-change', (e) => {
      const checked = (e as CustomEvent<{ checked: boolean }>).detail.checked
      localStorage.setItem(GLASS_KEY, checked ? 'on' : 'off')
      applyGlass(checked)
      message.success(t('common.saved'))
    })

  layout.node
    .querySelector<HTMLElement>('[data-testid="router-mode"]')!
    .addEventListener('oas-change', (e) => {
      const mode = (e as CustomEvent<{ value: string }>).detail.value
      if (mode !== 'hash' && mode !== 'history') return
      if (mode === routerMode()) return
      // 切换会整页刷新，二次确认防误触
      modal.confirm({
        title: t('settings.general.routerModeConfirmTitle'),
        content: t('settings.general.routerModeConfirmContent'),
        okText: t('common.confirm'),
        cancelText: t('common.cancel'),
        onOk: () => applyRouterMode(mode),
      })
    })

  const matrix = layout.node.querySelector<HTMLElement>('[data-testid="menu-matrix"]')!
  const emitNavConfigChange = (): void => {
    window.dispatchEvent(new CustomEvent('oas:navconfig-change'))
  }
  const refreshMatrixMark = (): void => {
    const { style, position } = navConfig()
    matrix.querySelectorAll<HTMLElement>('.menu-matrix-cell').forEach((cell) => {
      cell.setAttribute(
        'aria-checked',
        String(cell.dataset.style === style && cell.dataset.position === position),
      )
    })
  }

  matrix.addEventListener('click', (e) => {
    const cell = (e.target as HTMLElement).closest<HTMLElement>('.menu-matrix-cell')
    if (!cell || cell.hasAttribute('disabled')) return
    const style = cell.dataset.style as MenuStyle
    const position = cell.dataset.position as MenuPosition
    if (!canPosition(style, position)) return
    setMenuStyle(style)
    setMenuPosition(position)
    refreshMatrixMark()
    emitNavConfigChange()
  })

  layout.node
    .querySelector<HTMLElement>('[data-testid="sidebar-accordion-toggle"]')!
    .addEventListener('oas-change', (e) => {
      const checked = (e as CustomEvent<{ checked: boolean }>).detail.checked
      setSidebarAccordion(checked)
      emitNavConfigChange()
    })

  refreshMatrixMark()

  notifMatrix.addEventListener('oas-change', (e) => {
    const sw = e.composedPath()[0] as HTMLElement
    const key = sw.getAttribute('data-key')
    if (!key) return
    const checked = (e as CustomEvent<{ checked: boolean }>).detail.checked
    localStorage.setItem(NOTIF_PREFIX + key, String(checked))
  })

  function applyColor(color: string): void {
    document.documentElement.style.setProperty('--oas-color-primary', color)
    localStorage.setItem(`${THEME_PREFIX}${currentTheme()}`, color)
  }

  // 自定义主色与皮肤互斥：写 inline 主色即回默认皮肤（皮肤的品牌色族让位）
  function onCustomColor(color: string): void {
    document.documentElement.removeAttribute('data-skin')
    localStorage.setItem(SKIN_KEY, '')
    syncSkinRadios('')
    applyColor(color)
  }

  colorPicker.addEventListener('oas-change', (e) => {
    const color = (e as CustomEvent<{ value: string }>).detail.value
    if (!color) return
    onCustomColor(color)
  })

  // 预设色板：一键切换（拾色器保留精确自定义，二者写同一 applyColor/持久化）
  const swatchGroup = appearance.node.querySelector<HTMLElement>('#appearance-swatch')!
  swatchGroup.addEventListener('oas-change', (e) => {
    const color = (e as CustomEvent<{ value: string }>).detail.value
    if (!color) return
    onCustomColor(color)
    swatchGroup.setAttribute('value', color)
  })

  // 皮肤切换：写 data-skin + 持久化；皮肤接管品牌色族，需清 inline 自定义主色
  const skinGroup = appearance.node.querySelector<HTMLElement>('#skin-group')!
  skinGroup.addEventListener('oas-change', (e) => {
    const value = (e as CustomEvent<{ value: string }>).detail.value as Skin
    if (value === '' || !value) return
    document.documentElement.style.removeProperty('--oas-color-primary')
    localStorage.removeItem(`${THEME_PREFIX}${currentTheme()}`)
    localStorage.setItem(SKIN_KEY, value)
    applySkin(value)
  })

  function syncSkinRadios(active: Skin): void {
    skinGroup.querySelectorAll('oas-radio').forEach((r) => {
      const v = r.getAttribute('value') ?? ''
      if (v === active) r.setAttribute('checked', '')
      else r.removeAttribute('checked')
    })
  }

  skinGroup.addEventListener('oas-change', (e) => {
    const radio = e.composedPath()[0] as HTMLElement
    if (!radio.hasAttribute('checked')) return
    const v = (radio.getAttribute('value') ?? '') as Skin
    localStorage.setItem(SKIN_KEY, v)
    document.documentElement.style.removeProperty('--oas-color-primary')
    localStorage.removeItem(`${THEME_PREFIX}${currentTheme()}`)
    applySkin(v)
    message.success(t('common.saved'))
  })
  radiusSlider.addEventListener('oas-change', (e) => {
    const value = (e as CustomEvent<{ value: number }>).detail.value
    const n = Number(value)
    if (!Number.isFinite(n)) return
    document.documentElement.style.setProperty('--oas-radius-md', `${n}px`)
    localStorage.setItem(RADIUS_KEY, String(n))
    radiusValue.textContent = `${n}px`
  })

  resetBtn.addEventListener('click', () => {
    localStorage.removeItem(`${THEME_PREFIX}light`)
    localStorage.removeItem(`${THEME_PREFIX}dark`)
    localStorage.removeItem(RADIUS_KEY)
    localStorage.removeItem(CUSTOM_TOKENS_KEY)
    localStorage.removeItem(SKIN_KEY)
    applySkin('')
    syncSkinRadios('')
    document.documentElement.style.removeProperty('--oas-color-primary')
    document.documentElement.style.removeProperty('--oas-radius-md')
    colorPicker.setAttribute('value', DEFAULT_COLOR)
    radiusSlider.setAttribute('value', String(DEFAULT_RADIUS))
    radiusValue.textContent = `${DEFAULT_RADIUS}px`
    ;(themeEditor as unknown as { reset?: () => void }).reset?.()
    message.success(t('settings.appearance.resetDone'))
  })

  const onThemeChange = (): void => {
    const theme = currentTheme()
    const cp = appearance.node.querySelector<HTMLElement>('#appearance-color')!
    cp.setAttribute('value', readColor())
    const sg = appearance.node.querySelector<HTMLElement>('#appearance-swatch')
    sg?.setAttribute('value', readColor())
    const stored = localStorage.getItem(`${THEME_PREFIX}${theme}`)
    if (stored) document.documentElement.style.setProperty('--oas-color-primary', stored)
    else document.documentElement.style.removeProperty('--oas-color-primary')
  }

  document.addEventListener('themechange', onThemeChange)

  return () => {
    document.removeEventListener('themechange', onThemeChange)
  }
}

/** 语言切换时整体重画设置中心（dispose 旧监听 → 清空 → 重建） */
export function render(el: HTMLElement): () => void {
  let dispose = draw(el)
  const off = onLocaleChange(() => {
    dispose()
    el.innerHTML = ''
    dispose = draw(el)
  })
  return () => {
    off()
    dispose()
  }
}
