// 自检：bun server/selfcheck.ts（或 npm run check）
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import app from '../index.js'

const root = await mkdtemp(join(tmpdir(), 'libs-api-'))
process.env.PUBLISH_DIR = root
process.env.DOCS_DIR = join(root, 'docs')

const body = 'not-a-real-jar'
const javaRel = 'lwjgl/lwjgl/3.5.0/lwjgl-3.5.0.jar'
const loongRel = 'lwjgl/lwjgl-natives-linux-loongarch64/3.5.0/lwjgl-natives-linux-loongarch64-3.5.0.jar'
const x64Rel = 'lwjgl/lwjgl-natives-linux-x64/3.5.0/lwjgl-natives-linux-x64-3.5.0.jar'
const freebsdRel = 'lwjgl/lwjgl-natives-freebsd-arm64/3.3.3/lwjgl-natives-freebsd-arm64-3.3.3.jar'
const freebsd341Rel = 'lwjgl/lwjgl-natives-freebsd-arm64/3.4.1/lwjgl-natives-freebsd-arm64-3.4.1.jar'
const loong341Rel = 'lwjgl/lwjgl-natives-linux-loongarch64/3.4.1/lwjgl-natives-linux-loongarch64-3.4.1.jar'
const androidRel = 'lwjgl/lwjgl-natives-android-arm64/3.4.3/lwjgl-natives-android-arm64-3.4.3.jar'
const android333Rel = 'lwjgl/lwjgl-natives-android-arm64/3.3.3/lwjgl-natives-android-arm64-3.3.3.jar'
const androidGlfw333Rel = 'lwjgl/lwjgl-glfw-natives-android-arm64/3.3.3/lwjgl-glfw-natives-android-arm64-3.3.3.jar'
const glfwStub333Rel = 'lwjgl/lwjgl-glfw-classes/3.3.3/lwjgl-glfw-classes-3.3.3.jar'
const core333Rel = 'lwjgl/lwjgl/3.3.3/lwjgl-3.3.3.jar'
const core341Rel = 'lwjgl/lwjgl/3.4.1/lwjgl-3.4.1.jar'
const lwjglxRel = 'lwjgl/lwjgl-lwjglx/3.3.3/lwjgl-lwjglx-3.3.3.jar'
// FreeBSD 3.3.3 补齐全套 8 个模块 Java jar（core 已单独列出）
const freebsd333Jars = [
  core333Rel,
  ...['freetype', 'glfw', 'jemalloc', 'openal', 'opengl', 'stb', 'tinyfd'].map(
    (m) => `lwjgl/lwjgl-${m}/3.3.3/lwjgl-${m}-3.3.3.jar`,
  ),
]
for (const rel of [
  javaRel,
  loongRel,
  x64Rel,
  freebsdRel,
  freebsd341Rel,
  loong341Rel,
  androidRel,
  android333Rel,
  androidGlfw333Rel,
  glfwStub333Rel,
  core341Rel,
  lwjglxRel,
  ...freebsd333Jars,
]) {
  await mkdir(dirname(join(root, rel)), { recursive: true })
  await writeFile(join(root, rel), body)
}
const md = '# ports\n'
await mkdir(join(root, 'docs'), { recursive: true })
await writeFile(join(root, 'docs', 'ports.md'), md)

const origin = 'http://test'
const json = async (path: string) => (await app.request(origin + path)).json()

const manifest = (await json('/api/manifest.json')) as any
assert.equal(manifest.libraries.length, 20)
const byPath = (p: string) => manifest.libraries.find((l: any) => l.downloads.artifact.path === p)
const loong = byPath(loongRel)
const x64 = byPath(x64Rel)
const java = byPath(javaRel)
assert.equal(loong.name, 'org.lwjgl:lwjgl:3.5.0:natives-linux-loongarch64')
assert.equal(loong.arch, 'loongarch64')
assert.equal(x64.arch, 'x64')
assert.equal(java.arch, undefined)
assert.equal(java.rules, undefined)
assert.equal(loong.downloads.artifact.size, Buffer.byteLength(body))
assert.equal(loong.downloads.artifact.sha1, createHash('sha1').update(body).digest('hex'))
assert.equal(loong.downloads.artifact.url, `${origin}/file/${loongRel}`)
assert.deepEqual(loong.rules, [{ action: 'allow', os: { name: 'linux', arch: 'loongarch64' } }])

