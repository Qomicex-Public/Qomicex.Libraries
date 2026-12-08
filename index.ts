// Vercel 零配置入口：放在仓库根，导出 Hono app 即可。
import { Hono } from 'hono'
import { cors } from 'hono/cors'
import * as docs from './api/docs'
import * as libs from './api/libs'
import * as manifest from './api/manifest'

const app = new Hono()

app.use('*', cors())
app.route('/', manifest.routes)
app.route('/', libs.routes)
app.route('/', docs.routes)

export default app
