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

补丁不能直接改 submodule，用 `patches/` 里的补丁在 CI 里 `git apply`。

1. `config/linux/build.xml:8-12` — 加三元组 `loongarch64-linux-gnu`。
2. `config/linux/build.xml:41-44` — 加编译目标参数 `-march=loongarch64 -mabi=lp64d`（3A5000 可 `-march=la464`）。
3. `config/linux/build.xml:182-189` — 加 `-I${src.main.rel}/libffi/loongarch64` 与 `-DLOONGARCH64`。
4. `modules/lwjgl/core/src/main/c/libffi/loongarch64/` — **缺目录，必须 vendor** libffi 3.4.6 的 `src/loongarch64/{ffi.c,ffitarget.h,internal.h,sysv.S}`。
5. `build.xml:1314-1346` — 加 `<natives-jar platform="linux-loongarch64" path="linux/loongarch64" type="so">`，否则不会产出 natives jar。
6. `build.gradle.kts:56-67` — `Platforms` 加 `LINUX_LOONGARCH64("natives-loongarch64")`（只影响 gradle 发布，不影响 ant 构建）。

风险：OpenAL Soft 没有 loongarch SIMD 分支，走参考 C 实现能编但要实测；GLFW 走 X11 与架构无关，通常直接过。

## 交叉编译环境

Ubuntu 没有 loong64 port 仓库，上游那套 `dpkg --add-architecture` 用不了。两条可行路线：

- Debian loong64 交叉 sysroot（`gcc-loongarch64-linux-gnu` + `libc6-dev-loong64-cross`）+ 手工提供 X11/GTK 头文件。
- QEMU 下跑 loong64 容器原生编译（`--platform linux/loong64`），慢但依赖最好装。

## Minecraft 需要的模块

只编 core + `glfw` / `opengl` / `openal` / `stb`，`workflow/build-lwjgl3.sh` 里已把这 4 个之外的 binding 全部关掉。
