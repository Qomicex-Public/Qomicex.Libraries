# Minecraft 兼容性适配指南

给启动器 / 整合包作者：怎么把本仓库的 LWJGL 产物接进 Minecraft，让 **FreeBSD、LoongArch64、Android** 这些官方没覆盖的平台能跑起来。

只讲三件事：**删哪些库、加哪些库、传哪些 JVM 参数**。

---

## 一页速查

| 目标平台 | classifier | 删 | 加 | 额外 JVM |
| --- | --- | --- | --- | --- |
| FreeBSD x64 | `natives-freebsd-x64` | 所有 `natives-*`（非 freebsd） | 该版本模块的 `natives-freebsd-x64`；3.3.3 另加 8 个 3.3.3 Java jar（`/api/adaptation` 已带） | 无（可选 `-Dorg.lwjgl.opengl.libname=libGL.so.1`） |
| FreeBSD arm64 | `natives-freebsd-arm64` | 同上 | 同上，换 arm64 | 无 |
| LoongArch64 | `natives-linux-loongarch64` | 所有 `natives-*`（尤其 `natives-linux`） | 该版本模块的 `natives-linux-loongarch64` | 无（软渲染加 `LIBGL_ALWAYS_SOFTWARE=1`） |
| Android arm64 | `natives-android-arm64` | 所有 `natives-*` | 该版本模块的 `natives-android-arm64` | `-Dorg.lwjgl.opengl.libname=<渲染器.so>` |
| Android arm32 / x64 | `natives-android-arm32` / `-x64` | 同上 | 同上 | 同上 |

**Java jar 一般不动**（MC 的 version json 里已经声明了 `org.lwjgl:*` 的 Java jar，从 Mojang CDN / Maven 下就行），**只换 natives**。例外：**FreeBSD 3.3.3 要整套换成 3.3.3 的 Java jar**（上游 3.3.3 没有 freebsd 分支；`/api/adaptation` 已把 8 个模块 Java jar 直接放进 `libraries`，启动器按 group:artifact[:classifier] 取最高版本即可顶掉 version json 里的旧版 3.3.1 / 3.3.2）、26.4、≤1.12.2，见对应小节。3.4.1 / 3.4.3 桌面不替换 Java jar（26.2 的 core jar 在 Mojang json 里是 `org.lwjgl:lwjgl:3.4.1:unsafe`，这条线未在真机验证，启动器需按 json 里的 classifier 处理）。

---

## 一、三个硬约束

1. **版本必须对齐**。natives 和 Java jar 是同一版 LWJGL 编出来的，混用会出现 `UnsatisfiedLinkError` 或静默崩溃。

   | MC | LWJGL | Java | 模块 |
   | --- | --- | --- | --- |
   | ≤1.12.2 | 2.9.3 → 用 lwjglx 换成 3.3.3 | 8 | 见 §七 |
   | 1.13–1.16.4 | 3.1.6 / 3.2.1 | 8 | lwjgl glfw jemalloc openal opengl stb |
   | 1.16.5–1.17.1 | 3.2.2 | 8 / 16 | + tinyfd |
   | 1.18–1.20.1 | 3.3.1 | 17 | 同上 |
   | 1.20.2–1.21.11 | 3.3.2 / 3.3.3 | 17 / 21 | + freetype（1.21 起） |
   | 26.1–26.2 | 3.4.1（26.2 core 是 `:unsafe`） | 25 | lwjgl freetype glfw jemalloc openal opengl stb tinyfd；26.2 起 + shaderc spvc vma vulkan |
   | 26.3 | 3.4.3（freetype 是 `3.4.3-mojang-2.15.0`） | 25 | lwjgl freetype jemalloc openal opengl **sdl** shaderc spvc stb vma vulkan |
   | 26.4 | `3.4.3-mojang`（freetype 同上） | 25 | 同上 |

   本仓库产 **3.3.3 / 3.4.1 / 3.4.3** 三个版本线（3.4.1 的 Java jar 从 Maven 上游取，本仓库只补 natives）：

   - `1.20.2 – 1.21.11`：直接用 3.3.3（同为 3.3.x，安全）
   - `1.13 – 1.20.1`：需要 3.1.6 / 3.2.x / 3.3.1，本仓库**没有**；拿 3.3.3 顶替属于未验证（Java jar 也得一起换），要跑就得改 `LWJGL_SRC` 自建对应 tag
   - `26.1 / 26.2`：3.4.1；26.2 的 core jar 在 Mojang json 是 `org.lwjgl:lwjgl:3.4.1:unsafe`，整条线未做真机验证
   - `26.3 / 26.4`：3.4.3

