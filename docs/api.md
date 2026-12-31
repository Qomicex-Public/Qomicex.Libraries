# libs API

`publish/` 的 HTTP 接口，Hono 写，部署在 Vercel（零配置：入口是仓库根的 `index.ts`，实现在 `server/`）。

作用：客户端拿 manifest、jar、文档都只访问本服务，不直连 `raw.githubusercontent.com`（国内不通）。

## 端点

| 路径 | 说明 |
| --- | --- |
| `GET /api` | 端点清单 |
| `GET /api/manifest.json` | 完整 manifest，Minecraft `libraries` 格式；`downloads.artifact.url` 改写为 `<本服务>/file/<path>`，natives 条目带 `arch` |
| `GET /api/libraries?os=linux&arch=x64&q=lwjgl` | 过滤后的 manifest（`os` 匹配 `rules[].os.name`，`arch` 读 `rules[].os.arch`，`q` 是 name 子串） |
| `GET /api/adaptation?os=freebsd&arch=arm64` | 平台适配列表：`versions` 下按 `3.3.3` / `3.4.1` / `3.4.3` / `legacy` 给出要加的库、要删的库、要替换的 jar、JVM 参数（`3.4.1` 对应 MC 26.1–26.2） |
| `GET /api/runtime?os=android&arch=arm64&java=21` | Android JRE 的下载描述（`universal` + `bin-<abi>` 两部分）；只对 Android 提供 |
| `GET /runtime/<file>` | 下载 JRE 分片，转发本仓库 Release 资产，支持 Range |
| `GET /api/renderer?os=android&arch=arm64` | Android GL 渲染器列表（`ng-gl4es` 等）；`os` / `arch` / `renderer` 可选过滤，无匹配返回 `{"data":[]}` |
| `GET /api/pojavexec?os=android&arch=arm64` | Android `libpojavexec.so` 下载列表（4 个 ABI）；`os` / `arch` 可选过滤，无匹配返回 `{"data":[]}` |
| `GET /file/<path>` | 下载 jar / 渲染器 / libpojavexec 文件；本地 `publish/<path>` 存在就直接返回，否则代理上游；`renderers/...`、`pojavexec/...` 走 Release 代理 |
| `GET /api/docs` | 交互式 API 文档（Swagger UI，自托管静态资源） |
| `GET /api/openapi.json` | OpenAPI 3 描述 |
| `GET /api/docs/index.json` | 仓库文档索引 `{docs:[{path,url,raw,size}]}` |
| `GET /docs` | 文档站首页，重定向到第一篇 |
| `GET /docs/<path>` | 渲染后的 HTML 文档页 |
| `GET /docs/<path>?raw=1` | Markdown 原文 |

数据源优先级：本地目录 → 上游（GitHub raw / tree API）→ 502/503。manifest 响应头 `x-libs-source` 标明来源。

## 平台适配（/api/adaptation）

`os` + `arch` 必填，`arch` 接受别名（`x86_64` / `amd64` → `x64`，`aarch64` / `arm64-v8a` → `arm64`，`armeabi-v7a` / `armv7l` → `arm32`，`loong64` → `loongarch64`）。可选 `version=3.3.3|3.4.1|3.4.3|legacy` 只取一条线；`3.4.1` 对应 MC 26.1–26.2。

```json
{
  "platform": { "os": "freebsd", "arch": "arm64", "classifier": "natives-freebsd-arm64" },
  "versions": {
    "3.3.3": {
      "libraries": [ /* FreeBSD 为 natives + 8 个 3.3.3 Java jar；其他平台只有 natives */ ],
      "replace":   [ /* 同坐标覆盖：Android 替身；FreeBSD 3.3.3 的 8 个 Java jar */ ],
      "remove":    { "group": "org.lwjgl", "classifierKeep": "natives-freebsd-arm64" },
      "jvm": [], "env": []
    },
    "3.4.1": { "libraries": ["…"], "replace": [], "remove": { "…": "同上" }, "jvm": [], "env": [] },
    "3.4.3": { "libraries": ["…"], "replace": [], "remove": { "…": "同上" }, "jvm": [], "env": [] },
    "legacy": {
      "libraries": [ /* 3.3.3 natives + lwjglx + lwjgl/opengl/openal/glfw 的 Java jar */ ],
      "replace": [],
      "remove": {
        "group": "org.lwjgl",
        "classifierKeep": "natives-freebsd-arm64",
        "coordinates": ["org.lwjgl.lwjgl:*"]
      },
      "jvm": [], "env": []
    }
  }
}
```

