// 排名输入来自同一个 BGE 索引。每个元素形如 { id: "C11", score: 0.808 }。
// 排序只读名次和资料编号，不接触参考答案，也不把不同查询的余弦分数相加。
export const modes = {
  single: "原问取 9",
  concat: "顺序拼接",
  round: "轮流取",
  rrf: "RRF",
};

export function mergeRankings(rankings, mode = "round") {
  if (!Object.hasOwn(modes, mode)) throw new Error("未知合并方式");
  const lists = mode === "single" ? [rankings[0].slice(0, 9)] : rankings.map((lane) => lane.slice(0, 3));
  const seen = new Map();
  lists.forEach((lane, query) => {
    lane.forEach(({ id, score }, index) => {
      if (!seen.has(id)) seen.set(id, { id, terms: [], rrf: 0 });
      const doc = seen.get(id);
      const rank = index + 1;
      doc.terms.push({ query, rank, score });
      doc.rrf += 1 / (60 + rank);
    });
  });
  const entries = Array.from(seen.values());
  let order = Array.from(seen.keys());
  if (mode === "round") {
    // 扫完三路第一名，再看三路第二名。重复编号只保留第一次出现的位置。
    const byRank = [0, 1, 2].flatMap((index) => lists.flatMap((lane) => lane.slice(index, index + 1)));
    order = Array.from(new Set(byRank.map((hit) => hit.id)));
  }
  if (mode === "rrf") {
    // JS 稳定排序，同分时沿用先按查询、再按名次的首次出现顺序。
    order = entries.sort((a, b) => b.rrf - a.rrf).map((doc) => doc.id);
  }
  return { lists, order, top: order.slice(0, 3), scores: seen };
}

export function inspectCase(item, mode) {
  const merged = mergeRankings(item.rankings, mode);
  const result = item.results[mode];
  if (
    !Array.isArray(result?.top) ||
    merged.top.length !== result.top.length ||
    merged.top.some((id, i) => id !== result.top[i])
  ) {
    throw new Error(`第 ${item.n} 题的${modes[mode]}顺序与实验记录不符，已停止回放。`);
  }
  return {
    ...merged,
    result,
    outside: item.gold.filter((id) => !merged.scores.has(id)),
    dropped: item.gold.filter((id) => merged.scores.has(id) && !merged.top.includes(id)),
  };
}

// 汇总“全部必要资料找齐”的题数，多条件问题仅命中一条不算完整。
export function summarize(cases) {
  return Object.fromEntries(
    Object.keys(modes).map((mode) => {
      const counts = { total: cases.length, candidate: 0, delivered: 0, correct: 0 };
      for (const q of cases) {
        const { result, outside, dropped } = inspectCase(q, mode);
        if (!outside.length) counts.candidate++;
        if (!outside.length && !dropped.length) counts.delivered++;
        if (result.ok) counts.correct++;
      }
      return [mode, counts];
    }),
  );
}

function isRanking(lane, size, docs) {
  return (
    Array.isArray(lane) &&
    lane.length === size &&
    new Set(lane.map((r) => r.id)).size === size &&
    lane.every(
      (r, i) =>
        Object.hasOwn(docs, r.id) && Number.isFinite(r.score) && (i === 0 || r.score <= lane[i - 1].score),
    )
  );
}

export function audit(data) {
  const { docs, cases } = data;
  if (!cases?.length || new Set(cases.map((q) => q.n)).size !== cases.length)
    throw new Error("题目编号异常");
  for (const q of cases) {
    if (
      !Number.isInteger(q.n) ||
      q.n < 1 ||
      !q.gold.length ||
      !q.gold.every((id) => Object.hasOwn(docs, id)) ||
      q.queries?.length !== 3 ||
      q.queries[0] !== q.question ||
      q.rankings?.length !== 3 ||
      !q.rankings.every((lane, i) => isRanking(lane, i ? 3 : 9, docs)) ||
      Object.keys(modes).some((mode) => {
        const r = q.results[mode];
        return typeof r?.ok !== "boolean" || typeof r.answer !== "string" || !Array.isArray(r.sources);
      })
    )
      throw new Error(`第 ${q.n} 题的查询或排名数据不完整。`);
  }
  return summarize(cases);
}