2. **natives jar 里是平铺的 `lib*.so`**（`liblwjgl.so`、`libopenal.so`…），不是 `linux/x64/liblwjgl.so` 那种分目录结构。启动器把 jar 里的东西解压到 `${natives_directory}` 即可，LWJGL 靠这两个属性找：

   ```
   -Djava.library.path=${natives_directory}
   -Dorg.lwjgl.system.SharedLibraryExtractPath=${natives_directory}
   ```

   （这两条 MC 自己已经在 `arguments.jvm` 里给了，不用你加。26.4 改成了 `${natives_directory}/java` 和 `${natives_directory}/lwjgl` 两个目录。）

3. **classifier 要按 `os.name` + `os.arch` 自己挑**。MC 的 `rules` 只带 `os.name`（连 `natives-macos-arm64` 也只写 `osx`），`manifest.json` 里的 `rules` 同样只带 `os.name`。arch 必须由启动器判断：

   | `os.arch`（`uname -m`） | 平台 | classifier |
   | --- | --- | --- |
   | `x86_64` / `amd64` | FreeBSD / Linux | `freebsd-x64` / `linux-…x64` |
   | `aarch64` / `arm64` | FreeBSD | `freebsd-arm64` |
   | `aarch64` / `arm64` | Linux | `linux-arm64` |
   | `loongarch64` | Linux | `linux-loongarch64` |
   | `aarch64` | Android（`arm64-v8a`） | `android-arm64` |
   | `arm` | Android（`armeabi-v7a`） | `android-arm32` |
   | `x86_64` | Android（`x86_64`） | `android-x64` |

---

## 二、仓库提供什么

| 入口 | 用途 |
| --- | --- |
| `https://libraries.qomicex.cn/api/manifest.json` | 全量清单，Minecraft `libraries` 格式（name / path / url / sha1 / size / rules） |
| `https://libraries.qomicex.cn/api/libraries?os=freebsd&arch=arm64` | 过滤后的清单（`os` 匹配 `rules[].os.name`，`arch` 读 `rules[].os.arch`） |
| `https://libraries.qomicex.cn/api/adaptation?os=freebsd&arch=arm64` | **平台适配列表**：要加的库、要删的库、要替换的 Java jar、JVM 参数，按 `3.3.3` / `3.4.1` / `3.4.3` / `legacy` 分好 |
| `https://libraries.qomicex.cn/file/<path>` | 直链下载 jar |

`rules[].os` 里带 `arch`（`x64` / `arm64` / `arm32` / `loongarch64`），Java jar 没有 `rules`（不分架构、通用）。严格比较 `os.arch` 的第三方启动器需要把这个值映射成自己的写法（如 `x86_64` / `aarch64`）。

单条长度示例（启动器可以直接把这段塞进 `libraries`）：

```json
{
  "name": "org.lwjgl:lwjgl:3.3.3:natives-freebsd-arm64",
  "downloads": {
    "artifact": {
      "path": "lwjgl/lwjgl-natives-freebsd-arm64/3.3.3/lwjgl-natives-freebsd-arm64-3.3.3.jar",
      "url": "https://raw.githubusercontent.com/Qomicex-Public/Qomicex.Libraries/main/publish/lwjgl/lwjgl-natives-freebsd-arm64/3.3.3/lwjgl-natives-freebsd-arm64-3.3.3.jar",
      "sha1": "<从 manifest.json 取>",
      "size": 61769
    }
  },
  "rules": [{ "action": "allow", "os": { "name": "freebsd", "arch": "arm64" } }]
}
```

