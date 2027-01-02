import { icon, esc, pad, block, repo } from "./ui.mjs";
import { modes, audit, inspectCase, summarize } from "./multi-query.mjs";

const labels = ["原问", "改写 1", "改写 2"];
const sourceCode = repo + "/blob/main/python/multi_query.py";
const rules = {
  single: "只检索一次，在原问的前 9 条里取前 3 条。",
  concat: "按原问、改写 1、改写 2 的顺序拼接。原问的 3 条已经占满名额。",
  round: "先取三路的第一名，再取第二名、第三名。遇到重复编号就跳过。",
  rrf: "每路按名次贡献 1 / (60 + 名次)，同一条款累加后按总分降序排。",
};

export function selection(data, args) {
  const mode = args.get("mode");
  const find = (n) => data.cases.find((q) => q.n === n);
  return {
    q: find(Number(args.get("q"))) ?? find(data.defaultN) ?? data.cases[0],
    mode: Object.hasOwn(modes, mode) ? mode : "round",
  };
}

function chip(id, q, output) {
  const target = q.gold.includes(id);
  const kept = output.top.includes(id);
  const status = kept ? "已入选" : "未入选";
  return `<button class="mq-id${target ? " mq-target" : ""}${kept ? " mq-kept" : ""}"
    data-mq-doc="${esc(id)}" aria-label="${esc(id)}，${target ? "参考条款，" : ""}${status}，查看原文">${esc(id)}</button>`;
}

function chips(ids, q, output) {
  return `<div class="mq-chips">${ids.map((id) => chip(id, q, output)).join("")}</div>`;
}

function controls(cases, q, mode) {
  const i = cases.indexOf(q);
  const step = (d, name) =>
    `<button class="icon" data-mq-step="${d}" aria-label="${name}" ${cases[i + d] ? "" : "disabled"}>${icon(d > 0 ? "next" : "back")}</button>`;
  return `<section class="panel mq-controls" aria-label="选择题目与合并方式">
    <div class="mq-picker">${step(-1, "上一题")}
      <button data-mq-panel="questions">选题 ${pad(q.n)} / ${cases.length} · ${esc(q.kind)} ${icon("down", 15)}</button>
      ${step(1, "下一题")}
    </div>
    <div role="group" aria-label="合并方式" class="mq-modes">${Object.entries(modes)
      .map(([key, name]) => `<button data-mq-mode="${key}" aria-pressed="${key === mode}">${name}</button>`)
      .join("")}</div>
  </section>`;
}

function laneView(q, output) {
  return `<section class="panel mq-search">
    <div class="bar"><h2><b>01</b>${output.lists.length === 1 ? "原问检索" : "三路检索"}</h2>
      <span class="mq-caption">从左到右按相似度排名</span></div>
    ${output.lists
      .map(
        (list, i) => `
      <div class="mq-lane">
        <span class="mq-query">${labels[i]}</span>
        <p>${esc(q.queries[i])}</p>
        ${chips(
          list.map((hit) => hit.id),
          q,
          output,
        )}
      </div>`,
      )
      .join("")}
    <div class="mq-caption mq-legend">
      <span>参考条款</span><span>入选条款</span>点编号查看原文
    </div>
  </section>`;
}

function mergeView(q, mode, output) {
  const count = output.lists.flat().length;
  return `<section class="panel mq-merge">
    <div class="bar"><h2><b>02</b>合并去重</h2>
      <button class="link" data-mq-panel="scores">${mode === "rrf" ? "查看 RRF 得分" : "查看合并明细"} ${icon("next", 15)}</button></div>
    <p>${rules[mode]}</p>
    <div class="mq-flow">${count} 个位置 ${icon("arrow", 15)} ${output.order.length} 条候选 ${icon("arrow", 15)} <strong>只取前 ${output.top.length} 条</strong></div>
    ${chips(output.order, q, output)}
  </section>`;
}

