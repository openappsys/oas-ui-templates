import { expect, test } from '@playwright/test'

// 截图产物落 shots/（已 gitignore），仅人工核对视觉，不参与断言。
// 命名前缀 screen- 与 pm 模板 _shots.spec.ts 的 pm- 前缀模式一致。

test('screen 截图（1920×1080）', async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 })
  await page.goto('/screen.html')
  await page.waitForTimeout(2000) // 等地图 + 动画稳定
  await page.screenshot({ path: 'shots/screen.png' })
})

test('data-board 截图', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/')
  await page.getByTestId('login-name').locator('input').fill('张伟')
  await page.getByTestId('login-submit').click()
  await page.goto('#/data-board')
  await expect(page.locator('.page-title')).toHaveText('数据看板')
  await page.waitForTimeout(1500) // 等统计卡数字动画收尾
  await page.screenshot({ path: 'shots/data-board.png', fullPage: true })
  // stacked 面板在 app shell 内部滚动区底部，fullPage 截不到——元素级补拍
  const stacked = page.locator('oas-chart[type="stacked-bar"]')
  await stacked.scrollIntoViewIfNeeded()
  await stacked.screenshot({ path: 'shots/data-board-stacked.png' })
})