各平台实际有哪些模块（`publish/` 现状）：

| classifier | 3.3.3 | 3.4.1 | 3.4.3 |
| --- | --- | --- | --- |
| `freebsd-x64` / `-arm64` | lwjgl freetype glfw jemalloc openal opengl stb tinyfd（8） | lwjgl freetype glfw jemalloc openal opengl shaderc spvc stb tinyfd vma（11） | + sdl shaderc spvc vma（共 12） |
| `linux-arm64` / `linux-loongarch64` | 同 freebsd 的 8 个 | 同上 11 个 | 同上 12 个 |
| `android-arm64` / `-arm32` / `-x64` | lwjgl freetype nanovg nuklear openal opengl opengles par shaderc stb tinyfd vma（12，不含 glfw） | lwjgl freetype jemalloc openal opengl shaderc spvc stb tinyfd vma（10，**无 glfw natives**） | lwjgl freetype jemalloc openal opengl sdl shaderc spvc stb vma（10） |
| Java jar（无 classifier） | lwjgl freetype glfw **lwjglx** openal opengl opengles stb tinyfd | **用 Maven 上游 3.4.1**（本仓库不出） | + jemalloc sdl shaderc spvc vma vulkan |

`lwjgl-vulkan` 只有 Java jar，**没有 natives**：非 macOS 平台的 Vulkan 由系统 `libvulkan.so` 提供，和官方一致（26.2 的 3.4.1、26.3+ 的 3.4.3 都一样）。

3.3.3 的 Java jar 是**一套通吃**：`Platform` 里同时有 `WINDOWS / LINUX / MACOSX / FREEBSD` 四个分支，Android 走 `LINUX` 分支，所以同一份 `lwjgl-3.3.3.jar` 在 Android、FreeBSD、LoongArch 上都能用（FreeBSD 分支是本仓库回移植的，上游 3.3.3 没有）。3.4.1 / 3.4.3 的上游本身就带 FreeBSD，Java jar 直接用 Maven 上的 3.4.1 / 3.4.3，不需要 replace。

---

## 三、通用流程（五步）

1. 读 `manifest.json`，按目标平台的 classifier 过滤出候选条目。
2. **删**：把 version json 里所有 `org.lwjgl:*:natives-*` 里不属于目标平台的删掉。匹配规则写死 `^org\.lwjgl:`，别用 `org.lwjgl` 前缀乱删（3.3.3 的 `org.lwjgl:lwjgl` 和 2.9.3 的 `org.lwjgl.lwjgl:lwjgl` 是两套）。
3. **加**：该 MC 版本需要的模块（见 §一 的表），只加 natives。
4. **参数**：一般不用加，Android 需要指渲染器（见 §六）。
5. **校验**：`sha1` 对得上；`file liblwjgl.so` 看到期望的 `ELF 64-bit … FreeBSD` / `ARM aarch64` / `x86-64`。

启动器里实现"删"最省事的写法（伪代码）：

```java
// 目标平台：os = freebsd|linux|android, arch = x64|arm64|arm32|loongarch64
String keep = "natives-" + os + "-" + arch;
libs.removeIf(l -> l.name.startsWith("org.lwjgl:") &&
                   l.name.matches("^org\\.lwjgl:[^:]+:[^:]+:natives-.+") &&
                   !l.name.endsWith(keep));
libs.addAll(manifestEntriesFor(keep));   // 再补目标平台缺的模块
```

---

## 四、FreeBSD

### 前置

```bash
pkg install openjdk21            # 或按 MC 版本选 8/17/21/25；必须是原生 FreeBSD JDK
pkg install mesa-libs libglvnd   # 提供 libGL.so.1
pkg install libX11 libXcursor libXrandr libXinerama libXi   # libglfw.so 的运行时依赖
```

> ⚠️ 如果你用的是 **Linux JDK + linuxulator**（`/compat/linux`），`os.name` 是 `Linux`，走的是 `natives-linux-x64`，本仓库的 freebsd 产物**用不上**。两条路别混。

### 删

