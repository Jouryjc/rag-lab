"""在本机同时提供 web/ 静态文件与真实模型 API。"""
import argparse
import json
import threading
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

from rag import MODEL, ROOT, Index, ModelError, Ollama, add_options

WEB = ROOT / "web"


def validate(data):
    if type(data) is not dict or set(data) != {"question", "k", "index_title", "prompt_title"}:
        raise ValueError("请提供问题、k、索引版本名和提示词版本名开关。")
    question = data["question"]
    if not isinstance(question, str) or not 1 <= len(question.strip()) <= 240:
        raise ValueError("请输入 1 至 240 个字符的问题。")
    if type(data["k"]) is not int or data["k"] not in (1, 3):
        raise ValueError("k 仅支持 1 或 3。")
    if any(type(data[key]) is not bool for key in ("index_title", "prompt_title")):
        raise ValueError("版本名开关应为布尔值。")
    return {**data, "question": question.strip()}


class Handler(SimpleHTTPRequestHandler):
    timeout = 10
    extensions_map = {**SimpleHTTPRequestHandler.extensions_map, ".jsonl": "application/x-ndjson"}

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(WEB), **kwargs)

    def respond(self, status, data):
        payload = json.dumps(data).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(payload)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(payload)

    def local(self):
        hosts = {f"{host}:{self.server.server_port}" for host in ("127.0.0.1", "localhost")}
        host = self.headers.get("Host")
        origin = self.headers.get("Origin")
        if (host not in hosts or (origin and origin != f"http://{host}")
                or self.headers.get("Sec-Fetch-Site") in ("same-site", "cross-site")):
            self.respond(403, {"error": "请从本机同源页面请求。"})
            return False
        return True

    def send_head(self):
        path = Path(self.translate_path(self.path))
        if path.is_dir():
            path = path / "index.html"
        if not path.resolve().is_relative_to(WEB) or not path.is_file():
            self.send_error(404)
            return None
        return super().send_head()

    def do_GET(self):
        if not self.local():
            return
        path = urlsplit(self.path).path
        if path == "/api/status":
            self.respond(200, {"live": self.server.llm.ready(), "model": MODEL})
        elif path.startswith("/api/"):
            self.respond(404, {"error": "未找到该接口。"})
        else:
            super().do_GET()

    def do_POST(self):
        if not self.local():
            return
        if self.path != "/api/ask":
            return self.respond(404, {"error": "未找到该接口。"})
        if self.headers.get_content_type() != "application/json":
            return self.respond(415, {"error": "请发送 application/json。"})
        length = self.headers.get("Content-Length", "")
        if (not length.isdecimal() or len(length) > 4 or int(length) > 4096
                or "Transfer-Encoding" in self.headers):
            return self.respond(413, {"error": "请发送不超过 4096 字节的 JSON。"})
        try:
            data = validate(json.loads(self.rfile.read(int(length))))
        except (ValueError, RecursionError):
            return self.respond(400, {"error": "请检查问题长度（1 至 240 字）、k 和版本名开关。"})

        # 并发只允许一条推理，避免反复点击把本机模型队列塞满。
        if not self.server.available.acquire(blocking=False):
            return self.respond(429, {"error": "本机正在推理，请稍后重试。"})
        try:
            retrieved = self.server.index.retrieve(**data)
            reply = self.server.llm.generate(retrieved["prompt"])
            status, result = 200, {**retrieved, **reply}
        except ValueError:
            status, result = 400, {"error": "无法编码这条问题，请缩短文字后重试。"}
        except ModelError as exc:
            status, result = 502, {"error": str(exc)}
        finally:
            self.server.available.release()
        # 推理已结束，先释放名额再写响应，客户端收到结果后可以立即重试。
        self.respond(status, result)


def make_server(port, index, llm):
    server = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    server.index = index
    server.llm = llm
    server.available = threading.Lock()
    return server


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    add_options(parser)
    parser.add_argument("--port", type=int, default=18764)
    args = parser.parse_args()
    with make_server(args.port, Index(args.model_dir), Ollama(args.ollama_url)) as app:
        print(f"http://127.0.0.1:{app.server_port}/", flush=True)
        try:
            app.serve_forever()
        except KeyboardInterrupt:
            pass
