"""End-to-end regressions with isolated synthetic records and documents."""

import io
import json
import os
import tempfile
import unittest
from contextlib import ExitStack
from pathlib import Path
from unittest.mock import patch

import httpx
from fastapi import HTTPException
from fastapi.testclient import TestClient
from pypdf import PdfReader
from reportlab.pdfgen.canvas import Canvas

from server import (
    accounts,
    assistant,
    library,
    mathpdf,
    reading,
    store,
    translation,
)
from server.main import app


def article():
    out = io.BytesIO()
    c = Canvas(out, pagesize=(595, 842))
    c.setFont("Helvetica-Bold", 14)
    c.drawCentredString(297, 785, "Two experiments in a paper")
    c.setFont("Helvetica", 10)
    for n in range(8):
        c.drawString(55, 740 - 13 * n, "This sentence is from the left column.")
        c.drawString(325, 740 - 13 * n, "This sentence is from the right column.")
    c.line(55, 609, 525, 609)
    c.drawString(
        60,
        597,
        "Method        Test A               Test B                             Test C",
    )
    c.line(55, 592, 525, 592)
    c.drawString(
        60,
        580,
        "Baseline        13.20                13.20                                16.5",
    )
    c.line(55, 577, 525, 577)
    c.drawString(55, 558, "Table 1: Results across datasets.")
    c.showPage()
    c.drawString(22, 606, "Next page with 0.001 learning rate.")
    c.save()
    return out.getvalue()