```
org.lwjgl:<模块>:<版本>:natives-linux
org.lwjgl:<模块>:<版本>:natives-linux-arm64
org.lwjgl:<模块>:<版本>:natives-linux-loongarch64
org.lwjgl:<模块>:<版本>:natives-windows* / natives-macos*
```

（MC 的 rules 本来就不会选 `natives-linux`，但很多启动器不按 rules 过滤而是全加 —— 两个同名同路径的 `liblwjgl.so` 同时解压到 natives 目录，谁赢看解压顺序，这是最典型的"在某些机器上能跑"的原因。）

### 加

`1.21.x`（8 个模块）：

```
org.lwjgl:lwjgl:3.3.3:natives-freebsd-x64
org.lwjgl:lwjgl-freetype:3.3.3:natives-freebsd-x64
org.lwjgl:lwjgl-glfw:3.3.3:natives-freebsd-x64
org.lwjgl:lwjgl-jemalloc:3.3.3:natives-freebsd-x64
org.lwjgl:lwjgl-openal:3.3.3:natives-freebsd-x64
org.lwjgl:lwjgl-opengl:3.3.3:natives-freebsd-x64
org.lwjgl:lwjgl-stb:3.3.3:natives-freebsd-x64
org.lwjgl:lwjgl-tinyfd:3.3.3:natives-freebsd-x64
```

`26.1 / 26.2`（11 个模块，3.4.1）：在 1.21.x 的 8 个基础上加 `shaderc` `spvc` `vma`（26.1 用不到后三个，一起加无妨）；Java jar 用 Maven 上游 3.4.1。

`26.3 / 26.4`（MC 需要 10 个 natives，3.4.3）：把上面换成 3.4.3，`glfw`/`tinyfd` 换成 `sdl` `shaderc` `spvc` `vma`。

arm64 机器把 `freebsd-x64` 换成 `freebsd-arm64`。

**FreeBSD + 1.21.x 还要求整套 3.3.3 Java jar**（26.x 用 3.4.1 / 3.4.3，Mojang / Maven 那份本来就带 FreeBSD，不用换；26.2 的 core 是 `:unsafe` 分类器）：

```
org.lwjgl:lwjgl:3.3.3
org.lwjgl:lwjgl-freetype:3.3.3
org.lwjgl:lwjgl-glfw:3.3.3
org.lwjgl:lwjgl-jemalloc:3.3.3
org.lwjgl:lwjgl-openal:3.3.3
org.lwjgl:lwjgl-opengl:3.3.3
org.lwjgl:lwjgl-stb:3.3.3
org.lwjgl:lwjgl-tinyfd:3.3.3
```

上游 3.3.3 的 `Platform` 里没有 `FREEBSD` 分支（会被映射成 LINUX，然后去调 `org.lwjgl.system.linux.DynamicLinkLoader` 的 JNI 符号，而 FreeBSD natives 里没有），所以 core 这一条必须用我们的 jar。**只换 core 不够**：1.20.1 的 version json 写的是 3.3.1，启动器 core 的 `check_libs_ver` 按 `group:artifact[:classifier]` 分组取最高版本——若只把 core 顶到 3.3.3，glfw / opengl / openal / stb / tinyfd / jemalloc / freetype 仍是 3.3.1，3.3.1 的 `GLFWVidMode` 会调用 3.3.3 core 里已移除的 `wrap(Class, long, int)` → `NoSuchMethodError`。所以 8 个模块同版本一起给，旧版 3.3.1 / 3.3.2 会被自动淘汰，不用按旧版本号逐条枚举。`/api/adaptation?os=freebsd&arch=...&version=3.3.3` 已把这 8 个 Java jar 放在 `libraries` 里（core 同时保留在 `replace` 中同坐标覆盖，也可留空）。桌面这里不包含 `lwjgl-glfw-classes` / `lwjgl-lwjglx`（后者只在 `legacy` 里）。

### JVM

MC 自带的两条参数够用。出问题时才加：

