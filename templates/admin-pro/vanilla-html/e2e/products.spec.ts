import { expect, test, type Page } from '@playwright/test'
import { openNavItem } from './helpers'

async function noConsoleErrors(page: Page): Promise<string[]> {
  const errors: string[] = []
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text())
  })
  page.on('pageerror', (err) => errors.push(String(err)))
  return errors
}

async function login(page: Page, name: string, role: 'admin' | 'viewer'): Promise<void> {
  await page.goto('/')
  await page.getByTestId('login-name').locator('input').fill(name)
  if (role === 'viewer') {
    await page.getByTestId('login-role').click()
    await page.getByText('访客（只读）').click()
  }
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('stat-visits')).toBeVisible()
}

async function setLocal(page: Page, key: string, value: string): Promise<void> {
  await page.evaluate(([k, v]) => localStorage.setItem(k as string, v as string), [
    key,
    value,
  ] as const)
}

test('admin 商品管理：卡片/列表双视图切换，列表含开关与操作列', async ({ page }) => {
  const errors = await noConsoleErrors(page)
  await login(page, '张伟', 'admin')
  await openNavItem(page, '业务', '商品管理')
  await expect(page.getByTestId('product-grid')).toContainText('无线降噪耳机')
  await expect(page.getByTestId('product-view')).toHaveAttribute('value', 'cards')

  await page.getByTestId('product-view').getByText('列表').click()
  await expect(page.getByTestId('product-view')).toHaveAttribute('value', 'table')
  await expect(page.getByTestId('product-table')).toBeVisible()
  await expect(page.getByTestId('product-table')).toContainText('无线降噪耳机')
  expect(await page.evaluate(() => localStorage.getItem('oas-admin.products-view'))).toBe('table')

  await page.getByTestId('product-view').getByText('卡片').click()
  await expect(page.getByTestId('product-view')).toHaveAttribute('value', 'cards')
  await expect(page.getByTestId('product-grid')).toBeVisible()
  expect(errors).toEqual([])
})

test('admin 商品管理：price/stock 行内编辑——双击进入编辑、校验拦截非法值、oas-edit 持久化', async ({
  page,
}) => {
  await login(page, '张伟', 'admin')
  await openNavItem(page, '业务', '商品管理')
  await page.getByTestId('product-view').getByText('列表').click()
  await expect(page.getByTestId('product-table')).toBeVisible()

  // 合法值：双击 price 单元格 → 编辑态输入 → Enter 提交 → oas-edit 持久化后单元格重渲染
  const priceCell = page.getByTestId('product-table').locator('[data-col="price"]').first()
  await priceCell.dblclick()
  const editor = priceCell.locator('input').first()
  await expect(editor).toBeVisible()
  await editor.fill('9876.5')
  await editor.press('Enter')
  // toast 3s 存活窗口内先断言（announcer+toast 双元素含同文本，用 .first() 防 strict violation）
  await expect(page.getByText('已保存').first()).toBeVisible()
  // oas-edit → updateProduct → 持久化 → refresh 重渲染
  await expect(priceCell).toContainText('9,876.5')

  // 非法值：validate 拦截（price 必须 >0），编辑不提交、Esc 退出后单元格保持原值
  const stockCell = page.getByTestId('product-table').locator('[data-col="stock"]').first()
  const stockBefore = (await stockCell.innerText()).trim()
  await stockCell.dblclick()
  const stockEditor = stockCell.locator('input').first()
  await expect(stockEditor).toBeVisible()
  await stockEditor.fill('-3')
  await stockEditor.press('Enter')
  // 校验失败：编辑器不收编（仍在编辑态），无保存提示
  await expect(stockEditor).toBeVisible()
  await stockEditor.press('Escape')
  await expect(stockCell).toContainText(stockBefore)
})

test('admin 商品管理：dialog 模式下新建表单以对话框呈现', async ({ page }) => {
  const errors = await noConsoleErrors(page)
  await login(page, '张伟', 'admin')
  await setLocal(page, 'oas-admin.form-mode', 'dialog')
  await openNavItem(page, '业务', '商品管理')
  await page.getByTestId('product-create').click()
  await expect(page.getByTestId('product-dialog')).toHaveAttribute('visible', '')
  await page.getByTestId('pf-save').click()
  await expect(page.locator('.error-text')).toContainText('请输入商品名称')
  await expect(page.getByTestId('product-dialog')).toHaveAttribute('visible', '')
  expect(errors).toEqual([])
})

