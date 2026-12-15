// 构建 Android GLFW Java 替身 jar：lwjgl-glfw-classes-<version>.jar
// 用法: node scripts/build-glfw-stub.mjs <version> [--jars <dir>] [--out <file>]
// jars 目录需包含: lwjgl-<version>.jar、lwjgl-opengl-<version>.jar、lwjgl-glfw-<version>.jar、jsr305-3.0.2.jar
// 产物 = 替身类（org.lwjgl.glfw.* + android.util.*）+ 官方 lwjgl-glfw-<version>.jar 的其余类（回调接口等）
import { spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
const version = args[0]
if (!version) {
  console.error('usage: node scripts/build-glfw-stub.mjs <version> [--jars <dir>] [--out <file>]')
  process.exit(1)
}
const opt = (name, def) => {
  const i = args.indexOf(name)
  return i >= 0 && args[i + 1] ? args[i + 1] : def
}
const jarsDir = resolve(opt('--jars', process.env.GLFW_STUB_JARS ?? join(root, 'jars')))
const outFile = resolve(
  opt('--out', join(root, 'publish', 'lwjgl', 'lwjgl-glfw-classes', version, `lwjgl-glfw-classes-${version}.jar`)),
)
const is333 = version.startsWith('3.3')

const need = [`lwjgl-${version}.jar`, `lwjgl-opengl-${version}.jar`, `lwjgl-glfw-${version}.jar`, 'jsr305-3.0.2.jar']
for (const f of need) {
  if (!existsSync(join(jarsDir, f))) {
    console.error(`missing jar: ${join(jarsDir, f)}`)
    process.exit(1)
  }
}
const cp = need.map((f) => join(jarsDir, f)).join(process.platform === 'win32' ? ';' : ':')

const run = (cmd, argv, opts = {}) => {
  const r = spawnSync(cmd, argv, { stdio: 'inherit', ...opts })
  if (r.status !== 0) {
    console.error(`command failed: ${cmd} ${argv.join(' ')}`)
    process.exit(r.status ?? 1)
  }
}

const work = mkdtempSync(join(tmpdir(), 'glfw-stub-'))
try {
  const srcDir = join(work, 'src')
  cpSync(join(root, 'src', 'glfw-stub', 'java'), srcDir, { recursive: true })

  // 3.3.3 的 GLFW 绑定没有 3.4.x 的 8 个方法和 7 个常量，剥掉它们，避免反射时解析缺失的回调接口
  const glfwJava = join(srcDir, 'org', 'lwjgl', 'glfw', 'GLFW.java')
  let text = readFileSync(glfwJava, 'utf8')
  if (is333) {
    const block = /[ \t]*\/\/ ==== 3\.4\+ additions begin[^\r\n]*\r?\n[\s\S]*?\/\/ ==== 3\.4\+ additions end ====[ \t]*\r?\n?/
    if (!block.test(text)) {
      console.error('3.4 block markers not found in GLFW.java')
      process.exit(1)
    }
    text = text.replace(block, '\n')
    writeFileSync(glfwJava, text)
  }

  const javaFiles = []
  const walk = (d) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name)
      if (e.isDirectory()) walk(p)
      else if (e.name.endsWith('.java') && statSync(p).size > 0) javaFiles.push(p)
    }
  }
  walk(srcDir)

  const classes = join(work, 'classes')
  mkdirSync(classes, { recursive: true })
  run('javac', ['--release', '8', '-encoding', 'UTF-8', '-nowarn', '-cp', cp, '-d', classes, ...javaFiles])

  // 合并官方 lwjgl-glfw jar 的其余类（回调接口、GLFWVulkan 等），替身类覆盖同名类
  const merged = join(work, 'merged')
  mkdirSync(merged, { recursive: true })
  run('jar', ['xf', join(jarsDir, `lwjgl-glfw-${version}.jar`)], { cwd: merged })
  rmSync(join(merged, 'META-INF'), { recursive: true, force: true })
  rmSync(join(merged, 'module-info.class'), { force: true })
  cpSync(classes, merged, { recursive: true, force: true })

  const manifest = join(work, 'MANIFEST.MF')
  writeFileSync(
    manifest,
    [
      'Manifest-Version: 1.0',
      'Implementation-Title: lwjgl-glfw-classes',
      `Implementation-Version: ${version}-android-stub`,
      'Specification-Title: Lightweight Java Game Library - GLFW (Android Java stub)',
      `Specification-Version: ${version}`,
      '',
    ].join('\n'),
  )

  mkdirSync(dirname(outFile), { recursive: true })
  run('jar', ['cfm', outFile, manifest, '-C', merged, '.'])

  const n = readdirSync(merged).length
  console.log(`built ${outFile} (${version}, stub3.4=${!is333}, topLevel=${n})`)
} finally {
  rmSync(work, { recursive: true, force: true })
}
