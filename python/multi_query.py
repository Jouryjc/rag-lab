"""实验 02：三种问法、同一向量库。原问与多查询都只给模型 3 条资料。"""
import argparse
import json
from collections import Counter
from pathlib import Path

from rag import Index, MODEL, Ollama, OPTIONS, add_options, read_data, render

MODES = ("single", "concat", "round", "rrf")
REWRITE = (
    "你是网盘产品手册的检索员。根据用户原问，另外写两条简短、独立的中文检索式。"
    "如果问到两件事，每条只查其中一件，按原问顺序分别覆盖。只问一件事时，用不同的产品术语改写同一件事。"
    "每条都要保留用户给的套餐版本和相关限制，不要补充数值或猜测答案。"
)
EXAMPLES = (
    '\n例如原问“标准版能加几个协作者，记录可以查多久？”'
    '请输出 {"q1":"标准版 协作者 人数上限","q2":"标准版 记录 可查询时长"}。'
    '\n例如原问“标准版的桌面客户端支持哪种系统？”'
    '请输出 {"q1":"标准版 桌面端 兼容操作系统","q2":"标准版 PC 客户端 运行环境"}。'
    '\n以上例子仅展示格式。每条检索式只围绕一个事项。'
)
ANSWER = (
    "只根据下面的虚构网盘条款回答用户原问。核对套餐和事项，逐项返回。"
    "每项 value 只填原文的数字和单位，不要解释；source 填对应编号（如 C03）。"
    "缺少某项依据时，该项 value 填资料不足、source 填无。按原问顺序输出 items。"
)
TEXT = {"type": "string"}
REWRITES = {"type": "object", "required": ["q1", "q2"], "properties": {"q1": TEXT, "q2": TEXT}}
ANSWERS = {
    "type": "object", "required": ["items"],
    "properties": {"items": {"type": "array", "minItems": 1, "maxItems": 2, "items": {
        "type": "object", "required": ["value", "source"],
        "properties": {"value": TEXT, "source": TEXT}
    }}}
}


def unique(ids):
    """按首次出现顺序保留同一条款的第一份副本。"""
    return list(dict.fromkeys(ids))


def merge(rankings, mode, limit=3):
    """输入依次是原问前 9 名、两条改写的前 3 名。多查询只消费原问前 3 名。"""
    if mode not in MODES:
        raise ValueError(mode)
    if mode == "single":
        return [r["id"] for r in rankings[0]][:limit]
    lanes = [[r["id"] for r in rows[:3]] for rows in rankings]
    ordered = unique(doc for lane in lanes for doc in lane)
    if mode == "round":
        # 第 1 轮各取第一名，第 2 轮各取第二名，依次类推。
        ordered = unique(doc for depth in zip(*lanes) for doc in depth)
    if mode == "rrf":
        scores = Counter()
        for lane in lanes:
            for rank, doc in enumerate(lane, 1):
                scores[doc] += 1 / (60 + rank)
        ordered.sort(key=lambda doc: -scores[doc])  # 稳定排序，同分保留首次出现顺序
    return ordered[:limit]


def chat(llm, system, message, schema):
    res = llm.call("/api/chat", {
        "model": MODEL, "stream": False, "format": schema,
        "options": {**OPTIONS, "num_predict": 200},
        "messages": [{"role": "system", "content": system}, {"role": "user", "content": message}]
    })
    raw = res["message"]["content"]
    return json.loads(raw), {
        "raw": raw, "inputTokens": res.get("prompt_eval_count"), "outputTokens": res.get("eval_count"),
        "timeMs": round(res["total_duration"] / 1e6)
    }


def test_cases():
    dual = json.loads((Path(__file__).parent / "fixtures/multi_questions.json").read_text(encoding="utf8"))
    # 沿用第一篇全部 12 道有版本约束的单项题。
    return dual + [[q, [g]] for q, g in read_data("questions.json")[:12]]


def respond(llm, records, ids, question, gold, expected):
    context = "\n".join(f"[{i}] {render(records[i], True)}" for i in ids)
    # 原问是生成任务。改写只参与检索，参考答案仅在下面的评分处使用。
    reply, trace = chat(llm, ANSWER, f"资料\n{context}\n问题\n{question}", ANSWERS)
    items = reply["items"]
    values = [str(x["value"]).replace(" ", "") for x in items]
    sources = [x["source"] for x in items]
    ok = values == expected and sources == gold
    return {"top": ids, "answer": "、".join(values), "sources": sources, "ok": ok, **trace}


def generate(idx, llm, n, question, gold, expected, examples=True):
    variants, log = chat(llm, REWRITE + (EXAMPLES if examples else ""), question, REWRITES)
    queries = [question, variants["q1"], variants["q2"]]
    rankings = []
    for query, depth in zip(queries, (9, 3, 3)):
        found = idx.retrieve(query, depth, True, True)
        rankings.append([{"id": doc, "score": s} for doc, s in zip(found["top"], found["scores"])])
    results = {}
    for mode in MODES:
        ids = merge(rankings, mode)
        results[mode] = respond(llm, idx.records, ids, question, gold, expected)
    return {"n": n, "kind": "单条件" if len(gold)==1 else "双条件", "question": question,
            "gold": gold, "expected": "、".join(expected), "queries": queries, "rewrite": log,
            "rankings": rankings, "results": results}


def summarize(data):
    for size in [1, 2]:
        cases = [case for case in data["cases"] if len(case["gold"]) == size]
        print("所需条款数", size, "题数", len(cases))
        for mode in MODES:
            coverage = sum(set(c["gold"]).issubset(merge(c["rankings"], mode, 9)) for c in cases)
            retained = sum(set(c["gold"]).issubset(c["results"][mode]["top"]) for c in cases)
            answers = sum(c["results"][mode]["ok"] for c in cases)
            print(mode, "候选齐", coverage, "入模齐", retained, "严格答对", answers)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    add_options(parser)
    parser.add_argument("--output", type=Path, required=True, help="新文件，拒绝覆盖")
    parser.add_argument("--plain", action="store_true", help="移除提示中的两个示例和单事项提醒，复跑初版")
    args = parser.parse_args()
    llm = Ollama(args.ollama_url)
    if not llm.ready():
        parser.error("请检查本地 Ollama 和 qwen2.5:3b")
    idx = Index(args.model_dir)
    truth = {i: value for i, _, _, value in read_data("corpus.json")}
    docs = {i: {"plan": plan, "text": body} for i, (plan, body) in idx.records.items()}
    args.output.parent.mkdir(parents=True, exist_ok=True)
    data = {"defaultN": 4, "docs": docs, "cases": []}
    if args.output.exists():
        parser.error("输出已存在")
    with args.output.with_suffix(".jsonl").open("x", encoding="utf8") as log:
        for n, (question, gold) in enumerate(test_cases(), 1):
            case = generate(idx, llm, n, question, gold, [truth[i] for i in gold], examples=not args.plain)
            log.write(json.dumps(case, ensure_ascii=False)+"\n")
            log.flush()
            data["cases"].append(case)
            print(n, case["queries"][1:], {k: r["ok"] for k,r in case["results"].items()}, flush=True)
    with args.output.open("x",encoding="utf8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)
        f.write("\n")
    summarize(data)


if __name__ == "__main__":
    main()