| 参数 | 场景 |
| --- | --- |
| `-Dorg.lwjgl.opengl.libname=libGL.so.1` | mesa/libglvnd 装在非标准路径，或 `GL.create()` 报 `Failed to dynamically load library` |
| `-Dorg.lwjgl.openal.libname=libopenal.so.1` | 想用系统 OpenAL 而不是 jar 里自带的 |
| `-Dorg.lwjgl.util.NoChecks` | 不做，只在排查时用 |

### 坑

- **3.3.3 的 FreeBSD 是本仓库回移植的**（上游 3.3.3 没有 FreeBSD 支持）：natives 由 `build-lwjgl3-333-freebsd.sh` 从 `src/lwjgl3-333` + 补丁编，Java 侧的 `FREEBSD` 分支已并入发布出去的 3.3.3 Java jar（和 Android 共用同一份），所以不需要额外处理。
- 产物按 **FreeBSD 14.4 base** 构建，13.x 可能缺符号。
- `libglfw.so` 依赖 X11 系系统库，`ldd` 一下看缺什么（`pkg which /usr/local/lib/libX11.so.6`）。
- 音频走 OpenAL Soft，jar 里自带 `libopenal.so`，不用装系统包。
- 3.4.1 / 3.4.3 上游 Java jar 已带 FreeBSD 分支，只需换 natives；3.4.1 的 natives 与 3.3.3 一样按 `freebsd-x64` / `-arm64` 提供。

---

## 五、LoongArch64

### 前置

```bash
sudo apt install libgl1-mesa-dri libglx-mesa0   # Debian loong64；提供 libGL.so.1
```

Java 用原生 loongarch64 JDK（Debian loong64 的 `openjdk-21-jdk`，或 Loongnix 自带）。`os.arch=loongarch64`。

### 删

同上：所有 `natives-linux`（官方那个是 x64 的）、`natives-windows*`、`natives-macos*`、`natives-freebsd-*`、`natives-android-*`。

### 加

`1.21.x` 把 §四 的 `natives-freebsd-x64` 换成 `natives-linux-loongarch64`（8 个模块）；`26.1 / 26.2` 用 3.4.1 的 11 个模块（无 sdl）；`26.3+` 用 3.4.3 里 MC 要的模块（含 sdl，publish 12 个里 MC 用 10 个 natives + vulkan Java jar）。3.4.1 / 3.4.3 的 Java jar 用上游 Maven 版本。

### JVM

默认不需要。软渲染（没有可用 GPU 驱动时）：

```
LIBGL_ALWAYS_SOFTWARE=1
```

`GL.create()` 找不到 libGL 时：`-Dorg.lwjgl.opengl.libname=libGL.so.1`。

### 坑

- **上游 LWJGL 3.3.3 没有 loongarch 支持**，natives 是本仓库打补丁编的（`patches/lwjgl3-333-loongarch64.patch`，含 libffi shim 和 liburing 的 `open_how` 保护）。
- `Platform.Architecture` 会把 `loongarch64` 认成 `X64`（只看 `os.arch` 里有没有 `64`）。只影响"按架构分子目录"的路径映射，natives jar 是平铺的，不受影响。
- 机器实际是 Loongson 3A5000/3A6000 时基本只有 llvmpipe 可用，1.17+ 的 GL 3.2 需求会很吃力。

---

## 六、Android

### 前置

- 启动器：Pojav 系（PojavLauncher / Zalith / FoldCraft…）或自研 core，自带 arm64 JVM。
- **JRE**：我们不负责分发 Windows/macOS/Linux 的 JDK（用系统装好的），Android 的 JRE 走 `GET /api/runtime?os=android&arch=<abi>&java=<8|17|21|25>`，拿 `universal` + `bin-<abi>` 两个分片解到同一目录即可（镜像在仓库 Release，带 sha1）。
- 渲染器（**必需**，Android 没有桌面 GL）：GL4ES / MobileGlues / Zink / VirGL 之一，见本节末尾的渲染器表。

### 删

```
org.lwjgl:<模块>:<版本>:natives-linux / natives-linux-* / natives-windows* / natives-macos* / natives-freebsd-*
```

