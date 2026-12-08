# Qomicex.Libraries

Qomicex 公共库集合，以及为特殊平台（loongarch64 / FreeBSD / Android）自建的 Minecraft natives。

## 上游来源

| 目录 | 上游 | 引用方式 |
| --- | --- | --- |
| `src/lwjgl3` | https://github.com/LWJGL/lwjgl3 | git submodule（**tag `3.4.3`**，对齐 MC 26.3） |
| `src/lwjgl` | https://github.com/LWJGL/lwjgl | git submodule（LWJGL 2.9.x） |
| `src/lwjgl3-android` | https://github.com/PojavLauncherTeam/lwjgl3 | **源码内联**（vendored），分支 `wip/rebase_3.3.3`，LWJGL 3.3.3 |

`src/lwjgl3-android` 直接复制源码入库（不是 submodule），只改了一处：`ci_build_android.bash` 里的 libffi 从 3.4.6 提到 3.8.0（`LIBFFI_VERSION`，可用环境变量覆盖）。

```
git submodule update --init    # 只影响 src/lwjgl 和 src/lwjgl3
```

## 目录结构

| 目录 | 用途 |
| --- | --- |
| `src/` | 上游源码（见上表） |
| `publish/` | 构建产物，规范 `publish/<libName>/<artifactId>/<version>/<artifactId>-<version>.jar` |
| `workflow/` | 构建/打包脚本，CI 直接调用 |
| `docs/` | 平台支持现状与移植记录 |
| `patches/` | 给 submodule 打的小补丁（loongarch64） |
| `api/` | Vercel 上的 Hono 接口（manifest / jar 下载 / 文档），见 [api/README.md](api/README.md) |

## 产物布局

与 Minecraft `libraries/org/lwjgl` 同构，前面多一层库名：

```
publish/lwjgl/lwjgl/3.4.3/lwjgl-3.4.3.jar
publish/lwjgl/lwjgl-natives-linux-loongarch64/3.4.3/lwjgl-natives-linux-loongarch64-3.4.3.jar
publish/lwjgl/lwjgl-sdl-natives-linux-x64/3.4.3/lwjgl-sdl-natives-linux-x64-3.4.3.jar
publish/lwjgl/lwjgl-natives-android-arm64/3.3.3/lwjgl-natives-android-arm64-3.3.3.jar
```

发布的模块（跟着 Minecraft 的依赖走）：

| 模块 | 用途 |
| --- | --- |
| `lwjgl` `lwjgl-opengl` `lwjgl-openal` `lwjgl-stb` | 所有版本都需要 |
| `lwjgl-glfw` | MC ≤1.21.x |
| `lwjgl-sdl` `lwjgl-jemalloc` `lwjgl-freetype` `lwjgl-shaderc` `lwjgl-spvc` `lwjgl-vma` `lwjgl-vulkan` | MC 26.3+（26.3 已移除 glfw，改用 SDL） |

`publish/manifest.json` 汇总所有 jar（Minecraft `libraries` 格式，含 path/url/sha1/size），由 `workflow/manifest.sh` 生成。

natives jar 内：`lib*.so` + `lib*.so.sha1` + `lib*.so.git` + 带 `LWJGL-Platform` 的 `META-INF/MANIFEST.MF`。
Java jar 是多版本 jar：基座（JDK 8）+ `META-INF/versions/11` + `META-INF/versions/25`（FFM 后端）。

## 构建

桌面 / 特殊平台（Linux、FreeBSD、loongarch64）：

```bash
git submodule update --init
PLATFORM=linux PLATFORM_ARCH=x64 OUT_ARCH=linux-x64 bash workflow/build-lwjgl3.sh
```

Android（需要 `ANDROID_NDK_HOME`）：

```bash
cd src/lwjgl3-android
LWJGL_BUILD_ARCH=arm64 bash ci_build_android.bash
cd ../..
bash workflow/package-android.sh arm64
```

## CI

| workflow | 内容 |
| --- | --- |
| `.github/workflows/build-lwjgl3.yml` | linux-x64（含 Java jar）、freebsd-x64、freebsd-arm64、linux-loongarch64 + `manifest` |
| `.github/workflows/build-lwjgl3-android.yml` | Pojav fork 的 Android natives（arm64 / arm32 / x64） |

两者都**只支持手动触发**（省额度），可以只跑单个目标：

```bash
gh workflow run build-lwjgl3.yml -f only=loongarch64
gh workflow run build-lwjgl3-android.yml -f abi=arm64
```

产物作为 workflow artifact 上传，不入库。

## 平台支持

见 [docs/ports.md](docs/ports.md)。
