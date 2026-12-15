# 平台支持现状

目标：让 Minecraft 在各平台上拿到可用的 LWJGL natives。

> **MC 26.1–26.2 用 LWJGL 3.4.1**（仍是 GLFW + OpenGL 默认，26.2 起带 shaderc / spvc / vma / vulkan）：natives 按同一套模块补 3.4.1（Android 无 glfw natives）；构建/workflow 见 `.github/workflows/build-lwjgl3-341.yml`。
>
> **MC 26.3 起换成 LWJGL 3.4.3 + SDL**：`lwjgl-glfw` 已从依赖里移除，改为 `lwjgl-sdl`，另外新增 `jemalloc` / `freetype` / `shaderc` / `spvc` / `vma`。仓库已切到 3.4.3，`glfw` 仍然保留给 ≤1.21.x。

| 平台 | 现状 | 结论 |
| --- | --- | --- |
| linux-arm64 | 官方 arm64 产物在 Fedora arm64 等系统上起不来 | **自建**：交叉编译（gcc-aarch64-linux-gnu），已产出 11 个模块 |
| FreeBSD x64 | 上游支持 | CI 用 FreeBSD VM 自建，已跑通（26.3 的完整模块集） |
| FreeBSD arm64 | 只有 x86-64 构建脚本 | x86 交叉编译，4 分钟；**26.3/26.4 完整模块集**（含 sdl/shaderc/jemalloc/freetype/spvc/vma） |
| loongarch64 (Linux) | 上游不支持 | 交叉编译 + 补丁；**26.3/26.4 完整模块集** |
| Android | Pojav fork（3.3.3 + GLFW + LWJGLX） | 只能覆盖 **MC ≤1.21.x**；MC 26.3+ 需要 SDL3 的 Android 后端，属新移植 |
| LWJGL2 (MC ≤1.12) | 只有 x86/x64 原生代码 | 用 **lwjglx**（LWJGL2 API 跑在 LWJGL3 上）绕过，见下文 |

## FreeBSD arm64 实现

上游只有 FreeBSD x86-64 的原生构建脚本，且 `libffi.a` / `libglfw.so` / `libopenal.so` 都只有 x64 预编译版。
**不要用 QEMU 全系统模拟**：`cross-platform-actions` 的 arm64 VM 在 x86 runner 上是纯 TCG，实测 81 分钟还没跑完。
现在走 x86 上的交叉编译（`workflow/build-lwjgl3-freebsd-arm64.sh`），4 分钟完成：

1. `download.freebsd.org/.../arm64/14.4-RELEASE/base.txz` 当 sysroot（系统头文件 + 库）
2. `pkg.freebsd.org/FreeBSD:14:aarch64`（注意 ABI 是 `aarch64` 不是 `arm64`）抽 arm64 包：`glfw`、`openal-soft`、`libglvnd`（`libGL.so` 在 libglvnd 里，不是 mesa-libs）
3. `clang` 包装脚本注入 `--target=aarch64-unknown-freebsd14.4 --sysroot=... -fuse-ld=lld`
4. `libffi` 必须自己交叉编：ports 里的静态库没带 `-fPIC`，链进 .so 会 `R_AARCH64_ABS64 ... recompile with -fPIC`
5. `ant -Dplatform=freebsd -DLWJGL_BUILD_ARCH=arm64`——在 Linux 主机上不写 `-Dplatform` 会走成 `config/linux/build.xml`

其它踩过的坑：Linux JDK 没有 `include/freebsd/jni_md.h`（软链到 `linux/`）；宿主 GNU `strip` 不认 aarch64 FreeBSD ELF（换 `llvm-strip`）；`-Dclang.version.print=true` 里的 `sh -o pipefail` 在 Ubuntu 的 dash 下非法。

产物已校验：`ELF`, `EI_OSABI=9 (FreeBSD)`, `e_machine=183 (AArch64)`。

### 未验证

从没在真实 FreeBSD arm64 上跑过；`libGL` 只是一个供链接用的 arm64 副本，运行时用系统的。

