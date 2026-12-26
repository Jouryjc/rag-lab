// 余弦相似度 = 点积 / 两个向量长度的乘积。这里再算长度，修正 JSON 舍入误差。
export function cosine(a, b) {
  if (!a.length || a.length !== b.length) throw new RangeError("向量维度必须相同且非空");
  let dot = 0,
    aa = 0,
    bb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    aa += a[i] * a[i];
    bb += b[i] * b[i];
  }
  const norm = Math.sqrt(aa * bb);
  if (!Number.isFinite(norm) || norm === 0) throw new RangeError("向量长度必须有限且大于零");
  return dot / norm;
}

// n 从 1 开始。浏览器读入预计算的向量后，每次都对整个语料库重新打分。
export function retrieve(vectors, n, indexTitle, k) {
  const docs = Object.entries(vectors.documents);
  if (!Number.isInteger(n) || n < 1 || n > vectors.questions.length) {
    throw new RangeError("题号超出范围");
  }
  if (!Number.isInteger(k) || k < 1 || k > docs.length) {
    throw new RangeError("K 应介于 1 和语料条数之间");
  }
  if (typeof indexTitle !== "boolean") throw new TypeError("索引开关必须为布尔值");

  const query = vectors.questions[n - 1];
  const field = indexTitle ? "titled" : "plain";
  return docs
    .map(([id, doc]) => ({ id, score: cosine(query, doc[field]) }))
    .sort((a, b) => b.score - a.score) // 同分保留原始文档顺序
    .slice(0, k);
}
