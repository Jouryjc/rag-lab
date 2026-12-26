import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { aggregate, arm, assemble, experiment, parseData, score, settings } from "../web/experiment.mjs";

const read = (name) => readFileSync(new URL("../web/data/" + name, import.meta.url), "utf8");
const rows = (name) =>
  read(name)
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
const corpus = JSON.parse(read("corpus.json"));
const questions = JSON.parse(read("questions.json"));
const traces = rows("traces.jsonl");
const data = parseData(corpus, questions, traces, rows("controls.jsonl"), JSON.parse(read("vectors.json")));

test("四个实验组分别控制索引和提示词，默认第一题 B 组取三段", () => {
  assert.deepEqual(settings(), { n: 1, k: 3, indexTitle: true, promptTitle: false });
  for (const [group, indexTitle, promptTitle] of [
    ["A", false, false],
    ["B", true, false],
    ["C", false, true],
    ["D", true, true],
  ]) {
    assert.equal(arm(indexTitle, promptTitle), group);
    assert.deepEqual(settings(18, 1, group), { n: 18, k: 1, indexTitle, promptTitle });
  }
});

test("资料顺序以检索结果为准，提示词不泄露题库答案或隐藏版本", () => {
  const hits = [{ id: "C11" }, { id: "C01" }, { id: "C06" }];
  const q = questions[0][0];
  const prompt = assemble(data.docs, hits, q, false);
  assert.equal(
    prompt,
    [
      "资料",
      "[C11] 文件被删除后，会在回收站保留7天，逾期无法恢复。",
      "[C01] 文件被删除后，会在回收站保留30天，逾期无法恢复。",
      "[C06] 文件被删除后，会在回收站保留90天，逾期无法恢复。",
      "问题",
      q,
    ].join("\n"),
  );
  const plain = experiment(data, settings());
  const titled = experiment(data, settings(1, 3, "D"));
  assert.deepEqual(plain.hits, titled.hits);
  assert.equal(plain.prompt, prompt);
  assert.match(titled.prompt, /【个人版】.*7天.*\n.*【团队版】.*30天.*\n.*【企业版】.*90天/);
  assert.deepEqual([plain.answer, plain.source, score(plain)], ["30天", "C01", "wrong"]);
  assert.deepEqual([titled.answer, titled.source, score(titled)], ["7天", "C11", "correct"]);
});

test("全部 144 种配置逐题重建提示词，并与原始回答、引用、题库核对", () => {
  const seen = new Set();
  for (const trace of traces) {
    const { n, k, arm: group } = trace;
    const result = experiment(data, settings(n, k, group));
    const raw = JSON.parse(trace.raw);
    assert.equal(result.prompt, trace.prompt);
    assert.deepEqual(
      result.hits.map((h) => h.id),
      trace.top,
    );
    assert.deepEqual([result.question, result.gold], questions[n - 1]);
    assert.equal(result.expected, result.gold ? data.docs[result.gold].value : "资料不足");
    assert.equal(result.answer, String(raw.answer).replaceAll(" ", ""));
    assert.equal(result.source, raw.source);
    seen.add([n, k, group].join("/"));
  }
  assert.equal(seen.size, 144);
});

test("分清首条命中、前 K 命中和答案加引用双对，通用与缺资料题分开统计", () => {
  for (const [group, first, one, three] of [
    ["A", 4, 4, 6],
    ["B", 12, 11, 3],
    ["C", 4, 4, 12],
    ["D", 12, 12, 12],
  ]) {
    assert.deepEqual(aggregate(traces, group, 1), { total: 12, first, found: first, correct: one });
    assert.deepEqual(aggregate(traces, group, 3), { total: 12, first, found: 12, correct: three });
  }
  assert.deepEqual(aggregate(traces, "B", 3, "common"), { total: 3, first: 3, found: 3, correct: 2 });
  assert.deepEqual(aggregate(traces, "D", 3, "missing"), { total: 3, first: 0, found: 0, correct: 0 });
});

test("漏单位、错单位、错引用、协议不完整和无依据作答各有区别", () => {
  const units = traces.filter((r) => score(r) === "unit").map((r) => [r.arm, r.k, r.n]);
  assert.deepEqual(units, [
    ["B", 1, 2],
    ["B", 3, 14],
  ]);
  const exact = experiment(data, settings(1, 3, "D"));
  assert.equal(score({ ...exact, answer: "7GB" }), "wrong");
  assert.equal(score({ ...exact, source: "C01" }), "wrong");
  const missing = traces.filter((r) => r.group === "missing").map(score);
  assert.equal(missing.filter((s) => s === "unsupported").length, 6);
  assert.equal(missing.filter((s) => s === "incomplete").length, 18);
  assert.equal(score({ gold: null, answer: "资料不足", source: "无" }), "refused");
  assert.equal(score({ gold: null, answer: "资料不足", source: "C01" }), "incomplete");
  assert.equal(score(experiment(data, settings(16, 3, "D"))), "unsupported");
});

test("没有回放、题目或资料被改动、候选顺序和分值不符时拒绝复用回答", () => {
  assert.throws(() => experiment(data, settings(1, 2, "B")));
  const titleChanged = { ...data.docs, C11: { ...data.docs.C11, plan: "教育版" } };
  assert.throws(() => experiment({ ...data, docs: titleChanged }, settings(1, 3, "D")));
  const base = traces.find((r) => r.n === 1 && r.k === 3 && r.arm === "B");
  for (const patch of [
    { prompt: base.prompt + " " },
    { gold: "C01" },
    { top: [...base.top].reverse() },
    { scores: [0, 0, 0] },
    { top: [...base.top, "C04"] },
    { scores: [] },
    { scores: [NaN, ...base.scores.slice(1)] },
    { answer: "7天" },
    { source: "C11" },
    { raw: "invalid" },
  ]) {
    const modified = { ...data, traces: [{ ...base, ...patch }] };
    assert.throws(() => experiment(modified, settings()), JSON.stringify(patch));
  }
});