字段语义：

| 字段 | 启动器怎么做 |
| --- | --- |
| `libraries` | 追加目标版本的 Java jar / natives（url 已改写为 `/file/<path>`）；不是简单原样 append——启动器合并后按 `group:artifact[:classifier]` 取最高版本，旧版本（如 1.20.1 version json 里的 3.3.1）会被自动替换，所以服务端不需要枚举旧版本坐标 |
| `remove` | `group` / `classifierKeep` 用于裁剪非目标平台 natives：删掉同 `group` 下带 classifier、且 classifier ≠ `classifierKeep` 的条目；`coordinates` 是要删的坐标列表，支持 `*` glob（`legacy` 用 `org.lwjgl.lwjgl:*` 删掉整个 LWJGL2 组，含 2.9.x 各 nightly 版本和 natives classifier；不会误删 `org.lwjgl` 下的 LWJGL3） |
| `replace` | 同坐标覆盖（坐标相同、URL 指向本服务的条目）：Android 每条版本都有 `org.lwjgl:lwjgl-glfw:<ver>` → 替身 jar；FreeBSD 3.3.3 的 8 个 Java 模块同时列入 `libraries` 和 `replace`，确保同版本的 GL 和 ALC 也使用支持 FreeBSD 的实现（不要按旧版本 3.3.1 / 3.3.2 枚举）。3.4.1 / 3.4.3 不替换 Java jar（由 MC 版本 JSON 提供，上游已支持 FreeBSD） |

FreeBSD + 3.3.3 的 `libraries` 除 natives 外还会返回该版本完整的 8 个 3.3.3 Java jar（`lwjgl`、`lwjgl-freetype`、`lwjgl-glfw`、`lwjgl-jemalloc`、`lwjgl-openal`、`lwjgl-opengl`、`lwjgl-stb`、`lwjgl-tinyfd`），启动器按 `group:artifact[:classifier]` 取最高版本即可顶掉 version json 里声明的旧版（如 1.20.1 的 3.3.1）；只换 core 会导致 3.3.1 的 glfw 等模块与 3.3.3 core 混用（如 `GLFWVidMode.wrap` 在 3.3.3 已移除 → `NoSuchMethodError`），所以必须返回完整模块。桌面 FreeBSD 的 `libraries` 不包含 `lwjgl-glfw-classes` / `lwjgl-lwjglx`（后者只在 `legacy` 里），Android 的替身逻辑不变。
| `jvm` | 追加 JVM 参数；`${render_library}` 由启动器按当前渲染器替换 |
| `env` | 带 `rules` 的环境变量组，按 `renderer`（`gl4es` / `zink`）挑一组 |

`os` + `arch` 组合没有产物时返回 404 + `available`（实际存在的 classifier 列表）；参数缺失/未知返回 400 + `supported`。`legacy` 只在平台有 3.3.3 natives 时出现。

Android 特殊处理：不返回 `lwjgl-glfw` natives。`libraries` 里给两条替身条目——`org.lwjgl:lwjgl-glfw-classes:<ver>`（新坐标追加）和 `org.lwjgl:lwjgl-glfw:<ver>`（官方坐标，URL 指向替身 jar，启动器的同坐标替换会顶掉官方 Java jar）；`replace` 里也给出同一条同坐标替换。`remove` 只有 `{group, classifierKeep}`（删掉所有其他平台的 natives，含 `natives-android-*` 残留），不需要靠 `remove.coordinates` 删 glfw jar。legacy 没有官方 3.3.3 glfw jar，直接在 `libraries` 里给 `lwjgl-glfw-classes:3.3.3`。替身说明见 [glfw-stub.md](glfw-stub.md)，启动器桥见 [exec-bridge.md](exec-bridge.md)。

