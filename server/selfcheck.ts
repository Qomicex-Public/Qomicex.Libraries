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
for (const rel of [javaRel, loongRel, x64Rel]) {
  await mkdir(dirname(join(root, rel)), { recursive: true })
  await writeFile(join(root, rel), body)
}
const md = '# ports\n'
await mkdir(join(root, 'docs'), { recursive: true })
await writeFile(join(root, 'docs', 'ports.md'), md)

const origin = 'http://test'
const json = async (path: string) => (await app.request(origin + path)).json()

const manifest = (await json('/api/manifest.json')) as any
assert.equal(manifest.libraries.length, 3)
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
assert.deepEqual(loong.rules, [{ action: 'allow', os: { name: 'linux' } }])

const count = async (qs: string) => ((await json(`/api/libraries${qs}`)) as any).libraries.length
assert.equal(await count('?os=linux'), 2)
assert.equal(await count('?os=windows'), 0)
assert.equal(await count('?arch=loongarch64'), 1)
assert.equal(await count('?arch=x64'), 1)
assert.equal(await count('?arch=ARM64'), 0)
assert.equal(await count('?os=linux&arch=x64&q=lwjgl'), 1)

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
assert.ok(spec.paths['/file/{path}'])
assert.equal((await app.request(`${origin}/api`)).status, 200)

console.log('selfcheck OK')
