# Android 启动器桥：`com.qomicex.platform.ExecBridge`

PojavLauncher 的 `libpojavexec.so` 把 Android 侧的输入/窗口入口放在 `net.kdt.pojavlaunch.*` 和
`org.lwjgl.glfw.CallbackBridge`（dalvik 侧同名类）上。我们不改这些 jar，改成启动器自己的类名：
**`com.qomicex.platform.ExecBridge`**（Kotlin `object`，方法全部 `@JvmStatic` / static），
由本仓库构建的 `libpojavexec.so` 导出 JNI 符号并在 dalvik 侧 `RegisterNatives`。

替代的旧类：Pojav 的 `net.kdt.pojavlaunch.utils.JREUtils` 里只有 `setupBridgeWindow` /
`releaseBridgeWindow` 两条保留为转发别名（见下），其余 `net.kdt.*` 与旧
`org.lwjgl.glfw.CallbackBridge`（dalvik 侧）的 `nativeSendKey` 等**不再存在**。

## Kotlin 侧声明

```kotlin
package com.qomicex.platform

import android.view.Surface

object ExecBridge {
    init { System.loadLibrary("pojavexec") }

    @JvmStatic external fun setupBridgeWindow(surface: Surface)
    @JvmStatic external fun releaseBridgeWindow()
    @JvmStatic external fun sendKey(key: Int, scancode: Int, action: Int, mods: Int)
    @JvmStatic external fun sendChar(codepoint: Char)
    @JvmStatic external fun sendCursorPos(x: Float, y: Float)
    @JvmStatic external fun sendCursorEnter(entered: Boolean)
    @JvmStatic external fun sendMouseButton(button: Int, action: Int, mods: Int)
    @JvmStatic external fun sendScroll(dx: Double, dy: Double)
    @JvmStatic external fun sendScreenSize(width: Int, height: Int)
    @JvmStatic external fun setGrabbing(grabbing: Boolean)
    @JvmStatic external fun setWindowAttrib(attrib: Int, value: Int)
    @JvmStatic external fun getContentScale(): Float
    @JvmStatic external fun getClipboard(): String?
    @JvmStatic external fun setClipboard(text: String?)
    @JvmStatic external fun setGamepadButton(button: Int, pressed: Boolean)
    @JvmStatic external fun setGamepadAxis(axis: Int, value: Float)
    @JvmStatic external fun resetGamepad()
}
```

`@JvmStatic` 不能省：Kotlin `object` 里的普通 `external fun` 编译成实例方法（第二个参数是 `jobject this`
而不是 `jclass`，签名带接收者）；JNI 符号名虽然一样，但 `RegisterNatives` 的签名和 C 签名要对上。

## 方法清单（17 个）