## Android 运行时（/api/runtime）

桌面平台的 JDK 走系统包，本服务只镜像 Android 的（`os` 只接受 `android`，其它 404）。

```json
{
  "os": "android", "arch": "arm64", "java": 21, "version": "21.0.13.1",
  "parts": [
    { "name": "universal", "url": "https://libraries.qomicex.cn/runtime/jre21-universal.tar.xz", "sha1": "…", "size": 19122240 },
    { "name": "bin", "abi": "arm64", "url": "https://libraries.qomicex.cn/runtime/jre21-bin-arm64.tar.xz", "sha1": "…", "size": 4804640 }
  ],
  "extract": { "into": "jre-21", "parts": ["universal", "bin"] },
  "source": "https://github.com/FCL-Team/Android-OpenJDK-Build",
  "license": "GPL-2.0-only WITH Classpath-exception-2.0"
}
```

- `universal` 是架构无关部分（modules、classes、`legal/`），`bin-<abi>` 是原生库；**两个解到同一个目录**才是完整 JRE（对应上游 `universal.tar.xz` + `bin-<arch>.tar.xz`）
- JRE 25 的 `bin-<abi>` 额外内置 `lib/libc++_shared.so`（NDK r28）：OpenJDK 25 的 `.so` 以共享 libc++ 构建，上游原包漏打，真机上缺少它会导致 `dlopen libjli.so` 失败；`workflow/publish-runtime.yml` 重新发布 JRE 25 时会自动注入
- JRE 8 的 `bin-<abi>` 在原有 `lib/<arch>/{jli,server|client}` 之外，额外提供与 JRE 17/21/25 一致的扁平兼容路径 `lib/libjli.so`、`lib/server/libjvm.so`、`lib/*.so`、`lib/jvm.cfg`（所有 ABI 解压后的 `.so` 路径一致，`workflow/publish-runtime.yml` 自动生成；原 `lib/<arch>` 保留给 JRE 8 自身按 `OS_ARCH` 查找）
- `java` 省略 → 返回可用列表；`arch` 接受 `aarch64` / `arm64-v8a` / `armeabi-v7a` / `x86_64` 等别名
- 二进制托管在本仓库 Release（`runtime-<版本>` tag），`runtime/index.json` 记 sha1/size；`workflow/publish-runtime.yml` 负责镜像新版本
- 许可：OpenJDK GPLv2+CE，`legal/` 随 `universal` 一起分发，NOTICE 里给了构建仓库与源码提交

## 渲染器（/api/renderer）

Android GL 渲染器（`ng-gl4es` = BZLZHH/NG-GL4ES，MIT；后续可加 zink 等）。

```
GET /api/renderer[?os=android&arch=arm64&renderer=ng-gl4es]
```

`os` / `arch`（`arm64` / `arm32` / `x64` / `x86`，也接受别名）/ `renderer` 全部可选；没有匹配（含未知值、缺某 ABI）时返回 200 + `{"data":[]}`，不要 404。

```json
{
  "data": [
    {
      "renderer": "ng-gl4es",
      "version": "0.4.5",
      "abi": "arm64",
      "files": [
        {
          "name": "libng_gl4es.so",
          "url": "https://libraries.qomicex.cn/file/renderers/ng-gl4es/0.4.5/arm64/libng_gl4es.so",
          "sha1": "<40 位小写 hex>",
          "size": 2300000
        }
      ],
      "env": { "LIBGL_ES": "3", "LIBGL_GL": "31", "LIBGL_NORMALIZE": "1" },
      "license": { "name": "MIT", "url": "https://github.com/BZLZHH/NG-GL4ES" }
    }
  ]
}
```