## Android 3.4.3（MC 26.3+ / SDL 路线）

Pojav 的 fork 是 **3.3.3 + GLFW + LWJGLX**，只能覆盖 MC ≤1.21.x。MC 26.3 起改用 SDL，26.4 起默认 Vulkan 渲染，所以另起一条线：

- workflow：`.github/workflows/build-lwjgl3-android-343.yml`（手动，`-f abi=arm64`）
- 脚本：`workflow/build-lwjgl3-android-343.sh`
- 补丁：`patches/lwjgl3-android-3.4.3.patch`（3 个 hunk）

已产出（android-arm64，3.4.3）：

| 模块 | 来源 |
| --- | --- |
| `lwjgl` / `stb` / `vma` | NDK 直接编 LWJGL 3.4.3 源码 |
| `jemalloc` / `freetype` | NDK 编源码 |
| `sdl` | NDK 编 SDL3 3.4.22（`cmake --target SDL3-shared`，别打 `all`，会连带 javadoc 目标） |
| `shaderc` / `openal` | 用 Pojav 的 Android 预编译产物 |
| `spvc` | NDK 编 SPIRV-Cross，必须 `-DSPIRV_CROSS_SHARED=ON`（默认只出静态库） |

踩过的坑：

- NDK 的 `*-clang` 本身是脚本，**不能软链**，要在包装脚本里 `exec $NDK/.../clang --target=...`
- bionic 已在 `<linux/time_types.h>` 定义 `struct __kernel_timespec`，vendored liburing 的 `compat.h` 要 `#ifndef __ANDROID__`
- `preadv` 在 bionic 是 **API 24** 才声明，NDK 目标要从 21 提到 24
- `-Werror` 下 `strtok`、零长数组等要放宽（补丁里加了 `-Wno-deprecated-declarations` 等）
- C++ 模块（vma）要静态链 `libc++_static.a libc++abi.a`
- 外部库都带调试信息，打包前用 `llvm-strip`（SDL3 10MB→877KB）
- SPIRV-Cross 默认 `SPIRV_CROSS_SHARED=OFF`，只出 `libspirv-cross-c.a`；要 `-DSPIRV_CROSS_SHARED=ON` 才有 `spirv-cross-c-shared` 目标
- 同一 workflow 并发跑不同 ABI 会互相取消，`concurrency.group` 必须带上 `inputs.abi`

已产出（3.4.3，arm64 / arm32 / x64）：`lwjgl` `sdl` `stb` `openal` `jemalloc` `freetype` `shaderc` `spvc` `vma` `opengl`。

`opengl` 只是 340 KB 的 JNI 胶水，不链接任何 GL 库（`liblwjgl_opengl.so` 里连 `libGL.so` 字符串都没有）：`GL.create()` 运行期按 `OPENGL_LIBRARY_NAME` 找 `libGLX.so.0` → `libGL.so.1` → `libGL.so`。Android 上 libGL 由启动器的渲染层提供（GL4ES / MobileGlues / Zink / VirGL），用 `-Dorg.lwjgl.opengl.libname=<渲染器.so>` 指过去；**没有渲染器时这个 jar 装上也调不通**。MC 26.3+ 走 SDL+Vulkan，只在 GL fallback 路径用到它。

还缺：x86 没跑过。

## Android（PojavLauncher fork，3.3.3 / glfw）

`src/lwjgl3-android` = `https://github.com/PojavLauncherTeam/lwjgl3`，分支 **`wip/rebase_3.3.3`**（`39272d4`），**源码直接入库（不是 submodule）**，方便改。

选它的理由：

- `gradle.properties` 里 `lwjglVersion=3.3.3`，和 Minecraft 1.21 用的 LWJGL 版本一致
- 带 `ci_build_android.bash`：`ANDROID=1 LWJGL_BUILD_OFFLINE=1`，用 NDK 交叉编 `arm64 / arm32 / x86 / x64`，freetype 2.13.2 现场编，`libopenal.so` 和 `libshaderc` 从 Pojav 的仓库下
- 是仓库默认分支，最后一次提交 2025-02（含 `ALC.createCapabilities` 修复）