const count = async (qs: string) => ((await json(`/api/libraries${qs}`)) as any).libraries.length
assert.equal(await count('?os=linux'), 3)
assert.equal(await count('?os=windows'), 0)
assert.equal(await count('?arch=loongarch64'), 2)
assert.equal(await count('?arch=x64'), 1)
assert.equal(await count('?arch=ARM64'), 5) // 大小写不敏感
assert.equal(await count('?arch=arm64'), 5)
assert.equal(await count('?os=linux&arch=x64&q=lwjgl'), 1)

// manifest 的 natives 条目在 rules[].os 里带 arch；Java jar 没有 rules
const freebsd = byPath(freebsdRel)
assert.deepEqual(freebsd.rules, [{ action: 'allow', os: { name: 'freebsd', arch: 'arm64' } }])
assert.equal(freebsd.arch, 'arm64')
assert.equal(byPath(core333Rel).rules, undefined)
assert.equal(byPath(lwjglxRel).rules, undefined)

// /api/adaptation
const fb = (await json('/api/adaptation?os=freebsd&arch=arm64')) as any
assert.equal(fb.platform.classifier, 'natives-freebsd-arm64')
assert.equal(fb.versions['3.3.3'].libraries.length, 9) // natives + 8 个 3.3.3 Java jar
assert.equal(fb.versions['3.3.3'].libraries[0].name, 'org.lwjgl:lwjgl:3.3.3:natives-freebsd-arm64')
assert.deepEqual(
  fb.versions['3.3.3'].libraries.slice(1).map((l: any) => l.name),
  [
    'org.lwjgl:lwjgl:3.3.3',
    'org.lwjgl:lwjgl-freetype:3.3.3',
    'org.lwjgl:lwjgl-glfw:3.3.3',
    'org.lwjgl:lwjgl-jemalloc:3.3.3',
    'org.lwjgl:lwjgl-openal:3.3.3',
    'org.lwjgl:lwjgl-opengl:3.3.3',
    'org.lwjgl:lwjgl-stb:3.3.3',
    'org.lwjgl:lwjgl-tinyfd:3.3.3',
  ],
)
assert.ok(fb.versions['3.3.3'].libraries.every((l: any) => !l.name.includes('lwjgl-glfw-classes') && !l.name.includes('lwjglx')))
assert.deepEqual(fb.versions['3.3.3'].replace, fb.versions['3.3.3'].libraries.slice(1))
assert.equal(fb.versions['3.3.3'].remove.classifierKeep, 'natives-freebsd-arm64')
assert.deepEqual(fb.versions['3.3.3'].jvm, [])
assert.deepEqual(Object.keys(fb.versions), ['3.3.3', '3.4.1', 'legacy'])
assert.equal(fb.versions['3.4.1'].libraries.length, 1)
assert.equal(fb.versions['3.4.1'].libraries[0].name, 'org.lwjgl:lwjgl:3.4.1:natives-freebsd-arm64')
assert.deepEqual(fb.versions['3.4.1'].replace, []) // 3.4.1 上游 Java jar 已带 FreeBSD
assert.equal(fb.versions['3.4.1'].remove.classifierKeep, 'natives-freebsd-arm64')
assert.equal(fb.versions['3.4.3'], undefined)
assert.equal(fb.versions.legacy.libraries.length, 6) // 1 natives + lwjglx + core/glfw/openal/opengl Java jar
assert.deepEqual(fb.versions.legacy.remove.coordinates, ['org.lwjgl.lwjgl:*'])
assert.equal(fb.versions.legacy.remove.pattern, undefined)

