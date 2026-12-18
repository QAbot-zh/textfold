"""The usage log: every real model request writes one line (task, paper, model, status, tokens), a cached reply
writes none, a failed request says so, and summary() adds them up by task and by paper.

A local server stands in for an OpenAI-compatible provider; no network.

Run from the repo root:
    python3 -m unittest discover tests
"""
import json
import os
import tempfile
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from unittest import mock

from textfold import llm, llm_openai, usage

REPLY = {"takeaway": "用量记录", "topic": "统计"}
SCHEMA = {"type": "object"}


def completion(usage_obj=None, code=200):
    body = {"choices": [{"message": {"content": json.dumps(REPLY, ensure_ascii=False)}}]}
    if usage_obj is not None:
        body["usage"] = usage_obj
    return code, json.dumps(body, ensure_ascii=False)


class Service(BaseHTTPRequestHandler):
    """/ok answers with usage; /nousage answers without; /bad refuses the key."""

    def log_message(self, *a):
        pass

    def do_POST(self):
        self.rfile.read(int(self.headers.get("Content-Length") or 0))
        if self.path.startswith("/bad"):
            code, body = 401, json.dumps({"error": {"message": "bad key"}})
        elif self.path.startswith("/nousage"):
            code, body = completion()
        else:
            code, body = completion({"prompt_tokens": 120, "completion_tokens": 30, "total_tokens": 150,
                                     "prompt_tokens_details": {"cached_tokens": 40},
                                     "completion_tokens_details": {"reasoning_tokens": 5}})
        data = body.encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)


