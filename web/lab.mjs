import { esc, icon, steps, block, pad } from "./ui.mjs";
import { score, systemPrompt } from "./experiment.mjs";

export const verdict = {
  correct: ["正确", "good", "check"],
  wrong: ["回答错误", "bad", "close"],
  unsupported: ["缺少依据", "bad", "close"],
  unit: ["单位缺失", "warn", "info"],
  incomplete: ["拒答不规范", "warn", "info"],
  refused: ["正确拒答", "good", "check"],
  live: ["待核对", "warn", "info"],
};
export function badge(row) {
  const [name, tone, symbol] = verdict[row.live ? "live" : score(row)];
  return `<span class="badge ${tone}">${icon(symbol, 14)}${name}</span>`;
}

function pipeline() {
  return `<section class="pipeline panel" aria-label="单轮 RAG 流程">${steps
    .map(
      ([key, name, short], i) => `
    <button data-step="${i}" aria-label="第 ${i + 1} 步，${name}">
      <img src="./art/${key}.svg" alt="">
      <span><b>${pad(i + 1)}</b><strong>${name}</strong><em>${short}</em></span>
    </button>`,
    )
    .join('<span class="wire" aria-hidden="true"></span>')}</section>`;
}

function toggle(key, title, text, checked) {
  return `<div class="choice">
    <div><strong>${title}</strong><p>${text}</p></div>
    <button type="button" class="toggle" role="switch" aria-label="${title}" aria-checked="${checked}" data-do="${key}"></button>
  </div>`;
}

function controls(config, data, live) {
  const { n, k, indexTitle, promptTitle } = config;
  return `<aside class="panel controls">
    <div class="bar"><h2>${icon("settings", 21)}实验参数</h2><button class="link subtle" data-do="reset">${icon("reset", 15)}重置</button></div>
    <div class="question-label"><strong>${live ? "输入问题" : "测试问题"}</strong>${live ? "" : `<div class="pages"><button data-question="${n - 1}" ${n === 1 ? "disabled" : ""} aria-label="上一题">${icon("back", 13)}</button>${pad(n)} / 18<button data-question="${n + 1}" ${n === 18 ? "disabled" : ""} aria-label="下一题">${icon("next", 13)}</button></div>`}</div>
    ${
      live
        ? `<textarea id="query" maxlength="240" aria-label="输入问题" rows="3" placeholder="问一个关于网盘规则的问题">${esc(live.question)}</textarea>`
        : `
    <button class="query" data-do="questions" aria-haspopup="dialog"><span>${esc(data.questions[n - 1][0])}</span>${icon("down")}</button>`
    }
    <div class="topk"><strong>检索数量 <span>Top K</span></strong><div class="segment">${[1, 3].map((i) => `<button data-k="${i}" aria-pressed="${i === k}">${i} 条</button>`).join("")}</div></div>
    ${toggle("indexTitle", "索引保留版本名", "决定用于向量编码的文本", indexTitle)}
    ${toggle("promptTitle", "提示词保留版本名", "决定模型读到的资料内容", promptTitle)}
    <button class="btn primary wide" data-do="${live ? "ask" : "walk"}" ${live?.busy ? "disabled" : ""}>${icon("play", 16)}${live ? (live.busy ? "模型生成中…" : "运行本地模型") : "逐步运行"}</button>
  </aside>`;
}

export function insight(row, data) {
  if (row.live) return "这是一次本机生成。自定义题没有预设答案，请点开引用，核对版本与条款。";
  if (!row.gold)
    return `库中没有这道题的依据。${score(row) === "unsupported" ? "即使检索分数高，也不该借用另一条规则。" : "无依据时应明确说明资料不足，并且不引用无关条款。"}`;
  if (score(row) === "unit") return "数值相同，但模型漏掉了单位。实验要求数值、单位与引用编号全部匹配。";
  if (!row.top.includes(row.gold))
    return "正确条款没有进入候选。试试保留索引版本名，或将 Top K 调到 3 条。";
  if (row.group === "common")
    return "这条规则已在正文里写明适用于所有版本。切换两个开关，观察通用题的表现。";
  if (!row.prompt_title)
    return score(row) === "correct"
      ? "虽然这次答对了，模型看到的条款里仍然没有版本名。再换一个套餐试试。"
      : "检索找到了正确条款，模型却看不到它属于哪个版本。打开「提示词保留版本名」试试。";
  if (row.top[0] !== row.gold) return "正确条款没有排在首位，但仍被送进提示词。试试只取 1 条，观察结果。";
  return "版本和条款一起送进了模型。换成第 16 题，看看手册里没有的套餐会发生什么。";
}

