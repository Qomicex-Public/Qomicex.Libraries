import { Hono } from 'hono'
import { spec } from './openapi.js'

// 静态资源在 public/swagger/（拷自 swagger-ui-dist），由 Vercel 静态托管，函数运行时读不到 node_modules 里的非代码文件。
const PAGE = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Qomicex Libraries API</title>
<link rel="stylesheet" href="/swagger/swagger-ui.css">
<style>body{margin:0}</style>
</head>
<body>
<div id="swagger-ui"></div>
<script src="/swagger/swagger-ui-bundle.js"></script>
<script src="/swagger/swagger-ui-standalone-preset.js"></script>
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
