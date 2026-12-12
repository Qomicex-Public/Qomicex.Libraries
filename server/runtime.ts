import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Hono } from 'hono'

type Part = { name: 'universal' | 'bin'; abi?: string; file: string; sha1: string; size: number }
type Runtime = { java: number; version: string; tag: string; parts: Part[] }
type Index = { source?: string; license?: string; runtimes: Runtime[] }

// 启动器报上来的架构（uname -m / NDK ABI）归一成发布资产的 abi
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
const ARCH_VALUES = [...new Set(Object.values(ARCH_ALIAS))]

const runtimeDir = () => process.env.RUNTIME_DIR ?? join(process.cwd(), 'runtime')
export const runtimeRepo = () => process.env.REPO ?? 'Qomicex-Public/Qomicex.Libraries'

let cache: { at: number; index: Index } | null = null

async function loadIndex(): Promise<Index> {
  if (cache && Date.now() - cache.at < 60_000) return cache.index
  const index = JSON.parse(await readFile(join(runtimeDir(), 'index.json'), 'utf8')) as Index
  cache = { at: Date.now(), index }
  return index
}

const abisOf = (rt: Runtime) => [...new Set(rt.parts.filter((p) => p.abi).map((p) => p.abi as string))]

export const routes = new Hono()

routes.get('/api/runtime', async (c) => {
  const os = (c.req.query('os') ?? 'android').trim().toLowerCase()
  const rawArch = c.req.query('arch')?.trim().toLowerCase()
  const rawJava = c.req.query('java')?.trim()

  // 桌面平台的 JDK 走系统包（FreeBSD pkg / Debian apt / macOS pkg），我们不托管
  if (os !== 'android') {
    return c.json({ error: `no runtime for os: ${os}`, hint: '桌面平台请用系统安装的 JDK' }, 404)
  }

  const arch = rawArch ? ARCH_ALIAS[rawArch] : ''
  if (rawArch && !arch) return c.json({ error: `unknown arch: ${rawArch}`, supported: ARCH_VALUES }, 400)

  const { runtimes, source, license } = await loadIndex()
  const list = runtimes.map((rt) => ({ java: rt.java, version: rt.version, archs: abisOf(rt) }))
  c.header('x-runtime-source', 'publish-index')
  c.header('cache-control', 'public, max-age=300')

  if (!rawJava) return c.json({ os, runtimes: list, source, license })

  const java = Number(rawJava)
  if (!Number.isInteger(java)) return c.json({ error: `bad java: ${rawJava}` }, 400)

  const rt = runtimes.find((r) => r.java === java)
  if (!rt) {
    return c.json({ error: `no runtime for java ${java}`, available: list.map((r) => r.java) }, 404)
  }
  if (!arch) return c.json({ os, java: rt.java, version: rt.version, archs: abisOf(rt), source, license })

  const universal = rt.parts.filter((p) => p.name === 'universal')
  const bins = rt.parts.filter((p) => p.name === 'bin' && p.abi === arch)
  if (!bins.length) {
    return c.json({ error: `no ${arch} build for java ${java}`, available: abisOf(rt) }, 404)
  }

  const origin = new URL(c.req.url).origin
  return c.json({
    os,
    arch,
    java: rt.java,
    version: rt.version,
    // universal 是架构无关的部分，bin-<abi> 是原生库，两者解到同一个目录才是完整 JRE
    parts: [...universal, ...bins].map((p) => ({
      name: p.name,
      ...(p.abi ? { abi: p.abi } : {}),
      url: `${origin}/runtime/${p.file}`,
      sha1: p.sha1,
      size: p.size,
    })),
    extract: { into: `jre-${rt.java}`, parts: ['universal', 'bin'] },
    source,
    license,
  })
})

// 转发 GitHub Release 资产（国内直连 release 很慢），透传 Range 方便断点续传
routes.get('/runtime/*', async (c) => {
  let file: string
  try {
    file = decodeURIComponent(c.req.path.slice('/runtime/'.length))
  } catch {
    return c.json({ error: 'bad path' }, 400)
  }
  if (!/^[A-Za-z0-9._-]+$/.test(file)) return c.json({ error: 'bad file name' }, 400)

  const { runtimes } = await loadIndex()
  const rt = runtimes.find((r) => r.parts.some((p) => p.file === file))
  if (!rt) return c.json({ error: `unknown runtime asset: ${file}` }, 404)

  const upstream = `https://github.com/${runtimeRepo()}/releases/download/${rt.tag}/${file}`
  const range = c.req.header('range')
  const res = await fetch(upstream, {
    headers: range ? { range } : {},
    redirect: 'follow',
    signal: AbortSignal.timeout(90_000),
  }).catch(() => null)
  if (!res?.ok) {
    return c.json({ error: `upstream ${res?.status ?? 'unreachable'}`, file }, 502)
  }

  const headers = new Headers({
    'content-type': 'application/octet-stream',
    'cache-control': 'public, max-age=86400',
  })
  for (const name of ['content-length', 'content-range', 'etag', 'last-modified', 'accept-ranges']) {
    const value = res.headers.get(name)
    if (value) headers.set(name, value)
  }
  return new Response(res.body, { status: res.status, headers })
})
