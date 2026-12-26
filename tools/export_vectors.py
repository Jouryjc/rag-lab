"""复用在线服务的编码器，将两套向量和问题向量导出给静态站。"""
import argparse
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "python"))
from rag import DATA, PREFIX, Index, read_data


def rounded(vector):
    if vector.size != 512:
        raise ValueError("请检查模型是否为 BGE-small-zh-v1.5。")
    return [round(float(x), 7) for x in vector]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--model-dir", type=Path, required=True)
    parser.add_argument("--output", type=Path, default=DATA / "vectors.json")
    args = parser.parse_args()
    index = Index(args.model_dir)
    questions = read_data("questions.json")
    vectors = {
        "model": "BAAI/bge-small-zh-v1.5",
        "dimensions": 512,
        "questions": [rounded(index.embed(PREFIX + q)) for q, _ in questions],
        "documents": {
            doc_id: {
                "plain": rounded(index.matrices[False][i]),
                "titled": rounded(index.matrices[True][i]),
            } for i, doc_id in enumerate(index.ids)
        },
    }
    args.output.write_text(
        json.dumps(vectors, separators=(",", ":"), allow_nan=False) + "\n",
        encoding="utf-8",
    )
    print(f"导出 {len(questions)} 个问题、{len(index.ids)} 条资料的两套向量到 {args.output}")


if __name__ == "__main__":
    main()
