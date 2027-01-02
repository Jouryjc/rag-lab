"""实验 02 的补充对照。不改写，只把原问送给模型的条款数放宽到 4 条或 9 条。"""
import argparse
import json
from pathlib import Path

from multi_query import respond
from rag import Ollama, read_data


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--ollama-url", default="http://127.0.0.1:11434")
    parser.add_argument("--output", type=Path, required=True, help="写入新文件，拒绝覆盖")
    args = parser.parse_args()
    if args.output.exists():
        parser.error("输出已存在")
    llm = Ollama(args.ollama_url)
    if not llm.ready():
        parser.error("请检查本地 Ollama 和 qwen2.5:3b")
    data = read_data("multi.json")
    cases = [c for c in data["cases"] if len(c["gold"]) == 2]
    records = {i: (d["plan"], d["text"]) for i, d in data["docs"].items()}
    results = {}
    for k in (4, 9):
        rows = []
        for case in cases:
            ids = [d["id"] for d in case["rankings"][0][:k]]
            result = respond(llm, records, ids, case["question"], case["gold"], case["expected"].split("、"))
            rows.append({"n": case["n"], **result})
        results[k] = rows
        retained = sum(set(c["gold"]) <= set(r["top"]) for c, r in zip(cases, rows))
        print(k, "入模齐", retained, "严格答对", sum(r["ok"] for r in rows), flush=True)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    with args.output.open("x", encoding="utf8") as f:
        json.dump(results, f, ensure_ascii=False, indent=2)
        f.write("\n")


if __name__ == "__main__":
    main()
