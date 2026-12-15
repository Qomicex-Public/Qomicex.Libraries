// Vercel 入口：必须在本文件里 import hono，框架预设才能识别。
import { Hono } from 'hono'
import { cors } from 'hono/cors'
import * as adaptation from './server/adaptation.js'
import * as docs from './server/docs.js'
import * as libs from './server/libs.js'
import * as manifest from './server/manifest.js'
import * as pojavexec from './server/pojavexec.js'
import * as renderer from './server/renderer.js'
import * as runtime from './server/runtime.js'
import * as swagger from './server/swagger.js'

const app = new Hono()

app.use('*', cors())
app.route('/', manifest.routes)
app.route('/', adaptation.routes)
app.route('/', renderer.routes)
app.route('/', pojavexec.routes)
app.route('/', runtime.routes)
app.route('/', libs.routes)
app.route('/', docs.routes)
app.route('/', swagger.routes)

export default app
