import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { cosine, retrieve } from "../web/retrieve.mjs";

const data = (name) => readFileSync(new URL("../web/data/" + name, import.meta.url), "utf8");
const vectors = JSON.parse(data("vectors.json"));
const corpus = JSON.parse(data("corpus.json"));
const questions = JSON.parse(data("questions.json"));

test("每道题、每条资料的两个版本都有 512 维单位向量", () => {
  assert.equal(vectors.questions.length, questions.length);
  assert.deepEqual(
    Object.keys(vectors.documents),
    corpus.map(([id]) => id),
  );
  const docs = Object.values(vectors.documents).flatMap((doc) => [doc.plain, doc.titled]);
  for (const v of [...vectors.questions, ...docs]) {
    assert.equal(v.length, 512);
    assert.ok(Math.abs(Math.hypot(...v) - 1) < 1e-6);
  }
});

test("更换向量会改变排名，同分保持原始顺序", () => {
  const bank = {
    questions: [[1, 0]],
    documents: {
      A: { plain: [-2, 0], titled: [1, 0] },
      B: { plain: [0, 2], titled: [2, 0] },
      C: { plain: [5, 0], titled: [0, 1] },
    },
  };
  assert.deepEqual(retrieve(bank, 1, false, 3), [
    { id: "C", score: 1 },
    { id: "B", score: 0 },
    { id: "A", score: -1 },
  ]);
  assert.deepEqual(retrieve(bank, 1, true, 2), [
    { id: "A", score: 1 },
    { id: "B", score: 1 },
  ]);
});

test("全量打分再截断，每个 K 都是完整排名的前 K 个结果", () => {
  for (let n = 1; n <= questions.length; n++) {
    for (const flag of [true, false]) {
      const all = retrieve(vectors, n, flag, corpus.length);
      assert.equal(new Set(all.map((r) => r.id)).size, corpus.length);
      for (let k = 1; k <= all.length; k++) {
        assert.deepEqual(retrieve(vectors, n, flag, k), all.slice(0, k));
      }
    }
  }
});

test("对照所有主实验，文档编号顺序一致，余弦分差低于 0.000005", (t) => {
  const rows = data("traces.jsonl")
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  assert.equal(rows.length, 144);
  let maxError = 0;
  for (const row of rows) {
    const hits = retrieve(vectors, row.n, row.index_title, row.k);
    assert.deepEqual(
      hits.map((hit) => hit.id),
      row.top,
    );
    hits.forEach((hit, i) => {
      const error = Math.abs(hit.score - row.scores[i]);
      assert.ok(error < 5e-6, JSON.stringify({ n: row.n, arm: row.arm, hit, error }));
      maxError = Math.max(maxError, error);
    });
  }
  t.diagnostic("最大绝对分差 " + maxError);
});

test("拒绝不存在的题号、越界的 K、非法向量和字符串形式的开关", () => {
  for (const k of [-1, 0, 1.2, 16]) assert.throws(() => retrieve(vectors, 1, false, k), RangeError);
  for (const n of [0, 19]) assert.throws(() => retrieve(vectors, n, true, 1), RangeError);
  assert.throws(() => retrieve(vectors, 1, "false", 1), TypeError);
  assert.throws(() => cosine([], []), RangeError);
  assert.throws(() => cosine([2], [2, 3]), RangeError);
  assert.throws(() => cosine([0, 0], [1, 0]), RangeError);
});
