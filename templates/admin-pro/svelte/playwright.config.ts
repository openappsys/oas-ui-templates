import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: 'e2e',
  timeout: 30_000,
  // 本地与 CI 统一开重试：全量并行下的负载时序 flaky（动画/网络 mock 抖动）不应污染结果；真回归会被同用例多轮复跑暴露`n  retries: 1,
  // 全量并行下机器负载会拉长保存/刷新链路，5s 缺省被击穿（2.5.7 升级实测），放宽到 10s
  expect: { timeout: 10_000 },
  use: {
    baseURL: 'http://localhost:5192',
    // 全局模拟 zh-CN：默认按中文跑断言，i18n/入口语言相关用例单独用 test.use({ locale: 'en-US' }) 覆盖
    locale: 'zh-CN',
  },
  webServer: {
    // --bypass-lock：vite 8.4 项目级 command-lock 把用户自开 dev server 误判为冲突（e2e 独立端口并行）
    command: 'pnpm exec vite --port 5192 --strictPort --bypass-lock',
    url: 'http://localhost:5192',
    reuseExistingServer: !process.env.CI,
  },
})
