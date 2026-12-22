import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'

// 全量 import '@oas-ui/ui' 的教学型模版，预算按实际产物 + 余量设定（2026-09 收口时校准）。
// entry 2026-09-28 回落重定档 640→520KB：按需注册落地（registry.ts 66 组件子路径，
// 替代全量 import '@oas-ui/ui'），entry 实测 475.4KB gzip，预算留 ~9% 余量。
// dashboard/total 不变。
// entry 2.7.1→2.7.2 后浮层 portal 化设施随主链进入（上游默认 portal="on"），实测 594.3KB，
// 归因后按 ~8% 余量上调（520000 → 660000）
const BUDGETS = {
  entry: 660000,
  dashboard: 20480,
  total: 770100,
}

const ASSETS_DIR = 'dist/assets'

function format(bytes) {
  return `${(bytes / 1024).toFixed(1)} KB`
}

const files = readdirSync(ASSETS_DIR)
  .filter((name) => name.endsWith('.js'))
  .map((name) => {
    const raw = readFileSync(join(ASSETS_DIR, name))
    return { name, raw: raw.length, gzip: gzipSync(raw).length }
  })
  .sort((a, b) => b.gzip - a.gzip)

const entry = files.find((f) => !f.name.includes('dashboard'))
const dashboard = files.find((f) => f.name.includes('dashboard'))
const total = files.reduce((sum, f) => sum + f.gzip, 0)

let ok = true
const lines = []

function check(label, actual, budget) {
  lines.push(`${label}: ${format(actual)} / ${format(budget)}`)
  if (actual > budget) ok = false
}

check('entry', entry?.gzip ?? 0, BUDGETS.entry)
check('dashboard', dashboard?.gzip ?? 0, BUDGETS.dashboard)
check('total', total, BUDGETS.total)

for (const f of files) {
  lines.push(`  ${f.name} raw=${format(f.raw)} gzip=${format(f.gzip)}`)
}

lines.push(ok ? 'size budget OK' : 'size budget EXCEEDED')
console.log(lines.join('\n'))
process.exit(ok ? 0 : 1)
