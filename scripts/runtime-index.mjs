// 由 workflow/publish-runtime 调用：把 runtime-assets/ 里的 tar.xz 写进 runtime/index.json
// 用法: node scripts/runtime-index.mjs <assetsDir> <java> <version> <tag>
import { createHash } from 'node:crypto'
import { readFile, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

const [assetsDir, javaRaw, version, tag] = process.argv.slice(2)
if (!assetsDir || !javaRaw || !version || !tag) {
  console.error('usage: node scripts/runtime-index.mjs <assetsDir> <java> <version> <tag>')
  process.exit(1)
}
const java = Number(javaRaw)
const ABIS = ['arm32', 'arm64', 'x86', 'x64'] // 排序用，输出稳定
const indexFile = join('runtime', 'index.json')

const files = (await readdir(assetsDir)).filter((f) => f.endsWith('.tar.xz')).sort()
const parts = []
for (const file of files) {
  const data = await readFile(join(assetsDir, file))
  const sha1 = createHash('sha1').update(data).digest('hex')
  const abi = file.match(/^jre\d+-bin-(.+)\.tar\.xz$/)?.[1]
  if (file.includes('-universal')) parts.push({ name: 'universal', file, sha1, size: data.length })
  else if (abi) parts.push({ name: 'bin', abi, file, sha1, size: data.length })
}
parts.sort((a, b) => (a.name === b.name ? ABIS.indexOf(a.abi) - ABIS.indexOf(b.abi) : a.name === 'universal' ? -1 : 1))

const index = JSON.parse(await readFile(indexFile, 'utf8'))
index.runtimes = [...index.runtimes.filter((r) => r.java !== java), { java, version, tag, parts }].sort((a, b) => a.java - b.java)
await writeFile(indexFile, `${JSON.stringify(index, null, 2)}\n`)
console.log(`index: java=${java} version=${version} parts=${parts.map((p) => p.name + (p.abi ? '-' + p.abi : '')).join(' ')}`)
