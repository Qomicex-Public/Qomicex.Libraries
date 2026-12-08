import { readdir, readFile, stat } from 'node:fs/promises'
import { join, relative, sep } from 'node:path'
import { Hono } from 'hono'
import { marked } from 'marked'
import { repoRaw } from './manifest.js'

export type DocItem = { path: string; url: string; raw: string; size: number }

const TTL = 600_000

/** 本地 docs 目录；Vercel 上没有时走上游索引。 */
const docsDir = () => process.env.DOCS_DIR ?? join(process.cwd(), 'docs')

async function walk(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => [])
  const out: string[] = []
  for (const e of entries) {
    const p = join(dir, e.name)
    if (e.isDirectory()) out.push(...(await walk(p)))
    else if (e.isFile()) out.push(p)
  }
  return out.sort()
}

/** Vercel 上没有 docs/ 目录时，用 GitHub tree API 列出仓库文档。 */
async function listUpstream(): Promise<DocItem[]> {
  const repo = process.env.REPO ?? 'Qomicex-Public/Qomicex.Libraries'
  const branch = process.env.BRANCH ?? 'main'
  const res = await fetch(`https://api.github.com/repos/${repo}/git/trees/${branch}?recursive=1`, {
    headers: { 'user-agent': 'libs-api' },
    signal: AbortSignal.timeout(10_000),
  }).catch(() => null)
  if (!res?.ok) return []
  const json = (await res.json()) as { tree?: { path: string; type: string; size?: number }[] }
  return (json.tree ?? [])
    .filter((t) => t.type === 'blob' && t.path.startsWith('docs/'))
    .map((t) => ({ path: t.path.slice('docs/'.length), url: '', raw: '', size: t.size ?? 0 }))
}

let cache: { at: number; items: DocItem[] } | null = null

export async function listDocs(origin: string): Promise<DocItem[]> {
  // 缓存里存相对地址，避免预览域名串号
  if (!cache || Date.now() - cache.at >= TTL) {
    const local = await walk(docsDir())
    const items: DocItem[] = []
    for (const file of local) {
      const path = relative(docsDir(), file).split(sep).join('/')
      items.push({ path, url: '', raw: '', size: (await stat(file)).size })
    }
    cache = { at: Date.now(), items: items.length ? items : await listUpstream() }
  }
  return cache.items.map((i) => ({
    ...i,
    url: `${origin}/docs/${i.path}`,
    raw: `${origin}/docs/${i.path}?raw=1`,
  }))
}