const fb341 = (await json('/api/adaptation?os=freebsd&arch=arm64&version=3.4.1')) as any
assert.deepEqual(Object.keys(fb341.versions), ['3.4.1']) // 过滤生效，不带 legacy
assert.equal(fb341.versions['3.4.1'].libraries.length, 1)
assert.deepEqual(fb341.versions['3.4.1'].replace, [])

const loong341 = (await json('/api/adaptation?os=linux&arch=loongarch64')) as any
assert.deepEqual(Object.keys(loong341.versions), ['3.4.1']) // 没有 3.3.3 natives → 无 legacy
assert.equal(loong341.versions['3.4.1'].libraries[0].name, 'org.lwjgl:lwjgl:3.4.1:natives-linux-loongarch64')

const alias = (await json('/api/adaptation?os=freebsd&arch=aarch64')) as any
assert.equal(alias.platform.arch, 'arm64')

const android = (await json('/api/adaptation?os=android&arch=arm64&version=3.4.3')) as any
assert.equal(android.versions['3.4.3'].libraries.length, 1)
assert.deepEqual(android.versions['3.4.3'].jvm, ['-Dorg.lwjgl.opengl.libname=${render_library}'])
assert.ok(android.versions['3.4.3'].env.some((e: any) => e.rules[0].renderer === 'gl4es'))
assert.equal(android.versions.legacy, undefined)

// Android 的 glfw 没有 natives：即使 publish 里有残留也不下发
const androidAll = (await json('/api/adaptation?os=android&arch=arm64')) as any
assert.deepEqual(Object.keys(androidAll.versions), ['3.3.3', '3.4.3', 'legacy'])
assert.deepEqual(
  androidAll.versions['3.3.3'].libraries.map((l: any) => l.name),
  ['org.lwjgl:lwjgl:3.3.3:natives-android-arm64', 'org.lwjgl:lwjgl-glfw-classes:3.3.3', 'org.lwjgl:lwjgl-glfw:3.3.3'],
)
assert.equal(androidAll.versions['3.3.3'].remove.coordinates, undefined)
const glfwReplace = androidAll.versions['3.3.3'].replace
assert.equal(glfwReplace.length, 1)
assert.equal(glfwReplace[0].name, 'org.lwjgl:lwjgl-glfw:3.3.3')
assert.ok(glfwReplace[0].downloads.artifact.url.endsWith('/lwjgl-glfw-classes/3.3.3/lwjgl-glfw-classes-3.3.3.jar'))
assert.deepEqual(android.versions['3.4.3'].replace, []) // 没有 3.4.3 替身 fixture
assert.ok(
  androidAll.versions.legacy.libraries.every((l: any) => !(l.name.includes('lwjgl-glfw:') && l.name.includes(':natives-'))),
)
assert.ok(androidAll.versions.legacy.libraries.some((l: any) => l.name === 'org.lwjgl:lwjgl-glfw-classes:3.3.3'))
assert.ok(androidAll.versions.legacy.libraries.every((l: any) => l.name !== 'org.lwjgl:lwjgl-glfw:3.3.3'))
assert.equal(fb.versions['3.3.3'].remove.coordinates, undefined)

const adapt = (qs: string) => app.request(`${origin}/api/adaptation${qs}`)
assert.equal((await adapt('?os=freebsd')).status, 400)
assert.equal((await adapt('?os=plan9&arch=x64')).status, 400)
assert.equal((await adapt('?os=freebsd&arch=sparc')).status, 400)
assert.equal((await adapt('?os=freebsd&arch=arm64&version=3.2.2')).status, 400)
const noArtifacts = await adapt('?os=windows&arch=x64')
assert.equal(noArtifacts.status, 404)
assert.ok(((await noArtifacts.json()) as any).available.includes('natives-freebsd-arm64'))