export function answer(row, data) {
  const selected = Object.hasOwn(data.docs, row.source) ? data.docs[row.source] : null;
  const parts = String(row.answer).match(/^(\d+)(\D+)$/u);
  const text = parts ? esc(parts[1]) + `<small> ${esc(parts[2])}</small>` : esc(row.answer);
  const status = row.live ? "live" : score(row);
  const tone = verdict[status][1];
  return `<div class="answer ${tone} ${row.live ? "live" : ""}">
    <div><span>模型回答</span><div class="value">${text} ${badge(row)}</div></div>
    ${row.live ? "" : `<div><span>参考答案</span><div class="ref">${esc(row.expected)}</div></div>`}
    <div><span>模型引用</span><div class="ref">${selected ? `<button data-doc="${selected.id}" class="citation">${selected.id} <small>${selected.plan}</small>${icon("next", 14)}</button>` : esc(row.source || "无")}</div></div>
  </div>`;
}

export function hitsTable(row, data) {
  return `<div class="hits">
  <div class="hit-label"><h3>${icon("search", 18)}检索片段</h3><button class="link subtle" data-do="rank">余弦相似度 ${icon("info", 14)}</button></div>
  ${row.hits
    .map(({ id, score: similarity }, i) => {
      const doc = data.docs[id];
      const hint = row.live
        ? ""
        : id === row.gold
          ? '<span class="flag green">正确资料</span>'
          : id === row.source
            ? '<span class="flag amber">模型引用</span>'
            : "";
      return `<button class="hit" data-doc="${id}">
      <span class="rank">${i + 1}</span><span class="docid">${id}</span>
      <span class="excerpt">${row.prompt_title ? `<b>${esc(doc.plan)}</b> ` : ""}${esc(doc.text)}</span>${hint}
      <span class="similarity"><i><i style="width:${Math.max(0, similarity) * 100}%"></i></i>${similarity.toFixed(4)}</span>
      ${icon("next", 14)}</button>`;
    })
    .join("")}</div>`;
}

function tabs(tab, live) {
  return `<div class="tabs bar"><div>${[
    ["result", "实验结果"],
    ["prompt", "提示词"],
    ["code", "原始输出"],
  ]
    .map(
      ([key, text]) =>
        `<button class="tab" data-tab="${key}" aria-pressed="${key === tab}">${icon(key)}${text}</button>`,
    )
    .join("")}</div>
    ${live ? "" : `<button class="btn compare" data-do="compare">${icon("compare")}对比实验</button>`}</div>`;
}

function detail(row, data, tab) {
  if (tab === "prompt")
    return `<div class="view">${block("系统提示词", systemPrompt)}${block("模型收到的完整用户消息", row.prompt)}</div>`;
  if (tab === "code")
    return `<div class="view">${block("Qwen2.5 · 3B  /  原始返回", row.raw)}
    <p>输入 ${esc(row.input_tokens ?? "—")} tokens　输出 ${esc(row.output_tokens ?? "—")} tokens</p>
    ${block("检索与生成记录", JSON.stringify({ top: row.top, scores: row.scores, index_title: row.index_title, prompt_title: row.prompt_title }, null, 2))}
    <a class="link" href="#code">查看对应的实现 ${icon("arrow")}</a></div>`;
  return `<div class="view">${answer(row, data)}${hitsTable(row, data)}
   <div class="tip">${icon("light", 19)}<span>${insight(row, data)}</span></div></div>`;
}

export function lab(data, config, row, tab, live) {
  const title = `<div class="title"><div>
    <h1>Naive RAG <span class="lesson">实验 01</span></h1>
    <p>从文档切块到生成回答，看看版本名如何影响检索和答案。</p>
    </div><div class="actions">
    <button class="btn primary watch" data-do="video" aria-haspopup="dialog">
      ${icon("play", 15)}看视频<span>约 1 分钟</span>
    </button>
    <button class="btn mode" data-do="mode"><i></i>${live ? "本地推理" : "实验回放"} ${icon("down", 15)}</button>
    <button class="btn" aria-label="实验指南" data-do="guide">${icon("book")}实验指南</button></div></div>`;
  const empty = `<section class="empty">
    <img src="./art/answer.svg" alt=""><h3>${live?.busy ? "正在检索并生成回答…" : "试试自己的问题"}</h3>
    <p role="status">${esc(live?.error || "调整参数后，点击「运行本地模型」。问题会交给本机 BGE 和 Qwen。")}</p></section>`;
  return `${title}${pipeline()}
   <section class="work" aria-label="实验台">${controls(config, data, live)}
    <section class="panel results">${row ? tabs(tab, live) + detail(row, data, tab) : empty}</section>
   </section>
   <div class="caption">${icon("info", 15)} ${live ? "本地推理 · 自定义问题不会写入回放数据。" : "浏览器实时计算 15 段资料的相似度，回答回放自本地 Qwen2.5 3B 的实验记录。"}
   ${!live ? `<button class="link" data-do="share">${icon("link", 15)}复制实验链接</button>` : ""}</div>`;
}