function insight(q, { dropped, outside, order, result }, docs) {
  const misses = outside.map((id) => `${id} 没有进入候选。`);
  dropped.forEach((id) => misses.push(`${id} 搜到了，合并后排第 ${order.indexOf(id) + 1}，模型没看到它。`));
  if (misses.length) return misses.join("");
  if (result.ok) return "参考条款都进了前 3 条，模型的答案和引用也都对上了。";
  const index = q.gold.findIndex((id, i) => id !== result.sources[i]);
  if (index >= 0) {
    const actual = result.sources[index];
    const expected = q.gold[index];
    if (
      result.answer === q.expected &&
      result.sources.length === q.gold.length &&
      q.gold.every((id, i) => id === result.sources[i] || `[${id}]` === result.sources[i])
    ) {
      return `数值和单位都对。引用写成了 ${actual}，评分要求 ${expected}。多出的方括号让严格匹配失败。`;
    }
    if (Object.hasOwn(docs, actual)) {
      return `第 ${index + 1} 项的依据 ${expected}（${docs[expected].plan}）已经入选，模型却引用了 ${actual}（${docs[actual].plan}）。`;
    }
  }
  return "参考条款都进了前 3 条。再对照模型给出的数值、单位和引用编号。";
}

function answerView(q, output, docs) {
  const { result } = output;
  const reading = (title, text, ids) => `<div class="mq-reading"><h3>${title}</h3>
      <strong>${esc(text) || "（空）"}</strong>
      <div class="mq-chips">${ids.map((id) => (Object.hasOwn(docs, id) ? chip(id, q, output) : esc(id))).join(" ") || "未引用"}</div>
    </div>`;
  return `<section class="panel mq-answer">
    <div class="bar"><h2><b>03</b>送入模型</h2>
      <button class="link" data-mq-panel="context">看实际输入 ${icon("next", 15)}</button></div>
    <div class="mq-sent">${chips(output.top, q, output)}<span>+ 原问</span></div>
    <div class="bar"><h2><b>04</b>回答与参考</h2><span class="badge ${result.ok ? "good" : "bad"}">${result.ok ? "答案和引用全对" : "严格匹配失败"}</span></div>
    <div class="mq-readings">
      ${reading("模型回答", result.answer, result.sources)}
      ${reading("参考答案", q.expected, q.gold)}
    </div>
    <div class="tip">${icon("light", 18)}<span>${esc(insight(q, output, docs))}</span></div>
    <button class="link mq-compare" data-mq-panel="compare">${icon("compare")} 对比本题四种结果</button>
  </section>`;
}

export function multiPage(data, q, mode, output = inspectCase(q, mode)) {
  return `<div class="mq">
    <div class="title">
      <div><div class="mq-heading"><h1>Multi-Query RAG <span class="lesson">实验 02</span></h1>
        <a class="mq-switch" href="#lab">${icon("back", 15)} 实验 01 · Naive RAG</a></div>
        <p>同样取 9 个检索结果，换种排法，模型能看到哪 3 条？</p>
      </div>
      <button class="btn" data-do="share" aria-label="复制本题链接">${icon("link")}<span>复制本题链接</span></button>
    </div>
    ${controls(data.cases, q, mode)}
    <div class="mq-grid" aria-live="polite">
      ${laneView(q, output)}
      ${mergeView(q, mode, output)}
      ${answerView(q, output, data.docs)}
    </div>
    <div class="mq-notes">
      <p>实验回放 · 浏览器按已保存的排名重新合并，核对前 3 条后显示当时的模型回答。</p>
      <div><button class="link" data-mq-panel="report">${icon("data")} 全部 ${data.cases.length} 题结果</button>
      <a class="link" href="${sourceCode}" target="_blank" rel="noopener">${icon("code")} Python 源码 ↗</a></div>
    </div>
  </div>`;
}

function questionList(cases, current) {
  return `<div class="questions">${cases
    .map(
      (q, i) => `
    ${q.kind !== cases[i - 1]?.kind ? `<h3>${esc(q.kind)}</h3>` : ""}
    <button data-mq-n="${q.n}" aria-pressed="${q === current}"><span>${pad(q.n)}</span>${esc(q.question)}${q === current ? icon("check") : ""}</button>`,
    )
    .join("")}</div>`;
}