// /api/runtime：用临时索引（不依赖网络，也不碰真实 Release）
const runtimeRoot = join(root, 'runtime')
await mkdir(runtimeRoot, { recursive: true })
await writeFile(
  join(runtimeRoot, 'index.json'),
  JSON.stringify({
    source: 'https://example.invalid/source',
    license: 'GPL-2.0-only WITH Classpath-exception-2.0',
    runtimes: [
      {
        java: 21,
        version: '21.0.13.1',
        tag: 'runtime-21.0.13.1',
        parts: [
          { name: 'universal', file: 'jre21-universal.tar.xz', sha1: 'a'.repeat(40), size: 100 },
          { name: 'bin', abi: 'arm64', file: 'jre21-bin-arm64.tar.xz', sha1: 'b'.repeat(40), size: 50 },
        ],
      },
    ],
  }),
)
process.env.RUNTIME_DIR = runtimeRoot

const rtList = (await json('/api/runtime')) as any
assert.equal(rtList.runtimes.length, 1)
assert.deepEqual(rtList.runtimes[0].archs, ['arm64'])
assert.equal(rtList.runtimes[0].version, '21.0.13.1')

const rt21 = (await json('/api/runtime?java=21&arch=arm64')) as any
assert.equal(rt21.parts.length, 2)
assert.equal(rt21.parts[0].name, 'universal')
assert.equal(rt21.parts[1].abi, 'arm64')
assert.equal(rt21.parts[1].url, `${origin}/runtime/jre21-bin-arm64.tar.xz`)
assert.deepEqual(rt21.extract, { into: 'jre-21', parts: ['universal', 'bin'] })
assert.equal((await json('/api/runtime?java=21&arch=arm64-v8a')).arch, 'arm64')

const rt = (qs: string) => app.request(`${origin}/api/runtime${qs}`)
assert.equal((await rt('?os=linux')).status, 404)
assert.equal((await rt('?java=21&arch=arm32')).status, 404)
assert.equal((await rt('?java=8')).status, 404)
assert.equal((await rt('?java=21&arch=sparc')).status, 400)
assert.equal((await rt('?java=abc')).status, 400)
assert.equal((await app.request(`${origin}/runtime/nope.tar.xz`)).status, 404)
assert.equal((await app.request(`${origin}/runtime/..%2Fetc`)).status, 400)

const dl = await app.request(`${origin}/file/${loongRel}`)
assert.equal(dl.status, 200)
assert.equal(await dl.text(), body)
assert.equal(dl.headers.get('content-type'), 'application/java-archive')

assert.equal((await app.request(`${origin}/file/..%2Fsecret.jar`)).status, 400)

const docs = (await json('/api/docs/index.json')) as any
assert.equal(docs.docs.length, 1)
assert.equal(docs.docs[0].path, 'ports.md')
assert.equal(docs.docs[0].url, `${origin}/docs/ports.md`)
assert.equal(docs.docs[0].raw, `${origin}/docs/ports.md?raw=1`)
assert.equal(docs.docs[0].size, Buffer.byteLength(md))

const index = await app.request(`${origin}/docs`)
assert.equal(index.status, 302)
assert.equal(index.headers.get('location'), '/docs/ports.md')

const doc = await app.request(`${origin}/docs/ports.md`)
assert.equal(doc.status, 200)
assert.match(doc.headers.get('content-type') ?? '', /text\/html/)
assert.match(await doc.text(), /<h1[^>]*>ports<\/h1>/)

const raw = await app.request(`${origin}/docs/ports.md?raw=1`)
assert.equal(raw.status, 200)
assert.match(raw.headers.get('content-type') ?? '', /text\/markdown/)
assert.equal(await raw.text(), md)

assert.equal((await app.request(`${origin}/docs/..%2Fsecret.md`)).status, 400)
assert.equal((await app.request(`${origin}/docs/missing.md`)).status, 404)

