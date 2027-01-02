import { arm, experiment, parseData, settings } from "./experiment.mjs";
import { icon, block, repo, steps, esc, pad } from "./ui.mjs";
import { lab } from "./lab.mjs";
import { stage, compare, library, docView, rankings, report, codePage } from "./lessons.mjs";

const app = document.querySelector("#app");
const modal = document.querySelector("#modal");
const toast = document.querySelector("#toast");
const tabs = ["lab", "library", "report", "code", "multi"];
const nav = document.querySelector("nav");
const homeNav = nav.innerHTML;
const footerLink = document.querySelector("footer a");
let firstLoad, multiLoad, multi;
let data,
  active,
  row,
  config = settings(),
  tab = "result",
  filter = "全部",
  live = null;
let toastTimer, modalOpener;

async function fetchData(name) {
  const r = await fetch("./data/" + name);
  if (!r.ok) throw new Error("无法加载 " + name);
  return name.endsWith(".jsonl")
    ? (await r.text())
        .trim()
        .split(/\r?\n/)
        .map((x) => JSON.parse(x))
    : r.json();
}

function message(text) {
  clearTimeout(toastTimer);
  toast.textContent = text;
  toastTimer = setTimeout(() => (toast.textContent = ""), 2500);
}

function dialog(title, content) {
  const opened = modal.open;
  if (!opened) modalOpener = document.activeElement;
  modal.innerHTML = `<div class="bar dialog-head"><h2 id="modal-title">${esc(title)}</h2>
    <button class="icon" data-do="close" aria-label="关闭">${icon("close", 22)}</button></div>
    <div class="dialog-body">${content}</div>`;
  if (!opened) modal.showModal();
  modal.scrollTop = 0;
  modal.querySelector(".icon").focus({ preventScroll: true });
}
modal.addEventListener("close", () => {
  if (modalOpener?.isConnected) modalOpener.focus({ preventScroll: true });
});
modal.addEventListener("click", (e) => {
  if (e.target === modal && !modal.contains(document.elementFromPoint(e.clientX, e.clientY)?.parentNode))
    modal.close();
});

function showQuestions() {
  const groups = { 0: "版本题 · 不同套餐", 12: "通用题 · 所有版本", 15: "缺资料 · 测试拒答" };
  dialog(
    "选择测试问题",
    `<div class="questions">${data.questions
      .map(
        ([q], i) => `
    ${groups[i] ? `<h3>${groups[i]}</h3>` : ""}
    <button data-question="${i + 1}" aria-pressed="${i + 1 === config.n}"><span>${pad(i + 1)}</span>${esc(q)}${config.n === i + 1 ? icon("check") : ""}</button>`,
      )
      .join("")}</div>`,
  );
}

function guide() {
  dialog(
    "实验指南",
    `<div class="guide"><h3>7 天、30 天还是 90 天？</h3>
    <p>网盘手册给三个套餐规定了不同的文件保留期。先试着找出模型把团队版规则用在个人版上的原因。</p>
    <ol><li>选第 1 题，取 3 条。只给索引保留版本名。打开「提示词」，找出哪条资料写了“个人版”。</li>
      <li>再打开「提示词保留版本名」，对比引用编号。你会看到相似度和排名一点没变。</li>
      <li>换成第 16 题。手册里没有教育版，模型应该怎样答？</li></ol>
    <p>回放模式下，调整参数会立刻更新结果。点击流程中的图标，或用「逐步运行」查看中间数据和实现。浏览器根据预先计算的向量打分，模型输出来自已保存的真实调用。</p>
    <button class="btn primary" data-do="example" data-n="1">从第一题开始 ${icon("arrow")}</button></div>`,
  );
}

