# Android GLFW 替身（lwjgl-glfw-classes）

Android 上没有可用的原生 GLFW。本仓库发布 `org.lwjgl:lwjgl-glfw-classes:<version>` —— 纯 Java 的
`org.lwjgl.glfw.*` 实现（PojavLauncher 的 `jre_lwjgl3glfw`，已补 3.4.x 的方法），替代官方
`lwjgl-glfw` Java jar + 其 natives。

## 为什么不是 natives

- GLFW 上游没有 Android 后端；LWJGL 的 `libglfw.so` 是从 `build.lwjgl.org` 下载的 Linux（glibc）预编译，
  Android 上 `dlopen` 不起来（3.3.3 早期产物里那三个 `lwjgl-glfw-natives-android-*` 就是这样的 glibc ELF，已删除）
- Pojav 的 Android 方案：JVM 里用纯 Java 替身 `org.lwjgl.glfw.GLFW`（窗口/上下文/事件分发都是 Java + 指向
  `libpojavexec.so` 里的 `pojav*` 函数和 native 回调），启动器侧把输入事件推给替身

## 产物

| 坐标 | 路径 | 对应 MC |
| --- | --- | --- |
| `org.lwjgl:lwjgl-glfw-classes:3.3.3` | `publish/lwjgl/lwjgl-glfw-classes/3.3.3/lwjgl-glfw-classes-3.3.3.jar` | ≤1.21.11（3.3.3 线） |
| `org.lwjgl:lwjgl-glfw-classes:3.4.1` | `publish/lwjgl/lwjgl-glfw-classes/3.4.1/lwjgl-glfw-classes-3.4.1.jar` | 26.1–26.2（3.4.1 线） |
| `org.lwjgl:lwjgl-glfw-classes:3.4.3` | `publish/lwjgl/lwjgl-glfw-classes/3.4.3/lwjgl-glfw-classes-3.4.3.jar` | 26.3+（3.4.3 线，备用；26.3+ 默认用 SDL） |

jar 内是平铺类文件（不是 natives jar），直接从 `/file/<path>` 下载后放 classpath。

## jar 里有什么

- 替身类（来自 `src/glfw-stub/java`，Pojav `jre_lwjgl3glfw` 源码）：
  - `org.lwjgl.glfw.GLFW`（窗口生命周期、回调注册、`glfwPollEvents`/`glfwSwapBuffers` 等，调 `pojav*` 函数）
  - `org.lwjgl.glfw.CallbackBridge`（JVM 侧的桥；`sendData`、`nativeSendData`、`nativeSetInputReady` 等）
  - `org.lwjgl.glfw.Callbacks`、`GLFWNative{EGL,X11,Wayland,Win32,Cocoa,NSGL,WGL,OSMesa}`、`GLFWWindowProperties`
  - `android.util.*`（`ArrayMap` 等 5 个类，替身自带的 Android 兼容实现）
- 合并自官方 `lwjgl-glfw-<version>.jar` 的其余类：回调接口（`GLFWKeyCallbackI`、`GLFWPreeditCallbackI`…）、
  `GLFWImage`、`GLFWVidMode`、`GLFWVulkan` 等；同名类以替身为准
- **不包含**：`org.lwjgl.opengl.GLCapabilities` / `PojavRendererInit`（Pojav 的 GL4ES 内部 hook，本 jar 不带）

## 启动器怎么接（Android）

1. **删** 官方 `org.lwjgl:lwjgl-glfw:<ver>`（Java jar）
2. **删** 所有 `org.lwjgl:lwjgl-glfw:<ver>:natives-android-*`（Android 没有可用的 glfw natives）
3. **加** `org.lwjgl:lwjgl-glfw-classes:<ver>`（版本必须和 MC 的 LWJGL 线一致：3.3.3 / 3.4.1 / 3.4.3）
4. 确保 `libpojavexec.so` 能被 `System.loadLibrary("pojavexec")` 或 `java.library.path` 找到
5. 渲染器参数（`-Dorg.lwjgl.opengl.libname=...`）和其它 natives 不变

