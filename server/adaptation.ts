import { Hono } from 'hono'
import { group, load, withOrigin, type Library } from './manifest.js'

const OS_VALUES = ['linux', 'windows', 'osx', 'freebsd', 'android'] as const

// 启动器报上来的架构别名（uname -m / NDK ABI）归一成本仓库的 classifier 后缀
const ARCH_ALIAS: Record<string, string> = {
  x64: 'x64',
  x86_64: 'x64',
  amd64: 'x64',
  arm64: 'arm64',
  aarch64: 'arm64',
  'arm64-v8a': 'arm64',
  arm32: 'arm32',
  arm: 'arm32',
  armv7l: 'arm32',
  'armeabi-v7a': 'arm32',
  loongarch64: 'loongarch64',
  loong64: 'loongarch64',
}
const ARCH_VALUES = [...new Set(Object.values(ARCH_ALIAS))]

const LWJGL_VERSIONS = ['3.3.3', '3.4.1', '3.4.3']
const VERSION_VALUES = [...LWJGL_VERSIONS, 'legacy']

// MC 实际依赖的模块（1.21.x / 26.1–26.2 / 26.3+），其余自建产物（nanovg、opengles 等）不进适配列表
const MC_MODULES: Record<string, string[]> = {
  '3.3.3': [
    'lwjgl',
    'lwjgl-freetype',
    'lwjgl-glfw',
    'lwjgl-jemalloc',
    'lwjgl-openal',
    'lwjgl-opengl',
    'lwjgl-stb',
    'lwjgl-tinyfd',
  ],
  // 26.1 与 26.2 的并集（26.2 起多 shaderc/spvc/vma/vulkan；vulkan 只有 Java jar）；没有 sdl
  '3.4.1': [
    'lwjgl',
    'lwjgl-freetype',
    'lwjgl-glfw',
    'lwjgl-jemalloc',
    'lwjgl-openal',
    'lwjgl-opengl',
    'lwjgl-shaderc',
    'lwjgl-spvc',
    'lwjgl-stb',
    'lwjgl-tinyfd',
    'lwjgl-vma',
  ],
  '3.4.3': [
    'lwjgl',
    'lwjgl-freetype',
    'lwjgl-jemalloc',
    'lwjgl-openal',
    'lwjgl-opengl',
    'lwjgl-sdl',
    'lwjgl-shaderc',
    'lwjgl-spvc',
    'lwjgl-stb',
    'lwjgl-vma',
  ],
}

// MC ≤1.12.2：整个 LWJGL2 组都删掉（含 2.9.x 各 nightly 版本与 natives classifier）；core 的 remove.coordinates 支持 * glob
const LEGACY_REMOVE = ['org.lwjgl.lwjgl:*']

// lwjglx + LWJGL3 的四个 Java jar：1.12 的 version json 里没有 3.3.3 的 Java 侧
const LEGACY_JAVA = [
  'org.lwjgl:lwjgl-lwjglx:3.3.3',
  'org.lwjgl:lwjgl:3.3.3',
  'org.lwjgl:lwjgl-opengl:3.3.3',
  'org.lwjgl:lwjgl-openal:3.3.3',
  'org.lwjgl:lwjgl-glfw:3.3.3',
]

// 渲染器相关的环境变量按 renderer 挂在 rules 上，由启动器选择其中一个
const ANDROID_ENV: Env[] = [
  { rules: [{ renderer: 'gl4es' }], value: { LIBGL_ES: '3', LIBGL_GL: '21' } },
  { rules: [{ renderer: 'zink' }], value: { GALLIUM_DRIVER: 'zink', MESA_GL_VERSION_OVERRIDE: '3.3' } },
]

type Env = { rules: { renderer: string }[]; value: Record<string, string> }

type Remove = {
  group: string
  classifierKeep: string
  coordinates?: string[]
}

type Entry = {
  libraries: Library[]
  replace: Library[]
  remove: Remove
  jvm: string[]
  env: Env[]
}

const parts = (lib: Library) => lib.name.split(':')

function nativesFor(libs: Library[], version: string, classifier: string): Library[] {
  const suffix = `:${classifier}`
  const modules = MC_MODULES[version] ?? []
  return libs.filter((lib) => {
    const p = parts(lib)
    if (p.length !== 4 || p[2] !== version || !modules.includes(p[1]) || !lib.name.endsWith(suffix)) return false
    // Android 的 glfw 是 launcher 提供的纯 Java 替身，没有可用 natives；残留的坏包也不下发
    if (classifier.startsWith('natives-android-') && p[1] === 'lwjgl-glfw') return false
    return true
  })
}

function javaFor(libs: Library[], names: string[]): Library[] {
  const byName = new Map(libs.map((lib) => [lib.name, lib]))
  return names.map((name) => byName.get(name)).filter((lib): lib is Library => !!lib)
}

