import io
import json
import sys
import tempfile
import time
import unittest
import zipfile
from contextlib import ExitStack
from pathlib import Path
from unittest.mock import patch

from fastapi import HTTPException
from fastapi.testclient import TestClient
from pypdf import PdfReader
from reportlab.pdfgen.canvas import Canvas

from server import assistant, jobs, library, projects, remote, store
from server.main import app


def sample():
    output = io.BytesIO()
    doc = Canvas(output)
    doc.setTitle("Paper test")
    doc.drawString(30, 650, "Model. AdamW optimizer and a learning rate of 0.001.")
    doc.showPage()
    doc.drawString(30, 670, "The test set has 55 examples.")
    doc.save()
    return output.getvalue()


class DeskTest(unittest.TestCase):
    def setUp(self):
        stack = ExitStack()
        self.addCleanup(stack.close)
        d = Path(stack.enter_context(tempfile.TemporaryDirectory())).resolve()
        for mod in [store, library, jobs, remote, projects, assistant]:
            for key, name in [
                ("HOME", ""),
                ("PDF", "pdf"),
                ("PROJECTS", "projects"),
                ("RUNS", "runs"),
            ]:
                if hasattr(mod, key):
                    (d / name).mkdir(exist_ok=True)
                    stack.enter_context(patch.object(mod, key, d / name))
        (d / "tmp").mkdir()
        store.init()
        self.c = TestClient(
            app, base_url="http://127.0.0.1:8726", headers={"x-researchdesk": "1"}
        )
        self.addCleanup(self.c.close)

    def test_local_only(self):
        self.assertEqual(self.c.get("/api/state").status_code, 200)
        for headers in [
            {"Host": "invalid.invalid"},
            {"Origin": "https://elsewhere.invalid"},
            {"Sec-Fetch-Site": "cross-site"},
        ]:
            self.assertEqual(self.c.get("/api/state", headers=headers).status_code, 403)
        self.assertEqual(
            self.c.put(
                "/api/state/foo", headers={"x-researchdesk": ""}, json={"value": "abc"}
            ).status_code,
            403,
        )

    def test_reimport_attached_pdf_preserves_notes(self):
        pdf = sample()
        record = library.fetch({"title": "Draft", "metadataOnly": True})
        key = record["id"]
        library.save_pdf(pdf, {}, "test", key)
        store.put("ui:note_" + key, {"type": "doc"})
        again = library.save_pdf(pdf, {}, "renamed")
        self.assertEqual(again["id"], key)
        self.assertEqual(store.get("ui:note_" + again["id"]), {"type": "doc"})
        self.assertEqual(len(list(store.PDF.glob("*.pdf"))), 1)

    def test_secondary_extractor_recovers_missing_text(self):
        from pypdf._page import PageObject

        with patch.object(PageObject, "extract_text", return_value=""):
            key = library.save_pdf(sample(), {}, "scanned")["id"]
        self.assertIn("AdamW", store.page_text(key, 1)[0]["text"])
        self.assertIn("55", store.page_text(key, 2)[0]["text"])

    def test_backup_contains_only_portable_material(self):
        import sqlite3
        from contextlib import closing

        from scripts import backup

        item = library.save_pdf(sample(), {}, "first")
        store.put("ui:note_" + item["id"], {"text": "中文记录"})
        (store.HOME / "tmp/skip.txt").write_text("tmp")
        with patch.object(backup, "HOME", store.HOME):
            with self.assertRaises(ValueError):
                backup.backup(store.HOME / "backup")
            with tempfile.TemporaryDirectory(dir=store.HOME.parent) as temp:
                dest = Path(temp)
                result = backup.backup(dest)
                with zipfile.ZipFile(result) as archive:
                    self.assertNotIn("tmp/skip.txt", archive.namelist())
                    self.assertIn("pdf/" + item["id"] + ".pdf", archive.namelist())
                    archive.extract("desk.sqlite3", dest)
                with closing(sqlite3.connect(dest / "desk.sqlite3")) as conn:
                    self.assertEqual(
                        conn.execute("pragma integrity_check").fetchone()[0], "ok"
                    )
                    note = conn.execute(
                        "select value from records where key=?",
                        ("ui:note_" + item["id"],),
                    ).fetchone()[0]
                    self.assertEqual(json.loads(note)["text"], "中文记录")

    def test_open_and_search(self):
        data = sample()

        def add():
            r = self.c.post(
                "/api/upload", files={"file": ("t.pdf", data, "application/pdf")}
            )
            self.assertEqual(r.status_code, 200, r.text)
            return r.json()

        a = add()
        self.assertEqual(a["pages"], 2)
        key = a["id"]
        self.assertEqual(key, add()["id"])
        self.assertEqual(self.c.get("/api/pdf/" + key).content, data)
        self.assertEqual(self.c.get("/api/match?q=55").json(), [{"id": key, "page": 2}])
        self.assertIn(
            "AdamW", self.c.get("/api/paper/" + key).json()["texts"][0]["text"]
        )
        self.assertEqual(
            self.c.post("/api/upload", files={"file": ("e.pdf", b"wrong")}).status_code,
            400,
        )
        self.assertEqual(
            self.c.post(
                "/api/fetch", json={"url": "https://127.0.0.1/fake"}
            ).status_code,
            400,
        )
        for name in [
            "note_" + key,
            "board_" + key,
            "marks_" + key,
            "ideas_inbox",
            "graph_inbox",
        ]:
            value = {"hi": "中文 🧪", "tags": ["paper", "2026"]}
            self.assertEqual(
                self.c.put("/api/state/" + name, json={"value": value}).status_code, 200
            )
            self.assertEqual(self.c.get("/api/state/" + name).json(), value)
        self.assertNotIn("note_" + key, self.c.get("/api/state").json()["ui"])

    def test_cross_topic_reference_uses_one_paper(self):
        store.put(
            "ui:topics", [*store.get("ui:topics"), {"id": "other", "name": "Language"}]
        )
        key = library.save_pdf(sample(), {}, "a")["id"]
        path = f"/api/paper/{key}"
        response = self.c.post(path, json={"alsoIn": ["other", "inbox", "other"]})
        self.assertEqual(response.json()["alsoIn"], ["other"])
        self.assertEqual(
            self.c.post(path, json={"project": "other"}).json()["alsoIn"], []
        )
        self.assertEqual(
            self.c.post(path, json={"alsoIn": ["missing"]}).status_code, 400
        )
        self.assertEqual(self.c.get(path).json()["project"], "other")
        self.assertEqual(len(list(store.PDF.glob("*.pdf"))), 1)

    def test_translation_and_evidence(self):
        key = library.save_pdf(sample(), {}, "a")["id"]
        q = dict(mode="translate", paper=key, page=1)
        with patch.object(assistant, "model", return_value="学习率") as m:
            self.assertEqual(self.c.post("/api/assist", json=q).status_code, 400)
            m.assert_not_called()
            q["consent"] = True
            self.assertEqual(
                self.c.post("/api/assist", json=q).json()["missing"], ["0.001"]
            )
            self.c.post(f"/api/translation/{key}/1", json={"text": "学习率为 0.001"})
            self.assertEqual(self.c.post("/api/assist", json=q).status_code, 409)
        out = PdfReader(io.BytesIO(self.c.get("/api/export/" + key).content))
        self.assertEqual(len(out.pages), 4)
        self.assertIn("学习率", out.pages[1].extract_text())
        self.assertIn("未翻译", out.pages[3].extract_text())
        results = [
            dict(field="优化器", page=1, quote="AdamW optimizer", value="AdamW"),
            dict(field="优化器", page=2, quote="AdamW optimizer", value="AdamW"),
        ]
        with patch.object(assistant, "model", return_value=json.dumps(results)):
            q["mode"] = "extract"
            self.assertEqual(
                [f["verified"] for f in self.c.post("/api/assist", json=q).json()],
                [True, False],
            )
        self.assertTrue(any(f["matches"] for f in assistant.evidence(key)))

    def test_graph_patch_limits(self):
        v = projects.snapshot({"project": "demo", "demo": True})
        key = v["id"]
        g = v["graph"]
        g["nodes"][2]["op"] = "GELU"
        proposal = projects.proposal(dict(base=key, graph=g, local=True))
        self.assertIn("GELU", proposal["diff"])
        with self.assertRaises(HTTPException):
            projects.create_version(dict(base=key, **proposal, confirmed=False))
        updated = projects.create_version(
            dict(base=key, **proposal, confirmed=True, name="B")
        )
        self.assertNotEqual(v["hash"], updated["hash"])
        self.assertIn("nn.ReLU", projects.read(key, "train.py"))
        self.assertIn("nn.GELU", projects.read(updated["id"], "train.py"))
        with self.assertRaises(HTTPException):
            projects.preview(key, {"../escape.py": "pass"})
        with self.assertRaises(HTTPException):
            projects.preview(key, {"train.py": "x = [ "})
        g["edges"].pop()
        with self.assertRaises(HTTPException):
            projects.proposal(dict(base=key, graph=g, local=True))

    def fixture(self, source):
        f = store.HOME / "origin"
        f.mkdir()
        (f / "x.py").write_text(source)
        (f / ".env").write_text("test")
        (f / "not_a_key.pem").touch()
        (f / "dataset.csv").touch()
        files = projects.inspect({"path": str(f)})
        self.assertEqual(set(files), {"x.py", "dataset.csv"})
        v = projects.snapshot(
            {
                "name": "tiny",
                "project": "demo",
                "files": ["x.py"],
                "path": str(f),
                "entry": "x.py",
            }
        )
        self.assertFalse((f / "result.txt").exists())
        return v

    def wait_run(self, id):
        for i in range(120):
            result = jobs.detail(id)
            if result["state"] not in ("queued", "running"):
                return result
            time.sleep(0.2)
        self.fail("job did not stop")

    def test_infer_pipeline(self):
        src = "class Model:\n def __init__(self):\n  self.left = Linear(3,4)\n  self.right = ReLU()\n def forward(self,x):\n  temp = self.left(x)\n  return self.right(temp)\n"
        v = self.fixture(src)
        g = v["graph"]
        self.assertEqual(len(g["edges"]), 1)
        self.assertEqual(g["edges"][0]["source"], g["nodes"][0]["id"])
        self.assertEqual(g["edges"][0]["target"], g["nodes"][1]["id"])

    def test_rejects_mutated_source_before_run_or_model(self):
        v = self.fixture("print(1)")
        root = projects.directory(v["id"])
        (root / "x.py").write_text("print(2)")
        with patch.object(jobs.subprocess, "Popen") as child:
            with self.assertRaises(HTTPException) as err:
                jobs.submit(
                    dict(version=v["id"], python=sys.executable, confirmed=True)
                )
            self.assertEqual(err.exception.status_code, 409)
            child.assert_not_called()
        with patch.object(projects, "model") as model:
            with self.assertRaises(HTTPException):
                projects.questions(
                    dict(base=v["id"], files=["x.py"], consent=True, graph=v["graph"])
                )
            model.assert_not_called()

    def test_snapshot_never_includes_unreviewed_additions(self):
        v = self.fixture("print(1)")
        (projects.directory(v["id"]) / "another.py").write_text("pass")
        edited = {"x.py": "print(3)"}
        saved = projects.create_version(
            dict(
                base=v["id"],
                files=edited,
                graph=v["graph"],
                name="v2",
                diff=projects.preview(v["id"], edited),
                confirmed=True,
            )
        )
        self.assertEqual(set(saved["files"]), {"x.py"})
        self.assertFalse((projects.directory(saved["id"]) / "another.py").exists())

    def test_runtime(self):
        v = self.fixture(
            'from pathlib import Path\nPath("result.txt").write_text("ok")\nprint("epoch=1 loss=0.14 f1=0.3")\n'
        )
        q = dict(version=v["id"], python=sys.executable, seconds=15)
        with self.assertRaises(HTTPException):
            jobs.submit(q)
        j = jobs.submit({**q, "confirmed": True})
        data = self.wait_run(j["id"])
        self.assertEqual(data["state"], "success", data.get("log"))
        self.assertEqual(data["metrics"][0]["loss"], 0.14)
        self.assertFalse((store.HOME / "origin/result.txt").exists())
        self.assertIn("result.txt", jobs.list_artifacts(j["id"]))
        self.assertIn(
            "record.json",
            zipfile.ZipFile(io.BytesIO(jobs.bundle(j["id"]).body)).namelist(),
        )
        self.assertRaises(HTTPException, jobs.artifact, j["id"], "../x.py")
        self.assertRaises(
            HTTPException,
            jobs.serialize,
            v,
            {"shutdown": True, "python": sys.executable},
        )

    def test_stop(self):
        v = self.fixture("import time\ntime.sleep(120)\n")
        job = jobs.submit(
            dict(version=v["id"], confirmed=True, python=sys.executable, seconds=60)
        )
        jobs.stop(job["id"])
        self.assertEqual(self.wait_run(job["id"])["state"], "stopped")

    def test_file_types(self):
        for raw in [
            '[{"epoch": 1, "loss": 0.2}]',
            "epoch,loss\n1,0.2",
            "epoch=1 loss:0.2",
            '{"epoch":1,"loss":0.2}',
        ]:
            self.assertEqual(jobs.parse_rows(raw)[0]["loss"], 0.2)
        for unsafe in ["../file", "/root", r"path\..\test"]:
            self.assertRaises(HTTPException, remote.at, "/root/desk", unsafe)


if __name__ == "__main__":
    unittest.main()
