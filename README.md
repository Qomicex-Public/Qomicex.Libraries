# Qomicex.Libraries

Qomicex 公共库集合，以及为 Minecraft 在**非官方平台**（linux-arm64 / linux-loongarch64 / FreeBSD、Android）自建的 LWJGL natives。

## 在线接口

| 地址 | 说明 |
| --- | --- |
| https://libraries.qomicex.cn/api/docs | **API 文档**（Swagger UI） |
| https://libraries.qomicex.cn/api/manifest.json | 库清单，Minecraft `libraries` 格式，`url` 已改写为本站 `/file/<path>` |
| https://libraries.qomicex.cn/api/libraries?os=linux&q=sdl | 按平台 / 关键字过滤的清单 |
| https://libraries.qomicex.cn/api/adaptation?os=freebsd&arch=arm64 | 平台适配列表：要加/要删的库、要替换的 jar、JVM 参数 |
| https://libraries.qomicex.cn/api/runtime?os=android&arch=arm64&java=21 | Android JRE 下载描述（Release 镜像） |
| https://libraries.qomicex.cn/api/renderer?os=android&arch=arm64 | Android GL 渲染器列表（`ng-gl4es` 等，文件走 Release） |
| https://libraries.qomicex.cn/api/pojavexec?os=android&arch=arm64 | Android `libpojavexec.so` 下载列表（Pojav JNI 适配 `ExecBridge`，文件走 Release） |
| https://libraries.qomicex.cn/file/&lt;path&gt; | 直接下载 jar / 渲染器 / libpojavexec 文件 |

仓库内的 `publish/manifest.json` 是等价快照（`url` 指向 GitHub raw）。接口实现见 [`server/`](server/)，说明见 [docs/api.md](docs/api.md)。

**怎么把这些库接进 Minecraft**（删哪些、加哪些、传什么 JVM 参数）：见 [docs/minecraft-adapter.md](docs/minecraft-adapter.md)。

## 上游来源

| 目录 | 上游 | 引用方式 |
| --- | --- | --- |
| `src/lwjgl3` | https://github.com/LWJGL/lwjgl3 | git submodule，**tag `3.4.3`**（对齐 MC 26.3+） |
| `src/lwjgl` | https://github.com/LWJGL/lwjgl | git submodule（LWJGL 2.9.x，暂未构建） |
| `src/lwjgl3-android` | https://github.com/PojavLauncherTeam/lwjgl3 | **源码内联**（vendored），分支 `wip/rebase_3.3.3`，LWJGL 3.3.3 |
| `src/glfw-stub` | https://github.com/PojavLauncherTeam/PojavLauncher（`jre_lwjgl3glfw`） | **源码内联**，Android GLFW Java 替身（3.4.x 方法已补），见 [docs/glfw-stub.md](docs/glfw-stub.md) |
| `src/pojavexec` | https://github.com/PojavLauncherTeam/PojavLauncher（`v3_openjdk` 的 `app_pojavlauncher/src/main/jni`） | **源码内联 + 适配**，Android `libpojavexec.so`（`com.qomicex.platform.ExecBridge`，LGPL-3.0-only），见 [docs/exec-bridge.md](docs/exec-bridge.md) |

`src/lwjgl3-android` 直接复制源码入库，只改了一处：`ci_build_android.bash` 的 libffi 从 3.4.6 提到 3.8.0（可用 `LIBFFI_VERSION` 覆盖）。

```bash
git submodule update --init    # 只影响 src/lwjgl 和 src/lwjgl3
```

## 目录结构

| 目录 | 用途 |
| --- | --- |
| `src/` | 上游源码（见上表） |
| `publish/` | **产物，已入库**：`publish/<libName>/<artifactId>/<version>/<artifactId>-<version>.jar` + `manifest.json` |
| `workflow/` | 构建/打包脚本，CI 和本地都直接用 |
| `patches/` | 打给 submodule 的补丁（loongarch64、android 3.4.3） |
| `server/` | Vercel 上的 Hono 接口（manifest / jar 下载 / 文档） |
| `docs/` | [平台支持现状](docs/ports.md)、[API 说明](docs/api.md)、[MC 适配指南](docs/minecraft-adapter.md)、[Android GLFW 替身](docs/glfw-stub.md)、[Android 启动器桥](docs/exec-bridge.md) |

## 产物布局

与 Minecraft `libraries/org/lwjgl` 同构，前面多一层库名：

```
publish/lwjgl/lwjgl/3.4.3/lwjgl-3.4.3.jar
publish/lwjgl/lwjgl-natives-linux-arm64/3.4.3/lwjgl-natives-linux-arm64-3.4.3.jar
publish/lwjgl/lwjgl-sdl-natives-linux-loongarch64/3.4.3/lwjgl-sdl-natives-linux-loongarch64-3.4.3.jar
publish/lwjgl/lwjgl-opengl-natives-android-arm64/3.3.3/lwjgl-opengl-natives-android-arm64-3.3.3.jar
```

### 平台 × 版本矩阵

