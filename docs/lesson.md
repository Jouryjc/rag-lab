# 从一条资料读懂 Naive RAG

先在 [实验台](../README.md) 选第 1 题。回收站的三条记录用相似的句子写成，只有版本名和天数不同。读下面的代码时，把 C11 这条记录一路跟到底。

## 一、把原文变成独立片段

[corpus.json](../web/data/corpus.json) 的一行包含编号、所属套餐、原文和评测答案。为了单独研究版本丢失，语料已经按条款切好，实验没有用 PDF 解析器。套餐相当于上级标题。最后一列的值既不会参与向量编码，也不会作为参考答案送进模型。

```python
doc_id, plan, body, expected = row
text = f"【{plan}】{body}" if index_title else body
```

先想一想，如果把“个人版”写在文档开头，每一段都单独检索，哪几段还能说清适用对象？

## 二、编码与检索

[python/rag.py](../python/rag.py) 的 Index 分别准备了有标题、无标题的两套矩阵。每套 15 行，每行 512 个数字。BGE 的输出取首词元向量，除以自身的 L2 范数。用户的问题加上中文查询指令后同样编码。

```python
query = self.embed(PREFIX + question)
scores = self.matrices[index_title] @ query
top = self.np.argsort(-scores, kind="stable")[:k]
ids = [self.ids[j] for j in top]
```

上面是已归一化向量的点积。[web/retrieve.mjs](../web/retrieve.mjs) 把同一件事写成循环，还会重新计算长度以处理导出时的小数舍入。第 1 题 B、D 取三条时，排名和分数都应一致。

## 三、构造模型能读到的文本

[web/experiment.mjs](../web/experiment.mjs) 的 assemble 根据编号取回原文。试着先不显示版本名，把三个数字和它们的套餐配对。再打开开关，查明答案是在哪个步骤变得可判断的。

```js
const context = hits.map(({ id }) =>
  `[${id}] ${label(docs[id], promptTitle)}`
).join("\n");
const prompt = `资料\n${context}\n问题\n${question}`;
```

[python/rag.py](../python/rag.py) 的 Ollama.generate 使用同样的消息格式，要求返回答案和引用编号。本地推理时，打开「原始输出」看未经评分的回答。纯静态模式只展示同一条消息对应的存档。如果自己改动数据、向量或提示词，需要重新生成匹配的记录，不能套用旧回答。

## 四、自己改一次

- **先不跑模型**。把第 1 题切到 C 组，只给提示词加标题。对比取 1 条与 3 条。前三条恰好收齐三个套餐，这种做法在更多版本时未必够用。
- **再试边界**。第 16 题问教育版。观察最高分，和第 7 题个人版上传上限的最高分比较。试着只用一个分数阈值放行第 7 题、拒绝第 16 题。
- **最后改代码**。在本地推理分支中先判断问题明确指定的版本，再检查候选是否至少有一项适用。记得保留通用规则。再拿一个用户没说明版本的问题试试，决定该回答还是追问。

修改语料时保持 ID 唯一，先用 [本地复跑指南](local-model.md) 在单独目录生成新记录。若题库仍为原结构，执行下面的命令更新静态数据。请只在自己的分支上操作。新语料会改变统计，复查报告中的解说和测试预期。

```sh
.venv/bin/python tools/export_vectors.py --model-dir model
cp runs/first/traces.jsonl runs/first/controls.jsonl web/data/
node --test tests/*.test.mjs
```

[评测脚本](../python/reproduce.py)区分首位命中、前 K 条命中和回答正确。只有真能支持用户所问的套餐和事项，引用才有用。通过编号检查仍不等于已经完成事实核对。
