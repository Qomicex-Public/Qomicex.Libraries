import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Hono } from 'hono'

export type RendererFile = { name: string; asset: string; sha1: string; size: number }
export type RendererEntry = {
  renderer: string
  version: string
  os: string
  release: string
  env: Record<string, string>
  license: { name: string; url: string }
  abis: Record<string, RendererFile[]>
}
type Index = { renderers: RendererEntry[] }

const ABIS = ['arm64', 'arm32', 'x64', 'x86']
const ARCH_ALIAS: Record<string, string> = {
  arm64: 'arm64',
  aarch64: 'arm64',
  'arm64-v8a': 'arm64',
  arm32: 'arm32',
  arm: 'arm32',
  armv7l: 'arm32',
  'armeabi-v7a': 'arm32',
  x64: 'x64',
  x86_64: 'x64',
  amd64: 'x64',
  x86: 'x86',
  i386: 'x86',
  i686: 'x86',
}

const rendererDir = () => process.env.RENDERER_DIR ?? join(process.cwd(), 'renderer')
export const rendererRepo = () => process.env.REPO ?? 'Qomicex-Public/Qomicex.Libraries'

let cache: { at: number; index: Index } | null = null

export async function loadRendererIndex(): Promise<Index> {
  if (cache && Date.now() - cache.at < 60_000) return cache.index
  const index = await readFile(join(rendererDir(), 'index.json'), 'utf8')
    .then((raw) => JSON.parse(raw) as Index)
    .catch(() => ({ renderers: [] }) as Index)
  cache = { at: Date.now(), index }
  return index
}

/** 把 `/file/renderers/<renderer>/<version>/<abi>/<name>` 映射到 Release 资产 URL。 */
export async function findRendererAsset(rel: string): Promise<{ url: string } | null> {
  const p = rel.split('/')
  if (p.length !== 5 || p[0] !== 'renderers') return null
  const [, renderer, version, abi, name] = p
  const { renderers } = await loadRendererIndex()
  const r = renderers.find((x) => x.renderer === renderer && x.version === version)
  const f = r?.abis?.[abi]?.find((x) => x.name === name)
  if (!r || !f) return null
  return { url: `https://github.com/${rendererRepo()}/releases/download/${r.release}/${f.asset}` }
}

export const routes = new Hono()

routes.get('/api/renderer', async (c) => {
  const osQ = c.req.query('os')?.trim().toLowerCase()
  const archQ = c.req.query('arch')?.trim().toLowerCase()
  const rendererQ = c.req.query('renderer')?.trim()
  const origin = new URL(c.req.url).origin
  const index = await loadRendererIndex()
  const arch = archQ ? ARCH_ALIAS[archQ] : undefined

  const data: {
    renderer: string
    version: string
    abi: string
    files: { name: string; url: string; sha1: string; size: number }[]
    env: Record<string, string>
    license: { name: string; url: string }
  }[] = []

  // 未知 os/arch/renderer 一律返回空数组（200），不要 404
  if (!archQ || arch) {
    for (const r of index.renderers) {
      if (osQ && r.os.toLowerCase() !== osQ) continue
      if (rendererQ && r.renderer !== rendererQ) continue
      for (const abi of ABIS) {
        if (arch && abi !== arch) continue
        const files = r.abis?.[abi]
        if (!files?.length) continue
        data.push({
          renderer: r.renderer,
          version: r.version,
          abi,
          files: files.map((f) => ({
            name: f.name,
            url: `${origin}/file/renderers/${r.renderer}/${r.version}/${abi}/${f.name}`,
            sha1: f.sha1,
            size: f.size,
          })),
          env: r.env,
          license: r.license,
        })
      }
    }
  }

  c.header('cache-control', 'public, max-age=60')
  return c.json({ data })
})
