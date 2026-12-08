import { readdir, readFile, stat } from 'node:fs/promises'
import { join, relative, sep } from 'node:path'
import { Hono } from 'hono'
import { repoRaw } from './manifest.js'

export type DocItem = { path: string; url: string; size: number }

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

function typeFor(rel: string): string {
  if (rel.endsWith('.md')) return 'text/markdown; charset=utf-8'
  if (rel.endsWith('.json')) return 'application/json; charset=utf-8'
  if (rel.endsWith('.html')) return 'text/html; charset=utf-8'
  return 'text/plain; charset=utf-8'
}

/** Vercel 上没有 docs/ 目录，用 GitHub tree API 列出仓库文档。 */
async function listUpstream(origin: string): Promise<DocItem[]> {
  const repo = process.env.REPO ?? 'Qomicex-Public/Qomicex.Libraries'
  const branch = process.env.BRANCH ?? 'main'
  const res = await fetch(
    `https://api.github.com/repos/${repo}/git/trees/${branch}?recursive=1`,
    { headers: { 'user-agent': 'libs-api' }, signal: AbortSignal.timeout(10_000) },
  ).catch(() => null)
  if (!res?.ok) return []
  const json = (await res.json()) as { tree?: { path: string; type: string; size?: number }[] }
  return (json.tree ?? [])
    .filter((t) => t.type === 'blob' && t.path.startsWith('docs/'))
    .map((t) => {
      const path = t.path.slice('docs/'.length)
      return { path, url: `${origin}/docs/${path}`, size: t.size ?? 0 }
    })
}

let cache: { at: number; items: DocItem[] } | null = null

export async function listDocs(origin: string): Promise<DocItem[]> {
  // 缓存里存的是不带 origin 的相对地址，避免预览域名串号
  if (cache && Date.now() - cache.at < TTL) return cache.items.map((i) => ({ ...i, url: `${origin}/docs/${i.path}` }))

  const local = await walk(docsDir())
  const items: DocItem[] = []
  for (const file of local) {
    const path = relative(docsDir(), file).split(sep).join('/')
    items.push({ path, url: `/docs/${path}`, size: (await stat(file)).size })
  }
  const result = items.length ? items : await listUpstream('')
  cache = { at: Date.now(), items: result }
  return result.map((i) => ({ ...i, url: `${origin}/docs/${i.path}` }))
}

export const routes = new Hono()

routes.get('/api/docs', async (c) => {
  const docs = await listDocs(new URL(c.req.url).origin)
  if (!docs.length) return c.json({ error: 'no docs', hint: `无法列出 ${repoRaw()}/docs` }, 502)
  c.header('cache-control', 'public, max-age=300')
  return c.json({ docs })
})

// GET /docs/<path>：仓库 docs/ 原文，不渲染 HTML
routes.get('/docs/*', async (c) => {
  let rel: string
  try {
    rel = decodeURIComponent(c.req.path.slice('/docs/'.length))
  } catch {
    return c.json({ error: 'bad path' }, 400)
  }
  if (!rel || rel.includes('..')) return c.json({ error: 'bad path' }, 400)

  const local = await readFile(join(docsDir(), rel)).catch(() => null)
  if (local) {
    return new Response(local, { headers: { 'content-type': typeFor(rel), 'cache-control': 'public, max-age=300' } })
  }

  const upstream = await fetch(`${repoRaw()}/docs/${rel}`, { signal: AbortSignal.timeout(15_000) }).catch(() => null)
  if (!upstream?.ok) {
    return c.json({ error: `upstream ${upstream?.status ?? 'unreachable'}`, path: rel }, 502)
  }
  return new Response(upstream.body, {
    headers: { 'content-type': typeFor(rel), 'cache-control': 'public, max-age=300' },
  })
})