对比分支：

| 分支 | 版本 | 说明 |
| --- | --- | --- |
| `wip/rebase_3.3.3` | 3.3.3 | **已用**，最新，对齐现代 MC |
| `3.3.1` | 3.3.1 | Pojav 旧发布线用的稳定分支（2023-12），MC 1.16–1.19 时代 |
| `android` / `androidport` / `master` | — | 2017–2023 的古早实验分支，别用 |

### 本地改动（与上游的差异）

1. `ci_build_android.bash` 里 `LIBFFI_VERSION` 从 `3.4.6` 提到 **`3.8.0`**（可用环境变量覆盖），和主仓库 `src/lwjgl3` 保持一致。已验证可编可链接。
2. **把 FreeBSD 支持并进来了**（等于 `patches/lwjgl3-333-freebsd.patch` 的 Java 侧）：`Platform` 加 `FREEBSD`、`APIUtil` 加分支、新增 `org.lwjgl.system.freebsd.FreeBSDLibrary`。因为 `ci_build_android.bash` 跳过 generator（保住 LWJGLX 函数），生成的 `org/lwjgl/system/freebsd/DynamicLinkLoader.java` 直接放在 `modules/lwjgl/core/src/generated/java/` 里。所以 Android 流水线产出的 `lwjgl-3.3.3.jar` 同时支持 Android / FreeBSD / LoongArch（FreeBSD 的 natives 仍由 `build-lwjgl3-333-freebsd.sh` 从 `src/lwjgl3-333` 编）。

### 入库时的坑

fork 的 `.gitignore` 会挡住几个构建必需的文件，直接 `git add` 会丢：

- `modules/lwjgl/lwjglx/src/generated/java/touch.txt`（被 `touch.txt` 规则挡）——缺了 `ant compile` 会报 `srcdir ... does not exist`
- `gradlew.bat` / `build_native_image.*` / `gradle-wrapper.jar`

需要用 `git add -f` 补回来。

### CI

`.github/workflows/build-lwjgl3-android.yml`，手动触发，按 ABI 矩阵跑：

```bash
gh workflow run build-lwjgl3-android.yml -f abi=arm64
```

产物 `publish/lwjgl/<lib>-natives-android-<abi>/3.3.3/<...>.jar`，实测 arm64 出了 core / glfw / openal / opengl / opengles / stb / freetype / shaderc / nanovg / nuklear / par / tinyfd / vma。

ELF 校验：`OSABI=0 (SysV/Android)`、`e_machine=183 (AArch64)`。

## LWJGL2 时代（MC ≤1.12.2）：lwjglx

原版 `lwjgl-2.9.3` 的 JNI 只有 x86/x64 汇编路径，arm64/loongarch 上没法直接移植。
绕法是 **lwjglx**（LWJGL2 API 跑在 LWJGL3 上）：`lwjgl-lwjglx-3.3.3.jar`，**纯 Java 零 natives**，224 KB / 160 个类：

| 包 | 类数 | 内容 |
| --- | --- | --- |
| `org.lwjgl.opengl` | 43 | `Display` / `GLContext` / `PixelFormat` / `Drawable`，转给 LWJGL3 的 `GL*` + `GLFW` |
| `org.lwjgl.util.glu` / `.vector` / `util` | 47 / 16 / 19 | LWJGL2 的 GLU（tessellation 全套）和向量/工具类，原样搬过来 |
| `org.lwjgl.input` | 14 | `Keyboard` / `Mouse` / `Cursor` / `Controller` → GLFW |
| 根 | 17 | `BufferUtils` / `Sys` / `MemoryUtil` / `PointerWrapper` |
| `org.lwjgl.openal` | 4 | 只有 `EFX10` / `EFXUtil` / `OpenALException` / `Util` 辅助类 |