const ui = await app.request(`${origin}/api/docs`)
assert.equal(ui.status, 200)
assert.match(ui.headers.get('content-type') ?? '', /text\/html/)
assert.match(await ui.text(), /\/swagger\/swagger-ui-bundle\.js/)

for (const f of ['swagger-ui.css', 'swagger-ui-bundle.js', 'swagger-ui-standalone-preset.js']) {
  await stat(new URL(`../public/swagger/${f}`, import.meta.url))
}

const spec = (await json('/api/openapi.json')) as any
assert.equal(spec.openapi, '3.0.3')
assert.ok(spec.paths['/api/manifest.json'])
assert.ok(spec.paths['/api/renderer'])
assert.ok(spec.paths['/api/pojavexec'])
assert.ok(spec.paths['/file/{path}'])
const apiIndex = (await json('/api')) as any
assert.ok(apiIndex.renderer)
assert.ok(apiIndex.pojavexec)
assert.equal((await app.request(`${origin}/api`)).status, 200)

// /api/renderer
const rendererRoot = join(root, 'renderer')
await mkdir(rendererRoot, { recursive: true })
await writeFile(
  join(rendererRoot, 'index.json'),
  JSON.stringify({
    renderers: [
      {
        renderer: 'ng-gl4es',
        version: '0.4.5',
        os: 'android',
        release: 'renderer-ng-gl4es-0.4.5',
        env: { LIBGL_ES: '3', LIBGL_GL: '31', LIBGL_NORMALIZE: '1' },
        license: { name: 'MIT', url: 'https://github.com/BZLZHH/NG-GL4ES' },
        abis: {
          arm64: [{ name: 'libng_gl4es.so', asset: 'ng-gl4es-0.4.5-arm64-libng_gl4es.so', sha1: 'c'.repeat(40), size: 1234 }],
          x64: [{ name: 'libng_gl4es.so', asset: 'ng-gl4es-0.4.5-x64-libng_gl4es.so', sha1: 'd'.repeat(40), size: 4321 }],
        },
      },
    ],
  }),
)
process.env.RENDERER_DIR = rendererRoot

const rAll = (await json('/api/renderer')) as any
assert.equal(rAll.data.length, 2)
const rArm = rAll.data.find((x: any) => x.abi === 'arm64')
assert.equal(rArm.renderer, 'ng-gl4es')
assert.equal(rArm.version, '0.4.5')
assert.deepEqual(rArm.files, [
  {
    name: 'libng_gl4es.so',
    url: `${origin}/file/renderers/ng-gl4es/0.4.5/arm64/libng_gl4es.so`,
    sha1: 'c'.repeat(40),
    size: 1234,
  },
])
assert.deepEqual(rArm.env, { LIBGL_ES: '3', LIBGL_GL: '31', LIBGL_NORMALIZE: '1' })
assert.deepEqual(rArm.license, { name: 'MIT', url: 'https://github.com/BZLZHH/NG-GL4ES' })
assert.equal(((await json('/api/renderer?os=android&arch=arm64')) as any).data.length, 1)
assert.equal(((await json('/api/renderer?arch=arm64-v8a')) as any).data.length, 1)
assert.equal(((await json('/api/renderer?arch=x64')) as any).data.length, 1)
assert.equal(((await json('/api/renderer?renderer=ng-gl4es&arch=arm64')) as any).data.length, 1)
// 没有匹配：200 + 空数组（不 404）
for (const qs of ['?os=android&arch=arm32', '?os=android&arch=x86', '?os=linux', '?renderer=nope', '?arch=sparc']) {
  const r = await app.request(`${origin}/api/renderer${qs}`)
  assert.equal(r.status, 200, qs)
  assert.deepEqual(await r.json(), { data: [] }, qs)
}