| # | 方法 | JNI 描述符 | 返回 | 调用线程 | 说明 |
| --- | --- | --- | --- | --- | --- |
| 1 | `setupBridgeWindow(Surface)` | `(Landroid/view/Surface;)V` | void | UI 线程，JVM 启动前 | `ANativeWindow_fromSurface`；必须在 `glfwInit` 之前 |
| 2 | `releaseBridgeWindow()` | `()V` | void | UI 线程 | `ANativeWindow_release`；Surface 销毁/退出时 |
| 3 | `sendKey(int key, int scancode, int action, int mods)` | `(IIII)V` | void | UI/输入线程，任意时刻 | 入队，渲染线程 `glfwPollEvents` 消费 |
| 4 | `sendChar(char codepoint)` | `(C)V` | void | 同上 | 入队 |
| 5 | `sendCursorPos(float x, float y)` | `(FF)V` | void | 同上 | 入队（也更新 cursorX/Y） |
| 6 | `sendCursorEnter(boolean entered)` | `(Z)V` | void | 同上 | 入队（GLFW cursor enter 事件） |
| 7 | `sendMouseButton(int button, int action, int mods)` | `(III)V` | void | 同上 | 入队 |
| 8 | `sendScroll(double dx, double dy)` | `(DD)V` | void | 同上 | 入队，保留 double 精度 |
| 9 | `sendScreenSize(int width, int height)` | `(II)V` | void | UI/尺寸变化线程 | 只记尺寸；下次 poll 时在渲染线程触发 `glfwSetWindowSize` + framebuffer 回调 |
| 10 | `setGrabbing(boolean grabbing)` | `(Z)V` | void | 任意 | 光标抓取状态 |
| 11 | `setWindowAttrib(int attrib, int value)` | `(II)V` | void | 任意 | focus/visible 变化，值同 `GLFW_*` 常量 |
| 12 | `getContentScale()` | `()F` | float | 渲染线程（`glfwGetWindowContentScale`） | 返回 Android `density`（如 2.0 / 2.625），**不是** `densityDpi` |
| 13 | `getClipboard()` | `()Ljava/lang/String;` | String | 渲染线程（`glfwGetClipboardString`） | 读系统剪贴板 |
| 14 | `setClipboard(String)` | `(Ljava/lang/String;)V` | void | 渲染线程（`glfwSetClipboardString`） | 写系统剪贴板；参数可空 |
| 15 | `setGamepadButton(int button, boolean pressed)` | `(IZ)V` | void | 任意 | `button` 0–14（GLFW 手柄按钮索引），越界忽略 |
| 16 | `setGamepadAxis(int axis, float value)` | `(IF)V` | void | 任意 | `axis` 0–5（GLFW 手柄轴索引），越界忽略 |
| 17 | `resetGamepad()` | `()V` | void | 任意 | 清零全部按钮和轴（手柄断开时调） |

### JNI 符号名

规则 `Java_<包名点换下划线>_<类>_<方法>`（方法本身有下划线会转 `_1`，此处方法名没有下划线；无重载，都是短名）：

```
Java_com_qomicex_platform_ExecBridge_setupBridgeWindow
Java_com_qomicex_platform_ExecBridge_releaseBridgeWindow
Java_com_qomicex_platform_ExecBridge_sendKey
Java_com_qomicex_platform_ExecBridge_sendChar
Java_com_qomicex_platform_ExecBridge_sendCursorPos
Java_com_qomicex_platform_ExecBridge_sendCursorEnter
Java_com_qomicex_platform_ExecBridge_sendMouseButton
Java_com_qomicex_platform_ExecBridge_sendScroll
Java_com_qomicex_platform_ExecBridge_sendScreenSize
Java_com_qomicex_platform_ExecBridge_setGrabbing
Java_com_qomicex_platform_ExecBridge_setWindowAttrib
Java_com_qomicex_platform_ExecBridge_getContentScale
Java_com_qomicex_platform_ExecBridge_getClipboard
Java_com_qomicex_platform_ExecBridge_setClipboard
Java_com_qomicex_platform_ExecBridge_setGamepadButton
Java_com_qomicex_platform_ExecBridge_setGamepadAxis
Java_com_qomicex_platform_ExecBridge_resetGamepad
```

（也可以用 `RegisterNatives` 按上表描述符绑定；`libpojavexec.so` 按静态符号导出，方便 `nm` 核对。）

### 保留的旧别名（仅 2 条）

| 旧符号 | 转发到 |
| --- | --- |
| `Java_net_kdt_pojavlaunch_utils_JREUtils_setupBridgeWindow` | `ExecBridge_setupBridgeWindow` |
| `Java_net_kdt_pojavlaunch_utils_JREUtils_releaseBridgeWindow` | `ExecBridge_releaseBridgeWindow` |

