import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Hono } from 'hono'
import { publishDir, upstreamBase } from './manifest.js'
import { findPojavexecAsset } from './pojavexec.js'
import { findRendererAsset } from './renderer.js'

export const routes = new Hono()

// GET /file/<lib>/<artifact>/<version>/<file>.jar
// 以及 /file/renderers/<renderer>/<version>/<abi>/<name>、/file/pojavexec/<version>/<abi>/<name>
routes.get('/file/*', async (c) => {
  let rel: string
  try {
    rel = decodeURIComponent(c.req.path.slice('/file/'.length))
  } catch {
    return c.json({ error: 'bad path' }, 400)
  }
  if (rel.includes('..')) return c.json({ error: 'bad path' }, 400)

  if (rel.startsWith('renderers/') || rel.startsWith('pojavexec/')) {
    // 仓内小文件（LICENSE 等）直接读本地；.so 走 Release 代理
    const local = await readFile(join(publishDir(), rel)).catch(() => null)
    if (local) {
      const type = rel.endsWith('.so') ? 'application/octet-stream' : 'text/plain; charset=utf-8'
      return new Response(local, {
        headers: { 'content-type': type, 'cache-control': 'public, max-age=86400' },
      })
    }
    const asset = rel.startsWith('renderers/')
      ? await findRendererAsset(rel)
      : await findPojavexecAsset(rel)
    if (!asset) return c.json({ error: 'not found', path: rel }, 404)
    const range = c.req.header('range')
    const upstream = await fetch(asset.url, {
      headers: range ? { range } : {},
      redirect: 'follow',
      signal: AbortSignal.timeout(90_000),
    }).catch(() => null)
    if (!upstream?.ok) {
      return c.json({ error: `upstream ${upstream?.status ?? 'unreachable'}`, path: rel }, 502)
    }
    const headers = new Headers({
      'content-type': 'application/octet-stream',
      'cache-control': 'public, max-age=86400',
    })
    for (const name of ['content-length', 'content-range', 'etag', 'last-modified', 'accept-ranges']) {
      const value = upstream.headers.get(name)
      if (value) headers.set(name, value)
    }
    return new Response(upstream.body, { status: upstream.status, headers })
  }

  if (!rel.endsWith('.jar')) return c.json({ error: 'not a jar path' }, 400)

  // 本地有 jar 就直接返回（自建部署 / 本地开发）；Vercel 上没有 publish/，走上游代理。
  // shortcut: 本地分支整文件读入内存，几百 MB 的 jar 需要改成流式输出。
  const local = await readFile(join(publishDir(), rel)).catch(() => null)
  if (local) {
    return new Response(local, {
      headers: { 'content-type': 'application/java-archive', 'cache-control': 'public, max-age=86400' },
    })
  }

  const range = c.req.header('range')
  const upstream = await fetch(`${upstreamBase()}/${rel}`, {
    headers: range ? { range } : {},
    signal: AbortSignal.timeout(30_000),
  }).catch(() => null)
  if (!upstream?.ok) {
    return c.json({ error: `upstream ${upstream?.status ?? 'unreachable'}`, path: rel }, 502)
  }

  const headers = new Headers({
    'content-type': 'application/java-archive',
    'cache-control': 'public, max-age=86400',
  })
  for (const name of ['content-length', 'content-range', 'etag', 'last-modified']) {
    const value = upstream.headers.get(name)
    if (value) headers.set(name, value)
  }
  return new Response(upstream.body, { status: upstream.status, headers })
})
