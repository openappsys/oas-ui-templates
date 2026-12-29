/// <reference types="node" />
import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: 'e2e',
  timeout: 30_000,
  expect: { timeout: 10_000 },
  use: {
    baseURL: 'http://localhost:5879',
    locale: 'zh-CN',
    viewport: { width: 1366, height: 850 },
  },
  webServer: {
    // --bypass-lock：vite 8.4 项目级 command-lock 把用户自开 dev server 误判为冲突（e2e 独立端口并行）
    command: 'pnpm exec vite --port 5879 --strictPort --bypass-lock',
    url: 'http://localhost:5879',
    reuseExistingServer: !process.env.CI,
  },
})
