"""从相同语料复跑文章四组实验，再从同一批结果派生四种生成对照。"""
import argparse
import json
import re
from collections import Counter
from pathlib import Path

from rag import Index, Ollama, add_options, read_data

# 一次检索与一次生成的两个独立开关。
ARMS = {"A": (False, False), "B": (True, False), "C": (False, True), "D": (True, True)}
TARGETS = {row[0]: (row[1], row[3]) for row in read_data("corpus.json")}
QUESTIONS = read_data("questions.json")


def evaluate(index, llm):
    for k in (1, 3):
        for arm, (index_title, prompt_title) in ARMS.items():
            for n, (question, gold) in enumerate(QUESTIONS, 1):
                data = index.retrieve(question, k, index_title, prompt_title)
                reply = llm.generate(data["prompt"])

                # 金标在生成完成后才参加评分。correct 单独衡量值和单位。
                plan, expected = TARGETS[gold] if gold else (None, "资料不足")
                group = "missing" if not gold else ("common" if plan == "通用" else "version")
                hit = gold in data["top"]
                visible = hit and (group == "common" or prompt_title)
                correct = reply["answer"] == expected
                yield {
                    **data, **reply, "n": n, "arm": arm, "group": group,
                    "gold": gold, "expected": expected, "hit": hit, "visible": visible,
                    "correct": correct, "refusal": reply["answer"] == "资料不足",
                    "supported": correct and reply["source"] == gold and visible,
                }


def controls(rows, llm):
    # 直接复用 B/D 的资料和问题，不重新检索。
    for test in ("replay_plain", "replay_title", "same_prefix", "reverse_title"):
        arm = "B" if test == "replay_plain" else "D"
        for row in rows:
            if row["k"] != 3 or row["arm"] != arm or row["group"] != "version":
                continue
            prompt = row["prompt"]
            if test == "same_prefix":
                prompt = re.sub("【(?:个人|团队|企业)版】", "【说明书】", prompt)
            elif test == "reverse_title":
                # 上下文每条占一行，单独调换三条资料的顺序。
                lines = prompt.splitlines()
                prompt = "\n".join([lines[0], *reversed(lines[1:4]), *lines[4:]])
            reply = llm.generate(prompt)
            yield {
                "test": test, "n": row["n"], "gold": row["gold"], "prompt": prompt,
                "raw": reply["raw"], "same_output": reply["raw"] == row["raw"],
                "match": reply["answer"] == row["expected"] and reply["source"] == row["gold"],
                "input_tokens": reply["input_tokens"], "output_tokens": reply["output_tokens"],
            }


def save(path, results):
    rows = []
    with path.open("x", encoding="utf-8") as out:
        for row in results:
            out.write(json.dumps(row, ensure_ascii=False) + "\n")
            out.flush()
            rows.append(row)
            if len(rows) % 12 == 0:
                print(f"{path.name} 已完成 {len(rows)} 次", flush=True)
    return rows


def summarize(rows, extra):
    print("只看有版本差异的题，答对要求数值、单位、引用编号同时正确。")
    print("组    首位命中   取一段答对   取三段答对")
    for arm in ARMS:
        subset = [r for r in rows if r["arm"] == arm and r["group"] == "version"]
        first = sum(r["top"][0] == r["gold"] for r in subset if r["k"] == 1)
        scores = [
            sum(r["correct"] and r["source"] == r["gold"] for r in subset if r["k"] == k)
            for k in (1, 3)
        ]
        print(arm, first, *scores, sep="\t")
    print("附加对照答对题数", Counter(r["test"] for r in extra if r["match"]))
    print("缺少依据时的实际回答", Counter(r["answer"] for r in rows if r["group"] == "missing"))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    add_options(parser)
    parser.add_argument("--output-dir", type=Path, required=True, help="新的空输出路径，拒绝覆盖")
    args = parser.parse_args()
    llm = Ollama(args.ollama_url)
    if not llm.ready():
        parser.error("请确认本地 Ollama 可用并已安装 qwen2.5:3b。")
    if args.output_dir.exists():
        parser.error("请指定尚不存在的输出目录，避免覆盖实验记录。")
    index = Index(args.model_dir)
    args.output_dir.mkdir(parents=True)
    rows = save(args.output_dir / "traces.jsonl", evaluate(index, llm))
    extra = save(args.output_dir / "controls.jsonl", controls(rows, llm))
    summarize(rows, extra)
