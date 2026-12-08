import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, extname, join } from 'node:path'
import { Hono } from 'hono'
import { spec } from './openapi.js'

const require = createRequire(import.meta.url)
const assetsDir = () => dirname(require.resolve('swagger-ui-dist/package.json'))

const TYPES: Record<string, string> = {
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.png': 'image/png',
  '.map': 'application/json; charset=utf-8',
}

const PAGE = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Qomicex Libraries API</title>
<link rel="stylesheet" href="/api/docs/assets/swagger-ui.css">
<style>body{margin:0}</style>
</head>
<body>
<div id="swagger-ui"></div>
<script src="/api/docs/assets/swagger-ui-bundle.js"></script>
<script src="/api/docs/assets/swagger-ui-standalone-preset.js"></script>
<script>
SwaggerUIBundle({
  url: '/api/openapi.json',
  dom_id: '#swagger-ui',
  deepLinking: true,
  tryItOutEnabled: true,
  presets: [SwaggerUIBundle.presets.apis, SwaggerUIStandalonePreset],
  layout: 'StandaloneLayout'
})
</script>
</body>
</html>`

export const routes = new Hono()

routes.get('/api/openapi.json', (c) => c.json(spec))

routes.get('/api/docs', (c) => {
  c.header('cache-control', 'public, max-age=300')
  return c.html(PAGE)
})

// swagger-ui-dist 的静态资源从 node_modules 直接读，避免依赖 CDN
routes.get('/api/docs/assets/:file', async (c) => {
  const file = c.req.param('file')
  if (!/^[\w.-]+$/.test(file)) return c.json({ error: 'bad asset' }, 400)
  const data = await readFile(join(assetsDir(), file)).catch(() => null)
  if (!data) return c.json({ error: `missing asset: ${file}` }, 404)
  return new Response(data, {
    headers: {
      'content-type': TYPES[extname(file)] ?? 'application/octet-stream',
      'cache-control': 'public, max-age=86400',
    },
  })
})