// 安卓没有桌面 GL，必须把 GL 调用接到渲染层；其余平台留空，由启动器按需覆盖
const jvmFor = (os: string) => (os === 'android' ? ['-Dorg.lwjgl.opengl.libname=${render_library}'] : [])

const envFor = (os: string): Env[] => (os === 'android' ? ANDROID_ENV : [])

// 上游 3.3.3 的 Platform 没有 FREEBSD 分支，core 的 Java jar 必须换成本仓库这份；
// 3.4.1 / 3.4.3 的上游 Java jar 已带 FREEBSD 分支，直接走 Maven 即可
function replaceFor(libs: Library[], version: string, os: string): Library[] {
  if (os !== 'freebsd' || version !== '3.3.3') return []
  return javaFor(libs, [`${group()}:lwjgl:${version}`])
}

// FreeBSD 3.3.3：MC 版本 json 里写的是旧版 3.3.1，同版本 8 个模块 Java jar 一起给，启动器按 group:artifact 取最高版本
function freebsd333JavaFor(libs: Library[], version: string, os: string): Library[] {
  if (os !== 'freebsd' || version !== '3.3.3') return []
  return javaFor(libs, (MC_MODULES['3.3.3'] ?? []).map((m) => `${group()}:${m}:${version}`))
}

export const routes = new Hono()

routes.get('/api/adaptation', async (c) => {
  const supported = { os: [...OS_VALUES], arch: ARCH_VALUES, version: VERSION_VALUES }
  const rawOs = c.req.query('os')?.trim().toLowerCase()
  const rawArch = c.req.query('arch')?.trim().toLowerCase()
  const only = c.req.query('version')?.trim()

  if (!rawOs || !rawArch) {
    return c.json({ error: `missing ${!rawOs ? 'os' : 'arch'}`, supported }, 400)
  }
  const os = (OS_VALUES as readonly string[]).includes(rawOs) ? rawOs : ''
  if (!os) return c.json({ error: `unknown os: ${rawOs}`, supported }, 400)
  const arch = ARCH_ALIAS[rawArch]
  if (!arch) return c.json({ error: `unknown arch: ${rawArch}`, supported }, 400)
  if (only && !VERSION_VALUES.includes(only)) {
    return c.json({ error: `unknown version: ${only}`, availableVersions: VERSION_VALUES }, 400)
  }

  const { libs, source } = await load()
  const classifier = `natives-${os}-${arch}`
  const origin = new URL(c.req.url).origin
  const versions: Record<string, Entry> = {}

  for (const version of LWJGL_VERSIONS) {
    if (only && only !== version) continue
    const natives = nativesFor(libs, version, classifier)
    if (!natives.length) continue
    // Android 的 lwjgl-glfw 用纯 Java 替身 jar（lwjgl-glfw-classes）：
    // libraries 里加替身；replace 里按官方坐标 org.lwjgl:lwjgl-glfw:<ver> 做同坐标覆盖（启动器不需要额外删/改逻辑）
    const glfwStub = os === 'android' ? javaFor(libs, [`${group()}:lwjgl-glfw-classes:${version}`]) : []
    const glfwReplace =
      os === 'android' ? glfwStub.map((lib) => ({ ...lib, name: `${group()}:lwjgl-glfw:${version}` })) : []
    versions[version] = {
      // 替身同时用两个坐标给出：glfw-classes（新坐标，追加）和 lwjgl-glfw（同坐标覆盖），不依赖启动器理解哪个字段
      libraries: withOrigin([...natives, ...freebsd333JavaFor(libs, version, os), ...glfwStub, ...glfwReplace], origin),
      replace: withOrigin([...replaceFor(libs, version, os), ...glfwReplace], origin),
      remove: { group: group(), classifierKeep: classifier },
      jvm: jvmFor(os),
      env: envFor(os),
    }
  }

  if (!only || only === 'legacy') {
    const natives = nativesFor(libs, '3.3.3', classifier)
    if (natives.length) {
      const legacyJava =
        os === 'android'
          ? [...LEGACY_JAVA.filter((n) => n !== `${group()}:lwjgl-glfw:3.3.3`), `${group()}:lwjgl-glfw-classes:3.3.3`]
          : LEGACY_JAVA
      versions.legacy = {
        libraries: withOrigin([...natives, ...javaFor(libs, legacyJava)], origin),
        replace: [],
        remove: {
          group: group(),
          classifierKeep: classifier,
          coordinates: LEGACY_REMOVE,
        },
        jvm: jvmFor(os),
        env: envFor(os),
      }
    }
  }

  if (!Object.keys(versions).length) {
    const available = [
      ...new Set(libs.map((lib) => parts(lib)[3]).filter((x): x is string => !!x && x.startsWith('natives-'))),
    ].sort()
    return c.json({ error: 'no artifacts', os, arch, classifier, available }, 404)
  }

  c.header('x-libs-source', source)
  c.header('cache-control', 'public, max-age=60')
  return c.json({ platform: { os, arch, classifier }, versions })
})