不保留的旧名字：其余 `Java_net_kdt_pojavlaunch_*`（`Logger`、`AWTInputBridge`、`JREUtils_exec/dlopen/chdir/
setLdLibraryPath/...`），以及任何 `Java_org_lwjgl_glfw_CallbackBridge_nativeSendKey/Char/CursorPos/MouseButton/
Scroll/ScreenSize/SetWindowAttrib/GetAndroidDPI`。原因：Pojav v3 里那批不是导出符号而是 dalvik 侧
`CallbackBridge` 上的 `@CriticalNative` + `JNI_OnLoad` `RegisterNatives`；我们的 dalvik 侧类已经换成
`ExecBridge`，旧名字不会再被查找。

## 线程 / 队列约束（`libpojavexec.so` 侧保证）

1. `setupBridgeWindow` / `releaseBridgeWindow` 只在 UI 线程调用，且必须在 `glfwInit` 之前完成
2. `send*` 可在 UI 线程/输入线程任意调用：**入队**，不直接调 JVM（不需要 `AttachCurrentThread`）；
   渲染线程 `glfwPollEvents`（`pojavPumpEvents`）消费
3. 队列固定 8000 槽（Pojav `EVENT_WINDOW_SIZE` 一样），满时**丢弃**并累加计数器（`dropped`，可供调试/监控）
4. `sendScreenSize` 只记 `savedWidth/savedHeight`，实际 `glfwSetWindowSize` + framebuffer 回调在渲染线程
   poll 时触发
5. `getContentScale`、`getClipboard`、`setClipboard` 可能被渲染线程调用 → `AttachCurrentThread` 到 JVM
   （用缓存的 `JavaVM*`，不要在 UI 线程用 JNIEnv）
6. `setGrabbing` / `setWindowAttrib` 里如果需要回调 Java（`onGrabStateChanged` 等）同样 `AttachCurrentThread`

## 手柄内存布局

`libpojavexec.so` 里维护一份全局 `GLFWgamepadstate`：

```c
typedef struct {
    uint8_t buttons[15];  // GLFW_GAMEPAD_BUTTON_*: 0=A 1=B 2=X 3=Y 4=LB 5=RB 6=BACK 7=START 8=GUIDE
                          //                      9=LTHUMB 10=RTHUMB 11=DPAD_UP 12=DPAD_RIGHT 13=DPAD_DOWN 14=DPAD_LEFT
    float   axes[6];      // GLFW_GAMEPAD_AXIS_*: 0=LX 1=LY 2=RX 3=RY 4=LT 5=RT
} GLFWgamepadstate;
```

替身 jar 的 `glfwGetGamepadState` / `glfwGetJoystickButtons` / `glfwGetJoystickAxes` 直接读这块内存
（`CallbackBridge.nativeCreateGamepadButtonBuffer/AxisBuffer` 返回指向它的 direct buffer），所以
`setGamepadButton`/`setGamepadAxis` 只需写对应下标（单字节/单 float，对齐写，不加锁）；`resetGamepad`
清零整个结构。Android `KEYCODE_BUTTON_*` / `AXIS_*` 到上面索引的映射由启动器 Kotlin 层做。

## JVM 侧 native 不在本清单

替身 jar 里的 `org.lwjgl.glfw.GLFW`（12 个 native）和 `org.lwjgl.glfw.CallbackBridge`（7 个 native）
同样由 `libpojavexec.so` 导出，但**符号名不改**（属于 `org.lwjgl.glfw.*` 命名空间），清单见
[glfw-stub.md](glfw-stub.md)。

## 归属（给 ADR-148 引用）

| 命名空间 | 归属 | 说明 |
| --- | --- | --- |
| `com.qomicex.platform.*` | 启动器 | `ExecBridge` 17 个方法，类名/签名由启动器定义，`libpojavexec.so` 按此导出 |
| `org.lwjgl.glfw.*` | Libraries | 替身 jar 里的类；JVM 侧 native 符号与 `pojav*` 函数名由 Libraries 固定 |
| `net.kdt.pojavlaunch.*` | 已淘汰 | 只保留 `JREUtils_setupBridgeWindow/releaseBridgeWindow` 两条转发别名 |