用 `/api/adaptation?os=android&arch=<abi>` 时以上步骤已自动配好，启动器不需要额外参数：
`libraries` 里带替身 `org.lwjgl:lwjgl-glfw-classes:<ver>` 和一条官方坐标的同坐标条目
（`org.lwjgl:lwjgl-glfw:<ver>`，下载地址指向替身 jar；同坐标替换会顶掉官方 Java jar），
`replace` 里也重复给出这条同坐标替换；`remove` 的 `{group, classifierKeep}` 规则删掉所有
非本平台的 natives（含 `natives-android-*` 的 glfw 残留）。

不要把替身 jar 和官方 `lwjgl-glfw` jar 同时放进 classpath：`org.lwjgl.glfw.GLFW` 重名，谁先加载看
classpath 顺序。

## 对 `libpojavexec.so` 的要求

### 1. 启动器桥 `com.qomicex.platform.ExecBridge`

Android 输入/窗口/剪贴板/手柄事件由启动器调用 `ExecBridge`（17 个 static 方法）推入，
完整契约见 [exec-bridge.md](exec-bridge.md)。

### 2. JVM 侧 native（替身 jar 只声明，`libpojavexec.so` 实现，**符号名不改**）

`org.lwjgl.glfw.GLFW`（12 个）：

```
private static native long nglfwSetCharCallback(long, long);
private static native long nglfwSetCharModsCallback(long, long);
private static native long nglfwSetCursorEnterCallback(long, long);
private static native long nglfwSetCursorPosCallback(long, long);
private static native long nglfwSetKeyCallback(long, long);
private static native long nglfwSetMouseButtonCallback(long, long);
private static native long nglfwSetScrollCallback(long, long);
private static native void nglfwSetShowingWindow(long);
private static native long internalGetGamepadDataPointer();
public  static native void nglfwGetCursorPos(long, DoubleBuffer, DoubleBuffer);
public  static native void nglfwGetCursorPosA(long, double[], double[]);
public  static native void glfwSetCursorPos(long, double, double);
```

`org.lwjgl.glfw.CallbackBridge`（7 个）：

```
public  static native void nativeSendData(boolean isAndroid, int type, String data);
public  static native boolean nativeSetInputReady(boolean ready);
public  static native String nativeClipboard(int action, byte[] copy);
public  static native void nativeSetGrabbing(boolean grab);
public  static native ByteBuffer nativeCreateGamepadButtonBuffer();
public  static native ByteBuffer nativeCreateGamepadAxisBuffer();
private static native boolean nativeEnableGamepadDirectInput();
```

另外 `libpojavexec` 的 `JNI_OnLoad`（JVM 侧分支）会反射取：

- 字段 `GLFW.keyDownBuffer` / `GLFW.mouseDownBuffer`（`ByteBuffer`）
- 方法 `GLFW.glfwSetWindowAttrib(long, int, int)`、`GLFW.internalWindowSizeChanged(long)`、
  `GLFW.internalChangeMonitorSize(int, int)`

以及替身 `GLFW` 的静态初始化通过 `Library.loadNative(..., "libpojavexec.so")` 解析并调用这些 C 函数：

```
pojavInit  pojavCreateContext  pojavGetCurrentContext  pojavMakeCurrent  pojavTerminate
pojavSetWindowHint  pojavSwapBuffers  pojavSwapInterval  pojavPumpEvents  pojavStopPumping
pojavStartPumping
```

（以上是 `GLFW.Functions` 表里的实际名字；`System.loadLibrary("pojavexec")` 失败时替身会打印异常但继续初始化。）

## 系统属性

| 属性 | 作用 |
| --- | --- |
| `glfwstub.windowWidth` | 初始窗口宽度（默认由替身内部决定） |
| `glfwstub.windowHeight` | 初始窗口高度 |
| `glfwstub.debugInput` | `true` 时打印输入调试信息 |

旧版 Pojav `lwjgl3-glfw-java` 还有 `glfwstub.initEgl` / `glfwstub.eglDisplay` / `eglContext` / `eglSurface*`
这些属性；当前 v3 替身**不读**它们，EGL/上下文由 `libpojavexec.so` 的 `pojav*` 函数管理。

