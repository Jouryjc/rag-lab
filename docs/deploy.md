# 把 Naive RAG 实验放到网上

公开教学站只需要发布 `web/`。网页读取已经算好的 BGE 向量，逐条计算余弦相似度，再按实验条件读取对应的模型回答。公开版无需 API 密钥、GPU 或常驻推理服务。要输入新问题，参考[本地模型说明](local-model.md)。

## Cloudflare Workers

仓库根目录的 [wrangler.jsonc](../wrangler.jsonc) 只发布 `web/`。网站用 URL 中的 `#` 区分实验台、知识库和报告，未命中的资源保留 404。`web/_headers` 为两份实验记录指定 NDJSON 类型。公开站点使用归档回答，无需配置模型或密钥。

从自己的 Fork 部署时，先确认配置中的 `name` 在你的 Cloudflare 账号下可用。若已有同名服务且需要保留它，请改用新名称。以下命令在仓库根目录执行。

```sh
npx wrangler@4 dev --local
```

用终端显示的本机地址预览。按 Ctrl+C 退出后，选择目标账号并检查将要发布的内容。

```sh
npx wrangler@4 login
npx wrangler@4 whoami
npx wrangler@4 deploy --dry-run
```

确认后发布，终端会显示站点地址和版本。若这个账号有多个成员身份，在本机设置 `CLOUDFLARE_ACCOUNT_ID` 选择目标。请将账号信息保留在本机。

```sh
npx wrangler@4 deploy
```

[原项目的在线实验台](https://rag-lab.jouryjc.cn/) 使用在 Cloudflare 账号内单独绑定的自定义域名。仓库配置只启用 Workers 默认域名，Fork 后无需访问原项目的 DNS。后续再次部署同名 Worker 会更新该服务。仓库中的 GitHub Actions 只运行测试，不会触发部署。

## 其他静态托管

在仓库根目录执行下面的命令预览。

```sh
python3 -m http.server 8080 --bind 127.0.0.1 --directory web
```

打开 [http://127.0.0.1:8080/](http://127.0.0.1:8080/)。不要直接双击 HTML，浏览器需要通过 HTTP 读取模块和实验数据。

在静态托管平台关联 Fork 后的仓库，按以下配置发布。

| 配置 | 值 |
| --- | --- |
| 构建命令 | 留空 |
| 发布目录 | `web` |
| 首页 | `index.html` |
| 密钥与环境变量 | 无 |
| 路径 | 保持 `web/` 内部结构，子路径访问时保留末尾的 `/` |

静态托管要让 `.mjs` 返回 JavaScript 类型，`.json` 返回 JSON，`.jsonl` 保留逐行文本。禁用把所有未知路径改写到首页的兜底规则，否则丢失的数据文件可能返回 HTML 和错误的 200 状态。

## Docker 或云容器

仓库根目录包含 [Dockerfile](../Dockerfile) 和 [Caddyfile](../Caddyfile)。在仓库根目录构建，运行后访问同一个本地地址。

```sh
docker build -t rag-lab .
docker run --rm -p 127.0.0.1:8080:8080 rag-lab
```

Caddy 以非特权用户运行，默认通过 HTTP 监听 8080。云平台如果自动注入 `PORT`，Caddy 会读取该值。用本机 9000 端口模拟平台覆盖的命令如下。

```sh
docker run --rm -e PORT=9000 -p 127.0.0.1:9000:9000 rag-lab
```

如果平台让你指定容器端口，填写实际监听端口。健康检查发起 `GET /`，HTTPS 在平台入口终止。镜像无需持久卷。若启用只读根文件系统，请给 `/tmp` 挂载临时可写目录，例如增加 `--read-only --tmpfs /tmp`。

## 发布后核对

默认端口下运行以下检查。部署到云端时将第一行替换成实际站点地址，去掉末尾斜杠。

```sh
base=http://127.0.0.1:8080
curl -fsSI "$base/"
curl -fsSI "$base/retrieve.mjs"
curl -fsSI "$base/data/vectors.json"
curl -fsSI "$base/data/traces.jsonl"
curl -sS -o /dev/null -w '%{http_code}\n' "$base/api/ask"
```

前四条应返回 200，模块应有正确的 JavaScript 类型，最后一条在本仓库的静态容器中应返回 404。进入网页后，选第一道题、索引带版本名、取前三段。切换给模型的版本名，应能看到同一批资料对应 30 天和 7 天两种回答。

所有放在 `web/` 的文件都可能被下载。只使用可公开的语料和实验记录。勿将用户对话、模型权重或凭据放进发布目录。容器没有本机模型路由，也不需要把 Ollama 的端口暴露到公网。
