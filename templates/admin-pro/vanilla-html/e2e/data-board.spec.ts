import { expect, test, type Page } from '@playwright/test'

async function noConsoleErrors(page: Page): Promise<string[]> {
  const errors: string[] = []
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text())
  })
  page.on('pageerror', (err) => errors.push(String(err)))
  return errors
}

async function login(page: Page): Promise<void> {
  await page.goto('/')
  await page.getByTestId('login-name').locator('input').fill('张伟')
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('stat-visits')).toBeVisible()
}

test('数据看板：渲染统计卡、多种图表与进度条', async ({ page }) => {
  const errors = await noConsoleErrors(page)
  await login(page)
  await page.goto('#/data-board')
  await expect(page.locator('.page-title')).toHaveText('数据看板')
  await expect(page.getByTestId('anim-orders')).toBeVisible()
  await expect(page.getByTestId('anim-gmv')).toBeVisible()
  await expect(page.getByTestId('stat-users')).toBeVisible()
  await expect(page.getByTestId('stat-conversion')).toBeVisible()
  await expect(page.getByTestId('board-progress-order')).toBeVisible()
  await expect(page.getByTestId('board-progress-revenue')).toBeVisible()
  await expect(page.getByTestId('board-progress-users')).toBeVisible()
  await expect(page.locator('oas-chart')).toHaveCount(3)

  // 常驻数据标签（options.label）：bar 柱顶 6、pie 扇区外置 3、stacked 段内 12
  // （3 系列×4 组；段高 20px / 扇区角 15° 守卫对 board 数据量级恒成立）
  await expect(page.locator('oas-chart[type="bar"] .data-label')).toHaveCount(6)
  await expect(page.locator('oas-chart[type="pie"] .data-label')).toHaveCount(3)
  await expect(page.locator('oas-chart[type="stacked-bar"] .data-label.on-shape')).toHaveCount(12)
  expect(errors).toEqual([])
})
