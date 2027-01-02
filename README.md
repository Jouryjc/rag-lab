# RAG Lab · 蒸馏小余

在线版由 Cloudflare Workers 托管，无需登录。两期共用一份虚构网盘手册，浏览器可以回放实验、核对送给模型的资料。

## 实验 02　Multi-Query RAG

**[打开第 4 题，顺序拼接](https://rag-lab.jouryjc.cn/#multi?q=4&mode=concat)**　·　[改成轮流取](https://rag-lab.jouryjc.cn/#multi?q=4&mode=round)　·　[第 9 题，错引套餐](https://rag-lab.jouryjc.cn/#multi?q=9&mode=round)　·　[结果解读与复现](docs/multi-query.md)

个人版回收站和备份各能存几天？三路检索都跑完了，备份条款 C08 也找到了，模型却说「资料不足」。从「顺序拼接」切到「轮流取」，看看 C08 什么时候才出现在模型的输入里。

[24 道题的改写、排名与原始回答](web/data/multi.json) · [Python 源码](python/multi_query.py) · [原问直接送 4 条和 9 条的补充对照](docs/data/context-budget.json)

## 实验 01　Naive RAG

**[打开在线实验台](https://rag-lab.jouryjc.cn/)**　·　[对照组 B](https://rag-lab.jouryjc.cn/#lab?q=1&k=3&arm=B)　·　[补回版本名的 D 组](https://rag-lab.jouryjc.cn/#lab?q=1&k=3&arm=D)　·　[资料不足的教育版](https://rag-lab.jouryjc.cn/#lab?q=16&k=3&arm=D)

个人版的回收站保留 7 天，团队版保留 30 天。检索器把个人版的条款排在第一位，客服助手却选了第二条。点开「提示词」，看看模型能否从这三句话里认出哪个套餐属于谁。

![实验台，默认展示 B 组的错误回答与检索结果](docs/preview.png)

## 先跑起来

装有 Git 和 Python 3 就能打开静态站。无需 npm、模型权重或 API 密钥。

```sh
git clone https://github.com/Jouryjc/rag-lab.git
cd rag-lab
python3 -m http.server 8080 --bind 127.0.0.1 --directory web
```

在浏览器打开 [Naive RAG](http://127.0.0.1:8080/) 或 [Multi-Query RAG](http://127.0.0.1:8080/#multi?q=4&mode=concat)。页面会读取本地模块和数据文件，请通过 HTTP 打开。

- 想在自己仓库里修改，可以先 [Fork 仓库](https://github.com/Jouryjc/rag-lab/fork)，再把 clone 地址中的 Jouryjc 改成你的账号。
- 想问自己的问题，按[本地模型指南](docs/local-model.md)启动 BGE + Ollama。在实验 01 右上角切换运行模式。实验 02 使用固定题库。
- 想给同学分享网址，发布 `web/` 或构建静态 Docker 镜像，见[云部署说明](docs/deploy.md)。无需把推理服务开放给访客。

## 三分钟做完第一组对照

1. 打开[第 1 题，B 组](http://127.0.0.1:8080/#lab?q=1&k=3&arm=B)，保持索引保留版本名、取 3 条。你能在提示词中的哪一条资料上看到“个人版”？注意区分用户问题和候选资料。
2. 只打开「提示词保留版本名」。候选仍为 C11、C01、C06，返回从 30 天 / C01 变成 7 天 / C11。点击「逐步运行」可以逐层看输入和相关代码。
3. 点击「对比实验」，选择 C 组。将 Top K 从 3 改为 1。哪条资料不见了？在「余弦相似度」中能看到全部 15 条的排名。
4. 换成[第 16 题，教育版](http://127.0.0.1:8080/#lab?q=16&k=3&arm=D)。手册没有教育版条款，回答里却有一个具体的天数。试着设计一个适用范围检查。

[手机界面](docs/mobile.png) · [逐步阅读源码](docs/lesson.md) · [复跑实验](docs/local-model.md#第三步复跑整张表)

## 网站做了哪些计算

| 模式 | 向量与检索 | 生成 |
| --- | --- | --- |
| 实验 02 回放 | 读取存档的改写与向量检索排名，按所选策略重新合并、去重、取前 3 条 | 核对条款及顺序后展示存档回答。要重跑改写和生成，见[实验 02 指南](docs/multi-query.md) |
| 实验 01 回放 | 读取预先算好的 512 维 BGE 向量，浏览器对 15 段资料逐一计算余弦相似度、排序并拼接提示词 | 校验输入与记录一致后，展示本地 Qwen2.5 3B 当时的返回。没有新的推理调用 |
| 实验 01 本地推理 | 输入自定义问题，Python 现场编码并精确检索 | 请求本机 Ollama 生成真实回答。自定义题没有参考答案，需要自己看引用 |

## 实验 01 的结果

实验 01 的 18 道题里有 12 道版本题、3 道通用题和 3 道资料不足的题。每题切换 4 种版本处理方式和 2 种 Top K，共 144 次生成。另有 48 次控制实验，分别重放两组、替换所有标签和倒序输入。全量数据及原始输出在 [web/data](web/data/)。

| 12 道版本题 | 首条命中 | 取 1 条答对 | 取 3 条答对 |
| --- | ---: | ---: | ---: |
| A　两边都不加 | 4 | 4 | 6 |
| B　只给索引加 | 12 | 11 | 3 |
| C　只给模型加 | 4 | 4 | 12 |
| D　两边都加 | 12 | 12 | 12 |

“答对”要求数值、单位、引用编号都一致。B 组取 1 条有一次漏了单位。取 3 条时 9 道错题的数值和引用均错。所有题目只来自这份模拟手册，不能据此预测线上准确率。

## 运行测试

```sh
node --test tests/*.test.mjs
python3 -m unittest discover -s tests -p 'test_python*.py'
```

建议 Node.js 22 和 Python 3.11。第二条在没有 BGE 权重时跳过现场编码，其他测试只用标准库。设置 `BGE_MODEL_DIR` 后可用 BGE 核对实验 01 的检索排名。实验 02 通过存档核对合并和评分。GitHub Actions 另行构建和检查静态容器，没有云发布步骤。

## 延伸阅读

系列选题来自 [Sumanth 的架构图](https://x.com/Sumanth_077/status/2135374352040497157)。实验 01 采用 [Gao 等人综述](https://arxiv.org/html/2312.10997v5#S2.SS1)中的单轮检索流程，模型用法见 [BGE 模型卡](https://huggingface.co/BAAI/bge-small-zh-v1.5)。本仓库独立编写模拟题和网站插图，未包含第三方模型权重。