`org.lwjgl.openal.AL / AL10 / ALC10` **不在 lwjglx 里**：LWJGL3 的 openal 保留了 LWJGL2 的类名、方法名和 `ALCdevice.device` 字段，所以 1.12.2 的声音代码直接落到 `lwjgl-openal-3.3.3.jar` 上，不用改。

启动器侧替换（`≤1.12.2` 的 version json）：

1. 删 `lwjgl-2.9.3.jar` + `lwjgl_util-2.9.3.jar`（`org.lwjgl.util.*` 由 lwjglx 提供）和它们的 `natives-*`
2. 加 `lwjgl-lwjglx:3.3.3` + LWJGL3 的 `lwjgl` / `lwjgl-opengl` / `lwjgl-openal` / `lwjgl-glfw` **Java jar 3.3.3**
3. natives 换成对应平台的 3.3.3（android / linux-arm64 / linux-loongarch64 / freebsd-x64 / freebsd-arm64 都有）
4. 渲染器：1.12 只要 GL 2.1 级，GL4ES 够用，MobileGlues 更好

局限：lwjglx 只覆盖 LWJGL2 的常用面（`ARBBufferObject` / `EXTAbgr` / `EXTTextureRectangle` 之外的 `ARB*`/`EXT*` 类没有）；mod 直接调 LWJGL2 原生扩展会踩空。没在真机上验证过。

## 交叉平台如何补齐 26.3+ 的模块

26.3 起 Vulkan 渲染依赖 `shaderc`，26.4 起 Vulkan 成为默认渲染器，shaderc 变成强制；
同时模块集换成 `lwjgl / sdl / opengl / openal / stb / jemalloc / freetype / shaderc / spvc / vma / vulkan`（glfw 已移除，但仍保留给 ≤1.21）。

上游 `build.lwjgl.org` 只有 x64 的预编译库，两个交叉平台的来源：

| 模块 | loongarch64 | freebsd-arm64 |
| --- | --- | --- |
| `sdl` | Debian `libsdl3-0` | FreeBSD pkg `sdl3` |
| `shaderc` | Debian `libshaderc1`（glslang/spirv-tools 静态内置） | FreeBSD pkg `shaderc`（库名 `libshaderc_shared.so`） |
| `jemalloc` | Debian `libjemalloc2` | **源码交叉编译**（14 起移出 base，ports 无独立包） |
| `freetype` | Debian `libfreetype6` | FreeBSD pkg `freetype2` |
| `spvc` | Debian `libspirv-cross-c-shared0` | FreeBSD pkg `spirv-cross` |
| `vma` | 仓库自带头文件，用交叉 g++ 编 | 同左；需给 clang 指 sysroot 里的 libc++ 头（`-isystem $SYSROOT/usr/include/c++/v1 -stdlib=libc++`） |

`libfreetype` 来自发行版，会依赖 libpng/zlib/brotli 等基础库（目标系统通常都有），与 LWJGL 自己编的最小 freetype 略有差异。

## linux-arm64（官方产物有问题）

官方的 `natives-linux-arm64` 在 Fedora arm64 等系统上起不来，所以自己编一份（`workflow/build-lwjgl3-linux-arm64.sh`，
job `lwjgl3-natives-linux-arm64`，在 x86 runner 上用 `gcc-aarch64-linux-gnu` 交叉编译）：

| 模块 | 来源 |
| --- | --- |
| `core` / `opengl` / `stb` / `vma` | 交叉编 LWJGL 3.4.3 源码（libffi 3.8.0 源码编，`-fPIC`） |
| `glfw` | 源码交叉编（LWJGL-CI fork，X11 头用宿主机的） |
| `sdl` / `jemalloc` / `freetype` / `shaderc` / `spvc` / `openal` | Debian arm64 的 `libsdl3` / `libjemalloc2` / `libfreetype6` / `libshaderc1` / `libspirv-cross-c-shared0` / `libopenal1` |
| `libGL`（仅链接用） | Debian arm64 的 `libglvnd0` |

注意 OpenAL Soft 不能用源码编：Ubuntu 22.04 的 GCC 11 过不了它的 C++23 ranges 代码（`std::views::split`），所以用发行版包。