test('admin 商品管理：page 模式下新建跳转整页表单', async ({ page }) => {
  const errors = await noConsoleErrors(page)
  await login(page, '张伟', 'admin')
  await setLocal(page, 'oas-admin.form-mode', 'page')
  await openNavItem(page, '业务', '商品管理')
  await expect(page.getByTestId('product-create')).toBeVisible()
  await page.getByTestId('product-create').click()
  await expect(page).toHaveURL(/#\/products\/edit$/)
  await expect(page.getByTestId('pe-page-header')).toBeVisible()
  await page.getByTestId('pe-save').click()
  await expect(page.locator('.error-text')).toContainText('请输入商品名称')
  expect(errors).toEqual([])
})

test('设置中心：通用页切换表单呈现方式写入 localStorage', async ({ page }) => {
  const errors = await noConsoleErrors(page)
  await login(page, '张伟', 'admin')
  await openNavItem(page, '系统', '设置中心')
  // 表单呈现方式在「数据与列表」tab
  await page.getByTestId('settings-tabs').getByText('数据与列表', { exact: true }).click()
  await expect(page.getByTestId('settings-tabs')).toHaveAttribute('active', 'data')
  await page.getByTestId('form-mode-group').getByText('对话框').click()
  expect(await page.evaluate(() => localStorage.getItem('oas-admin.form-mode'))).toBe('dialog')
  // 密度与字号在「外观」tab
  await page.getByTestId('settings-tabs').getByText('外观', { exact: true }).click()
  await expect(page.getByTestId('settings-tabs')).toHaveAttribute('active', 'appearance')
  await page.getByTestId('density-group').getByText('紧凑').click()
  expect(await page.evaluate(() => localStorage.getItem('oas-admin.settings.table-density'))).toBe(
    'compact',
  )
  await page.getByTestId('font-size-group').getByText('特大').click()
  expect(await page.evaluate(() => localStorage.getItem('oas-admin.settings.font-size'))).toBe('xl')
  expect(errors).toEqual([])
})

test('设置中心：关闭多页签栏立即生效，再开启恢复', async ({ page }) => {
  const errors = await noConsoleErrors(page)
  await login(page, '张伟', 'admin')

  await openNavItem(page, '业务', '订单管理')
  await expect(page.locator('#page-tabs')).toBeVisible()

  await openNavItem(page, '系统', '设置中心')
  // 多页签栏在「布局与导航」tab
  await page.getByTestId('settings-tabs').getByText('布局与导航', { exact: true }).click()
  await expect(page.getByTestId('settings-tabs')).toHaveAttribute('active', 'layout')
  await page.getByTestId('tabs-bar-toggle').click()
  expect(await page.evaluate(() => localStorage.getItem('oas-admin.settings.tabs-bar'))).toBe(
    'false',
  )
  await expect(page.locator('.tabs-bar')).toBeHidden()

  await openNavItem(page, '业务', '订单管理')
  await expect(page.locator('.tabs-bar')).toBeHidden()
  await expect(page.locator('#view')).toContainText('订单管理')

  await openNavItem(page, '系统', '设置中心')
  await page.getByTestId('settings-tabs').getByText('布局与导航', { exact: true }).click()
  await page.getByTestId('tabs-bar-toggle').click()
  expect(await page.evaluate(() => localStorage.getItem('oas-admin.settings.tabs-bar'))).toBe(
    'true',
  )
  await expect(page.locator('.tabs-bar')).toBeVisible()

  expect(errors).toEqual([])
})

test('设置中心：字号较大档位写入 localStorage 且 reload 后保持选中', async ({ page }) => {
  const errors = await noConsoleErrors(page)
  await login(page, '张伟', 'admin')
  await openNavItem(page, '系统', '设置中心')
  // 字号在「外观」tab
  await page.getByTestId('settings-tabs').getByText('外观', { exact: true }).click()
  await expect(page.getByTestId('settings-tabs')).toHaveAttribute('active', 'appearance')
  await page.getByTestId('font-size-group').getByText('较大').click()
  expect(await page.evaluate(() => localStorage.getItem('oas-admin.settings.font-size'))).toBe('lg')
  await page.reload()
  await page.getByTestId('settings-tabs').getByText('外观', { exact: true }).click()
  await expect(page.getByTestId('settings-tabs')).toHaveAttribute('active', 'appearance')
  await expect(page.locator('#font-size-group oas-radio[checked]')).toContainText('较大')
  await page.getByTestId('font-size-group').getByText('特大').click()
  expect(await page.evaluate(() => localStorage.getItem('oas-admin.settings.font-size'))).toBe('xl')
  expect(errors).toEqual([])
})

test('设置中心：外观页主题色即时作用于 --oas-color-primary', async ({ page }) => {
  const errors = await noConsoleErrors(page)
  await login(page, '张伟', 'admin')
  await openNavItem(page, '系统', '设置中心')
  await page.getByTestId('settings-tabs').getByText('外观', { exact: true }).click()
  const picker = page.getByTestId('appearance-color')
  await picker.locator('[part="trigger"]').click()
  // color-picker portal="off"：色板原位渲染（回退态）
  await picker.locator('[part="preset"]').nth(1).click()
  const primary = await page.evaluate(() =>
    document.documentElement.style.getPropertyValue('--oas-color-primary'),
  )
  expect(primary).toMatch(/^#[0-9a-f]{6}$/i)
  expect(errors).toEqual([])
})

test('viewer 可访问设置中心（不限角色）', async ({ page }) => {
  const errors = await noConsoleErrors(page)
  await login(page, '李四', 'viewer')
  await page.goto('/#/settings')
  await expect(page.getByTestId('settings-tabs')).toBeVisible()
  expect(errors).toEqual([])
})

async function openProductsTable(page: Page): Promise<void> {
  await openNavItem(page, '业务', '商品管理')
  await expect(page.getByTestId('product-view')).toBeVisible()
  if ((await page.getByTestId('product-view').getAttribute('value')) !== 'table') {
    await page.getByTestId('product-view').getByText('列表').click()
  }
  await expect(page.getByTestId('product-table')).toBeVisible()
}

test('admin 商品管理：表格多选批量删除', async ({ page }) => {
  const errors = await noConsoleErrors(page)
  await login(page, '张伟', 'admin')
  await openProductsTable(page)
  const table = page.getByTestId('product-table')

  await table.locator('tr[data-key="1"] input[type="checkbox"]').check()
  await table.locator('tr[data-key="2"] input[type="checkbox"]').check()
  await expect(page.getByTestId('product-batch-bar')).toContainText('已选 2 项')
  await expect(page.getByTestId('product-batch-delete')).toBeEnabled()

  await page.getByTestId('product-batch-delete').click()
  await expect(
    page.locator('[data-testid="product-batch-del-pop"][open] [part="ok"]'),
  ).toBeVisible()
  await page.locator('[data-testid="product-batch-del-pop"][open] [part="ok"]').click()
  await expect(table).not.toContainText('无线降噪耳机')
  await expect(table).not.toContainText('智能手表')
  await expect(page.getByTestId('product-batch-bar')).toBeHidden()
  expect(errors).toEqual([])
})

test('admin 商品管理：批量上架/下架翻转选中项', async ({ page }) => {
  const errors = await noConsoleErrors(page)
  await login(page, '张伟', 'admin')
  await openProductsTable(page)
  const table = page.getByTestId('product-table')

  await table.locator('tr[data-key="4"] input[type="checkbox"]').check()
  await page.getByTestId('product-batch-list').click()
  await expect(table.locator('tr[data-key="4"] oas-switch')).toHaveAttribute('checked', '')

  await table.locator('tr[data-key="1"] input[type="checkbox"]').check()
  await page.getByTestId('product-batch-unlist').click()
  await expect(table.locator('tr[data-key="1"] oas-switch')).not.toHaveAttribute('checked')
  expect(errors).toEqual([])
})

test('admin 商品管理：列设置显隐列并持久化', async ({ page }) => {
  const errors = await noConsoleErrors(page)
  await login(page, '张伟', 'admin')
  await openProductsTable(page)
  const table = page.getByTestId('product-table')

  await page.getByTestId('product-columns').click()
  await expect(page.getByTestId('product-columns-modal')).toHaveAttribute('visible', '')
  await page.getByTestId('product-columns-price').locator('input').uncheck()
  await expect(table.locator('th[data-key="price"]')).toHaveCount(0)
  await expect(table).not.toContainText('价格')
  await page.getByTestId('product-columns-close').click()
  expect(await page.evaluate(() => localStorage.getItem('oas-admin.products.columns'))).toBe(
    JSON.stringify(['name', 'category', 'stock', 'status', 'action']),
  )

  await page.reload()
  await openProductsTable(page)
  await expect(page.getByTestId('product-table').locator('th[data-key="price"]')).toHaveCount(0)
  expect(errors).toEqual([])
})
