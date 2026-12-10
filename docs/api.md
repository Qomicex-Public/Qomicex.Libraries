# libs API

`publish/` 的 HTTP 接口，Hono 写，部署在 Vercel（零配置：入口是仓库根的 `index.ts`，实现在 `server/`）。

作用：客户端拿 manifest、jar、文档都只访问本服务，不直连 `raw.githubusercontent.com`（国内不通）。

## 端点

| 路径 | 说明 |
| --- | --- |
| `GET /api` | 端点清单 |
| `GET /api/manifest.json` | 完整 manifest，Minecraft `libraries` 格式；`downloads.artifact.url` 改写为 `<本服务>/file/<path>`，natives 条目带 `arch` |
| `GET /api/libraries?os=linux&arch=x64&q=lwjgl` | 过滤后的 manifest（`os` 匹配 `rules[].os.name`，`arch` 匹配 classifier 架构，`q` 是 name 子串） |
| `GET /file/<path>` | 下载 jar；本地 `publish/<path>` 存在就直接返回，否则代理上游 |
| `GET /api/docs` | 交互式 API 文档（Swagger UI，自托管静态资源） |
| `GET /api/openapi.json` | OpenAPI 3 描述 |
| `GET /api/docs/index.json` | 仓库文档索引 `{docs:[{path,url,raw,size}]}` |
| `GET /docs` | 文档站首页，重定向到第一篇 |
| `GET /docs/<path>` | 渲染后的 HTML 文档页 |
| `GET /docs/<path>?raw=1` | Markdown 原文 |

数据源优先级：本地目录 → 上游（GitHub raw / tree API）→ 502/503。manifest 响应头 `x-libs-source` 标明来源。

## 环境变量

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `REPO` | `Qomicex-Public/Qomicex.Libraries` | 上游仓库，`owner/name` |
| `BRANCH` | `main` | 上游分支 |
| `REPO_RAW` | `https://raw.githubusercontent.com/<REPO>/<BRANCH>` | 上游 raw 根，可整体换成镜像 |
| `UPSTREAM_BASE` | `<REPO_RAW>/publish` | jar / manifest 上游 |
| `PUBLISH_DIR` | `<cwd>/publish` | 本地 jar 目录 |
| `DOCS_DIR` | `<cwd>/docs` | 本地文档目录 |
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
