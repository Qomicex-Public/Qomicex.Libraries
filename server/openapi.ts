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
          'Minecraft `libraries` 格式。`downloads.artifact.url` 已改写为本服务的 `/file/<path>`，`x-libs-source` 响应头标明数据来自本地目录还是上游。natives 条目带 `arch` 字段（从 classifier 解析）。',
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
            description: '按 classifier 里的架构过滤，如 x64 / arm64 / arm32 / loongarch64（大小写不敏感）',
          },
        ],
        responses: { 200: { description: 'manifest', content: { 'application/json': {} } } },
      },
    },
    '/file/{path}': {
      get: {
        tags: ['libs'],
        summary: '下载 jar',
        description: '本地 `publish/<path>` 存在就直接返回，否则代理上游。支持 Range。',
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
