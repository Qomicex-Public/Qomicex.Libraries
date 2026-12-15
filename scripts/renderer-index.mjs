// 把构建出的 renderer .so 写进 renderer/index.json（由 workflow/build-renderer.yml 调用）
// 用法: node scripts/renderer-index.mjs <assetsDir> <renderer> <version> [--env k=v,k=v] [--license name=MIT,url=...]
import { createHash } from 'node:crypto'
import { readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

const [assetsDir, renderer, version] = process.argv.slice(2)
if (!assetsDir || !renderer || !version) {
  console.error('usage: node scripts/renderer-index.mjs <assetsDir> <renderer> <version>')
  process.exit(1)
}
const ABIS = ['arm64', 'arm32', 'x64', 'x86']

// 目前只有 ng-gl4es 的固定元数据；新增 renderer 时在这里加分支或改成从参数读
const KNOWN = {
  'ng-gl4es': {
    env: { LIBGL_ES: '3', LIBGL_GL: '31', LIBGL_NORMALIZE: '1' },
    license: { name: 'MIT', url: 'https://github.com/BZLZHH/NG-GL4ES' },
  },
}
const meta = KNOWN[renderer]
if (!meta) {
  console.error(`unknown renderer: ${renderer}`)
  process.exit(1)
}

const prefix = `${renderer}-${version}-`
const files = (await readdir(assetsDir)).filter((f) => f.startsWith(prefix)).sort()
const abis = {}
for (const file of files) {
  const rest = file.slice(prefix.length)
  const abi = ABIS.find((a) => rest.startsWith(a + '-'))
  if (!abi) continue
  const name = rest.slice(abi.length + 1)
  const data = await readFile(join(assetsDir, file))
  ;(abis[abi] ??= []).push({
    name,
    asset: file,
    sha1: createHash('sha1').update(data).digest('hex'),
    size: data.length,
  })
}
for (const abi of Object.keys(abis)) abis[abi].sort((a, b) => a.name.localeCompare(b.name))
if (!Object.keys(abis).length) {
  console.error(`no assets matching ${prefix}* in ${assetsDir}`)
  process.exit(1)
}

const indexPath = join('renderer', 'index.json')
const index = JSON.parse(await readFile(indexPath, 'utf8'))
const entry = {
  renderer,
  version,
  os: 'android',
  release: `renderer-${renderer}-${version}`,
  env: meta.env,
  license: meta.license,
  abis,
}
index.renderers = [
  ...index.renderers.filter((r) => !(r.renderer === renderer && r.version === version)),
  entry,
].sort((a, b) => a.renderer.localeCompare(b.renderer) || a.version.localeCompare(b.version))
await writeFile(indexPath, `${JSON.stringify(index, null, 2)}\n`)
console.log(`index: ${renderer} ${version} abis=${Object.keys(abis).join(',')}`)