MC ≤1.12.2 还要删 LWJGL2 那一组，见 §七。

### 加

`1.21.x`（7 个 natives，3.3.3；glfw 用 Java 替身，见下）→ `natives-android-arm64`（或 `-arm32` / `-x64`）：

```
org.lwjgl:lwjgl:3.3.3:natives-android-arm64
org.lwjgl:lwjgl-freetype:3.3.3:natives-android-arm64
org.lwjgl:lwjgl-jemalloc:3.3.3:natives-android-arm64
org.lwjgl:lwjgl-openal:3.3.3:natives-android-arm64
org.lwjgl:lwjgl-opengl:3.3.3:natives-android-arm64
org.lwjgl:lwjgl-stb:3.3.3:natives-android-arm64
org.lwjgl:lwjgl-tinyfd:3.3.3:natives-android-arm64
```

`26.1 / 26.2`（10 个 natives，3.4.1；同样没有 glfw natives）：

```
org.lwjgl:lwjgl / lwjgl-freetype / lwjgl-jemalloc / lwjgl-openal / lwjgl-opengl
        / lwjgl-shaderc / lwjgl-spvc / lwjgl-stb / lwjgl-tinyfd / lwjgl-vma   :natives-android-arm64
org.lwjgl:lwjgl-vulkan:3.4.1                       ← 只有 Java jar，没有 natives
```

`26.3 / 26.4`（11 个模块，3.4.3）：

```
org.lwjgl:lwjgl / lwjgl-freetype / lwjgl-jemalloc / lwjgl-openal / lwjgl-opengl
        / lwjgl-sdl / lwjgl-shaderc / lwjgl-spvc / lwjgl-stb / lwjgl-vma   :natives-android-arm64
org.lwjgl:lwjgl-vulkan:3.4.3                       ← 只有 Java jar，没有 natives
```

### glfw：纯 Java 替身，不是 natives

Android 没有可用的 glfw natives，**不要再给 Android 下发 `natives-android-*` 的 `lwjgl-glfw`**（3.3.3 的坏包已移除，`/api/adaptation` 也会把它过滤掉）。Android 的 glfw 用本仓库发布的纯 Java 替身：

- **删** `org.lwjgl:lwjgl-glfw:<ver>`（官方 Java jar）+ 它的 Android natives
- **加** `org.lwjgl:lwjgl-glfw-classes:<ver>`（`publish/lwjgl/lwjgl-glfw-classes/<ver>/lwjgl-glfw-classes-<ver>.jar`，有 3.3.3 / 3.4.1 / 3.4.3 三个版本）
- 需要 `libpojavexec.so` 提供 JVM 侧 native + 启动器桥 `com.qomicex.platform.ExecBridge`

替身完整说明见 [glfw-stub.md](glfw-stub.md)，启动器桥的 17 个方法清单见 [exec-bridge.md](exec-bridge.md)。`/api/adaptation` 对 Android 已自动配好：`libraries` 里同时给 `org.lwjgl:lwjgl-glfw-classes:<ver>`（新坐标追加）和 `org.lwjgl:lwjgl-glfw:<ver>`（官方坐标、URL 指向替身 jar，同坐标替换即顶掉官方 jar），`replace` 里也给出这条同坐标替换；`remove` 只有 `{group, classifierKeep}`。启动器直接消费即可，不需要额外参数。

3.4.x 的替身比 3.3.3 多 8 个方法，26.1–26.2 要用带这些方法的版本：

```
glfwGetWindowTitle                glfwSetPreeditCandidateCallback
glfwSetPreeditCallback            glfwSetPreeditCursorRectangle
glfwGetPreeditCandidate           glfwGetPreeditCursorRectangle
glfwResetPreeditText              glfwSetIMEStatusCallback
```

### 渲染器与 GL 版本