## 3.3.3 与 3.4.x 的差异

3.4.1 和 3.4.3 的 `lwjgl-glfw` Java 绑定 API 完全相同（`javap` 对比 0 差异）；3.4.x 相对 3.3.3：
新增 7 个常量 + 8 个方法。

新增常量：

```
GLFW_SOFT_FULLSCREEN = 0x20010          GLFW_SCALE_FRAMEBUFFER = 0x2200D
GLFW_WIN32_SHOWDEFAULT = 0x25002        GLFW_UNLIMITED_MOUSE_BUTTONS = 0x33006
GLFW_IME = 0x33007                      GLFW_MANAGE_PREEDIT_CANDIDATE = 0x50004
GLFW_X11_ONTHESPOT = 0x52002
```

新增方法（3.4.1 / 3.4.3 的 jar 里有，3.3.3 的 jar 里没有）：

| 方法 | 替身实现 |
| --- | --- |
| `String glfwGetWindowTitle(long)` | 返回创建/`glfwSetWindowTitle` 时存的 `GLFWWindowProperties.title`，没有返回 `null` |
| `void glfwGetPreeditCursorRectangle(long, IntBuffer, IntBuffer, IntBuffer, IntBuffer)` | 写 0（空实现） |
| `void glfwGetPreeditCursorRectangle(long, int[], int[], int[], int[])` | 写 0（空实现） |
| `void glfwSetPreeditCursorRectangle(long, int, int, int, int)` | 空实现 |
| `void glfwResetPreeditText(long)` | 空实现 |
| `IntBuffer glfwGetPreeditCandidate(long, int)` | 返回 `null` |
| `GLFWPreeditCallback glfwSetPreeditCallback(long, GLFWPreeditCallbackI)` | 返回 `null`（不支持 IME 预编辑） |
| `GLFWIMEStatusCallback glfwSetIMEStatusCallback(long, GLFWIMEStatusCallbackI)` | 返回 `null` |
| `GLFWPreeditCandidateCallback glfwSetPreeditCandidateCallback(long, GLFWPreeditCandidateCallbackI)` | 返回 `null` |

3.3.3 的 jar 里这些方法被剥掉（否则 `GLFW.class.getDeclaredMethods()` 在 3.3.3 的 classpath 上会因找不到
`GLFWPreeditCallbackI` 等类抛 `NoClassDefFoundError`；替身 `Callbacks.glfwFreeCallbacks` 会枚举方法）。

## 限制

- **IME 不可用**：8 个 preedit/IME 方法全是空实现（返回 `null` / 写 0），中文候选框不会显示
- `glfwGetWindowTitle` 只回放设置过的标题，不来自 Android Activity 标题
- 沿用 Pojav 替身：monitor/gamma 部分方法缺失；`glfwGetJoystick*` 只有 `jid==0` 的假数据
- 版本号常量仍是 `3.4.0`（Pojav 原样），不代表 3.4.0 以上行为差异（3.4.1/3.4.3 包 API 相同）
- 不包含 `PojavRendererInit` / 修改版 `GLCapabilities`，所以没有 GL4ES 1.14 内部 hook
- 没在真机验证过（只做了 `javap` API 对比和 JVM 反射加载测试）

## 构建

```bash
# jars/ 里放 Maven 的 lwjgl、lwjgl-opengl、lwjgl-glfw（同版本）+ jsr305-3.0.2.jar
node scripts/build-glfw-stub.mjs 3.4.1 --jars jars/3.4.1
```

- 源码：`src/glfw-stub/java`（`org.lwjgl.glfw.*` + `android.util.*`）
- 3.4.x 新增部分在 `GLFW.java` 的 `// ==== 3.4+ additions begin/end ====` 标记块里，构建 3.3.3 时脚本会自动剥掉
- 构建时把替身编译类覆盖到官方 `lwjgl-glfw-<ver>.jar` 的类之上，生成合并 jar
- CI：`.github/workflows/build-glfw-stub.yml`（`workflow_dispatch`，三个版本一次出）
