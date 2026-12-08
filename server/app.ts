import { Hono } from 'hono'
import { cors } from 'hono/cors'
import * as docs from './docs'
import * as libs from './libs'
import * as manifest from './manifest'

export const app = new Hono()

app.use('*', cors())
app.route('/', manifest.routes)
app.route('/', libs.routes)
app.route('/', docs.routes)

export default app