| MC | 需要的 GL | 能用的渲染器 |
| --- | --- | --- |
| ≤1.12.2 | 1.2 / 2.1 | GL4ES 就够 |
| 1.13–1.16 | 2.1 / 3.2 core | GL4ES（3.2 部分靠扩展）、MobileGlues |
| 1.17–1.20 | 3.2 core | **MobileGlues** / Zink（GL4ES 上限不够） |
| 1.21.x | 3.2 core（部分 3.3） | MobileGlues / Zink |
| 26.1–26.2 | 3.2 core（仍用 OpenGL + GLFW；26.2 起可选 Vulkan） | MobileGlues / Zink |
| 26.3+ | Vulkan | 不需要渲染器，只要设备 Vulkan 驱动 |

### JVM 与环境变量

| 参数 | 用途 |
| --- | --- |
| `-Dorg.lwjgl.opengl.libname=/绝对路径/libgl4es.so` | 把桌面 GL 调用接到渲染器；**用绝对路径最稳**（相对名要靠 `LD_LIBRARY_PATH`） |
| `-Dorg.lwjgl.vulkan.libname=libvulkan.so` | 26.2+，默认值就是这个，一般不用写 |
| `-Djava.awt.headless=true` | 老版本 / 某些 mod 会去碰 AWT |
| `LIBGL_ES=3`、`LIBGL_GL=21` | GL4ES：输出 GLES3、伪装 GL 2.1 |
| `GALLIUM_DRIVER=zink`、`MESA_GL_VERSION_OVERRIDE=3.3` | Zink 路线 |

### 坑

- **`liblwjgl_opengl.so` 只是 340 KB 的 JNI 胶水**，不链接任何 GL 库。没有渲染器时它装上也调不通（`GL.create()` 找不到 `libGL*`）。
- `libopenal.so` 在 jar 里自带（4.5 MB），别同时复制两份到 `jniLibs`。
- 26.4 的 natives 目录拆成了两个：`-Djava.library.path=.../java` + `-Dorg.lwjgl.system.SharedLibraryExtractPath=.../lwjgl`，LWJGL 的 jar 要解到 `/lwjgl` 那一侧。
- arm32 的 natives 必须配 32 位 JVM，混了会报 `wrong ELF class: ELFCLASS32`。
- 26.2 的 core jar 坐标是 `org.lwjgl:lwjgl:3.4.1:unsafe`（Mojang json 如此），不要去找普通 `lwjgl-3.4.1.jar`。
- 3.4.1 的 Java jar 从 Maven 上游取；Android 的 glfw 用 Java 替身，别把 3.3.3 的 glfw natives 塞回来。

---

## 七、≤1.12.2：用 lwjglx 顶掉 LWJGL2

LWJGL2 的 JNI 只有 x86/x64 汇编路径，arm64 / loongarch / Android 上没法直接移植。做法是用 **lwjglx**（LWJGL2 API 跑在 LWJGL3 上）。

`lwjgl-lwjglx-3.3.3.jar` 是纯 Java，224 KB / 160 个类：`org.lwjgl.opengl.Display/GLContext`、`org.lwjgl.input.*`、`org.lwjgl.util.glu/vector` 全在里面。`AL/AL10/ALC10` 不在这里，来自 LWJGL3 的 `lwjgl-openal-3.3.3.jar`（LWJGL3 保留了 LWJGL2 的类名和方法名，连 `ALCdevice.device` 字段都留着）。

### 删（groupId 必须全等 `org.lwjgl.lwjgl`）

```
org.lwjgl.lwjgl:*
```

通配删除整个 LWJGL2 组：`lwjgl:2.9.4-nightly-20150209`、`lwjgl_util:2.9.2-nightly-20140822`、`lwjgl-platform:<版本>` 及其 `natives-*` classifier 都会删掉（`/api/adaptation` 的 `legacy.remove.coordinates` 就是 `["org.lwjgl.lwjgl:*"]`，`remove.coordinates` 支持 `*` glob）。

> 千万别按 `org.lwjgl` 前缀删 —— LWJGL3 的 `org.lwjgl:lwjgl` 会被一起干掉；`org.lwjgl.lwjgl:*` 的 groupId 不同，不会误删 `org.lwjgl:lwjgl:3.3.3` / `lwjglx`。

### 加（5 个 Java jar + 4 个 natives，全 3.3.3）

