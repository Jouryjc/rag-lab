import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { audit, inspectCase, mergeRankings, modes } from "../web/multi-query.mjs";
import { multiPage, selection } from "../web/multi.mjs";

const lane = (ids) => Array.from(ids, (id, i) => ({ id, score: 1 - i / 10 }));
const rankings = [lane("ABCDEFGHI"), lane("ADB"), lane("EDA")];

function sample() {
  const docs = Object.fromEntries(rankings[0].map(({ id }) => [id, { plan: "测试", text: id }]));
  const queries = ["原问 <test>", "查 A", "查 E"];
  const miss = { answer: "1天、资料不足", sources: ["A", "无"], ok: false };
  const question = {
    n: 4,
    kind: "双条件",
    question: queries[0],
    queries,
    rankings: structuredClone(rankings),
    expected: "1天、2天",
    gold: ["A", "E"],
    results: {
      single: { ...miss, top: ["A", "B", "C"] },
      concat: { ...miss, top: ["A", "B", "C"] },
      round: { answer: "1天、2天", sources: ["A", "E"], ok: true, top: ["A", "E", "B"] },
      rrf: { ...miss, top: ["A", "D", "B"] },
    },
  };
  return { docs, cases: [question], defaultN: question.n };
}

test("单路取 9 和三路各取 3 读取相同数量的位置，拼接却不改变原问的前 3 条", () => {
  const single = mergeRankings(rankings, "single");
  assert.deepEqual(single.order, Array.from("ABCDEFGHI"));
  for (const mode of Object.keys(modes)) {
    const merged = mergeRankings(rankings, mode);
    assert.equal(merged.lists.flat().length, 9);
    assert.equal(merged.top.length, 3);
  }
  const concat = mergeRankings(rankings, "concat");
  assert.deepEqual(concat.order, Array.from("ABCDE"));
  assert.deepEqual(concat.top, single.top);
  assert.throws(() => mergeRankings(rankings, "unknown"));
});

test("轮流取按名次交替去重，RRF 按编号累计，同分按原列表首次出现顺序", () => {
  const round = mergeRankings(rankings);
  assert.deepEqual(round.order, Array.from("AEBDC"));
  const rrf = mergeRankings(rankings, "rrf");
  assert.deepEqual(rrf.order, Array.from("ADBEC"));
  assert.equal(rrf.scores.get("A").rrf, 2 / 61 + 1 / 63);
  assert.deepEqual(
    rrf.scores.get("A").terms.map((t) => t.rank),
    [1, 1, 3],
  );
  const ties = mergeRankings([lane("IHGFEDCBA"), lane("FED"), lane("CBA")], "rrf");
  assert.deepEqual(ties.order, Array.from("IFCHEBGDA"));
});

test("找齐候选、送齐条款、严格答对独立计数，条款未检出与被截断分开", () => {
  const data = sample();
  const [q] = data.cases;
  const counts = audit(data);
  assert.deepEqual(counts.concat, { total: 1, candidate: 1, delivered: 0, correct: 0 });
  assert.deepEqual(counts.round, { total: 1, candidate: 1, delivered: 1, correct: 1 });
  assert.deepEqual(inspectCase(q, "concat").dropped, ["E"]);
  assert.deepEqual(inspectCase({ ...q, gold: ["I"] }, "concat").outside, ["I"]);
  assert.deepEqual(inspectCase({ ...q, gold: ["I"] }, "single").dropped, ["I"]);
});

test("实验记录与浏览器合并顺序不一致或候选数据损坏时，拒绝展示回放", () => {
  for (const change of [
    (q) => q.results.round.top.reverse(),
    (q) => q.rankings[0].pop(),
    (q) => (q.rankings[2][1].score = 5),
    (q) => (q.rankings[1][0].id = "X"),
    (q) => (q.rankings[2][0].id = q.rankings[2][1].id),
    (q) => (q.queries[0] = "换题"),
  ]) {
    const data = sample();
    change(data.cases[0]);
    assert.throws(() => audit(data));
  }
});

test("分享地址可以选题和切换方式，错误参数回退，页面转义模型文本", () => {
  const data = sample();
  const [q] = data.cases;
  data.cases.unshift({ ...q, n: 9 });
  assert.equal(selection(data, new URLSearchParams("q=9&mode=rrf")).q.n, 9);
  assert.deepEqual(selection(data, new URLSearchParams("q=4&mode=single")), { q, mode: "single" });
  assert.deepEqual(selection(data, new URLSearchParams("q=10&mode=constructor")), { q, mode: "round" });
  q.results.concat.answer = "<img onerror='example'>";
  const html = multiPage(data, q, "concat");
  assert.match(html, /&lt;test&gt;/);
  assert.match(html, /&lt;img onerror=/);
  assert.match(html, /合并后排第 5/);
  assert.doesNotMatch(html, /<img|<test>|<video/);
});

test("用真实记录逐题核对改写、条款、排名与生成结果，保留原始引用格式", () => {
  const read = (name) => JSON.parse(readFileSync(new URL("../web/data/" + name, import.meta.url), "utf8"));
  const data = read("multi.json");
  const corpus = read("corpus.json");
  const values = Object.fromEntries(corpus.map(([id, , , value]) => [id, value]));
  for (const [id, plan, text] of corpus) assert.deepEqual(data.docs[id], { plan, text });
  assert.ok(data.cases.some((q) => q.n === data.defaultN));
  const summary = audit(data);
  for (const q of data.cases) {
    const { q1, q2 } = JSON.parse(q.rewrite.raw);
    assert.deepEqual(q.queries, [q.question, q1, q2]);
    const expected = q.gold.map((id) => values[id]);
    assert.equal(q.expected, expected.join("、"));
    assert.deepEqual(q.results.concat.top, q.results.single.top);
    for (const mode of Object.keys(modes)) {
      const { result, top } = inspectCase(q, mode);
      const { items } = JSON.parse(result.raw);
      const sources = items.map(({ source }) => source);
      const answers = items.map(({ value }) => String(value).replaceAll(" ", ""));
      assert.deepEqual(result.sources, sources);
      assert.equal(result.answer, answers.join("、"));
      const correct =
        answers.length === expected.length &&
        expected.every((value, i) => answers[i] === value && sources[i] === q.gold[i]);
      assert.equal(result.ok, correct);
      const html = multiPage(data, q, mode);
      assert.ok(html.includes('data-mq-mode="' + mode + '" aria-pressed="true"'));
      const sent = html.match(/<div class="mq-sent">([\s\S]+?)<span>\+ 原问/)[1];
      assert.deepEqual(
        Array.from(sent.matchAll(/data-mq-doc="([^"]+)"/g), ([, id]) => id),
        top,
      );
    }
  }
  assert.equal(summary.concat.candidate, summary.round.candidate);
  assert.equal(summary.concat.candidate, summary.rrf.candidate);
  assert.equal(summary.single.delivered, summary.concat.delivered);
});