// /file/renderers/...：本地文件优先，未知资产 404
await mkdir(join(root, 'renderers', 'ng-gl4es', '0.4.5'), { recursive: true })
await writeFile(join(root, 'renderers', 'ng-gl4es', '0.4.5', 'LICENSE'), 'MIT')
const lic = await app.request(`${origin}/file/renderers/ng-gl4es/0.4.5/LICENSE`)
assert.equal(lic.status, 200)
assert.equal(await lic.text(), 'MIT')
assert.equal((await app.request(`${origin}/file/renderers/ng-gl4es/0.4.5/arm64/nope.so`)).status, 404)
assert.equal((await app.request(`${origin}/file/renderers/..%2Fsecret.so`)).status, 400)

// /api/pojavexec
const pojavexecRoot = join(root, 'pojavexec-index')
await mkdir(pojavexecRoot, { recursive: true })
const pojavaLicense = { name: 'LGPL-3.0-only', url: 'https://github.com/PojavLauncherTeam/PojavLauncher/blob/v3_openjdk/LICENSE', note: 'fixture' }
await writeFile(
  join(pojavexecRoot, 'index.json'),
  JSON.stringify({
    license: pojavaLicense,
    versions: [
      {
        version: '1.0.0',
        release: 'pojavexec-1.0.0',
        source: 'https://github.com/PojavLauncherTeam/PojavLauncher/tree/v3_openjdk',
        license: pojavaLicense,
        abis: {
          arm64: [{ name: 'libpojavexec.so', asset: 'pojavexec-1.0.0-arm64-libpojavexec.so', sha1: 'e'.repeat(40), size: 1111 }],
          x86: [{ name: 'libpojavexec.so', asset: 'pojavexec-1.0.0-x86-libpojavexec.so', sha1: 'f'.repeat(40), size: 2222 }],
        },
      },
    ],
  }),
)
process.env.POJAVEXEC_DIR = pojavexecRoot

const pxAll = (await json('/api/pojavexec')) as any
assert.equal(pxAll.data.length, 2)
const pxArm = pxAll.data.find((x: any) => x.abi === 'arm64')
assert.equal(pxArm.version, '1.0.0')
assert.deepEqual(pxArm.files, [
  {
    name: 'libpojavexec.so',
    url: `${origin}/file/pojavexec/1.0.0/arm64/libpojavexec.so`,
    sha1: 'e'.repeat(40),
    size: 1111,
  },
])
assert.equal(pxArm.license.name, 'LGPL-3.0-only')
assert.equal(((await json('/api/pojavexec?os=android&arch=arm64')) as any).data.length, 1)
assert.equal(((await json('/api/pojavexec?arch=arm64-v8a')) as any).data.length, 1)
assert.equal(((await json('/api/pojavexec?os=android&arch=x86')) as any).data.length, 1)
for (const qs of ['?os=android&arch=arm32', '?os=android&arch=x64', '?os=linux', '?arch=sparc']) {
  const r = await app.request(`${origin}/api/pojavexec${qs}`)
  assert.equal(r.status, 200, qs)
  assert.deepEqual(await r.json(), { data: [] }, qs)
}

// /file/pojavexec/...：本地文件优先，未知资产 404（不联网）
await mkdir(join(root, 'pojavexec', '1.0.0', 'arm64'), { recursive: true })
await writeFile(join(root, 'pojavexec', '1.0.0', 'arm64', 'libpojavexec.so'), 'local-so')
const pLocal = await app.request(`${origin}/file/pojavexec/1.0.0/arm64/libpojavexec.so`)
assert.equal(pLocal.status, 200)
assert.equal(await pLocal.text(), 'local-so')
assert.equal(pLocal.headers.get('content-type'), 'application/octet-stream')
assert.equal((await app.request(`${origin}/file/pojavexec/1.0.0/arm64/nope.so`)).status, 404)
assert.equal((await app.request(`${origin}/file/pojavexec/9.9.9/arm64/libpojavexec.so`)).status, 404)
assert.equal((await app.request(`${origin}/file/pojavexec/..%2Fsecret.so`)).status, 400)

console.log('selfcheck OK')
