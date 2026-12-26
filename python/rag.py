"""单轮检索的最小实现。知识库不加载金标，只有评测脚本需要答案。"""
import json
import re
from pathlib import Path
from urllib import request

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "web" / "data"
MODEL = "qwen2.5:3b"
PREFIX = "为这个句子生成表示以用于检索相关文章："
SYSTEM = (
    "你是网盘客服。只用给出的资料答复，不要猜。先核对版本和问题所问的事项。"
    "缺少依据时答“资料不足”。只返回JSON对象，answer填数字和单位（如5天）或资料不足，"
    "source填唯一支持答案的资料编号（如C03）或无。"
)
OPTIONS = {"temperature": 0, "seed": 42, "num_ctx": 2048, "num_predict": 80}


def read_data(name):
    return json.loads((DATA / name).read_text(encoding="utf-8"))


def render(record, title):
    """同一个开关分别传入建库和拼接阶段。"""
    plan, body = record
    return (f"【{plan}】" if title else "") + body


class Index:
    """15 条规则可以精确比对全部向量，教学时不用额外搭向量库。"""

    def __init__(self, model_dir):
        # 让只核对归档的同学不用安装推理依赖。
        import numpy as np
        import onnxruntime as ort
        from tokenizers import Tokenizer

        self.np = np
        self.tokenizer = Tokenizer.from_file(str(model_dir / "tokenizer.json"))
        options = ort.SessionOptions()
        options.intra_op_num_threads = 2
        self.session = ort.InferenceSession(
            str(model_dir / "model_optimized.onnx"), sess_options=options,
            providers=["CPUExecutionProvider"],
        )
        self.records = {i: (plan, body) for i, plan, body, _ in read_data("corpus.json")}
        self.ids = list(self.records)
        # 两套矩阵分别存正文、版本名加正文，行顺序始终对应 self.ids。
        self.matrices = {
            title: np.stack([self.embed(render(row, title)) for row in self.records.values()])
            for title in (False, True)
        }

    def embed(self, text):
        np = self.np
        tokens = self.tokenizer.encode(text)
        if len(tokens.ids) > 512:
            raise ValueError("文本超过 BGE 的 512 token 限制。")
        inputs = {
            "input_ids": np.array([tokens.ids], dtype=np.int64),
            "attention_mask": np.array([tokens.attention_mask], dtype=np.int64),
            "token_type_ids": np.array([tokens.type_ids], dtype=np.int64),
        }
        # 取 [CLS] 的最后一层表示。单位向量的点积等于余弦相似度。
        vector = self.session.run(None, inputs)[0][0, 0, :]
        return vector / np.linalg.norm(vector)

    def retrieve(self, question, k, index_title, prompt_title):
        query = self.embed(PREFIX + question)
        scores = self.matrices[index_title] @ query
        top = self.np.argsort(-scores, kind="stable")[:k]
        ids = [self.ids[j] for j in top]

        # 实验的关键在这里。搜索时编码过的版本名，需要单独决定是否交给模型。
        context = "\n".join(
            f"[{i}] {render(self.records[i], prompt_title)}" for i in ids
        )
        return {
            "question": question, "k": k,
            "index_title": index_title, "prompt_title": prompt_title,
            "top": ids, "scores": [round(float(scores[j]), 6) for j in top],
            "prompt": f"资料\n{context}\n问题\n{question}",
        }


class ModelError(Exception):
    """连接失败或模型未按约定返回。"""


class NoRedirect(request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


class Ollama:
    def __init__(self, url):
        url = url.rstrip("/")
        host = re.fullmatch(r"http://(127\.0\.0\.1|localhost)(?::(\d{1,5}))?", url)
        if not host or not 1 <= int(host[2] or 80) <= 65535:
            raise ValueError("请提供本机 Ollama 地址，例如 http://127.0.0.1:11434")
        self.url = url.replace("localhost", "127.0.0.1")
        self.http = request.build_opener(request.ProxyHandler({}), NoRedirect())

    def call(self, path, data=None, timeout=120):
        payload = None if data is None else json.dumps(data).encode()
        req = request.Request(self.url + path, data=payload, headers={"Content-Type": "application/json"})
        try:
            with self.http.open(req, timeout=timeout) as response:
                return json.load(response)
        except (OSError, ValueError) as exc:
            raise ModelError(f"本地 Ollama 不可用，请确认服务已启动并已有 {MODEL}。") from exc

    def ready(self):
        try:
            return any(item["name"] == MODEL for item in self.call("/api/tags", timeout=3)["models"])
        except (ModelError, KeyError, TypeError):
            return False

    def generate(self, prompt):
        result = self.call("/api/chat", {
            "model": MODEL, "stream": False, "format": "json", "options": OPTIONS,
            "messages": [
                {"role": "system", "content": SYSTEM},
                {"role": "user", "content": prompt},
            ],
        })
        try:
            raw = result["message"]["content"]
            value = json.loads(raw)
            if type(value["answer"]) not in (str, int, float) or not isinstance(value["source"], str):
                raise ValueError
        except (KeyError, TypeError, ValueError) as exc:
            raise ModelError("本地模型未返回有效的答案与引用，请换一种问法。") from exc
        return {
            "raw": raw, "answer": str(value["answer"]).replace(" ", ""), "source": value["source"],
            "input_tokens": result.get("prompt_eval_count"), "output_tokens": result.get("eval_count"),
        }


def add_options(parser):
    parser.add_argument("--model-dir", type=Path, required=True, help="BGE ONNX 文件目录")
    parser.add_argument("--ollama-url", default="http://127.0.0.1:11434")
