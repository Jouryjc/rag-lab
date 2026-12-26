import { block, icon, repo, esc, steps, pad, article } from "./ui.mjs";
import { aggregate, scenarios, score, experiment, settings, label } from "./experiment.mjs";
import { badge } from "./lab.mjs";
import { retrieve } from "./retrieve.mjs";

export const lessons = [
  {
    lead: "先把适用条件和条款存到一起",
    body: "模拟手册有 3 个套餐，每个套餐各 4 条规则，另外 3 条通用。每条记录都有编号、版本、正文和用于评测的值。索引和提示词只读前 3 项，评测答案不会交给模型。",
    file: "python/rag.py",
    code: `# 读取时排除最后一列的评测答案
records = {
    i: (plan, body)
    for i, plan, body, _ in read_data("corpus.json")
}

def render(record, title):
    plan, body = record
    return (f"【{plan}】" if title else "") + body`,
  },
  {
    lead: "把文字变成 512 个数",
    body: "BGE-small-zh-v1.5 分别编码条款和问题。取第一个词元的最后一层表示，归一化后再计算相似度。静态站使用导出的向量，切换索引开关时换用另一套条款向量。",
    file: "python/rag.py",
    code: `# tokens 是分词器的输出
inputs = {
    "input_ids": np.array([tokens.ids], dtype=np.int64),
    "attention_mask": np.array([tokens.attention_mask], dtype=np.int64),
    "token_type_ids": np.array([tokens.type_ids], dtype=np.int64),
}
vector = session.run(None, inputs)[0][0, 0, :]
vector = vector / np.linalg.norm(vector)`,
  },
  {
    lead: "对 15 段资料逐一计算余弦相似度",
    body: "两个向量对应位置相乘求和，再除以长度之积。取分数最高的 K 段，得到一组有序编号。0.8 表示向量接近的程度，不能读成有八成把握答对。",
    file: "web/retrieve.mjs",
    code: `const query = vectors.questions[n - 1];
const field = indexTitle ? "titled" : "plain";
return Object.entries(vectors.documents)
  .map(([id, doc]) => ({
    id, score: cosine(query, doc[field])
  }))
  .sort((a, b) => b.score - a.score)
  .slice(0, k);`,
  },
  {
    lead: "按编号取原文，再拼上用户的问题",
    body: "给索引加上版本名，只会改变检索依据。拼完提示词后，再看一眼模型有没有拿到版本和条款之间的对应关系。此处沿用原问题，检索分数不传给模型。",
    file: "python/rag.py",
    code: `context = "\\n".join(
    f"[{i}] {render(records[i], prompt_title)}"
    for i in ids
)
prompt = f"资料\\n{context}\\n问题\\n{question}"`,
  },
  {
    lead: "从模型的原始输出核对答案和引用",
    body: "本地服务只把系统提示词及刚拼好的用户消息送到 Qwen。回放模式会严格核对编号、相似度、问题和提示词，再取出当时的输出。评分另行对照题库，不能仅凭模型给了引用就判对。",
    file: "python/rag.py",
    code: `# 用本地运行的 Ollama 生成答案
from rag import Ollama
model = Ollama("http://127.0.0.1:11434")
result = model.generate(prompt)
print(result["answer"], result["source"])`,
  },
];

export function lessonCard(i) {
  const { lead, body, file, code } = lessons[i];
  return `<h3>${lead}</h3><p>${body}</p>${block("关键代码 · " + file, code)}
    <a href="${repo}/blob/main/${file}" rel="noopener" target="_blank" class="link">查看完整文件 ↗</a>`;
}

