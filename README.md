# Qomicex.Libraries

Qomicex 公共库集合，以及为特殊平台（loongarch64 / FreeBSD / Android）自建的 Minecraft natives。

## 目录结构

| 目录 | 用途 |
| --- | --- |
| `src/` | 上游源码（git submodule，`git submodule update --init`） |
| `publish/` | 构建产物，规范 `publish/<libName>/<arch>/` |
| `workflow/` | 构建脚本，CI 直接调用 |
| `docs/` | 平台支持现状与移植记录 |

## 产物布局

与 Minecraft `libraries/org/lwjgl` 同构，前面多一层库名：`publish/<libName>/<artifactId>/<version>/<artifactId>-<version>.jar`

```
publish/lwjgl/lwjgl/3.5.0/lwjgl-3.5.0.jar
publish/lwjgl/lwjgl-natives-linux-loongarch64/3.5.0/lwjgl-natives-linux-loongarch64-3.5.0.jar
```

`publish/manifest.json` 汇总所有 jar（Minecraft `libraries` 格式，含 path/url/sha1/size），由 `workflow/manifest.sh` 生成。

natives jar 内：`lib*.so` + `lib*.so.sha1` + `lib*.so.git` + 带 `LWJGL-Platform` 的 `META-INF/MANIFEST.MF`。

## 构建

```bash
git submodule update --init
PLATFORM=linux PLATFORM_ARCH=x64 OUT_ARCH=linux-x64 bash workflow/build-lwjgl3.sh
```

CI 见 `.github/workflows/build.yml`，产物作为 workflow artifact 上传，不入库。

## 平台支持

见 [docs/ports.md](docs/ports.md)。一句话版本：Fedora 与 FreeBSD x64 用上游现成包即可；**loongarch64 已能通过 CI 产出 core/glfw/openal/opengl/stb 五个 natives**（交叉编译，待真机验证）；Android 需改用 PojavLauncher 的 lwjgl3 分支。