| 平台 | LWJGL | 模块数 | 说明 |
| --- | --- | --- | --- |
| linux-x64 | 3.4.3 | 11 + 12 个 Java jar | 唯一产出 Java jar 的 job（多版本 jar） |
| linux-arm64 | 3.4.3 | 11 | **自建**：官方 arm64 产物在 Fedora arm64 等系统上起不来 |
| linux-loongarch64 | 3.4.3 | 11 | 交叉编译 + 补丁，上游不支持 |
| freebsd-x64 | 3.4.3 | 11 | FreeBSD VM 内构建 |
| freebsd-arm64 | 3.4.3 | 11 | x86 上交叉编译到 FreeBSD arm64 |
| linux-x64 / arm64 / loongarch64 | **3.4.1** | 11 | MC 26.1–26.2；Java jar 用 Maven 上游 |
| freebsd-x64 / arm64 | **3.4.1** | 11 | MC 26.1–26.2；Java jar 用 Maven 上游（自带 FreeBSD 分支） |
| android-arm64 / arm32 / x64 | **3.4.1** | 10 | MC 26.1–26.2；**无 glfw natives**（用 Pojav 纯 Java 替身） |
| freebsd-x64 / arm64 | **3.3.3** | 8 | 把 3.4.3 的 FreeBSD 支持回移植（`patches/lwjgl3-333-freebsd.patch`） |
| android-arm64 / arm32 / x64 | **3.3.3** | 12 | MC ≤1.21.x（OpenGL + GLFW + Pojav 的 LWJGLX；glfw 用 Java 替身） |
| android-arm64 / arm32 / x64 | **3.4.3** | 10 | MC 26.3+（Vulkan + SDL；opengl 仅供 GL fallback） |

版本不能混用：MC 的 version JSON 里 LWJGL 版本是写死的（≤1.21.11 → 3.3.3，26.1–26.2 → 3.4.1，26.3+ → 3.4.3），natives 必须和 Java 侧同版本。

发布的模块跟着 MC 的依赖走：

| 模块 | 覆盖 |
| --- | --- |
| `lwjgl` `lwjgl-opengl` `lwjgl-openal` `lwjgl-stb` | 所有版本 |
| `lwjgl-glfw` | MC ≤1.21.11、26.1–26.2（Android 上没有 natives，改用 `lwjgl-glfw-classes` Java 替身，见 [docs/glfw-stub.md](docs/glfw-stub.md)） |
| `lwjgl-sdl` `lwjgl-jemalloc` `lwjgl-freetype` `lwjgl-shaderc` `lwjgl-spvc` `lwjgl-vma` `lwjgl-vulkan` | MC 26.3+（26.3 起移除 glfw；shaderc/spvc/vma/vulkan 26.2 起出现） |

natives jar 内是官方结构：`lib*.so` + `lib*.so.sha1` + `lib*.so.git` + 带 `LWJGL-Platform` 的 `META-INF/MANIFEST.MF`。
Java jar 是多版本 jar：基座（JDK 8）+ `META-INF/versions/11` + `META-INF/versions/25`（FFM 后端）。

## 构建

桌面 / 特殊平台：

```bash
git submodule update --init
PLATFORM=linux PLATFORM_ARCH=x64 OUT_ARCH=linux-x64 bash workflow/build-lwjgl3.sh
```

需要外部依赖的平台有各自脚本（都假设在 x86 Linux runner 上跑）：

| 脚本 | 目标 |
| --- | --- |
| `workflow/build-lwjgl3-linux-arm64.sh` | linux-arm64（gcc 交叉） |
| `workflow/build-lwjgl3-freebsd-arm64.sh` | freebsd-x64 / arm64（clang + FreeBSD sysroot） |
| `workflow/build-lwjgl3-333-freebsd.sh` | 3.3.3 的 freebsd-x64 / arm64（同一套 sysroot + 回移植补丁） |
| `workflow/build-lwjgl3-android-343.sh` | android 3.4.3（NDK） |
| Android 3.3.3 | `cd src/lwjgl3-android && LWJGL_BUILD_ARCH=arm64 bash ci_build_android.bash` |
| `workflow/manifest.sh` | 重算 `publish/manifest.json` |

## CI

| workflow | 内容 |
| --- | --- |
| `build-lwjgl3.yml` | linux-x64（含 Java jar）、linux-arm64、linux-loongarch64、freebsd-x64、freebsd-arm64 + 汇总 `manifest` |
| `build-lwjgl3-android.yml` | Pojav fork（3.3.3），ABI 矩阵 arm64 / arm32 / x64 |
| `build-lwjgl3-333.yml` | 3.3.3 的 linux-arm64 / linux-loongarch64 / freebsd-x64+arm64 |
| `build-lwjgl3-android-343.yml` | Android 3.4.3（SDL / Vulkan 路线，NDK） |
| `manifest.yml` | 只重算 manifest，约 20 秒 |

全部**手动触发**（避免每次 push 烧额度），可只跑单个目标：

```bash
gh workflow run build-lwjgl3.yml -f only=linux-arm64
gh workflow run build-lwjgl3-android.yml -f abi=arm64
gh workflow run build-lwjgl3-android-343.yml -f abi=arm64
```

产物构建完成后提交到 `publish/` 入库并对外提供下载；workflow 同时把当次结果作为 artifact 备份。

## 平台支持细节

见 [docs/ports.md](docs/ports.md)（各平台的构建方式、踩过的坑、已知缺口）。
接进 Minecraft 的具体做法（删/加哪些库、JVM 参数）：见 [docs/minecraft-adapter.md](docs/minecraft-adapter.md)。