function modes() {
  dialog(
    "选择运行模式",
    `<div class="modes"><button class="tile" data-do="replay"><strong>实验回放</strong><p>18 道题 · 浏览器计算检索排名，回放 Qwen 的回答。无需 API 密钥。</p></button>
    <button class="tile" data-do="local"><strong>本地推理 · 自定义问题</strong><p>使用本机启动的 BGE + Ollama 服务。点此检查连接或查看启动方法。</p></button></div>`,
  );
}
async function localMode() {
  const source = modal.querySelector('[data-do="local"]');
  source.disabled = true;
  source.querySelector("p").textContent = "检查本地服务…";
  let ready = false;
  if (["127.0.0.1", "localhost"].includes(location.hostname)) {
    try {
      const r = await fetch("./api/status", { signal: AbortSignal.timeout(5500) });
      ready = r.ok && (await r.json()).live === true;
    } catch {
      /* 普通静态服务没有模型接口。 */
    }
  }
  if (!source.isConnected || !modal.open) return;
  if (!ready) {
    dialog(
      "在本机开启自定义提问",
      `<p>这个地址没有可用的本地推理服务。下载代码、准备 BGE 权重和 Ollama 后，从仓库根目录启动。</p>
      ${block("安装与运行", `git clone ${repo}.git\ncd rag-lab\n# 先按下方指南安装依赖、准备模型\npython3 python/server.py --model-dir model`)}
      <p>在终端提示的本机地址打开网站，再切换到「本地推理」。静态站可以随时练习已有题目。</p>
      <a class="btn primary" href="${repo}/blob/main/docs/local-model.md" target="_blank" rel="noopener">完整启动指南 ↗</a>`,
    );
    return;
  }
  live = { question: data.questions[config.n - 1][0] };
  tab = "result";
  modal.close();
  sync();
  render();
  document.querySelector("#query").focus();
}
async function ask() {
  const request = live;
  if (!request || request.busy) return;
  const question = request.question.trim();
  if (!question) {
    document.querySelector("#query").focus();
    return message("先输入一个问题");
  }
  request.busy = true;
  request.row = null;
  request.error = null;
  tab = "result";
  render();
  try {
    const response = await fetch("./api/ask", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        question,
        k: config.k,
        index_title: config.indexTitle,
        prompt_title: config.promptTitle,
      }),
      signal: AbortSignal.timeout(130000),
    });
    const x = await response.json();
    if (!response.ok) throw new Error(x.error || "本地模型暂时不可用");
    request.row = { ...x, live: true, hits: x.top.map((id, i) => ({ id, score: x.scores[i] })) };
  } catch (e) {
    request.error = e.message;
  }
  request.busy = false;
  if (live === request && active !== "multi") render();
}

function render() {
  const focused = document.activeElement;
  const key = focused?.matches("#app button")
    ? ["do", "tab", "k", "plan"].find((k) => focused.dataset[k])
    : null;
  row = live ? live.row : experiment(data, config);
  document.querySelectorAll("nav a").forEach((a) => {
    if (a.hash === "#" + active) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  });
  const views = {
    lab: () => lab(data, config, row, tab, live),
    library: () => library(data, filter),
    report: () => report(data),
    code: codePage,
  };
  app.innerHTML = views[active]();
  if (key)
    app
      .querySelector(`[data-${key}="${CSS.escape(focused.dataset[key])}"]`)
      ?.focus({ preventScroll: true });
}
async function route() {
  const [view, query] = location.hash.slice(1).split("?");
  active = tabs.includes(view) ? view : "lab";
  const target = location.hash;
  if (modal.open) modal.close();
  window.scrollTo(0, 0);
  document.title = active === "multi" ? "Multi-Query RAG · RAG Lab" : "Naive RAG · RAG Lab";
  nav.innerHTML = homeNav;
  footerLink.href = "#code";
  try {
    // 两篇实验分别按需加载，直接打开第二篇时无需下载第一篇的向量。
    if (active === "multi") {
      if (!multi) {
        app.innerHTML = '<p class="notice">正在核对多查询实验记录…</p>';
        multiLoad ??= Promise.all([import("./multi.mjs"), fetchData("multi.json")]).then(
          ([module, records]) => module.createMulti(records, { app, nav, modal, dialog, footerLink }),
        );
        multi = await multiLoad;
      }
      if (target === location.hash) multi.show(new URLSearchParams(query));
      return;
    }
    if (!data) {
      app.innerHTML = '<p class="notice">正在加载实验数据…</p>';
      const names = ["corpus.json", "questions.json", "traces.jsonl", "controls.jsonl", "vectors.json"];
      firstLoad ??= Promise.all(names.map(fetchData)).then((files) => parseData(...files));
      data = await firstLoad;
    }
  } catch (e) {
    if (view === "multi") multiLoad = null;
    else firstLoad = null;
    if (target === location.hash)
      app.innerHTML = `<div class="panel sheet"><h2>实验数据加载失败</h2><p>${esc(e.message)}</p>
        <p>请从 HTTP 服务打开网站并检查 web/data/ 目录。</p><a class="link" href="${repo}">查看启动指南 ↗</a></div>`;
    return;
  }
  if (target !== location.hash) return;
  if (active === "lab" && query) {
    const args = new URLSearchParams(query);
    const n = Number(args.get("q")),
      k = Number(args.get("k")),
      group = args.get("arm");
    if (Number.isInteger(n) && n >= 1 && n <= 18 && [1, 3].includes(k) && /^[ABCD]$/.test(group || "")) {
      config = settings(n, k, group);
      live = null;
      tab = "result";
    }
  }
  render();
}
function sync() {
  if (active === "lab")
    history.replaceState(
      null,
      "",
      live ? "#lab" : `#lab?q=${config.n}&k=${config.k}&arm=${arm(config.indexTitle, config.promptTitle)}`,
    );
}
function openExample(n, k = 3, group = "B") {
  live = null;
  config = settings(n, k, group);
  tab = "result";
  modal.close();
  const previous = active;
  if (active !== "lab") history.pushState(null, "", "#lab");
  active = "lab";
  sync();
  render();
  if (previous !== "lab") window.scrollTo(0, 0);
}
function change(newSettings) {
  Object.assign(config, newSettings);
  if (live) live = { question: live.question };
  sync();
  render();
}
function showStage(i) {
  if (!row)
    return dialog(
      steps[i][1],
      `<p>运行一次本地模型后，就能在这里查看这一步的输入和输出。</p><a class="link" href="#code">查看代码导读</a>`,
    );
  dialog(steps[i][1], stage(i, data, row));
}

async function copy(text) {
  try {
    await navigator.clipboard.writeText(text);
    message("已复制");
  } catch {
    dialog("手动复制", `<textarea readonly rows="6" aria-label="待复制内容">${esc(text)}</textarea>`);
    modal.querySelector("textarea").select();
  }
}

document.addEventListener("input", (e) => {
  if (e.target.id !== "query" || !live) return;
  if (live.row || live.error || live.busy) {
    // 保留 textarea 本身，中文输入法组合输入过程中不能替换它。
    live = { question: e.target.value };
    row = null;
    tab = "result";
    const template = document.createElement("template");
    template.innerHTML = lab(data, config, row, tab, live);
    app.querySelector(".results").replaceWith(template.content.querySelector(".results"));
    app.querySelector('[data-do="ask"]').replaceWith(template.content.querySelector('[data-do="ask"]'));
  } else live.question = e.target.value;
});

document.addEventListener("click", (e) => {
  if (active === "multi" && multi?.handleClick(e)) return;
  const el = e.target.closest("button");
  if (!el || el.disabled) return;
  const x = el.dataset;
  if (x.do === "copy") return copy(el.closest(".block").querySelector("code").textContent);
  if (x.do === "share") {
    sync();
    return copy(location.href);
  }
  if (x.do === "close") return modal.close();
  if (active === "multi" || !data) return;
  if (x.tab) {
    tab = x.tab;
    render();
    return;
  }
  if (x.plan) {
    filter = x.plan;
    render();
    return;
  }
  if (x.k) return change({ k: Number(x.k) });
  if (x.question) {
    modal.close();
    return change({ n: Number(x.question) });
  }
  if (x.step) return showStage(Number(x.step));
  if (x.doc) return dialog("知识片段 · " + x.doc, docView(x.doc, data, row, config));
  if (x.arm) return openExample(Number(x.n) || config.n, Number(x.count) || config.k, x.arm);
  if (x.control) {
    const checks = data.controls.filter((c) => c.test === x.control);
    return dialog(
      el.querySelector("span").textContent,
      checks
        .map(
          (
            c,
          ) => `<details><summary>${pad(c.n)}　${esc(data.questions[c.n - 1][0])} · ${c.match ? "对" : "错"}</summary>
      ${block("输入", c.prompt)}${block("原始输出", c.raw)}</details>`,
        )
        .join(""),
    );
  }
  switch (x.do) {
    case "reset":
      tab = "result";
      if (live) live.question = data.questions[0][0];
      change(settings());
      return message("已重置实验参数");
    case "example":
      return openExample(Number(x.n));
    case "questions":
      return showQuestions();
    case "indexTitle":
    case "promptTitle":
      return change({ [x.do]: !config[x.do] });
    case "compare":
      return dialog("对比四种实验配置", compare(data, config));
    case "walk":
      return showStage(0);
    case "rank":
      return dialog("向量检索排名", rankings(data, row));
    case "guide":
      return guide();
    case "mode":
      return modes();
    case "replay":
      live = null;
      tab = "result";
      modal.close();
      sync();
      return render();
    case "local":
      return localMode();
    case "ask":
      return ask();
  }
});

window.addEventListener("hashchange", route);
route();
