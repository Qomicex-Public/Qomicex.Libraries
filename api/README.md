# libs API

`publish/` 的 HTTP 接口，Hono 写，部署在 Vercel（零配置：入口是仓库根的 `index.ts`，实现在 `api/`）。

作用：客户端拿 manifest 和 jar 都只访问本服务，不直连 `raw.githubusercontent.com`（国内不通）。

## 端点

| 路径 | 说明 |
| --- | --- |
| `GET /api` | 端点清单 |
| `GET /api/manifest.json` | 完整 manifest，Minecraft `libraries` 格式；`downloads.artifact.url` 改写为 `<本服务>/api/libs/<path>` |
| `GET /api/libraries?os=linux&q=lwjgl` | 过滤后的 manifest（`os` 匹配 `rules[].os.name`，`q` 是 name 子串） |
| `GET /api/libs/<path>` | 下载 jar；本地 `publish/<path>` 存在就直接返回，否则代理上游 |

数据源优先级：扫描本地 `publish/**/*.jar` → 上游 `manifest.json` → 503。响应头 `x-libs-source` 标明来源。

## 环境变量

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `PUBLISH_DIR` | `<cwd>/publish` | 本地 jar 目录 |
| `UPSTREAM_BASE` | `https://raw.githubusercontent.com/Qomicex-Public/Qomicex.Libraries/main/publish` | jar / manifest 上游，可换成镜像或自建存储 |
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
