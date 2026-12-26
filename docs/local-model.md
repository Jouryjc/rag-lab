# 在自己的电脑上跑一次 Naive RAG

如果你只想比较文章里的四组结果，直接运行[网站](../README.md)即可。下面这条路线可以输入新问题、检查交给模型的资料，并用你自己的机器复跑全部实验。

流程用到两个本机进程。Python 负责加载 BGE 的 ONNX 权重、做向量检索、拼接资料并提供网页。Ollama 加载 Qwen2.5 3B，每个问题独立生成一次回答。首次安装环境和拉取模型需要联网，问答过程只连接本机。

## 第一步，准备模型

在仓库根目录执行以下命令。示例使用 Python 3.11 和 macOS、Linux 的终端。实验归档使用的是 CPU 版 ONNX Runtime 和 Ollama 0.40.21。

```sh
python3 -m venv .venv
.venv/bin/python -m pip install -r python/requirements.txt
```

从 [Qdrant 发布的 BGE-small-zh-v1.5 ONNX 权重](https://huggingface.co/Qdrant/bge-small-zh-v1.5/tree/46fbe35fd4374a00fee7de77dfddaeb6dd6a2c59)取两个文件。保留目录和文件名，便于在代码中找到它们。

```sh
mkdir -p model
for file in tokenizer.json model_optimized.onnx; do
  curl -fL --retry 2 "https://huggingface.co/Qdrant/bge-small-zh-v1.5/resolve/46fbe35fd4374a00fee7de77dfddaeb6dd6a2c59/$file?download=true" -o "model/$file"
done
```

[安装 Ollama](https://ollama.com/download)。如果桌面应用已经在运行，直接打开终端下载模型即可。若服务没启动，先在另一个终端运行 `ollama serve`。

```sh
ollama pull qwen2.5:3b
ollama list
```

## 第二步，用网站提问

```sh
.venv/bin/python python/server.py --model-dir model
```

打开 [http://127.0.0.1:18764/](http://127.0.0.1:18764/)。静态服务器与 Python 服务若同时启动，注意使用带 API 的这个地址。点击右上角「实验回放」，选择「本地推理 · 自定义问题」，输入问题后点击「运行本地模型」。按 Ctrl+C 可以停止 Python 服务。Ollama 默认使用本机 11434 端口，其他端口可以在启动命令末尾加 `--ollama-url http://127.0.0.1:11435`。

拿“个人版误删的文件能在回收站保留几天？”做第一题。保持索引中有版本名、取 3 段，切换模型是否能看见版本名。先比较两次的资料编号和分数，然后看 `prompt` 里有没有“个人版”。题干总有这三个字，重点是每条资料前面的标签。

也可以直接调用本地接口。

```sh
curl -fsS http://127.0.0.1:18764/api/status
curl -fsS http://127.0.0.1:18764/api/ask \
  -H 'Content-Type: application/json' \
  -d '{"question":"个人版误删的文件能在回收站保留几天？","k":3,"index_title":true,"prompt_title":false}' \
  | python3 -m json.tool --no-ensure-ascii
```

| 字段 | 在实验里看哪里 |
|---|---|
| `top`、`scores` | 按余弦相似度从高到低排的资料编号、对应分数 |
| `prompt` | 实际发给模型的用户消息。系统提示见 [rag.py](../python/rag.py) 中的 `SYSTEM` |
| `raw` | 模型原始回答文本 |
| `answer`、`source` | 从回答里读取的值与引用，未核实其正确性 |
| `input_tokens`、`output_tokens` | Ollama 返回的输入和生成词元计数 |

现场问答使用同一组 15 条虚构的网盘规则。没有为任意新问题预先标注答案，因此接口不返回金标和正确率。请尝试问“教育版误删的文件可以放几天？”手册里没有教育版，如果模型答出了天数，请检查它的引用到底属于哪个套餐。

服务只监听 `127.0.0.1`，仅提供 `web/` 的文件和两个 API。请求限制为一条 1 至 240 字的问题、1 或 3 段候选和两个布尔开关。并发推理时会返回 429。状态接口的 `live` 表示本机 Ollama 列表中能找到目标模型，第一次提问时才真正加载和生成。该服务用于本机学习，云端公开演示请只发布 `web/`。

## 第三步，复跑整张表

从[语料](../web/data/corpus.json)和[题库](../web/data/questions.json)开始。前三个问题分别只替换个人版、团队版、企业版。这三题可以放在一起看。

```sh
.venv/bin/python python/reproduce.py --model-dir model --output-dir runs/first
```

脚本要求一个尚不存在的输出目录。每次返回都会立刻保存一行。若中途停止，可以保留之前的部分记录，另起一个新目录再次运行。

- `traces.jsonl` 有 18 道题 × 4 组配置 × 2 种 K，共 144 条。12 道是需要区分版本的题，另有 3 道通用题、3 道缺少依据的题。
- `controls.jsonl` 从本次运行的版本题里抽出 12 道，固定取 3 段，原样再跑 B 和 D，再把 D 的标签统一改成“说明书”或把资料倒序。每组 12 条，共 48 条。这里复用了已生成的提示词，不再检索。

[复现脚本](../python/reproduce.py)打印的答对数要求数值、单位、资料编号都匹配。原始记录的 `correct` 只比较带单位的回答。判断首位命中用 `top[0] == gold`，而 `hit` 表示前 K 条里有目标条款。即使数值和编号匹配，仍要单独检查片段里是否有能证明版本归属的字样。

原始实验所用的 Qwen2.5 3B 是 Q4_K_M 量化，Ollama 模型 ID 前缀为 `357c53fb659c`。脚本固定温度为 0、随机种子为 42。不同模型版本、设备和推理库都可能改变生成结果，先对比检索顺序和输入文本，再追查回答差异。

## 验证自己的修改

只跑标准库测试时，测试会用存档替代模型，检查评分、四组对照和 HTTP 接口。设置 BGE_MODEL_DIR 可以额外重新计算每条存档的向量检索，不需要启动 Ollama。

```sh
python3 -m unittest discover -s tests -p 'test_python*.py'
BGE_MODEL_DIR=model .venv/bin/python -m unittest discover -s tests -p 'test_python*.py'
```

[回到实验首页](../README.md)