class ReviewTest(unittest.TestCase):
    def setUp(self):
        stack = ExitStack()
        self.addCleanup(stack.close)
        self.root = Path(stack.enter_context(tempfile.TemporaryDirectory())).resolve()
        for path in ["pdf", "tmp"]:
            (self.root / path).mkdir()
        stack.enter_context(patch.object(store, "HOME", self.root))
        for mod in (store, library):
            stack.enter_context(patch.object(mod, "PDF", self.root / "pdf"))
        self.c = TestClient(
            app, base_url="http://127.0.0.1:8726", headers={"x-researchdesk": "1"}
        )
        self.addCleanup(self.c.close)
        store.init()

    def test_launcher_rebuilds_after_upgrades(self):
        from scripts.check_install import required_step

        def stamp(name, seconds):
            file = self.root / name
            file.parent.mkdir(exist_ok=True, parents=True)
            file.touch()
            os.utime(file, (seconds, seconds))

        self.assertEqual(required_step(self.root), 3)
        for name in [
            "requirements.lock",
            ".venv/rd-ready",
            "package.json",
            "package-lock.json",
            "index.html",
            "vite.config.js",
            "node_modules/.bin/vite.cmd",
        ]:
            stamp(name, 100)
        self.assertEqual(required_step(self.root), 2)
        stamp("dist/index.html", 200)
        self.assertEqual(required_step(self.root), 0)
        stamp("src/new.jsx", 300)
        self.assertEqual(required_step(self.root), 1)
        stamp("package-lock.json", 400)
        self.assertEqual(required_step(self.root), 2)
        stamp("requirements.lock", 500)
        self.assertEqual(required_step(self.root), 3)

    def test_initial_library_contains_only_an_empty_topic(self):
        for _ in range(2):
            store.init()
            state = self.c.get("/api/state").json()
            self.assertEqual(state["papers"], [])
            self.assertEqual(
                state["ui"], {"topics": [{"id": "inbox", "name": "我的文献"}]}
            )
            self.assertEqual(list(store.PDF.iterdir()), [])
            with store.db() as db:
                self.assertEqual(
                    db.execute("SELECT count(*) FROM pages").fetchone()[0], 0
                )

    def test_restart_preserves_existing_records_graph_and_notes(self):
        store.put("ui:topics", [{"id": "own", "name": "My topic"}])
        item = library.fetch(
            {"title": "A reference", "doi": "10.0000/demo", "metadataOnly": True}
        )
        key = item["id"]
        self.assertEqual(item["project"], "own")
        store.put("ui:note_" + key, {"doc": "personal"})
        store.put(
            "ui:graph_own",
            {
                "nodes": [{"id": "x", "name": "My idea"}],
                "edges": [
                    {"id": "0", "source": "x", "target": key, "label": "Inspiration"}
                ],
                "positions": {"x": {"x": 2, "y": 3}},
            },
        )
        store.put("ui:current", "own")
        store.put("tr:" + key + ":1", {"text": "译文"})
        before = store.records("")
        store.init()
        self.assertEqual(store.records(""), before)
        dup = library.fetch(
            {"doi": "https://doi.org/10.0000/DEMO/", "metadataOnly": True}
        )
        self.assertEqual(dup["id"], key)
        self.assertEqual(store.records(""), before)

    def test_explicit_and_implicit_import_destinations(self):
        store.put(
            "ui:topics", [{"id": "first", "name": "A"}, {"id": "second", "name": "B"}]
        )
        store.put("ui:current", "second")
        self.assertEqual(library.fetch({"title": "A"})["project"], "second")
        self.assertEqual(
            library.fetch({"title": "B", "project": "first"})["project"], "first"
        )
        upload = self.c.post(
            "/api/upload", files={"file": ("draft.pdf", article(), "application/pdf")}
        )
        self.assertEqual(upload.json()["project"], "second")
        store.put("ui:current", "removed")
        self.assertEqual(library.fetch({"title": "C"})["project"], "first")
        self.assertEqual(
            self.c.post(
                "/api/fetch", json={"title": "D", "project": "missing"}
            ).status_code,
            400,
        )
        self.assertEqual(len(store.records("paper:")), 4)

    def test_local_glossaries_stay_with_their_topic(self):
        store.put("ui:topics", [{"id": "a", "name": "A"}, {"id": "b", "name": "B"}])
        key = library.fetch({"title": "Sample", "project": "a"})["id"]
        other = library.fetch({"title": "Another", "project": "b"})["id"]
        self.assertEqual(translation.glossary_for(key), "")
        directory = store.HOME / "data" / "glossaries"
        directory.mkdir(parents=True)
        (directory / "a.txt").write_text("lux = 勒克斯\n", encoding="utf-8-sig")
        self.assertEqual(translation.glossary_for(key), "lux = 勒克斯")
        self.assertEqual(translation.glossary_for(other), "")

    def test_acl_variants_and_attachment(self):
        for doi, expected in [
            ("10.18653/v1/2099.example-main.1", "2099.example-main.1"),
            ("10.18653/2099.example-main.2", "2099.example-main.2"),
            ("https://aclanthology.org/P99-0000/", "P99-0000"),
        ]:
            self.assertEqual(
                library.acl_pdf(doi), "https://aclanthology.org/" + expected + ".pdf"
            )
        self.assertEqual(library.acl_pdf("10.1000/ignored"), "")
        p = library.fetch(
            dict(
                title="Synthetic reference",
                doi="10.18653/v1/2099.example-main.1",
                url="https://aclanthology.org/2099.example-main.1.pdf",
                metadataOnly=True,
            )
        )
        with patch.object(library, "download", return_value=article()):
            result = library.fetch(
                dict(
                    title="Another title", doi="DOI: " + p["doi"].upper(), url=p["url"]
                )
            )
        self.assertEqual(result["id"], p["id"])
        self.assertEqual(result["pages"], 2)
        self.assertEqual(len(store.records("paper:")), 1)

    def test_same_page_hyperparameters_and_scientific_notation(self):
        text = "The learning rate decreases after each epoch. The batch contains 5 examples. The learning rate is 5e-5. Our other experiment uses a learning rate of 0.002."
        with patch.object(
            assistant, "page_text", return_value=[dict(page=11, text=text)]
        ):
            clues = next(
                f for f in assistant.evidence("trial") if f["field"] == "学习率与批次"
            )["matches"]
        quotes = [k["quote"] for k in clues]
        self.assertIn("5e-5", quotes[0])
        self.assertTrue(any("0.002" in s for s in quotes))
        self.assertTrue(any("batch contains 5" in s for s in quotes))
        self.assertEqual(len(set(quotes)), 4)
        self.assertTrue(all(c["page"] == 11 and c["quote"] in text for c in clues))

    def test_advanced_metadata(self):
        endpoint = "/api/paper/" + library.fetch({"title": "Draft"})["id"]
        self.assertEqual(
            self.c.post(endpoint, json={"milestone": {"page": -1}}).status_code, 400
        )
        m = dict(change="user note", track="cross", early="2023", page="2")
        stored = self.c.post(endpoint, json={"milestone": m}).json()["milestone"]
        self.assertEqual(stored["early"], 2023)
        self.assertEqual(stored["change"], "user note")

    def test_clean_graphic_tags_before_cutoff(self):
        self.assertEqual(
            reading.clean_text(
                'alpha <latexit sha1_base64="x">' + "A" * 95000 + "</latexit>beta"
            ),
            "alpha beta",
        )
        self.assertEqual(reading.clean_text("learn-\ning ﬁeld"), "learning field")

    def test_column_order_table_protection_and_context(self):
        key = library.save_pdf(article(), {}, "paper")["id"]
        preview = translation.preview(key, 1)
        parts = preview["parts"]
        self.assertTrue(parts and all("box" in b for b in parts))
        self.assertTrue(
            any(b["kind"] == "table" and "13.20" in b["source"] for b in parts)
        )
        raw = [b["source"] for b in parts]
        self.assertTrue(
            max(i for i, v in enumerate(raw) if "left" in v)
            < min(i for i, v in enumerate(raw) if "right" in v)
        )
        q = dict(
            mode="translate",
            paper=key,
            page=1,
            consent=True,
            contextPages=True,
            glossary="experiment = 实验",
        )

        def mock(prompt, provider):
            data = json.loads(prompt.split(translation.STANDARD)[1])
            self.assertNotIn("13.20", str(data["segments"]))
            self.assertIn("0.001", data["context_only"]["next"])
            self.assertEqual(data["user_glossary"], q["glossary"])
            # Deliberately omit the first piece and return the rest out of order.
            return json.dumps(
                {k: "中文译文" for k in reversed(list(data["segments"])[1:])}
            )

        with patch.object(assistant, "model", side_effect=mock):
            out = assistant.assist(q)
        self.assertFalse(out["complete"])
        self.assertEqual(len(out["skipped"]), 1)
        self.assertIn(
            "漏译",
            next(b["issues"] for b in out["parts"] if b["id"] == out["skipped"][0]),
        )
        missing = out["skipped"][0]
        manual = translation.update_translation(
            key, 1, {"previous": out, "segment": missing, "text": "我的中文校订"}
        )
        self.assertTrue(manual["complete"])
        retry = next(
            s["id"] for s in manual["parts"] if s["translate"] and s["id"] != missing
        )
        q.update(previous=manual, segments=[retry])
        with patch.object(
            assistant, "model", return_value=json.dumps({retry: "仅修复这一段"})
        ):
            result = assistant.assist(q)
        self.assertIn("我的中文校订", result["text"])
        self.assertIn("仅修复这一段", result["text"])
        self.assertEqual(
            self.c.post(
                f"/api/translation/{key}/1", json={"previous": manual, "text": "stale"}
            ).status_code,
            409,
        )

    def test_reference_continuation_and_return_to_body(self):
        out = io.BytesIO()
        c = Canvas(out)
        c.drawString(44, 730, "References")
        for i in range(3):
            c.drawString(44, 705, "People et al. A study of daylight. 2022.")
            c.showPage()
        c.setFont("Helvetica-Bold", 15)
        c.drawString(44, 730, "A Implementation Details")
        c.setFont("Helvetica", 10)
        c.drawString(44, 690, "We used the following evaluation settings.")
        c.save()
        key = library.save_pdf(out.getvalue(), {}, "paper")["id"]
        self.assertFalse(any(p["translate"] for p in reading.parts(key, 3)))
        self.assertTrue(any(p["translate"] for p in reading.parts(key, 4)))

    def test_integrity_checks(self):
        self.assertEqual(
            translation.review("three models and two tables", "3 个模型，2 个表格")[0],
            [],
        )
        self.assertEqual(translation.review("F 1 is 60%", "F1 为 60％")[0], [])
        warnings, missing = translation.review("0.01 0.01 15.8%", "0.01 15.9%")
        self.assertEqual(missing, ["0.01", "15.8%"])
        self.assertTrue(any("15.9%" in w for w in warnings))
        with self.assertRaises(HTTPException):
            translation.parse_reply("Wrong", ["a", "b"])
        self.assertEqual(
            translation.parse_reply('{"first":"译文","unknown":"bad"}', ["first"]),
            {"first": "译文"},
        )

    def test_math_blocks_and_nested_scripts(self):
        def symbol(label, x, base, size):
            return {
                "x0": x,
                "x1": x + 4,
                "text": label,
                "size": size,
                "matrix": [1, 0, 0, 1, x, base],
                "fontname": "ABC+CMMI10",
            }

        glyphs = [
            symbol("R", 0, 100, 11),
            symbol("N", 4, 104, 8),
            symbol("×", 8, 104, 8),
            symbol("d", 12, 104, 8),
            symbol("h", 16, 102, 6),
        ]
        self.assertEqual(reading.typeset([dict(chars=glyphs)], 11), "R^{N×d_h}")
        line = dict(font=11, b=240, t=230, col=1, bold=False)
        for text in ["cos(x_i, x_j) + 1", "v_i = BERT(token, mask, type) (2)"]:
            self.assertEqual(
                reading.classify({**line, "s": text}, 11, 595, 842, 4), "formula"
            )
        self.assertEqual(
            reading.classify(
                {**line, "s": "X ∈ R^{N×d_h}, we employ two in-", "has_prose": True},
                11,
                595,
                842,
                4,
            ),
            "text",
        )
        self.assertIn(
            "行内公式请核对原图",
            translation.review("dimensions ∈ R^{N×d_h}", "维度")[0],
        )

    def test_pdf_math_and_author_names(self):
        expr = r"$H^{(E)} = {h_i^{(E)}}^N_{i=1}$"
        fixed = mathpdf.normalize_formulas(expr)
        self.assertEqual(fixed, r"$H^{(E)} = \{h_i^{(E)}\}^N_{i=1}$")
        self.assertEqual(mathpdf.normalize_formulas(fixed), fixed)
        self.assertIsNotNone(mathpdf.math_path(r"\frac{x_1+x_2}{2}"))
        self.assertIsNone(mathpdf.math_path(r"\not_a_supported_op{a}"))
        self.assertIsNone(mathpdf.math_path("h" * 500))
        key = library.save_pdf(article(), {}, "paper")["id"]
        text = "作者 Veličković 提出 " + fixed + "。"
        translation.update_translation(key, 2, {"text": text})
        for url in [f"/api/layout-export/{key}?number=2", f"/api/export/{key}"]:
            data = self.c.get(url).content
            page = PdfReader(io.BytesIO(data)).pages[-1]
            self.assertIn("Veličković", page.extract_text())
            self.assertNotIn("$", page.extract_text())
            self.assertNotIn("公式待核", page.extract_text())

    def test_translation_restore_and_stale_tab(self):
        key = library.save_pdf(article(), {}, "paper")["id"]
        url = f"/api/translation/{key}/2"
        self.assertEqual(self.c.get(url + "/previous").status_code, 404)
        first = self.c.post(url, json={"text": "第一份", "previous": None}).json()
        second = self.c.post(url, json={"text": "第二份", "previous": first}).json()
        self.assertTrue(second["hasPrevious"])
        self.assertEqual(self.c.get(url + "/previous").json(), first)
        stale = dict(revision=first, previous=first)
        self.assertEqual(self.c.post(url + "/restore", json=stale).status_code, 409)
        swap = dict(revision=first, previous=second)
        restored = self.c.post(url + "/restore", json=swap).json()
        self.assertEqual(restored["text"], first["text"])
        self.assertEqual(self.c.get(url + "/previous").json(), second)
        self.assertEqual(self.c.post(url + "/restore", json=swap).status_code, 409)
        self.assertEqual(
            self.c.post(
                url + "/restore", json=dict(revision=second, previous=restored)
            ).json(),
            second,
        )

    def test_whole_page_retry_keeps_manual_segments(self):
        key = library.save_pdf(article(), {}, "paper")["id"]
        b = next(s for s in reading.parts(key, 1) if s["translate"])
        previous = translation.update_translation(
            key, 1, dict(segment=b["id"], text="我的标题")
        )

        def answer(prompt, provider):
            sent = json.loads(prompt.split(translation.STANDARD)[1])["segments"]
            self.assertNotIn(b["id"], sent)
            return json.dumps({k: "正文译文" for k in sent})

        with patch.object(assistant, "model", side_effect=answer):
            result = assistant.assist(
                dict(
                    mode="translate", consent=True, paper=key, page=1, previous=previous
                )
            )
        self.assertIn("我的标题", result["text"])
        self.assertTrue(result["complete"])
        self.assertEqual(translation.previous_version(key, 1), previous)

    def test_translation_concurrent_correction(self):
        key = library.save_pdf(article(), {}, "paper")["id"]
        q = dict(mode="translate", paper=key, page=2, consent=True)

        def second_tab(*_):
            translation.update_translation(key, 2, dict(text="手工内容"))
            return "机器译文"

        with patch.object(assistant, "model", side_effect=second_tab):
            self.assertEqual(self.c.post("/api/assist", json=q).status_code, 409)
        self.assertEqual(store.get(f"tr:{key}:2")["text"], "手工内容")

    def test_reading_copy_leaves_original_intact(self):
        pdf = article()
        key = library.save_pdf(pdf, {}, "paper")["id"]
        q = dict(mode="translate", paper=key, page=2, consent=True)
        with patch.object(assistant, "model", return_value="学习率为 0.001。"):
            assistant.assist(q)

        def export():
            r = self.c.get(f"/api/layout-export/{key}?number=2")
            self.assertEqual(r.status_code, 200)
            return [p.extract_text() for p in PdfReader(io.BytesIO(r.content)).pages]

        pages = export()
        self.assertEqual(len(pages), 2)
        self.assertNotIn("学习率", pages[0])
        self.assertIn("学习率", pages[1])
        self.assertEqual((store.PDF / (key + ".pdf")).read_bytes(), pdf)
        translation.update_translation(
            key, 2, dict(segment="b1", text="溢出段落 0.001 " * 120)
        )
        self.assertGreaterEqual(len(export()), 3)
        self.assertEqual(
            self.c.get(f"/api/layout-export/{key}?number=99").status_code, 400
        )

    def test_distinct_accounts_do_not_share_credentials(self):
        def create(name, token):
            data = {
                "name": name,
                "kind": "compatible",
                "base": "https://" + name + ".example/v1",
                "token": token,
                "model": "basic",
            }
            res = self.c.post("/api/accounts", json=data)
            self.assertEqual(res.status_code, 200)
            self.assertNotIn(token, res.text)
            self.addCleanup(accounts.sessions.pop, res.json()["id"], None)
            return res.json()["id"]

        a, b = create("alpha", "fake-A"), create("beta", "fake-B")
        self.assertNotIn("fake-A", self.c.get("/api/state").text)
        self.assertNotIn("fake-A", self.c.get("/api/accounts").text)
        self.assertNotIn("fake-A", (accounts.folder(a) / "profile.json").read_text())
        with patch.object(
            httpx,
            "request",
            return_value=httpx.Response(
                200, json={"choices": [{"message": {"content": "ok"}}]}
            ),
        ) as send:
            for key, name, m, token in (
                (a, "alpha", "ultra", "fake-A"),
                (b, "beta", "m-2", "fake-B"),
                (a, "alpha", "v1", "fake-A"),
            ):
                self.assertEqual(
                    accounts.run_model("hello", dict(account=key, model=m)), "ok"
                )
                args, kw = send.call_args
                self.assertEqual(
                    args[1], "https://" + name + ".example/v1/chat/completions"
                )
                self.assertEqual(kw["headers"]["Authorization"], "Bearer " + token)
                self.assertEqual(kw["json"]["model"], m)
                self.assertFalse(kw["follow_redirects"])
        accounts.sessions.pop(a)
        with self.assertRaises(HTTPException):
            accounts.resolve({"account": a, "model": "m"})
        self.assertEqual(self.c.delete("/api/accounts/" + b).status_code, 200)
        with self.assertRaises(HTTPException):
            accounts.resolve({"account": b})
        self.assertEqual(self.c.delete("/api/accounts/codex").status_code, 400)

    def test_invalid_profiles_and_no_network_fallback(self):
        for url in (
            "http://test.example",
            "https://127.0.0.1:error",
            "https://[::1",
            "https://bad url.example",
            "https://test.example:70000",
            "https://@test.example",
            "https://user:token@test.example/v1",
            "https://test.example?api_key=token",
        ):
            with self.assertRaises(HTTPException):
                accounts.endpoint(url)
        with (
            patch.object(httpx, "request") as network,
            patch.object(accounts.subprocess, "run") as process,
        ):
            with self.assertRaises(HTTPException):
                accounts.run_model("test", {"account": "missing"})
            network.assert_not_called()
            process.assert_not_called()

    def test_codex_effort_metadata_and_invalid_selection(self):
        card = accounts.codex_model_card(
            dict(
                model="alpha",
                isDefault=True,
                defaultReasoningEffort="medium",
                supportedReasoningEfforts=[
                    {"reasoningEffort": "low"},
                    "medium",
                    "high",
                    "xhigh",
                    "invalid",
                ],
            )
        )
        self.assertEqual(card["efforts"], ["low", "medium", "high", "xhigh"])
        self.assertEqual(card["defaultEffort"], "medium")
        self.assertNotIn("efforts", accounts.codex_model_card({"id": "old"}))
        self.assertEqual(
            accounts.codex_model_card(
                {"model": "locked", "supportedReasoningEfforts": []}
            )["efforts"],
            [],
        )
        with (
            patch.object(accounts.subprocess, "run") as cli,
            patch.object(httpx, "request") as send,
        ):
            for bad in ("--model", "custom", ["low"], 2, None):
                with self.assertRaises(HTTPException):
                    accounts.run_model("test", {"account": "codex", "effort": bad})
            cli.assert_not_called()
            send.assert_not_called()

    def test_effort_reaches_cli_and_compatible_service_only_on_request(self):
        profile = accounts.create(
            dict(
                kind="compatible",
                name="local",
                base="http://localhost:8090",
                model="local",
            )
        )

        def invoke(cmd, **kwargs):
            Path(cmd[cmd.index("--output-last-message") + 1]).write_text(
                "done", "utf-8"
            )
            return type("Result", (), {"returncode": 0, "stderr": b""})

        with (
            patch.object(accounts, "cli", return_value="codex"),
            patch.object(accounts.subprocess, "run", side_effect=invoke) as cli,
            patch.object(
                httpx,
                "request",
                return_value=httpx.Response(
                    200, json={"choices": [{"message": {"content": "done"}}]}
                ),
            ) as send,
        ):
            for effort in ("low", "medium", "high", ""):
                route = dict(account="codex", model="alpha", effort=effort)
                self.assertEqual(accounts.run_model("test", route), "done")
                cmd = cli.call_args.args[0]
                route["account"] = profile["id"]
                self.assertEqual(accounts.run_model("test", route), "done")
                payload = send.call_args.kwargs["json"]
                if effort:
                    self.assertEqual(cmd[cmd.index("--effort") + 1], effort)
                    self.assertEqual(payload["reasoning_effort"], effort)
                    self.assertIn(accounts.EFFORTS[effort], accounts.destination(route))
                else:
                    self.assertNotIn("--effort", cmd)
                    self.assertNotIn("reasoning_effort", payload)
            send.reset_mock()
            send.return_value = httpx.Response(400, json={"error": "unsupported"})
            with self.assertRaises(HTTPException) as error:
                accounts.run_model("test", dict(account=profile["id"], effort="high"))
            self.assertIn("推理强度", error.exception.detail)
            send.assert_called_once()

    def test_codex_home_is_isolated_and_model_passed_as_argument(self):
        a = accounts.create(
            {"name": "secondary", "kind": "codex", "model": "test-model"}
        )

        def invoke(cmd, **kwargs):
            self.assertEqual(cmd[cmd.index("--model") + 1], "selected-id")
            self.assertIn("--ephemeral", cmd)
            self.assertEqual(
                kwargs["env"]["CODEX_HOME"], str(accounts.folder(a["id"]) / "codex")
            )
            self.assertNotIn("OPENAI_API_KEY", kwargs["env"])
            Path(cmd[cmd.index("--output-last-message") + 1]).write_text("done", "utf8")
            return type("Result", (), {"returncode": 0, "stderr": b""})

        with (
            patch.dict(os.environ, {"OPENAI_API_KEY": "mock"}),
            patch.object(accounts, "cli", return_value="codex"),
            patch.object(accounts.subprocess, "run", side_effect=invoke),
        ):
            self.assertEqual(
                accounts.run_model(
                    "prompt", {"account": a["id"], "model": "selected-id"}
                ),
                "done",
            )

    @unittest.skipUnless(os.name == "nt", "Windows only")
    def test_windows_secret_round_trip(self):
        card = accounts.create(
            dict(
                name="remember",
                kind="compatible",
                model="model",
                base="https://private.example",
                remember=True,
                token="synthetic-material",
            )
        )
        self.assertNotIn(
            b"synthetic-material",
            (accounts.folder(card["id"]) / "secret.bin").read_bytes(),
        )
        self.assertEqual(accounts.secret(card), "synthetic-material")
        self.assertEqual(accounts.remove(card["id"]), {"removed": True})