## shaderc（26.3+ 必需）

MC 26.3 引入 Vulkan 渲染，开始依赖 `lwjgl-shaderc`；**26.4 起 Vulkan 成为默认渲染器，shaderc 变成强制依赖**。
上游 `build.lwjgl.org` 只提供 x64 / freebsd-x64 的预编译 `libshaderc.so`，所以两个交叉平台单独取：

| 平台 | 来源 | 说明 |
| --- | --- | --- |
| loongarch64 | Debian `pool/main/s/shaderc` 的 `libshaderc1_*_loong64.deb` | 只依赖 libc/libstdc++/libm/libgcc——glslang 和 spirv-tools 是**静态链进去的**；`libshaderc.so.1` 是副本，删掉并 strip（11 MB → 10 MB） |
| freebsd-arm64 | `pkg.freebsd.org/FreeBSD:14:aarch64` 的 `shaderc` 包 | 库名是 **`libshaderc_shared.so`**（不是 `libshaderc.so`），同样是自包含的 |

打包规则：同一 natives 目录下的其它 `*.so*` 会一起进该模块的 jar（配合 `patchelf --set-rpath '$ORIGIN'` 时的依赖共享），
但实测两个平台都不需要额外依赖，所以 jar 里只有 `libshaderc.so`。

## loongarch64 实现

补丁：`patches/lwjgl3-loongarch64.patch`（CI 里 `git apply`，不改 submodule）。

- `config/build-definitions.xml` — 新增 `build.arch.loongarch` 探测、`loongarch64` 归一化，从 `x64|x86` 分支排除，并加入合法 arch 白名单（否则第 87 行直接 fail）。
- `config/linux/build.xml` — 三元组 `loongarch64-linux-gnu`、`-march=loongarch64 -mabi=lp64d`、libffi 头文件路径。
- `modules/lwjgl/core/src/main/c/libffi/loongarch64/ffitarget.h` — vendor 自 **libffi 3.8.0**（上游 vendored 的 `ffi.h` 是 3.8.0，版本必须一致，否则 `ffi_call_plan_*` 之类的符号对不上）。

### 关键事实

1. **glfw / openal / libffi 在 LWJGL3 仓库里没有源码**：`config/linux/build.xml:201,464,473` 是从 `build.lwjgl.org` 下载预编译的 `libffi.a` / `libglfw.so` / `libopenal.so`。
2. 它们的源码在 `LWJGL-CI/glfw` 和 `LWJGL-CI/openal-soft` 两个 fork 里，CI 直接 clone 后交叉编译。
3. GLFW 的 CMake 只用 X11 做**头文件**，库本身运行时 `dlopen`，所以交叉编译不需要目标平台的 libX11；同理 OpenAL 的 ALSA 后端也是 `dlopen`，链接期给个桩库即可。
4. `liblwjgl_opengl.so` 链接期需要 `libGL.so.1`，用桩库满足 `-Wl,--no-undefined`，运行时用驱动真正的 libGL。
5. natives 输出目录里会出现字面量 `${module.<name>.path}` 这类目录名（ant 里该属性没定义），所以 `workflow/build-lwjgl3.sh` **按文件名**映射模块，不要改成按目录。

### 产物

与 Minecraft 的 `libraries/org/lwjgl` 同构，前面多一层库名（`publish` 里还要放别的库）：`<libName>/<artifactId>/<version>/<artifactId>-<version>.jar`。

```
publish/lwjgl/lwjgl/3.5.0/lwjgl-3.5.0.jar
publish/lwjgl/lwjgl-natives-linux-loongarch64/3.5.0/lwjgl-natives-linux-loongarch64-3.5.0.jar
publish/lwjgl/lwjgl-glfw/3.5.0/lwjgl-glfw-3.5.0.jar
publish/lwjgl/lwjgl-glfw-natives-linux-loongarch64/3.5.0/lwjgl-glfw-natives-linux-loongarch64-3.5.0.jar
```

库名由 `LIB_NAME` 控制（默认 `lwjgl`）。

