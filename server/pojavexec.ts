import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Hono } from 'hono'

export type PojavexecFile = { name: string; asset: string; sha1: string; size: number }
export type PojavexecLicense = { name: string; url: string; note?: string }
export type PojavexecVersion = {
  version: string
  release: string
  source?: string
  commit?: string
  license?: PojavexecLicense
  abis: Record<string, PojavexecFile[]>
}
type Index = { license?: PojavexecLicense; versions: PojavexecVersion[] }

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

const pojavexecDir = () => process.env.POJAVEXEC_DIR ?? join(process.cwd(), 'pojavexec')
export const pojavexecRepo = () => process.env.REPO ?? 'Qomicex-Public/Qomicex.Libraries'

let cache: { at: number; index: Index } | null = null

export async function loadPojavexecIndex(): Promise<Index> {
  if (cache && Date.now() - cache.at < 60_000) return cache.index
  const index = await readFile(join(pojavexecDir(), 'index.json'), 'utf8')
    .then((raw) => {
      const parsed = JSON.parse(raw) as Partial<Index>
      return { license: parsed.license, versions: Array.isArray(parsed.versions) ? parsed.versions : [] } as Index
    })
    .catch(() => ({ versions: [] }) as Index)
  cache = { at: Date.now(), index }
  return index
}

/** 把 `/file/pojavexec/<version>/<abi>/<name>` 映射到 Release 资产 URL。 */
export async function findPojavexecAsset(rel: string): Promise<{ url: string } | null> {
  const p = rel.split('/')
  if (p.length !== 4 || p[0] !== 'pojavexec') return null
  const [, version, abi, name] = p
  const { versions } = await loadPojavexecIndex()
  const v = versions.find((x) => x.version === version)
  const f = v?.abis?.[abi]?.find((x) => x.name === name)
  if (!v || !f) return null
  return { url: `https://github.com/${pojavexecRepo()}/releases/download/${v.release}/${f.asset}` }
}

export const routes = new Hono()

routes.get('/api/pojavexec', async (c) => {
  const osQ = c.req.query('os')?.trim().toLowerCase()
  const archQ = c.req.query('arch')?.trim().toLowerCase()
  const origin = new URL(c.req.url).origin
  const index = await loadPojavexecIndex()
  const arch = archQ ? ARCH_ALIAS[archQ] : undefined

  const data: {
    abi: string
    version: string
    files: { name: string; url: string; sha1: string; size: number }[]
    license?: PojavexecLicense
    source?: string
  }[] = []

  // 未知 os/arch 一律返回空数组（200），不要 404
  if ((!osQ || osQ === 'android') && (!archQ || arch)) {
    for (const v of index.versions) {
      for (const abi of ABIS) {
        if (arch && abi !== arch) continue
        const files = v.abis?.[abi]
        if (!files?.length) continue
        data.push({
          abi,
          version: v.version,
          files: files.map((f) => ({
            name: f.name,
            url: `${origin}/file/pojavexec/${v.version}/${abi}/${f.name}`,
            sha1: f.sha1,
            size: f.size,
          })),
          license: v.license ?? index.license,
          source: v.source,
        })
      }
    }
  }

  c.header('cache-control', 'public, max-age=60')
  return c.json({ data })
})