- 一个 `renderer+version+abi` 一条；缺某 ABI 则该 ABI 不出现
- `files[]` 是 bionic（NDK）构建的 `.so`，`sha1` 逐文件校验、`size` 用于缓存命中判断
- 下载 URL 走 `/file/renderers/<renderer>/<version>/<abi>/<name>`：`publish/renderers/...` 本地有（`LICENSE` 等）直接返回，否则按 `renderer/index.json` 代理 GitHub Release（tag `renderer-<renderer>-<version>`）的资产
- 索引在仓库 `renderer/index.json`，许可证原文在 `publish/renderers/<renderer>/<version>/LICENSE`；构建 workflow：`.github/workflows/build-renderer.yml`（NG-GL4ES 源码 + NDK，四个 ABI，校验 bionic ELF 后传 Release）

## 启动器桥（/api/pojavexec）

Android `libpojavexec.so`（PojavLauncher v3_openjdk JNI 适配 `com.qomicex.platform.ExecBridge`，
源码 `src/pojavexec/jni`，上游 LGPL-3.0-only）。

```
GET /api/pojavexec[?os=android&arch=arm64]
```

`os`（目前只有 android）/ `arch`（`arm64` / `arm32` / `x64` / `x86`，接受
`aarch64` / `arm64-v8a` / `armeabi-v7a` / `x86_64` 等别名）可选；无匹配返回 200 + `{"data":[]}`。

```json
{
  "data": [
    {
      "abi": "arm64",
      "version": "1.0.0",
      "files": [
        {
          "name": "libpojavexec.so",
          "url": "https://libraries.qomicex.cn/file/pojavexec/1.0.0/arm64/libpojavexec.so",
          "sha1": "<40 位小写 hex>",
          "size": 123456
        }
      ],
      "license": { "name": "LGPL-3.0-only", "url": "https://github.com/PojavLauncherTeam/PojavLauncher/blob/v3_openjdk/LICENSE", "note": "…" },
      "source": "https://github.com/PojavLauncherTeam/PojavLauncher/tree/v3_openjdk"
    }
  ]
}
```

- 下载走 `/file/pojavexec/<version>/<abi>/libpojavexec.so`：本地 `publish/pojavexec/...`
  有文件时直接返回，否则按 `pojavexec/index.json` 代理 GitHub Release（tag
  `pojavexec-<version>`）的 `pojavexec-<version>-<abi>-libpojavexec.so`
- 索引 `pojavexec/index.json`；构建 workflow `.github/workflows/build-pojavexec.yml`；
  契约和本地加载方式见 [exec-bridge.md](exec-bridge.md)

## 环境变量

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `REPO` | `Qomicex-Public/Qomicex.Libraries` | 上游仓库，`owner/name` |
| `BRANCH` | `main` | 上游分支 |
| `REPO_RAW` | `https://raw.githubusercontent.com/<REPO>/<BRANCH>` | 上游 raw 根，可整体换成镜像 |
| `UPSTREAM_BASE` | `<REPO_RAW>/publish` | jar / manifest 上游 |
| `PUBLISH_DIR` | `<cwd>/publish` | 本地 jar 目录 |
| `DOCS_DIR` | `<cwd>/docs` | 本地文档目录 |
| `RENDERER_DIR` | `<cwd>/renderer` | 渲染器索引目录（含 `index.json`） |
| `POJAVEXEC_DIR` | `<cwd>/pojavexec` | `libpojavexec.so` 索引目录（含 `index.json`） |
| `LIB_GROUP` | `org.lwjgl` | manifest `name` 的 group 段 |

## 本地

```bash
npm install
npm run dev      # 需要 vercel CLI；或 npx vercel dev
npm run check    # 自检，用 bun 跑，不需要额外依赖
```

## 部署

仓库根目录执行 `vercel deploy`（或接 Vercel Git 集成，Root Directory = 仓库根）。

注意：`publish/**/*.jar` 被 `.gitignore` 忽略，CI 也只是传 artifact。所以部署到 Vercel 后本地扫不到 jar，manifest 走上游；**上游必须真的有 jar**（提交到 publish/、发 Release，或把 `UPSTREAM_BASE` 指向自己存放 jar 的镜像），否则下载 404。

文档索引在 Vercel 上走 GitHub tree API（未鉴权 60 次/小时/IP，已缓存 10 分钟）；如果撞限流，把 `DOCS_DIR` 换成随部署打包的目录，或 `REPO_RAW` 指向镜像。
