"""离线重放两份多查询实验，验证候选合并、入模顺序和严格评分。"""
import json
import sys
import unittest
from pathlib import Path
from unittest.mock import Mock

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "python"))
import multi_query as mq


class MultiQueryTests(unittest.TestCase):
    def test_merge(self):
        lanes = [[{"id": i} for i in ids] for ids in ("ABCXYZ123", "AED", "DEB")]
        # D 在两路排第三、第一，RRF 略高于两次排第二的 E。
        for mode, order in {"single": "ABCXYZ123", "concat": "ABCED",
                            "round": "ADBEC", "rrf": "ADEBC"}.items():
            with self.subTest(mode=mode):
                self.assertEqual(mq.merge(lanes, mode, 9), list(order))
                self.assertEqual(mq.merge(lanes, mode), list(order[:3]))

    def test_replay(self):
        corpus = mq.read_data("corpus.json")
        truth = {i: v for i, _, _, v in corpus}
        questions = mq.test_cases()
        rankings = {}
        for path in ("web/data/multi.json", "docs/data/multi-plain.json"):
            data = json.loads((ROOT / path).read_text(encoding="utf-8"))
            self.assertEqual(data["docs"], {i: dict(plan=p, text=t) for i, p, t, _ in corpus})
            self.assertEqual(len(data["cases"]), len(questions))
            for n, (question, gold) in enumerate(questions, 1):
                with self.subTest(path=path, n=n):
                    case = data["cases"][n - 1]
                    for query, lane in zip(case["queries"], case["rankings"]):
                        self.assertEqual(lane, rankings.setdefault((query, len(lane)), lane))
                    idx = Mock(records={i: (p, t) for i, p, t, _ in corpus})
                    idx.retrieve.side_effect = lambda q, k, *_: {
                        "top": [r["id"] for r in rankings[q, k]],
                        "scores": [r["score"] for r in rankings[q, k]],
                    }
                    llm = Mock()
                    logs = [case["rewrite"]] + [case["results"][m] for m in mq.MODES]
                    llm.call.side_effect = [
                        dict(message={"content": r["raw"]}, prompt_eval_count=r["inputTokens"],
                             eval_count=r["outputTokens"], total_duration=r["timeMs"] * 10**6)
                        for r in logs
                    ]
                    replay = mq.generate(idx, llm, n, question, gold, [truth[i] for i in gold],
                                         examples="plain" not in path)
                    self.assertEqual(replay, case)

    def test_budget_control(self):
        cases = {c["n"]: c for c in mq.read_data("multi.json")["cases"] if len(c["gold"]) == 2}
        path = ROOT / "docs/data/context-budget.json"
        runs = json.loads(path.read_text(encoding="utf-8"))
        self.assertEqual(set(runs), {"4", "9"})
        for k, rows in runs.items():
            self.assertEqual([r["n"] for r in rows], list(cases))
            for row in rows:
                c = cases[row["n"]]
                self.assertEqual(row["top"], [x["id"] for x in c["rankings"][0][:int(k)]])
                items = json.loads(row["raw"])["items"]
                self.assertEqual(row["answer"], "、".join(i["value"].replace(" ", "") for i in items))
                self.assertEqual(row["sources"], [i["source"] for i in items])
                self.assertEqual(row["ok"], row["sources"] == c["gold"] and row["answer"] == c["expected"])