async function readDoc(rel: string): Promise<string | null> {
  const local = await readFile(join(docsDir(), rel), 'utf8').catch(() => null)
  if (local !== null) return local
  const upstream = await fetch(`${repoRaw()}/docs/${rel}`, { signal: AbortSignal.timeout(15_000) }).catch(() => null)
  return upstream?.ok ? upstream.text() : null
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

const CSS = `
:root{--fg:#1f2328;--muted:#59636e;--bg:#fff;--side:#f6f8fa;--line:#d1d9e0;--link:#0969da;--code:#f6f8fa}
@media(prefers-color-scheme:dark){:root{--fg:#e6edf3;--muted:#9198a1;--bg:#0d1117;--side:#151b23;--line:#3d444d;--link:#4493f8;--code:#151b23}}
*{box-sizing:border-box}
body{margin:0;font:16px/1.65 -apple-system,BlinkMacSystemFont,"Segoe UI","Noto Sans SC",sans-serif;color:var(--fg);background:var(--bg)}
.layout{display:flex;min-height:100vh}
aside{width:240px;flex:none;border-right:1px solid var(--line);background:var(--side);padding:20px 16px;position:sticky;top:0;height:100vh;overflow:auto}
.brand{font-weight:600;font-size:15px;text-decoration:none;color:var(--fg);display:block;margin-bottom:16px}
nav a{display:block;padding:5px 9px;border-radius:6px;color:var(--muted);text-decoration:none;font-size:14px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
nav a:hover{background:rgba(127,127,127,.12);color:var(--fg)}
nav a.active{background:rgba(9,105,218,.12);color:var(--link);font-weight:500}
main{flex:1;min-width:0;padding:32px 48px 80px;max-width:900px}
article h1{font-size:28px;margin:.2em 0 .6em;line-height:1.3}
article h2{font-size:22px;margin:1.6em 0 .5em;border-bottom:1px solid var(--line);padding-bottom:.3em}
article h3{font-size:18px;margin:1.4em 0 .4em}
article a{color:var(--link)}
article code{background:var(--code);padding:.15em .35em;border-radius:4px;font-size:.9em;font-family:ui-monospace,SFMono-Regular,Consolas,monospace}
article pre{background:var(--code);padding:14px 16px;border-radius:8px;overflow:auto;border:1px solid var(--line)}
article pre code{background:none;padding:0;font-size:13px}
article table{border-collapse:collapse;width:100%;margin:1em 0;font-size:14px;display:block;overflow:auto}
article th,article td{border:1px solid var(--line);padding:7px 12px;text-align:left}
article th{background:var(--side);font-weight:600}
article blockquote{margin:1em 0;padding:.2em 1em;border-left:4px solid var(--line);color:var(--muted)}
footer{margin-top:48px;padding-top:16px;border-top:1px solid var(--line);font-size:13px;color:var(--muted)}
footer a{color:var(--muted)}
@media(max-width:760px){.layout{display:block}aside{width:auto;height:auto;position:static;border-right:0;border-bottom:1px solid var(--line)}main{padding:20px}}
`

function page(title: string, docs: DocItem[], current: string, body: string): string {
  const nav = docs
    .map((d) => `<a href="/docs/${esc(d.path)}"${d.path === current ? ' class="active"' : ''}>${esc(d.path)}</a>`)
    .join('')
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} · Qomicex Libraries</title>
<style>${CSS}</style>
</head>
<body>
<div class="layout">
<aside>
<a class="brand" href="/docs">Qomicex Libraries</a>
<nav>${nav}</nav>
</aside>
<main>
<article>${body}</article>
<footer><a href="/docs/${esc(current)}?raw=1">原始 Markdown</a> · <a href="/api">API</a></footer>
</main>
</div>
</body>
</html>`
}

export const routes = new Hono()

routes.get('/api/docs/index.json', async (c) => {
  const docs = await listDocs(new URL(c.req.url).origin)
  if (!docs.length) return c.json({ error: 'no docs', hint: `无法列出 ${repoRaw()}/docs` }, 502)
  c.header('cache-control', 'public, max-age=300')
  return c.json({ docs })
})

routes.get('/docs', async (c) => {
  const docs = await listDocs(new URL(c.req.url).origin)
  return docs.length ? c.redirect(`/docs/${docs[0].path}`) : c.text('no docs', 404)
})

// GET /docs/<path>：渲染成 HTML 文档页；带 ?raw=1 返回 Markdown 原文
routes.get('/docs/*', async (c) => {
  let rel: string
  try {
    rel = decodeURIComponent(c.req.path.slice('/docs/'.length))
  } catch {
    return c.json({ error: 'bad path' }, 400)
  }
  if (!rel || rel.includes('..')) return c.json({ error: 'bad path' }, 400)

  const markdown = await readDoc(rel)
  if (markdown === null) return c.json({ error: `doc not found: ${rel}` }, 404)

  if (c.req.query('raw') !== undefined) {
    return new Response(markdown, {
      headers: { 'content-type': 'text/markdown; charset=utf-8', 'cache-control': 'public, max-age=300' },
    })
  }

  const title = markdown.match(/^#\s+(.+)$/m)?.[1]?.trim() ?? rel
  const docs = await listDocs(new URL(c.req.url).origin)
  const html = marked.parse(markdown, { async: false }) as string
  return c.html(page(title, docs, rel, html))
})