`publish/manifest.json` 由 `workflow/manifest.sh` 扫描 publish 下所有 jar 生成，格式与 Minecraft 的 `libraries` 条目一致：

```json
{
  "libraries": [
    {
      "name": "org.lwjgl:lwjgl:3.5.0:natives-linux-loongarch64",
      "downloads": {
        "artifact": {
          "path": "lwjgl/lwjgl-natives-linux-loongarch64/3.5.0/lwjgl-natives-linux-loongarch64-3.5.0.jar",
          "url": "https://raw.githubusercontent.com/Qomicex-Public/Qomicex.Libraries/main/publish/...",
          "sha1": "ddf17cd6...",
          "size": 96483
        }
      },
      "rules": [{ "action": "allow", "os": { "name": "linux" } }]
    }
  ]
}
```

Java jar 没有 `rules`（与架构无关）；natives 按 classifier 推 `os`（windows/osx/freebsd/linux）。
`url` 的前缀由 `BASE_URL` 控制，默认指向仓库 raw 的 `main/publish`——需要 jar 真的入库或换成自己的文件服务器地址。

natives jar 内部（对齐官方 `lwjgl-3.2.2-natives-windows.jar`）：

```
META-INF/MANIFEST.MF     含 LWJGL-Platform / Multi-Release / Specification-Version
liblwjgl.so
liblwjgl.so.sha1         库文件 SHA-1
liblwjgl.so.git          产出该库的源码 revision
```

主 jar：`org/lwjgl/**.class` + `META-INF/MANIFEST.MF`（`Multi-Release: true`）+ `META-INF/INDEX.LIST` + 当前平台 `<lib>.so.sha1`（官方主 jar 同样带各平台 `.sha1`）。

主 jar 是**多版本 jar**，与 Java 17–25 的官方产物一致：

- 基座类用 JDK 8 编（`JAVA8_HOME` 提供 `rt.jar` 作 bootclasspath）
- `META-INF/versions/11/` — 9 个类（`VersionImpl`、`Pointer`、`StackWalkUtil`、`CheckIntrinsics`）
- `META-INF/versions/25/` — 138 个类（FFM 内存后端）

只有 `linux-x64` job 负责产出 Java jar（`JAVA_JARS=1`），其余平台只出 natives，避免同名 jar 互相覆盖。

- `SHIP` 变量控制发布哪几个模块（默认上面 5 个），其余 binding 即使编出来也不打包。
- 与官方 jar 的差异：natives jar 里没有 `META-INF/versions/9/module-info.class`（要 JDK 9+ 跑 `ant release` 才生成，放在 classpath 上的启动器不受影响）。主 jar 的多版本类齐全（11/25），Java 17–25 正常，Java 24+ 禁用 Unsafe 时走 FFM 后端。

### 未验证

- 从未在真正的 LoongArch 机器上跑过。GLFW/OpenAL 是 LWJGL-CI fork 的源码交叉编译版本，行为应与上游一致，但需要在真机（如 3A6000）上实测画面与声音。
- 交叉编译的 glibc 版本取决于 `gcc-loongarch64-linux-gnu`（Ubuntu 26.04 提供），旧发行版上可能要求更高 glibc。

## 接进 Minecraft

删哪些库、加哪些、传什么 JVM 参数，见 [minecraft-adapter.md](minecraft-adapter.md)。

## Android GLFW 替身

Android 没有可用的原生 GLFW（LWJGL 的 `libglfw.so` 是从 build.lwjgl.org 下载的 Linux glibc 预编译；
3.3.3 早期误打进 `natives-android-*` 的三个坏包已删除）。改用纯 Java 替身
`org.lwjgl:lwjgl-glfw-classes`（3.3.3 / 3.4.1 / 3.4.3；源码 `src/glfw-stub`，源自 Pojav `jre_lwjgl3glfw` +
3.4.x 的 8 个方法），启动器桥 `com.qomicex.platform.ExecBridge` 见
[glfw-stub.md](glfw-stub.md) 与 [exec-bridge.md](exec-bridge.md)。
