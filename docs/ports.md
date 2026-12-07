# 平台支持现状

目标：让 Minecraft 在 loongarch64 / FreeBSD / Android 上拿到可用的 LWJGL natives。

| 平台 | 现状 | 结论 |
| --- | --- | --- |
| Fedora (x64/arm64) | 就是 Linux | **不用编译**，上游 `natives-linux` / `natives-linux-arm64` 直接可用。启动器报错说明是启动器映射问题 |
| FreeBSD x64 | 上游支持，`config/freebsd/build.xml` 存在 | 上游已发布 `natives-freebsd`，`build.yml` 里也能自建 |
| FreeBSD arm64 | 上游只有 x86-64 构建脚本 | 需移植 + 真机/交叉工具链 |
| loongarch64 (Linux) | **上游无支持**，libffi 只 vendor 了 aarch64/arm/ppc64le/riscv64/x86 | 需要 fork + 打补丁，见下 |
| Android | **上游无支持**：LWJGL3 用 GLFW/X11/GLX，Android 只有 EGL/GLES，没有窗口后端 | 从这两个仓库编不出来；唯一现实路径是复用 PojavLauncher 的 lwjgl3 分支和 NDK 产物 |
| LWJGL2 (MC ≤1.12) | 只有 x86/x64 原生代码，无 arm64/loongarch 分支 | loongarch/Android 上属于死路，不要在这条线投入 |

## loongarch64 移植点（lwjgl3）

已落地的补丁：`patches/lwjgl3-loongarch64.patch`（CI 里 `git apply` 到 submodule，不改上游）。

补丁内容：

1. `config/build-definitions.xml` — 新增 `build.arch.loongarch` 探测、`loongarch64` 归一化，把 loongarch 从 `x64|x86` 分支里排除，并把 `loongarch64` 加进合法 arch 白名单（否则第 87 行直接 fail）。
2. `config/linux/build.xml` — 三元组 `loongarch64-linux-gnu`、编译参数 `-march=loongarch64 -mabi=lp64d`、libffi 头文件路径。
3. `modules/lwjgl/core/src/main/c/libffi/loongarch64/ffitarget.h` — vendor 自 libffi 3.4.6，上游只带了 aarch64/arm/ppc64le/riscv64/x86。

**关键事实**：LWJGL 的 `glfw` 和 `openal` 模块在仓库里没有 C 源码，`config/linux/build.xml:464,473` 是从 `build.lwjgl.org` **下载预编译的 `libglfw.so` / `libopenal.so`**，`libffi.a` 同理（`:201`）。所以 loongarch64 的这几个库必须另外准备——`workflow/build-lwjgl3-loongarch64.sh` 用发行版（Debian trixie loong64）现成的库顶替，并以 `LWJGL_BUILD_OFFLINE=true` 跳过下载。

仍缺（这些是真缺口，不是配置问题）：

- GLFW / OpenAL Soft 用的是发行版版本，不是 LWJGL 自带补丁版，行为可能和上游 natives 有差异，需要实测游戏画面与声音。
- QEMU 下编译未在 loong64 真机验证。
- FreeBSD arm64 没有构建脚本。


## Minecraft 需要的模块

只编 core + `glfw` / `opengl` / `openal` / `stb`，`workflow/build-lwjgl3.sh` 里已把这 4 个之外的 binding 全部关掉。