```
org.lwjgl:lwjgl-lwjglx:3.3.3      ← lwjglx 本体
org.lwjgl:lwjgl:3.3.3
org.lwjgl:lwjgl-opengl:3.3.3
org.lwjgl:lwjgl-openal:3.3.3
org.lwjgl:lwjgl-glfw:3.3.3
org.lwjgl:<上面四个模块>:3.3.3:natives-<目标 classifier>
```

`lwjgl_util` 不需要补：`org.lwjgl.util.*` 在 lwjglx 里。

Android 上 `lwjgl-glfw` 没有 natives，只保留它的 Java jar 并配 §六 的纯 Java 替身；natives 只加 lwjgl / opengl / openal 三个。

### JVM

Java 8 跑 1.12.2 最稳。`-Djava.awt.headless=true`，加上 §四～§六 对应平台的参数。

### 坑

- lwjglx 只带了 `ARBBufferObject` / `EXTAbgr` / `EXTTextureRectangle` 三个扩展类，mod 直接调别的 LWJGL2 扩展会 `NoClassDefFoundError`。
- 纹理/GL 版本：1.12 只要 GL 2.1，GL4ES 够。

---

## 八、排错对照

| 现象 | 原因 / 处理 |
| --- | --- |
| `UnsatisfiedLinkError: no lwjgl in java.library.path` | natives 没解压到 `${natives_directory}`，或解压了别的平台的 `liblwjgl.so` |
| `UnsatisfiedLinkError: …libGL.so.1: cannot open shared object file` | 系统没装 mesa/libglvnd（FreeBSD `mesa-libs`、Debian `libgl1-mesa-dri`） |
| `Failed to dynamically load library: …` + `GL.create()` | 渲染器没就位，或 `-Dorg.lwjgl.opengl.libname` 指错 |
| `UnsatisfiedLinkError: org.lwjgl.system.linux.DynamicLinkLoader.dlopen` | FreeBSD 上用了不带 freebsd 分支的 3.3.3 Java jar（见 §四 坑） |
| `wrong ELF class: ELFCLASS32` / `ELFCLASS64` | JVM 位数和 natives 不匹配（arm32 natives + 64 位 JVM） |
| `invalid ELF header` | jar 里混进了别的平台的库（通常是没删 `natives-linux`） |
| `NoClassDefFoundError: org/lwjgl/opengl/Display` | 1.12 及以下没接 lwjglx，或 lwjgl2 已被删但没补 lwjglx |
| FreeBSD 上 `Undefined symbol` | 系统比构建基线（14.4）旧 |

natives 快速自检：

```bash
unzip -p xxx-natives-freebsd-arm64.jar liblwjgl.so | head -c 20 | od -An -tx1
# EI_OSABI 在第 8 字节：09 = FreeBSD，00 = SysV/Android/Linux
# e_machine：3e = x86-64，b7 = AArch64，28 = ARM，102 = LoongArch
```

---

## 九、已知限制

- **所有交叉产物都没在真机验证过**（FreeBSD / LoongArch / Android 只做了 ELF 头和架构校验）。
- **1.13–1.20.1 没有对应 LWJGL 版本**（3.1.6 / 3.2.x / 3.3.1），只有 3.3.3 / 3.4.1 / 3.4.3 三个版本线。
- **26.1–26.2 的 3.4.1 线未做真机验证**：26.2 的 core jar 是 `org.lwjgl:lwjgl:3.4.1:unsafe`，Java jar 走 Maven 上游 3.4.1；Android 需要带新增 8 个方法的 3.4.x glfw Java 替身。
- **26.4 的版本串是 `3.4.3-mojang`**（Mojang 自己 fork 的构建，freetype 还带 2.15.0）。推荐做法：只换 natives，Java jar 保留 Mojang 的；如果出现 JNI 不匹配再整套换成 `3.4.3`。
- **Android 的 `opengl`** 只在 GL fallback 路径用得到；26.1–26.2 仍走 GLFW + OpenGL（26.2 起可选 Vulkan），26.3+ 主路径是 SDL + Vulkan。