function table(columns, rows) {
  return `<table class="mq-table"><thead><tr>${columns.map((c) => `<th scope="col">${c}</th>`).join("")}</tr></thead>
    <tbody>${rows.map((cells) => `<tr>${cells.map((cell) => `<td>${cell}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
}

function report(cases, summary) {
  const section = (kind, counts) =>
    `<h3>${esc(kind)} · ${counts.round.total} 题</h3>${table(
      ["方式", "候选找齐", "前 3 找齐", "严格答对"],
      Object.entries(counts).map(([mode, totals]) => [
        modes[mode],
        totals.candidate,
        totals.delivered,
        totals.correct,
      ]),
    )}`;
  return `<p>每列按题计数。双条件题要找齐两条才算命中。答案和引用按原问逐项核对，全对才计入最后一列。</p>
    ${section("全部", summary)}
    ${Array.from(new Set(cases.map((q) => q.kind)), (kind) => section(kind, summarize(cases.filter((q) => q.kind === kind)))).join("")}
    <p>虚构网盘手册上的固定样本，换知识库、问题或提示词，结果也会变。</p>`;
}

function compare(q) {
  return `<p>${esc(q.question)}</p>${table(
    ["方式", "送入模型", "回答 / 引用"],
    Object.entries(modes).map(([mode, name]) => {
      const { result, top } = inspectCase(q, mode);
      return [
        name,
        esc(top.join(" ")),
        `${esc(result.answer)}<br>${esc(result.sources.join(" "))} ${result.ok ? "✓" : "×"}`,
      ];
    }),
  )}<p>参考答案　${esc(q.expected)}　${esc(q.gold.join(" "))}</p>`;
}

function scoresPanel(q, mode, output) {
  return `<p>${rules[mode]}${mode === "rrf" ? "同分时，按先原问再改写、每路从第一名起的首次出现顺序排。" : ""}</p>
    ${table(
      ["顺序", "条款", ...labels.slice(0, output.lists.length), ...(mode === "rrf" ? ["得分"] : [])],
      output.order.map((id, i) => {
        const { terms, rrf } = output.scores.get(id);
        return [
          i + 1,
          chip(id, q, output),
          ...output.lists.map((_, j) => terms.find((t) => t.query === j)?.rank ?? "–"),
          ...(mode === "rrf" ? [rrf.toFixed(5)] : []),
        ];
      }),
    )}
    <p>每列数字代表该路名次，横线表示该路没取到这条。点编号可以看相似度和原文。</p>`;
}

function documentPanel(docs, q, mode, output, id) {
  const doc = docs[id];
  const entry = output.scores.get(id);
  const rank = output.order.indexOf(id) + 1;
  const status = rank
    ? `合并后第 ${rank} 名 · ${output.top.includes(id) ? "已送入模型" : "未送入模型"}`
    : "未进入候选";
  return `<h3>${esc(doc.plan)}${q.gold.includes(id) ? " · 参考条款" : ""}</h3><p>${esc(doc.text)}</p>
    <h3>${status}</h3>
    ${
      entry
        ? table(
            ["查询", "名次", "相似度"],
            entry.terms.map((t) => [labels[t.query], t.rank, t.score.toFixed(5)]),
          )
        : ""
    }
    ${mode === "rrf" && entry ? `<p>RRF 得分<br>${entry.terms.map((t) => "1 / (60 + " + t.rank + ")").join(" + ")} ≈ ${entry.rrf.toFixed(6)}</p>` : ""}
    <button class="link" data-mq-panel="scores">查看合并明细 ${icon("arrow")}</button>`;
}

function contextPanel(docs, q, output) {
  const context = output.top.map((id) => `[${id}] 【${docs[id].plan}】${docs[id].text}`).join("\n");
  return `<p>改写只参与检索。生成时，模型收到入选条款和原问，参考答案留到评分时才用。</p>
    ${block("用户消息", "资料\n" + context + "\n问题\n" + q.question)}
    ${output.result.raw ? block("原始回答", output.result.raw) : ""}`;
}

function codePanel() {
  return `<div class="guide"><h3>多查询检索怎样跑？</h3>
    <ol><li>模型把原问改写成两条检索式。双条件题尝试分开问，单条件题换种措辞。</li>
      <li>原问和两条改写分别去同一份网盘手册检索，各取 3 条。单路对照组只用原问取 9 条。</li>
      <li>按条款编号去重，保留前 3 条。模型根据这些资料回答原问。</li></ol>
    ${block("Python · 轮流取", "lanes = [[hit['id'] for hit in lane[:3]]\n         for lane in rankings]\nby_rank = (doc for row in zip(*lanes) for doc in row)\ntop = list(dict.fromkeys(by_rank))[:3]")}
    <a class="btn primary" href="${sourceCode}" target="_blank" rel="noopener">查看 Python 完整实验 ↗</a></div>`;
}

export function createMulti(data, { app, nav, modal, dialog, footerLink }) {
  const summary = audit(data);
  let q, mode, output;
  const links = { library: "知识库", report: "评测报告", code: "代码导读" };

  function draw() {
    const url = `#multi?q=${q.n}&mode=${mode}`;
    output = inspectCase(q, mode);
    nav.innerHTML =
      `<a href="${url}" aria-current="page">实验台</a>` +
      Object.entries(links)
        .map(([key, title]) => `<a href="${url}&panel=${key}" data-mq-panel="${key}">${title}</a>`)
        .join("");
    footerLink.href = sourceCode;
    app.innerHTML = multiPage(data, q, mode, output);
    history.replaceState(null, "", url);
  }

  function panel(key) {
    const { cases, docs } = data;
    switch (key) {
      case "questions":
        return dialog("选择测试问题", questionList(cases, q));
      case "scores":
        return dialog(modes[mode] + " · 合并明细", scoresPanel(q, mode, output));
      case "context":
        return dialog("生成时的输入与输出", contextPanel(docs, q, output));
      case "compare":
        return dialog("本题四种结果", compare(q));
      case "report":
        return dialog("评测报告", report(cases, summary));
      case "library":
        return dialog(
          "知识库 · 虚构网盘手册",
          Object.entries(docs)
            .map(([id, doc]) => `<h3>${esc(id)} · ${esc(doc.plan)}</h3><p>${esc(doc.text)}</p>`)
            .join(""),
        );
      case "code":
        return dialog("代码导读", codePanel());
    }
  }

  function handleClick(e) {
    const el = e.target.closest(
      "[data-mq-panel], [data-mq-mode], [data-mq-step], [data-mq-doc], [data-mq-n]",
    );
    if (!el || el.disabled || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return false;
    e.preventDefault();
    const { mqPanel, mqMode, mqStep, mqDoc, mqN } = el.dataset;
    if (mqPanel) panel(mqPanel);
    else if (mqDoc) dialog("条款 · " + mqDoc, documentPanel(data.docs, q, mode, output, mqDoc));
    else {
      if (mqN) {
        q = data.cases.find((item) => item.n === Number(mqN));
        modal.close();
      }
      if (mqStep) q = data.cases[data.cases.indexOf(q) + Number(mqStep)];
      if (mqMode) mode = mqMode;
      draw();
      const focus = mqMode
        ? `[data-mq-mode="${mode}"]`
        : mqStep
          ? `[data-mq-step="${mqStep}"]:enabled`
          : null;
      ((focus && app.querySelector(focus)) || app.querySelector('[data-mq-panel="questions"]')).focus({
        preventScroll: true,
      });
    }
    return true;
  }

  return {
    show(args) {
      ({ q, mode } = selection(data, args));
      draw();
      panel(args.get("panel"));
    },
    handleClick,
  };
}
