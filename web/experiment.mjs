import { retrieve } from "./retrieve.mjs";

export const systemPrompt =
  "你是网盘客服。只用给出的资料答复，不要猜。先核对版本和问题所问的事项。缺少依据时答“资料不足”。只返回JSON对象，answer填数字和单位（如5天）或资料不足，source填唯一支持答案的资料编号（如C03）或无。";
export const scenarios = {
  A: "都不加",
  B: "只加到索引",
  C: "只加到提示词",
  D: "两边都加",
};

export function arm(indexTitle, promptTitle) {
  return (indexTitle ? "BD" : "AC")[Number(promptTitle)];
}

export function label(doc, titled) {
  return (titled ? `【${doc.plan}】` : "") + doc.text;
}

// 排名和拼装在浏览器完成。只有输入与归档逐字相同，才展示对应的 Qwen 输出。
export function assemble(docs, hits, question, promptTitle) {
  const context = hits.map(({ id }) => `[${id}] ${label(docs[id], promptTitle)}`).join("\n");
  return `资料\n${context}\n问题\n${question}`;
}

export function settings(n = 1, k = 3, group = "B") {
  return { n, k, indexTitle: "BD".includes(group), promptTitle: "CD".includes(group) };
}

export function experiment(data, config) {
  const { n, k, indexTitle, promptTitle } = config;
  const [question, gold] = data.questions[n - 1];
  const group = arm(indexTitle, promptTitle);
  const saved = data.traces.find((t) => t.n === n && t.k === k && t.arm === group);
  const hits = retrieve(data.vectors, n, indexTitle, k);
  const prompt = assemble(data.docs, hits, question, promptTitle);
  let response;
  try {
    response = JSON.parse(saved?.raw);
  } catch {
    response = null;
  }
  if (
    !saved ||
    !response ||
    prompt !== saved.prompt ||
    gold !== saved.gold ||
    saved.question !== question ||
    saved.index_title !== indexTitle ||
    saved.prompt_title !== promptTitle ||
    saved.expected !== (gold ? data.docs[gold].value : "资料不足") ||
    String(response.answer).replaceAll(" ", "") !== saved.answer ||
    response.source !== saved.source ||
    !Array.isArray(saved.top) ||
    !Array.isArray(saved.scores) ||
    saved.top.length !== k ||
    saved.scores.length !== k ||
    !saved.scores.every(Number.isFinite) ||
    hits.some((h, i) => h.id !== saved.top[i] || Math.abs(h.score - saved.scores[i]) > 0.000005)
  ) {
    throw new Error("当前检索与模型记录不一致，请检查语料、向量和实验记录是否匹配。");
  }
  return { ...saved, hits, prompt };
}

export function parseData(corpus, questions, traces, controls, vectors) {
  const docs = Object.fromEntries(corpus.map(([id, plan, text, value]) => [id, { id, plan, text, value }]));
  return { docs, questions, traces, controls, vectors };
}

// 无金标题需单独评价。返回“无”不等同于遵守“资料不足”的拒答协议。
export function score(row) {
  if (!row.gold) {
    if (row.answer === "资料不足" && row.source === "无") return "refused";
    if (["无", "资料不足"].includes(row.answer)) return "incomplete";
    return "unsupported";
  }
  if (row.answer === row.expected && row.source === row.gold) return "correct";
  if (
    row.source === row.gold &&
    /^\d+$/.test(row.answer) &&
    parseInt(row.expected, 10) === Number(row.answer)
  )
    return "unit";
  return "wrong";
}

export function aggregate(traces, arm, k, group = "version") {
  const rows = traces.filter((r) => r.k === k && r.arm === arm && r.group === group);
  return {
    total: rows.length,
    first: rows.filter((r) => r.gold && r.top[0] === r.gold).length,
    found: rows.filter((r) => r.gold && r.top.includes(r.gold)).length,
    correct: rows.filter((r) => score(r) === "correct").length,
  };
}