export function stage(i, data, row) {
  const best = data.docs[row.top[0]];
  const qs = row.live
    ? ""
    : block(
        "问题向量 · 前 8 维",
        data.vectors.questions[row.n - 1]
          .slice(0, 8)
          .map((v) => v.toFixed(5))
          .join("  "),
      );
  const examples = [
    block("本题排名第一的条款 · " + best.id, label(best, true)),
    block("条款编码输入", label(best, row.index_title)) + qs,
    block(
      "候选顺序",
      row.hits
        .map(
          (h, j) =>
            `${j + 1}. ${h.id}   ${h.score.toFixed(4)}   ${label(data.docs[h.id], row.index_title)}`,
        )
        .join("\n"),
    ),
    block("模型实际看到的用户消息", row.prompt),
    block("Qwen2.5 · 3B", row.raw),
  ];
  return `<div class="stage"><div class="stage-title"><img src="./art/${steps[i][0]}.svg" alt="">
    <div><span>STEP ${pad(i + 1)} / 05</span><h3>${lessons[i].lead}</h3></div></div>
    <p>${lessons[i].body}</p>${examples[i]}
    <details><summary>查看这一步的代码</summary>${block(lessons[i].file, lessons[i].code)}</details>
    <div class="bar"><button class="btn" data-step="${i - 1}" ${i === 0 ? "disabled" : ""}>上一步</button>
      ${i === 4 ? '<button class="btn primary" data-do="close">回到实验台</button>' : `<button class="btn primary" data-step="${i + 1}">下一步 · ${steps[i + 1][1]} ${icon("arrow")}</button>`}
    </div></div>`;
}

export function compare(data, config) {
  return `<p>${esc(data.questions[config.n - 1][0])}　·　Top ${config.k}</p>
    <div class="duos">${Object.entries(scenarios)
      .map(([a, title]) => {
        const row = experiment(data, settings(config.n, config.k, a));
        return `<button class="tile" data-arm="${a}"><strong>${a} · ${title}</strong>
      <div class="value">${esc(row.answer)} ${badge(row)}</div>
      <p>引用 ${esc(row.source)}　·　候选 ${row.top.join(" → ")}</p>
      <span class="link">使用这组参数 ${icon("arrow", 14)}</span></button>`;
      })
      .join("")}</div><p>开关控制版本名出现的位置。对比 B 和 D，检索结果不变，只改变送给模型的文字。</p>`;
}

export function docView(id, data, row, config) {
  const doc = data.docs[id];
  const selected = row?.top.includes(id);
  return `<h3>${doc.plan}</h3><p>${esc(doc.text)}</p>
    ${block("用于向量编码的文字", label(doc, config.indexTitle))}
    ${block("模型收到的资料", selected ? `[${id}] ${label(doc, config.promptTitle)}` : "当前实验未将这条资料发送给模型。")}
    ${selected ? `<p>排名第 ${row.top.indexOf(id) + 1}　·　${row.source === id ? "被模型引用" : "模型未引用"}${!row.live && row.gold === id ? "　·　参考条款" : ""}</p>` : ""}
    <button class="btn primary" data-do="example" data-n="${data.questions.findIndex((q) => q[1] === id) + 1}">回放对应问题 ${icon("arrow")}</button>`;
}

export function rankings(data, row) {
  const all = row.live ? row.hits : retrieve(data.vectors, row.n, row.index_title, 15);
  return `<p>${row.live ? "本地模型服务返回的前 " + row.k + " 条结果。" : "浏览器对 15 条资料重新计算余弦相似度。"} 只把高亮的前 ${row.k} 条放进提示词。</p>
    <div class="rankings">${all.map(({ id, score }, i) => `<button data-doc="${id}" class="${i < row.k ? "chosen" : ""}"><span>${pad(i + 1)}　${id}</span><span>${data.docs[id].plan} · ${esc(data.docs[id].text)}</span><b>${score.toFixed(4)}</b></button>`).join("")}</div>`;
}

export function library(data, filter) {
  const records = Object.values(data.docs).filter((doc) => filter === "全部" || doc.plan === filter);
  return article(
    "知识库",
    "模拟网盘手册 · 15 条规则，按版本查看切块后的原文。",
    `
    <section class="panel sheet"><div class="filters">${["全部", "个人版", "团队版", "企业版", "通用"].map((t) => `<button data-plan="${t}" aria-pressed="${filter === t}">${t}</button>`).join("")}</div>
    <div class="collection">${records
      .map(
        (
          doc,
        ) => `<button class="tile" data-doc="${doc.id}"><div class="bar"><span class="docid">${doc.id}</span><span class="flag green">${doc.plan}</span></div><p>${esc(doc.text)}</p>
      <span class="link">查看片段 ${icon("arrow", 15)}</span></button>`,
      )
      .join("")}</div></section>`,
  );
}

