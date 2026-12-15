import { createHash } from 'node:crypto'
import { readdir, readFile } from 'node:fs/promises'
import { join, relative, sep } from 'node:path'
import { Hono } from 'hono'

export type Library = {
  name: string
  arch?: string
  downloads: { artifact: { path: string; url: string; sha1: string; size: number } }
  rules?: { action: 'allow'; os: { name: string; arch?: string } }[]
}

const NATIVE_OS = ['linux', 'windows', 'osx', 'macos', 'freebsd', 'android']

type Source = 'publish' | 'upstream' | 'none'

const TTL = 60_000

/** 仓库 raw 根，默认 GitHub raw；国内直连不通时由本服务代理。 */
export const repoRaw = () =>
  (
    process.env.REPO_RAW ??
    `https://raw.githubusercontent.com/${process.env.REPO ?? 'Qomicex-Public/Qomicex.Libraries'}/${process.env.BRANCH ?? 'main'}`
  ).replace(/\/+$/, '')

/** jar 与 manifest 的上游。 */
export const upstreamBase = () => (process.env.UPSTREAM_BASE ?? `${repoRaw()}/publish`).replace(/\/+$/, '')

/** 本地 publish 目录；Vercel 上没有该目录时走上游 manifest。 */
export const publishDir = () => process.env.PUBLISH_DIR ?? join(process.cwd(), 'publish')

// 与 workflow/manifest.sh 的 GROUP / os_for 保持一致
export const group = () => process.env.LIB_GROUP ?? 'org.lwjgl'

function osFor(classifier: string): string {
  if (classifier.includes('-windows')) return 'windows'
  if (classifier.includes('-osx') || classifier.includes('-macos')) return 'osx'
  if (classifier.includes('-freebsd')) return 'freebsd'
  if (classifier.includes('-android')) return 'android'
  if (classifier.includes('-linux')) return 'linux'
  return ''
}

function archForClassifier(classifier: string): string {
  if (!classifier.startsWith('natives-')) return ''
  const rest = classifier.slice('natives-'.length)
  const os = NATIVE_OS.find((o) => rest === o || rest.startsWith(o + '-'))
  return os && rest.length > os.length ? rest.slice(os.length + 1) : ''
}

async function walkJars(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => [])
  const out: string[] = []
  for (const e of entries) {
    const p = join(dir, e.name)
    if (e.isDirectory()) out.push(...(await walkJars(p)))
    else if (e.isFile() && e.name.endsWith('.jar')) out.push(p)
  }
  return out.sort()
}

/** 扫描 <lib>/<artifact>/<version>/<file>.jar，规则同 workflow/manifest.sh。 */
export async function scanManifest(dir = publishDir()): Promise<Library[]> {
  const libs: Library[] = []
  for (const file of await walkJars(dir)) {
    const rel = relative(dir, file).split(sep).join('/')
    const parts = rel.split('/')
    if (parts.length < 4) continue
    const [, artifact, version] = parts

    let base = artifact
    let classifier = ''
    if (artifact.includes('-natives-')) {
      base = artifact.slice(0, artifact.indexOf('-natives-'))
      classifier = 'natives-' + artifact.slice(artifact.lastIndexOf('-natives-') + '-natives-'.length)
    }
    const os = osFor(classifier)
    const arch = archForClassifier(classifier)
    const data = await readFile(file)

    libs.push({
      name: `${group()}:${base}:${version}${classifier ? `:${classifier}` : ''}`,
      downloads: {
        artifact: {
          path: rel,
          url: `${upstreamBase()}/${rel}`,
          sha1: createHash('sha1').update(data).digest('hex'),
          size: data.length,
        },
      },
      ...(os
        ? { rules: [{ action: 'allow' as const, os: { name: os, ...(arch ? { arch } : {}) } }] }
        : {}),
    })
  }
  return libs
}

/** publish/ 里没有 jar（例如 Vercel 构建产物不含 jar）时，退回上游 manifest。 */
async function fetchUpstream(): Promise<Library[] | null> {
  try {
    const res = await fetch(`${upstreamBase()}/manifest.json`, { signal: AbortSignal.timeout(8000) })
    if (!res.ok) return null
    const json = (await res.json()) as { libraries?: Library[] }
    return Array.isArray(json.libraries) ? json.libraries : null
  } catch {
    return null
  }
}

let cache: { at: number; libs: Library[]; source: Source } | null = null
let pending: Promise<{ at: number; libs: Library[]; source: Source }> | null = null

export async function load() {
  if (cache && Date.now() - cache.at < TTL) return cache
  if (!pending) {
    pending = (async () => {
      let libs = await scanManifest()
      let source: Source = 'publish'
      if (!libs.length) {
        libs = (await fetchUpstream()) ?? []
        source = libs.length ? 'upstream' : 'none'
      }
      cache = { at: Date.now(), libs, source }
      return cache
    })().finally(() => {
      pending = null
    })
  }
  return pending
}

/** classifier `natives-<os>-<arch>` 里取架构；优先读 `rules[].os.arch`。Java jar（无 classifier）返回空串。 */
export function archFor(lib: Library | string): string {
  const ruleArch = typeof lib === 'string' ? undefined : lib.rules?.find((r) => r.os?.arch)?.os.arch
  if (ruleArch) return ruleArch

  const name = typeof lib === 'string' ? lib : lib.name
  return archForClassifier(name.split(':')[3] ?? '')
}

/** 把下载地址改写成本服务的代理地址，客户端不用直连 GitHub raw。 */
export function withOrigin(libs: Library[], origin: string): Library[] {
  return libs.map((lib) => {
    const artifact = lib.downloads?.artifact
    if (!artifact?.path) return lib
    const arch = archFor(lib)
    return {
      ...lib,
      ...(arch ? { arch } : {}),
      downloads: { artifact: { ...artifact, url: `${origin}/file/${artifact.path}` } },
    }
  })
}

export const routes = new Hono()

routes.get('/api', (c) =>
  c.json({
    manifest: '/api/manifest.json',
    libraries: '/api/libraries?os=linux&arch=x64&q=lwjgl',
    adaptation: '/api/adaptation?os=freebsd&arch=arm64',
    renderer: '/api/renderer?os=android&arch=arm64',
    pojavexec: '/api/pojavexec?os=android&arch=arm64',
    runtime: '/api/runtime?os=android&arch=arm64&java=21',
    download: '/file/<path>',
    docs: '/api/docs',
    openapi: '/api/openapi.json',
    docIndex: '/api/docs/index.json',
  }),
)

routes.get('/api/manifest.json', async (c) => {
  const { libs, source } = await load()
  if (!libs.length) {
    return c.json(
      { error: 'no libraries', hint: `publish/ 为空，且上游 manifest 不可达：${upstreamBase()}/manifest.json` },
      503,
    )
  }
  c.header('x-libs-source', source)
  c.header('cache-control', 'public, max-age=60')
  return c.json({ libraries: withOrigin(libs, new URL(c.req.url).origin) })
})

routes.get('/api/libraries', async (c) => {
  const { libs, source } = await load()
  const os = c.req.query('os')?.toLowerCase()
  const arch = c.req.query('arch')?.toLowerCase()
  const q = c.req.query('q')
  const items = libs.filter(
    (lib) =>
      (!os || lib.rules?.some((r) => r.os.name === os)) &&
      (!arch || archFor(lib).toLowerCase() === arch) &&
      (!q || lib.name.includes(q)),
  )
  c.header('x-libs-source', source)
  c.header('cache-control', 'public, max-age=60')
  return c.json({ libraries: withOrigin(items, new URL(c.req.url).origin) })
})
