// Write build artifacts into pojavexec/index.json (called by workflow/build-pojavexec.yml)
// usage: node scripts/pojavexec-index.mjs <assetsDir> <version>
import { createHash } from 'node:crypto'
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

const [assetsDir, version] = process.argv.slice(2)
if (!assetsDir || !version) {
  console.error('usage: node scripts/pojavexec-index.mjs <assetsDir> <version>')
  process.exit(1)
}
if (!/^[A-Za-z0-9._-]+$/.test(version)) {
  console.error(`bad version: ${version}`)
  process.exit(1)
}
const ABIS = ['arm64', 'arm32', 'x64', 'x86']
const SOURCE = 'https://github.com/PojavLauncherTeam/PojavLauncher/tree/v3_openjdk'
const COMMIT = 'b12ad048157b3aa255d078c235dd4571e1900309'
// Upstream LICENSE is LGPL-3.0 (the task/repo docs call it GPL-3.0 family); keep the real license name.
const LICENSE = {
  name: 'LGPL-3.0-only',
  url: 'https://github.com/PojavLauncherTeam/PojavLauncher/blob/v3_openjdk/LICENSE',
  note:
    'PojavLauncherTeam/PojavLauncher v3_openjdk JNI sources (vendored at src/pojavexec/jni); ' +
    'upstream LICENSE is LGPL-3.0-only. Modified for com.qomicex.platform.ExecBridge.',
}

const prefix = `pojavexec-${version}-`
const files = (await readdir(assetsDir)).filter((f) => f.startsWith(prefix) && f.endsWith('-libpojavexec.so')).sort()
const abis = {}
for (const file of files) {
  const rest = file.slice(prefix.length)
  const abi = ABIS.find((a) => rest === `${a}-libpojavexec.so`)
  if (!abi) continue
  const data = await readFile(join(assetsDir, file))
  abis[abi] = [
    {
      name: 'libpojavexec.so',
      asset: file,
      sha1: createHash('sha1').update(data).digest('hex'),
      size: data.length,
    },
  ]
}
const missing = ABIS.filter((a) => !abis[a])
if (missing.length) {
  console.error(`missing assets for ${missing.join(', ')} matching ${prefix}*`)
  process.exit(1)
}

const indexPath = join('pojavexec', 'index.json')
let index
try {
  index = JSON.parse(await readFile(indexPath, 'utf8'))
} catch {
  index = { license: LICENSE, versions: [] }
}
index.license = LICENSE
index.versions = [
  ...(Array.isArray(index.versions) ? index.versions : []).filter((v) => v.version !== version),
  { version, release: `pojavexec-${version}`, source: SOURCE, commit: COMMIT, license: LICENSE, abis },
].sort((a, b) => a.version.localeCompare(b.version, undefined, { numeric: true }))

await mkdir('pojavexec', { recursive: true })
await writeFile(indexPath, `${JSON.stringify(index, null, 2)}\n`)
console.log(`index: pojavexec ${version} abis=${ABIS.join(',')}`)
