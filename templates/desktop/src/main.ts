import './analytics'
// theme 为纯 CSS 副作用入口：2.7.1 后上游已补 index.d.ts 类型声明，不再需要 ts-expect-error
import '@oas-ui/theme'
import '@oas-ui/theme/skins.css'
import '@oas-ui/theme/glass.css'
import '@oas-ui/icons'
import '@oas-ui/icons/register'
import '@oas-ui/ui/data/card'
import '@oas-ui/ui/data/table'
import '@oas-ui/ui/data/chart'
import '@oas-ui/ui/form/slider'
import '@oas-ui/ui/basic/button'
import '@oas-ui/ui/basic/tag'
import '@oas-ui/ui/basic/icon'
import '@oas-ui/ui/form/input'
import '@oas-ui/ui/form/switch'
import '@oas-ui/ui/feedback/empty'
import '@oas-ui/ui/feedback/modal'
import './styles/app.css'

import { mountApp } from './app'

mountApp(document.querySelector<HTMLDivElement>('#app')!)