export function report(data) {
  const variants = Object.entries(scenarios)
    .map(([a, name]) => {
      const one = aggregate(data.traces, a, 1),
        three = aggregate(data.traces, a, 3);
      return `<tr><th>${a} · ${name}</th><td>${one.first}/12</td><td>${one.correct}/12</td>
       <td><button data-arm="${a}" data-n="1" data-count="3">${three.correct}/12 ↗</button></td></tr>`;
    })
    .join("");
  const controls = [
    ["replay_plain", "只看正文"],
    ["replay_title", "显示版本"],
    ["same_prefix", "都标成说明书"],
    ["reverse_title", "保留版本并倒序"],
  ];
  const common = data.traces.filter((r) => r.group === "common" && score(r) === "correct").length;
  const missing = data.traces.filter((r) => r.group === "missing" && score(r) === "unsupported").length;
  return article(
    "评测报告",
    "18 道模拟题 × 4 组参数 × 2 种 Top K，另加 48 次生成对照。",
    `
  <div class="sheet panel report"><h2>一组问题，四种处理方式</h2>
    <p>12 道版本题分别覆盖回收站、备份、上传和分享。只有数值、单位、引用编号都正确才算答对。点击最后一列切回对应配置。</p>
    <table><thead><tr><th>版本名的位置</th><th>首条命中</th><th>取 1 条答对</th><th>取 3 条答对</th></tr></thead><tbody>${variants}</tbody></table>
    <div class="tip">${icon("light")}B 和 D 的首条命中完全一样。保留提示词里的版本名后，取 3 条的正确数从 3 变成 12。</div>
    <p>B 组取 1 条时，团队版回收站一题漏了单位“天”。取 3 条时那 9 道错题的数值和引用都错了。</p>
    <h2>把标签换掉，或者把顺序倒过来</h2>
    <p>固定带版本名的索引和前三条候选。每次对照都使用这 12 道题，点击查看逐题输入与模型输出。</p>
    <div class="bars">${controls
      .map(([key, name]) => {
        const n = data.controls.filter((c) => c.test === key && c.match).length;
        return `<button data-control="${key}"><span>${name}</span><i><i style="width:${(n / 12) * 100}%"></i></i><b>${n}/12</b>${icon("next")}</button>`;
      })
      .join("")}</div>
    <h2>换一种题，结论还成立吗？</h2>
    <p>3 道通用题合计 ${common}/24 次严格答对。3 道缺资料的题在 24 次回答中有 ${missing} 次给了没有依据的数字。模型即使不报数字，也可能错误引用文档。</p>
    <button class="btn" data-do="example" data-n="16">试试没有资料的教育版 ${icon("arrow")}</button>
    <p class="note">数据仅来自本次合成语料和本地模型，不能用作线上性能预测。<a href="./data/traces.jsonl" download>下载主实验记录</a> · <a href="./data/controls.jsonl" download>下载追加对照</a></p>
  </div>`,
  );
}

export function codePage() {
  return article(
    "代码导读",
    "沿同一个问题追到回答，动手修改检索和拼接逻辑。",
    `<section class="panel sheet codepage">
    <h2>在自己的电脑上运行</h2>
    ${block("终端", `git clone ${repo}.git\ncd rag-lab\npython3 -m http.server 8080 --bind 127.0.0.1 --directory web`)}
    <p>打开 http://127.0.0.1:8080/ 即可浏览。要输入自己的问题，请按 <a href="${repo}/blob/main/docs/local-model.md" target="_blank" rel="noopener">本地推理指南 ↗</a> 启动 BGE 与 Ollama。<a href="${repo}/blob/main/docs/deploy.md" target="_blank" rel="noopener">云部署说明 ↗</a></p>
    <h2>五步走完 Naive RAG</h2><p>以下是提炼后的 Python 和 JavaScript 片段，依赖上下文。完整实现见各步的源码链接。</p>
    ${steps.map(([key, name], i) => `<details ${i === 0 ? "open" : ""}><summary><img src="./art/${key}.svg" alt="">${pad(i + 1)}　${name}</summary>${lessonCard(i)}</details>`).join("")}</section>`,
  );
}
