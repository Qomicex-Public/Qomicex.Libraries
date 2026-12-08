// 自检：bun server/selfcheck.ts（或 npm run check）
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import app from '../index.js'

const root = await mkdtemp(join(tmpdir(), 'libs-api-'))
process.env.PUBLISH_DIR = root
process.env.DOCS_DIR = join(root, 'docs')

const rel = 'lwjgl/lwjgl-natives-linux-loongarch64/3.5.0/lwjgl-natives-linux-loongarch64-3.5.0.jar'
const body = 'not-a-real-jar'
await mkdir(join(root, 'lwjgl/lwjgl-natives-linux-loongarch64/3.5.0'), { recursive: true })
await writeFile(join(root, rel), body)
const md = '# ports\n'
await mkdir(join(root, 'docs'), { recursive: true })
await writeFile(join(root, 'docs', 'ports.md'), md)

const origin = 'http://test'
const json = async (path: string) => (await app.request(origin + path)).json()

const manifest = (await json('/api/manifest.json')) as any
assert.equal(manifest.libraries.length, 1)
const lib = manifest.libraries[0]
assert.equal(lib.name, 'org.lwjgl:lwjgl:3.5.0:natives-linux-loongarch64')
assert.equal(lib.downloads.artifact.path, rel)
assert.equal(lib.downloads.artifact.size, Buffer.byteLength(body))
assert.equal(lib.downloads.artifact.sha1, createHash('sha1').update(body).digest('hex'))
assert.equal(lib.downloads.artifact.url, `${origin}/file/${rel}`)
assert.deepEqual(lib.rules, [{ action: 'allow', os: { name: 'linux' } }])

assert.equal(((await json('/api/libraries?os=linux&q=lwjgl')) as any).libraries.length, 1)
assert.equal(((await json('/api/libraries?os=windows')) as any).libraries.length, 0)

const dl = await app.request(`${origin}/file/${rel}`)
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
assert.match(await ui.text(), /swagger-ui-bundle\.js/)

const spec = (await json('/api/openapi.json')) as any
assert.equal(spec.openapi, '3.0.3')
assert.ok(spec.paths['/api/manifest.json'])
assert.ok(spec.paths['/file/{path}'])

const asset = await app.request(`${origin}/api/docs/assets/swagger-ui.css`)
assert.equal(asset.status, 200)
assert.match(asset.headers.get('content-type') ?? '', /text\/css/)
assert.equal((await app.request(`${origin}/api/docs/assets/..%2Fpackage.json`)).status, 400)
assert.equal((await app.request(`${origin}/api`)).status, 200)

console.log('selfcheck OK')