class UsageLog(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = ThreadingHTTPServer(("127.0.0.1", 0), Service)
        threading.Thread(target=cls.server.serve_forever, daemon=True).start()
        cls.base = f"http://127.0.0.1:{cls.server.server_address[1]}"

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()

    def setUp(self):
        llm_openai._WORKED.clear()
        self.tmp = tempfile.TemporaryDirectory()
        self.dir = Path(self.tmp.name)
        self.log = self.dir / "usage.jsonl"
        self.env = mock.patch.dict(os.environ, {"TEXTFOLD_USAGE_LOG": str(self.log), "TEXTFOLD_NO_MODELS": ""})
        self.env.start()
        self.cache = self.dir / "cache"
        usage._CACHE.clear()

    def tearDown(self):
        self.env.stop()
        self.tmp.cleanup()

    def spec(self, path="ok", **kw):
        return {"kind": "api", "protocol": "openai", "id": f"test/{path}/m", "model": "m", "api_key": "k",
                "provider": path, "base": f"{self.base}/{path}", **kw}

    def lines(self):
        return [json.loads(x) for x in self.log.read_text(encoding="utf-8").splitlines() if x.strip()]

    def test_a_real_call_writes_one_line_with_its_tokens_and_task(self):
        llm.call("Fold this.", SCHEMA, self.spec(), self.cache, task="ladder", paper="2512.23916", lang="zh")
        recs = self.lines()
        self.assertEqual(len(recs), 1)
        r = recs[0]
        self.assertEqual((r["task"], r["paper"], r["lang"], r["model"], r["provider"], r["ok"]),
                         ("ladder", "2512.23916", "zh", "m", "ok", True))
        self.assertEqual(r["model_id"], "test/ok/m")
        self.assertEqual((r["input"], r["output"], r["cache_read"], r["reasoning"], r["total"]),
                         (120, 30, 40, 5, 150))
        self.assertIsNone(r["error"])
        self.assertIn("seconds", r)
        self.assertTrue(r["at"].endswith("Z"))

    def test_a_cached_reply_writes_no_line(self):
        llm.call("Fold this.", SCHEMA, self.spec(), self.cache, task="ladder", paper="p1")
        rec, cached = llm.call("Fold this.", SCHEMA, self.spec(), self.cache, task="ladder", paper="p1")
        self.assertTrue(cached)
        self.assertEqual(len(self.lines()), 1)

    def test_a_failed_request_is_logged_with_its_status(self):
        with self.assertRaises(RuntimeError):
            llm.call("Fold this.", SCHEMA, self.spec("bad"), self.cache, task="links", paper="p1")
        recs = self.lines()
        self.assertEqual(len(recs), 1)
        r = recs[0]
        self.assertFalse(r["ok"])
        self.assertEqual(r["task"], "links")
        self.assertIn("401", r["error"])
        self.assertIsNone(r["input"])

    def test_a_reply_without_usage_is_logged_with_nulls(self):
        llm.call("Fold this.", SCHEMA, self.spec("nousage"), self.cache, task="translate", paper="p2", lang="ja")
        r = self.lines()[0]
        self.assertTrue(r["ok"])
        self.assertEqual((r["input"], r["output"], r["total"], r["cache_read"]), (None, None, None, None))

    def test_a_dropped_reasoning_level_logs_both_requests(self):
        spec = self.spec(effort="low")
        calls = []

        def once(prompt, schema, sp, timeout, system):
            calls.append(sp.get("effort"))
            if len(calls) == 1:
                raise RuntimeError("reasoning_effort refused")
            return {"ok": True}, None

        with mock.patch.object(llm, "_once", side_effect=once):
            rec, cached = llm.call("Fold this.", SCHEMA, spec, self.cache, task="ladder")
        self.assertFalse(cached)
        self.assertIn("reasoning level low dropped", rec["note"])
        recs = self.lines()
        self.assertEqual([(r["ok"], r["effort"]) for r in recs], [(False, "low"), (True, None)])

    def test_summary_adds_up_by_task_and_by_paper_and_skips_bad_lines(self):
        now = usage.now()
        recs = [
            {"at": now, "task": "ladder", "paper": "p1", "ok": True, "input": 100, "output": 20, "total": 120, "cost": 0.01, "seconds": 1.0},
            {"at": now, "task": "ladder", "paper": "p1", "ok": False, "input": None, "output": None, "total": None, "seconds": 0.5},
            {"at": now, "task": "translate", "paper": "p1", "ok": True, "input": 50, "output": 10, "total": 60, "seconds": 2.0},
            {"at": now, "task": "ask", "paper": "p2", "ok": True, "input": 30, "output": 5, "total": 35, "seconds": 0.2},
        ]
        self.log.write_text("\n".join(json.dumps(r) for r in recs) + "\n{not json\n", encoding="utf-8")
        s = usage.summary()
        self.assertEqual(s["totals"]["calls"], 4)
        self.assertEqual((s["totals"]["ok"], s["totals"]["failed"]), (3, 1))
        self.assertEqual((s["totals"]["input"], s["totals"]["output"], s["totals"]["total"]), (180, 35, 215))
        self.assertAlmostEqual(s["totals"]["cost"], 0.01)
        self.assertEqual(s["by_task"]["ladder"]["calls"], 2)
        self.assertEqual(s["by_task"]["ladder"]["failed"], 1)
        self.assertEqual(s["by_task"]["ladder"]["input"], 100)
        self.assertEqual(s["by_paper"]["p1"]["calls"], 3)
        self.assertEqual(s["by_paper"]["p2"]["calls"], 1)
        self.assertEqual([r["task"] for r in s["recent"]], ["ask", "translate", "ladder", "ladder"])

    def test_summary_of_no_log_is_empty(self):
        s = usage.summary()
        self.assertEqual(s["totals"]["calls"], 0)
        self.assertEqual((s["by_task"], s["by_paper"], s["recent"]), ({}, {}, []))

    def test_summary_filters_by_task_paper_and_since(self):
        recs = [
            {"at": "2026-12-17T23:59:59Z", "task": "ladder", "paper": "p1", "ok": True, "input": 10},
            {"at": "2026-12-18T01:00:00Z", "task": "ladder", "paper": "p1", "ok": True, "input": 20},
            {"at": "2026-12-18T02:00:00Z", "task": "translate", "paper": "p1", "ok": True, "input": 30},
            {"at": "2026-12-18T03:00:00Z", "task": "ladder", "paper": "p2", "ok": True, "input": 40},
        ]
        self.log.write_text("\n".join(json.dumps(r) for r in recs) + "\n", encoding="utf-8")
        self.assertEqual(usage.summary(task="ladder")["totals"]["input"], 70)
        self.assertEqual(usage.summary(paper="p1")["totals"]["input"], 60)
        one = usage.summary(task="ladder", paper="p1", since="2026-12-18")
        self.assertEqual(one["totals"]["input"], 20)
        self.assertEqual(list(one["by_task"]), ["ladder"])
        self.assertEqual(list(one["by_paper"]), ["p1"])
        self.assertEqual(usage.summary(since="2026-12-18T02:00:00Z")["totals"]["input"], 70)
        self.assertEqual(usage.summary(task="nothing")["totals"]["calls"], 0)

    def test_summary_is_cached_until_the_log_changes(self):
        def line(paper, n):
            return json.dumps({"at": "2026-12-18T01:00:00Z", "task": "ladder", "paper": paper, "ok": True, "input": n})
        self.log.write_text(line("p1", 10) + "\n", encoding="utf-8")
        with mock.patch.object(usage, "records", wraps=usage.records) as rec:
            a = usage.summary()
            b = usage.summary()
            self.assertEqual(rec.call_count, 1)
            self.assertEqual(a["totals"]["input"], 10)
            self.assertIs(a, b)
            with self.log.open("a", encoding="utf-8") as f:
                f.write(line("p1", 20) + "\n")
            self.assertEqual(usage.summary()["totals"]["input"], 30)
            self.assertEqual(rec.call_count, 2)

    def test_summary_follows_an_mtime_change_at_the_same_size(self):
        body = json.dumps({"at": "2026-12-18T01:00:00Z", "task": "ladder", "paper": "p1", "ok": True, "input": 10})
        self.log.write_text(body + "\n", encoding="utf-8")
        with mock.patch.object(usage, "records", wraps=usage.records) as rec:
            self.assertEqual(list(usage.summary()["by_paper"]), ["p1"])
            self.log.write_text(body.replace('"p1"', '"p2"') + "\n", encoding="utf-8")
            st = os.stat(self.log)
            os.utime(self.log, ns=(st.st_atime_ns, st.st_mtime_ns + 10_000_000_000))
            self.assertEqual(list(usage.summary()["by_paper"]), ["p2"])
            self.assertEqual(rec.call_count, 2)

    def test_filters_are_cached_separately(self):
        now = usage.now()
        recs = [
            {"at": now, "task": "ladder", "paper": "p1", "ok": True, "input": 10},
            {"at": now, "task": "translate", "paper": "p1", "ok": True, "input": 20},
        ]
        self.log.write_text("\n".join(json.dumps(r) for r in recs) + "\n", encoding="utf-8")
        with mock.patch.object(usage, "records", wraps=usage.records) as rec:
            self.assertEqual(usage.summary(task="ladder")["totals"]["input"], 10)
            self.assertEqual(usage.summary(task="translate")["totals"]["input"], 20)
            self.assertEqual(usage.summary(task="ladder")["totals"]["input"], 10)
            self.assertEqual(rec.call_count, 2)

    def test_openai_usage_fallbacks(self):
        u = usage.openai_usage({"usage": {"prompt_tokens": 10, "completion_tokens": 2, "prompt_cache_hit_tokens": 6}})
        self.assertEqual((u["input"], u["output"], u["cache_read"], u["total"]), (10, 2, 6, None))
        self.assertEqual(usage.openai_usage({}), {})
        self.assertEqual(usage.openai_usage({"usage": None}), {})


if __name__ == "__main__":
    unittest.main()
