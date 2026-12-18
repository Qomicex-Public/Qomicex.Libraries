export const spec = {
  openapi: '3.0.3',
  info: {
    title: 'Qomicex Libraries API',
    version: '1.0.0',
    description:
      'manifest、jar 下载与文档接口。国内客户端请访问本服务，不要直连 GitHub raw。jar 的地址在 manifest 里已自动改写为 /file/<path>。',
  },
  servers: [{ url: 'https://libraries.qomicex.cn' }],
  tags: [
    { name: 'libs', description: 'manifest 与 jar 下载' },
    { name: 'docs', description: '仓库文档' },
    { name: 'meta', description: '元信息' },
  ],
  paths: {
    '/api': {
      get: {
        tags: ['meta'],
        summary: '端点清单',
        responses: { 200: { description: '各端点的相对路径' } },
      },
    },
    '/api/manifest.json': {
      get: {
        tags: ['libs'],
        summary: '完整 manifest',
        description:
          'Minecraft `libraries` 格式。`downloads.artifact.url` 已改写为本服务的 `/file/<path>`，`x-libs-source` 响应头标明数据来自本地目录还是上游。natives 条目的 `rules[].os` 里有 `name` 和 `arch`（`arch` 取自 classifier），Java jar 没有 `rules`。',
        responses: {
          200: { description: 'manifest', content: { 'application/json': {} } },
          503: { description: '本地无 jar 且上游 manifest 不可达' },
        },
      },
    },
    '/api/libraries': {
      get: {
        tags: ['libs'],
        summary: '过滤后的 manifest',
        parameters: [
          {
            name: 'os',
            in: 'query',
            schema: { type: 'string', enum: ['linux', 'windows', 'osx', 'freebsd', 'android'] },
            description: '按 `rules[].os.name` 过滤',
          },
          { name: 'q', in: 'query', schema: { type: 'string' }, description: '按 name 子串过滤，如 lwjgl' },
          {
            name: 'arch',
            in: 'query',
            schema: { type: 'string' },
            description: '按架构过滤，读 `rules[].os.arch`（老 manifest 从 classifier 解析），如 x64 / arm64 / arm32 / loongarch64（大小写不敏感）',
          },
        ],
        responses: { 200: { description: 'manifest', content: { 'application/json': {} } } },
      },
    },
    '/api/adaptation': {
      get: {
        tags: ['libs'],
        summary: '平台适配列表',
        description:
          '按平台给出接进 Minecraft 需要的东西：`libraries` 追加目标版本的 natives / Java jar（url 已改写为 `/file/<path>`）；启动器合并后按 `group:artifact[:classifier]` 分组取最高版本，旧版本（例如 1.20.1 version json 里的 3.3.1）会被自动淘汰，所以不需要枚举旧版本坐标，也不需要给 `replace` 加通配。`remove` 的 `group` / `classifierKeep` 只用于裁剪非目标平台 natives（删同 group、classifier ≠ `classifierKeep` 的条目）；`remove.coordinates` 支持 `*` glob，legacy 用 `org.lwjgl.lwjgl:*` 删掉整个 LWJGL2 组（含 2.9.x 各 nightly 版本与 natives classifier）。`replace` 是同坐标覆盖（坐标相同、URL 指向本服务）：Android 每条版本都用 `org.lwjgl:lwjgl-glfw:<ver>` → 替身 jar；FreeBSD 3.3.3 的 core jar 同时给在 `libraries` 里，`replace` 保留 core 同坐标覆盖或留空都可以。FreeBSD + 3.3.3 的 `libraries` 返回该版本完整的 8 个 3.3.3 LWJGL Java jar（lwjgl / lwjgl-freetype / lwjgl-glfw / lwjgl-jemalloc / lwjgl-openal / lwjgl-opengl / lwjgl-stb / lwjgl-tinyfd）加 natives——只换 core 会让 3.3.1 的 glfw 等模块与 3.3.3 core 混用（如 `GLFWVidMode.wrap` 在 3.3.3 已移除）。3.4.1 / 3.4.3 只返回对应版本 natives（Java jar 由 MC 版本 JSON 提供，上游已支持 FreeBSD）。`jvm` / `env` 是平台相关参数（安卓的 `env` 带 `rules`，按 renderer 选择）。`versions` 按 `3.3.3`（≤1.21.11）、`3.4.1`（26.1–26.2）、`3.4.3`（26.3+）给出；`versions.legacy` 是 MC ≤1.12.2 的方案（3.3.3 natives + lwjglx，仅当该平台有 3.3.3 natives 时出现）。Android 不返回 `lwjgl-glfw` natives，`libraries` 里追加 `org.lwjgl:lwjgl-glfw-classes:<ver>` Java 替身，`replace` 里给同坐标替换条目（`name` = `org.lwjgl:lwjgl-glfw:<ver>`，URL 指向替身 jar）（见 docs/glfw-stub.md）。',
        parameters: [
          { name: 'os', in: 'query', required: true, schema: { type: 'string', enum: ['linux', 'windows', 'osx', 'freebsd', 'android'] } },
          {
            name: 'arch',
            in: 'query',
            required: true,
            schema: { type: 'string' },
            description: 'x64 / arm64 / arm32 / loongarch64；接受别名 x86_64、amd64、aarch64、arm64-v8a、armeabi-v7a、loong64',
          },
          {
            name: 'version',
            in: 'query',
            schema: { type: 'string', enum: ['3.3.3', '3.4.1', '3.4.3', 'legacy'] },
            description: '只返回某一条线（3.4.1 对应 MC 26.1–26.2）；省略则全部给',
          },
        ],
        responses: {
          200: { description: '`{platform, versions}`', content: { 'application/json': {} } },
          400: { description: '缺参数 / 未知 os、arch、version' },
          404: { description: '该 os+arch 没有产物，`available` 列出实际存在的 classifier' },
        },
      },
    },
    '/api/runtime': {
      get: {
        tags: ['libs'],
        summary: 'Android JRE 下载描述',
        description:
          '只对 Android 提供（桌面平台用系统 JDK，返回 404）。返回 `universal`（架构无关）+ `bin-<abi>`（原生库）两部分，必须解到同一个目录才是完整 JRE；`sha1` 用于校验，下载走本服务的 `/runtime/<file>`。二进制托管在本仓库 Release，来源为 `FCL-Team/Android-OpenJDK-Build` 的构建（GPLv2+CE，`legal/` 在 universal 里）。',
        parameters: [
          { name: 'os', in: 'query', schema: { type: 'string', enum: ['android'] }, description: '默认 android' },
          {
            name: 'java',
            in: 'query',
            schema: { type: 'integer' },
            description: 'JDK 大版本（8 / 17 / 21 / 25）；省略则返回可用列表',
          },
          {
            name: 'arch',
            in: 'query',
            schema: { type: 'string' },
            description: 'arm64 / arm32 / x86 / x64；接受别名 aarch64、arm64-v8a、armeabi-v7a、x86_64',
          },
        ],
        responses: {
          200: { description: '可用列表或单条下载描述', content: { 'application/json': {} } },
          400: { description: 'arch / java 参数非法' },
          404: { description: '该 os / java / arch 没有产物，`available` 列出可用的' },
        },
      },
    },
    '/runtime/{file}': {
      get: {
        tags: ['libs'],
        summary: '下载 Android JRE 分片',
        description: '转发本仓库 Release 资产，支持 Range。文件必须出现在 `runtime/index.json` 里。',
        parameters: [
          { name: 'file', in: 'path', required: true, schema: { type: 'string' }, description: '如 jre21-bin-arm64.tar.xz' },
        ],
        responses: {
          200: { description: '二进制流', content: { 'application/octet-stream': {} } },
          404: { description: '索引里没有这个文件' },
          502: { description: '上游 Release 不可达' },
        },
      },
    },
    '/api/renderer': {
      get: {
        tags: ['libs'],
        summary: 'Android GL 渲染器列表',
        description:
          '返回 `{data:[{renderer,version,abi,files:[{name,url,sha1,size}],env,license:{name,url}}]}`。`os` / `arch` / `renderer` 都是可选过滤，没有匹配时返回 `{"data":[]}`（200，不是 404）。文件通过 `/file/renderers/<renderer>/<version>/<abi>/<name>` 下载（转发 GitHub Release 资产，本地 `publish/renderers/...` 存在时优先本地）。索引在 `renderer/index.json`。',
        parameters: [
          { name: 'os', in: 'query', schema: { type: 'string' }, description: '目前只有 android；省略 = 全部' },
          {
            name: 'arch',
            in: 'query',
            schema: { type: 'string', enum: ['arm64', 'arm32', 'x64', 'x86'] },
            description: 'arm64 / arm32 / x64 / x86（也接受 aarch64、arm64-v8a、armeabi-v7a、x86_64 等别名）',
          },
          { name: 'renderer', in: 'query', schema: { type: 'string' }, description: '渲染器 id，如 ng-gl4es' },
        ],
        responses: { 200: { description: '`{data:[...]}`', content: { 'application/json': {} } } },
      },
    },
    '/api/pojavexec': {
      get: {
        tags: ['libs'],
        summary: 'Android libpojavexec.so 下载列表',
        description:
          '返回 `{data:[{abi,version,files:[{name,url,sha1,size}],license,source}]}`。`os`（目前只有 android）和 `arch`（arm64 / arm32 / x64 / x86，也接受 aarch64、arm64-v8a、armeabi-v7a、x86_64 等别名）可选过滤；没有匹配返回 `{"data":[]}`（200）。文件从 `/file/pojavexec/<version>/<abi>/libpojavexec.so` 下载（本地 `publish/pojavexec/...` 优先，否则代理 Release 资产）。索引在 `pojavexec/index.json`，源码来源 PojavLauncherTeam/PojavLauncher v3_openjdk（LGPL-3.0）。',
        parameters: [
          { name: 'os', in: 'query', schema: { type: 'string' }, description: '目前只有 android；省略 = 全部' },
          {
            name: 'arch',
            in: 'query',
            schema: { type: 'string', enum: ['arm64', 'arm32', 'x64', 'x86'] },
            description: 'arm64 / arm32 / x64 / x86（也接受常见别名）',
          },
        ],
        responses: { 200: { description: '`{data:[...]}`', content: { 'application/json': {} } } },
      },
    },
    '/file/{path}': {
      get: {
        tags: ['libs'],
        summary: '下载 jar / 渲染器 / libpojavexec 文件',
        description:
          '本地 `publish/<path>` 存在就直接返回，否则代理上游。支持 Range。`renderers/...` 与 `pojavexec/...` 路径：本地有（LICENSE、.so 等）直接返回，否则按 `renderer/index.json` / `pojavexec/index.json` 代理 Release 资产。',
        parameters: [
          {
            name: 'path',
            in: 'path',
            required: true,
            schema: { type: 'string' },
            description: 'publish 下的相对路径，如 lwjgl/lwjgl/3.5.0/lwjgl-3.5.0.jar',
          },
        ],
        responses: {
          200: { description: 'jar', content: { 'application/java-archive': {} } },
          400: { description: '不是 .jar 路径' },
          502: { description: '上游不可达' },
        },
      },
    },
    '/api/docs': {
      get: {
        tags: ['meta'],
        summary: '本文档页（Swagger UI）',
        responses: { 200: { description: 'HTML' } },
      },
    },
    '/api/openapi.json': {
      get: {
        tags: ['meta'],
        summary: 'OpenAPI 3 描述',
        responses: { 200: { description: 'OpenAPI 文档', content: { 'application/json': {} } } },
      },
    },
    '/api/docs/index.json': {
      get: {
        tags: ['docs'],
        summary: '仓库文档索引',
        responses: {
          200: {
            description: '`{docs:[{path,url,raw,size}]}`',
            content: { 'application/json': {} },
          },
        },
      },
    },
    '/docs/{path}': {
      get: {
        tags: ['docs'],
        summary: '仓库文档页面',
        description: '把 `docs/<path>` 的 markdown 渲染成 HTML；带 `?raw=1` 返回原文。',
        parameters: [
          {
            name: 'path',
            in: 'path',
            required: true,
            schema: { type: 'string' },
            description: '如 ports.md',
          },
        ],
        responses: {
          200: { description: 'HTML 或 `?raw=1` 时的 text/markdown' },
          404: { description: '文档不存在' },
        },
      },
    },
  },
}
