"""不需要下载模型。设置 BGE_MODEL_DIR 后可增加真实向量核验。"""
import json
import os
import sys
import threading
import unittest
from http.client import HTTPConnection
from pathlib import Path
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "python"))
from rag import DATA, MODEL, Index, ModelError, Ollama, render
from reproduce import controls, evaluate
from server import Handler, make_server

QUESTION = "个人版误删的文件能在回收站保留几天？"
PAYLOAD = {"question": QUESTION, "k": 3, "index_title": True, "prompt_title": False}


def archive(name):
    return [json.loads(x) for x in (DATA / name).read_text(encoding="utf-8").splitlines()]


class ExperimentTests(unittest.TestCase):
    def test_render(self):
        row = ("个人版", "7天")
        self.assertEqual(render(row, False), "7天")
        self.assertEqual(render(row, True), "【个人版】7天")

    def test_replay_scoring_and_controls(self):
        # 用存档替换两个模型，防止评分、题序、控制组构造悄悄变化。
        trace = archive("traces.jsonl")
        extra = archive("controls.jsonl")
        index, llm = Mock(), Mock()
        index.retrieve.side_effect = [
            {key: row[key] for key in ("question", "k", "index_title", "prompt_title", "top", "scores", "prompt")}
            for row in trace
        ]
        llm.generate.side_effect = [
            dict(raw=row["raw"], answer=str(json.loads(row["raw"])["answer"]).replace(" ", ""),
                 source=json.loads(row["raw"])["source"], input_tokens=row["input_tokens"],
                 output_tokens=row["output_tokens"])
            for row in trace + extra
        ]
        rows = list(evaluate(index, llm))
        self.assertEqual(rows, trace)
        self.assertEqual(list(controls(rows, llm)), extra)
        self.assertEqual(llm.generate.call_count, 192)
        self.assertEqual(index.retrieve.call_count, 144)

    def test_ollama_requires_local_service(self):
        for url in ("http://example.org", "https://127.0.0.1", "http://localhost:123/x"):
            with self.assertRaises(ValueError):
                Ollama(url)

    @unittest.skipUnless(os.getenv("BGE_MODEL_DIR"), "指定 BGE_MODEL_DIR 后核对 ONNX 实际检索结果")
    def test_real_ranking(self):
        index = Index(Path(os.environ["BGE_MODEL_DIR"]))
        for row in archive("traces.jsonl"):
            output = index.retrieve(row["question"], row["k"], row["index_title"], row["prompt_title"])
            self.assertEqual(output["top"], row["top"])
            self.assertEqual(output["prompt"], row["prompt"])
            for score, recorded in zip(output["scores"], row["scores"]):
                self.assertAlmostEqual(score, recorded, delta=0.0001)


class ServerTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.index, cls.llm = Mock(), Mock()
        cls.server = make_server(0, cls.index, cls.llm)
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.thread.join()
        cls.server.server_close()

    def setUp(self):
        self.index.reset_mock()
        self.llm.reset_mock(side_effect=True)
        self.llm.ready.return_value = True

    def call(self, path="/api/ask", data=PAYLOAD, method="POST", **headers):
        client = HTTPConnection("127.0.0.1", self.server.server_port, timeout=3)
        try:
            payload = json.dumps(data) if method == "POST" else None
            client.request(method, path, payload, {"Content-Type": "application/json", **headers})
            result = client.getresponse()
            return result.status, result.read()
        finally:
            client.close()

    def test_live_request(self):
        code, body = self.call("/api/status", method="GET")
        self.assertEqual(code, 200)
        self.assertEqual(json.loads(body), {"live": True, "model": MODEL})
        self.index.retrieve.return_value = {**PAYLOAD, "top": ["C11"], "prompt": "实际请求"}
        self.llm.generate.return_value = {"source": "C11", "answer": "7天"}
        code, body = self.call(Origin=f"http://127.0.0.1:{self.server.server_port}")
        self.assertEqual(code, 200)
        self.index.retrieve.assert_called_once_with(**PAYLOAD)
        self.llm.generate.assert_called_once_with("实际请求")
        self.assertEqual(json.loads(body)["source"], "C11")
        self.assertNotIn("gold", json.loads(body))

    def test_invalid_request(self):
        for change in ({"question": ""}, {"k": True}, {"k": 2}, {"index_title": "false"},
                       {"question": "字" * 241}, {"gold": "C11"}):
            self.assertEqual(self.call(data={**PAYLOAD, **change})[0], 400)
        self.assertEqual(self.call(**{"Content-Type": "text/plain"})[0], 415)
        self.assertEqual(self.call(data={"question": "x" * 4096})[0], 413)
        self.assertEqual(self.call(Origin="https://example.org")[0], 403)
        self.assertEqual(self.call(Host="example.org")[0], 403)
        self.llm.generate.assert_not_called()

    def test_static_files(self):
        code, body = self.call("/data/corpus.json", method="GET")
        self.assertEqual(code, 200)
        self.assertEqual(len(json.loads(body)), 15)
        for path in ("/python/rag.py", "/data/", "/docs/local-model.md"):
            self.assertEqual(self.call(path, method="GET")[0], 404)

    def test_busy_and_offline(self):
        with self.server.available:
            self.assertEqual(self.call()[0], 429)
        self.index.retrieve.return_value = {"prompt": "请求"}
        self.llm.generate.side_effect = ModelError("服务未响应")
        code, body = self.call()
        self.assertEqual(code, 502)
        self.assertEqual(json.loads(body)["error"], "服务未响应")
        self.assertFalse(self.server.available.locked())

    def test_release_before_response(self):
        # 在开始发送 HTTP 响应时检查锁，避免依赖客户端读完和服务端释放的先后顺序。
        observed = []
        respond = Handler.respond

        def record_lock(handler, status, data):
            observed.append((status, handler.server.available.locked()))
            return respond(handler, status, data)

        self.index.retrieve.return_value = {"prompt": "请求"}
        self.llm.generate.side_effect = [{"answer": "7天"}, ModelError("服务未响应")]
        with patch.object(Handler, "respond", record_lock):
            self.assertEqual(self.call()[0], 200)
            self.assertEqual(self.call()[0], 502)
            with patch.object(self.index, "retrieve", side_effect=ValueError("编码失败")):
                self.assertEqual(self.call()[0], 400)
        self.assertEqual(observed, [(200, False), (502, False), (400, False)])
