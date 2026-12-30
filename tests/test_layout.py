"""Deterministic checks for paired reading, consent, model routing and local OCR."""

import io
import json
import subprocess
import tempfile
import unittest
from contextlib import ExitStack
from pathlib import Path
from unittest.mock import patch

from fastapi import HTTPException
from PIL import Image, ImageDraw
from pypdf import PdfReader
from reportlab.lib.utils import ImageReader
from reportlab.pdfgen.canvas import Canvas

from server import (
    accounts,
    assistant,
    desktop,
    figures,
    library,
    ocr,
    store,
    translated_pdf,
    translation,
)


def sample_pdf():
    stream = io.BytesIO()
    page = Canvas(stream, pagesize=(400, 560))
    page.setFont("Helvetica-Bold", 16)
    page.drawCentredString(200, 505, "A study of daylight in shared offices")
    page.setFont("Helvetica", 10)
    page.drawCentredString(200, 478, "Alice Doe and Robert Smith")
    page.drawCentredString(200, 456, "alice@example.org")
    page.setFillColorRGB(0.78, 0.88, 1)
    page.roundRect(55, 355, 120, 26, 5, stroke=0, fill=1)
    page.roundRect(225, 355, 120, 26, 5, stroke=0, fill=1)
    page.setFillColorRGB(0, 0, 0)
    page.setFont("Helvetica", 8)
    page.drawCentredString(115, 366, "Light sensor")
    page.drawCentredString(285, 366, "Output sequence")
    page.line(175, 368, 225, 368)
    page.line(218, 366, 225, 368)
    page.line(218, 370, 225, 368)
    page.setFont("Helvetica", 10)
    page.drawString(50, 335, "Figure 1: Illustration of our approach.")
    for i in range(6):
        page.drawString(
            48, 290 - i * 13, "A paragraph describing our new model and its results."
        )
    page.showPage()
    raster = Image.new("RGB", (800, 450), "white")
    draw = ImageDraw.Draw(raster)
    draw.rectangle((110, 53, 557, 163), fill="#dce9fa")
    draw.text((152, 80), "Original diagram text", fill="black", font_size=34)
    page.drawImage(ImageReader(raster), 40, 260, 320, 180)
    page.drawString(40, 237, "Figure 2: This panel contains a raster image.")
    page.showPage()
    page.drawImage(ImageReader(raster), 0, 0, 400, 560)
    page.save()
    return stream.getvalue()


class LayoutTests(unittest.TestCase):
    def setUp(self):
        stack = ExitStack()
        self.addCleanup(stack.close)
        self.root = Path(stack.enter_context(tempfile.TemporaryDirectory()))
        (self.root / "pdf").mkdir()
        (self.root / "tmp").mkdir()
        stack.enter_context(patch.object(store, "HOME", self.root))
        for m in (store, library):
            stack.enter_context(patch.object(m, "PDF", self.root / "pdf"))
        store.init()
        store.put(
            "paper:fixture",
            {
                "id": "fixture",
                "name": "Sample",
                "title": "Daylight",
                "project": "inbox",
            },
        )
        self.path = store.PDF / "fixture.pdf"
        self.original = sample_pdf()
        self.path.write_bytes(self.original)
        library.index_pdf("fixture", self.path)
        self.body = dict(
            mode="translate",
            consent=True,
            layout=True,
            paper="fixture",
            page=1,
            provider={"account": "codex", "model": "chosen", "effort": "medium"},
        )
        self.blocks = [
            dict(
                id="b1",
                source="The original text.",
                kind="text",
                translate=True,
                font=10,
                box=[0.1, 0.54, 0.62, 0.025],
            ),
            dict(
                id="g1",
                source="Output sequence",
                kind="diagram",
                translate=True,
                origin="ocr",
                font=8,
                box=[0.62, 0.33, 0.17, 0.025],
                masks=[[[0.62, 0.33, 0.17, 0.025], [199, 224, 255]]],
                ink=[0, 0, 0],
            ),
        ]
        self.crops = [([0.5, 0.22, 0.45, 0.20], b"cropped-diagram")]

    def test_consent_bounds_model_input_and_text_only_retry(self):
        store.put("ui:marks_fixture", [{"text": "private annotation"}])
        with (
            patch.object(figures, "prepare", return_value=(self.blocks, self.crops)),
            patch.object(assistant, "model") as model,
        ):
            with self.assertRaises(HTTPException):
                assistant.assist(dict(self.body, consent=False, visionConsent=True))
            model.assert_not_called()
            model.side_effect = ['{"b1":"原文。"}', '{"g1":"输出序列"}']
            result = assistant.assist(self.body)
            self.assertTrue(result["complete"])
            self.assertFalse(result["vision"])
            self.assertEqual(model.call_count, 2)
            for c in model.call_args_list:
                self.assertEqual(len(c.args), 2)
                self.assertNotIn("private annotation", c.args[0])
                self.assertNotIn("label_boxes", c.args[0])
            self.assertNotIn("The original text", model.call_args.args[0])
            model.reset_mock()
            model.side_effect = [
                accounts.VisionUnavailable(),
                '{"b1":"译文。","g1":"输出序列"}',
            ]
            out = assistant.assist(dict(self.body, previous=result, visionConsent=True))
            first, second = model.call_args_list
            self.assertEqual(first.args[2], [b"cropped-diagram"])
            self.assertIn("label_boxes", first.args[0])
            self.assertEqual(len(second.args), 2)
            self.assertEqual(first.args[1], second.args[1])
            self.assertNotIn("label_boxes", second.args[0])
            self.assertFalse(out["vision"])
            self.assertTrue(out["complete"])
            self.assertNotIn("cropped-diagram", json.dumps(out))

    def test_fill_only_preserves_edits_and_rejects_stale_results(self):
        prior = translation.summarize(
            [{**self.blocks[0], "target": "保留我的改动", "edited": True}], "manual"
        )
        store.put("tr:fixture:1", prior)
        with (
            patch.object(figures, "prepare", return_value=(self.blocks, self.crops)),
            patch.object(assistant, "model", return_value='{"g1":"输出序列"}') as model,
        ):
            q = dict(self.body, previous=prior, fillOnly=True, visionConsent=True)
            saved = assistant.assist(q)
            self.assertNotIn("保留我的改动", model.call_args.args[0])
            self.assertNotIn("The original text", model.call_args.args[0])
            self.assertTrue(saved["parts"][0]["edited"])
            self.assertEqual(saved["parts"][0]["target"], "保留我的改动")
            self.assertTrue(saved["vision"])
            self.assertEqual(saved["figureCount"], 1)
            self.assertEqual(saved["layoutVersion"], figures.VERSION)
            self.assertEqual(translation.previous_version("fixture", 1), prior)
            with self.assertRaises(HTTPException) as raised:
                assistant.assist(q)
            self.assertEqual(raised.exception.status_code, 409)
            self.assertEqual(model.call_count, 1)

    def test_vector_labels_transparent_preview_and_paired_export(self):
        blocks, images = figures.prepare("fixture", 1)
        self.assertFalse(images)
        self.assertIn(
            "Output sequence", [b["source"] for b in blocks if b["kind"] == "diagram"]
        )
        self.assertTrue(
            all(not b["translate"] for b in blocks if "alice@" in b["source"])
        )
        self.assertTrue(
            any("Alice Doe" in b["source"] and not b["translate"] for b in blocks)
        )
        before = ocr.render(self.path, 1, 2)
        for b in blocks:
            if b["translate"]:
                b["target"] = "输出" if b["kind"] == "diagram" else "简短译文"
        store.put("tr:fixture:1", translation.summarize(blocks, "test"))
        layer = translated_pdf.preview_layer("fixture", 1)
        self.assertEqual(layer.headers["x-researchdesk-supplement"], "")
        overlay_text = PdfReader(io.BytesIO(layer.body)).pages[0].extract_text()
        self.assertIn("输出", overlay_text)
        self.assertNotIn("Original", overlay_text)
        paired = translated_pdf.layout_export("fixture", paired=True)
        pages = PdfReader(io.BytesIO(paired.body)).pages
        self.assertEqual(len(pages), 1)
        self.assertEqual(float(pages[0].mediabox.width), 812)
        self.assertIn("Output sequence", pages[0].extract_text())
        self.assertIn("输出", pages[0].extract_text())
        self.assertEqual(
            len(
                PdfReader(
                    io.BytesIO(translated_pdf.layout_export("fixture", number=1).body)
                ).pages
            ),
            2,
        )
        after = ocr.render(translated_pdf.layout_export("fixture", False, 1).body, 1, 2)
        # Compare the connector and the untouched background under the first label.
        for region in [(352, 372, 448, 392), (120, 368, 160, 390)]:
            self.assertEqual(
                before.crop(region).tobytes(), after.crop(region).tobytes()
            )
        self.assertNotEqual(
            before.crop((490, 365, 655, 398)).tobytes(),
            after.crop((490, 365, 655, 398)).tobytes(),
        )
        self.assertEqual(self.path.read_bytes(), self.original)

    def test_ocr_crop_never_includes_a_scan_or_the_page_caption(self):
        def words(img, page):
            return [
                dict(
                    text="Diagram",
                    x0=round(img.width * 0.19),
                    top=round(img.height * 0.17),
                    x1=round(img.width * 0.37),
                    bottom=round(img.height * 0.28),
                    confidence=87,
                    group=(1, 1),
                )
            ]

        with (
            patch.object(ocr, "positions", side_effect=words),
            patch.object(figures, "needs_vision", return_value=True),
        ):
            labels, crops = figures.prepare("fixture", 2)
            self.assertEqual(len(crops), 1)
            x, y, w, h = crops[0][0]
            self.assertGreater(x, 0)
            self.assertLess(y + h, 1 - 237 / 560)
            self.assertLess(w, 1)
            self.assertEqual(Image.open(io.BytesIO(crops[0][1])).format, "PNG")
            self.assertIn("ocr", {p.get("origin") for p in labels})
            scanned, full = figures.prepare("fixture", 3)
            self.assertEqual(full, [])
            self.assertIn("scan", {p.get("origin") for p in scanned})

    def test_image_filter_and_empty_language_pack(self):
        data = self.root / "eng.traineddata"
        data.touch()
        self.assertFalse(ocr.valid_language(self.root, "eng"))
        data.write_bytes(b"t" * 2048)
        self.assertTrue(ocr.valid_language(self.root, "eng"))
        empty = Image.new("RGB", (150, 120), "white")
        self.assertFalse(figures.needs_vision(empty, [], [], False))
        self.assertFalse(figures.needs_vision(empty, [], [], True))
        simple = [
            dict(text="Diagram", confidence=95),
            dict(text="Explanation", confidence=96),
        ]
        self.assertFalse(
            figures.needs_vision(
                empty, simple, [{"source": "Diagram explanation"}], True
            )
        )
        simple[0]["confidence"] = 65
        self.assertTrue(figures.needs_vision(empty, simple, [], True))

    def test_model_coordinates_must_be_local_valid_and_nonoverlapping(self):
        sample = Image.new("RGB", (1000, 1000), "white")
        ImageDraw.Draw(sample).text((548, 248), "New", fill="black", font_size=13)
        valid = {
            "image": 1,
            "source": "New",
            "target": "新增",
            "box": [100, 100, 180, 130],
        }
        bad = [
            None,
            dict(valid, image=0),
            dict(valid, image=True),
            dict(valid, source="BERT"),
            dict(valid, box=[-1, 2, 3, 4]),
            dict(valid, box=[0, 0, 999, 999]),
            dict(valid, box=[100, 100, float("nan"), 80]),
            dict(valid, box=[6, 6, 80, 80]),
        ]
        with patch.object(ocr, "render", return_value=sample):
            extra = figures.additional_labels(
                "fixture", 1, self.blocks, self.crops, [*bad, valid, valid]
            )
            self.assertEqual(len(extra), 1)
            self.assertEqual(extra[0]["target"], "新增")
            self.assertEqual(extra[0]["origin"], "vision")

    def test_cli_and_compatible_account_send_only_explicit_effort(self):
        route = self.body["provider"]
        seen = []

        def fake_exec(command, **kwargs):
            self.assertEqual(command[1], "exec")
            self.assertIn("--ephemeral", command)
            self.assertNotIn("resume", command)
            self.assertIn("--ignore-user-config", command)
            self.assertEqual(command[command.index("--sandbox") + 1], "read-only")
            self.assertEqual(command[command.index("--model") + 1], "chosen")
            self.assertEqual(command[command.index("--effort") + 1], "medium")
            image = Path(command[command.index("--image") + 1])
            self.assertEqual(image.read_bytes(), b"img")
            self.assertTrue(image.is_relative_to(self.root / "tmp"))
            seen.append(image)
            Path(command[command.index("--output-last-message") + 1]).write_text("ok")
            return subprocess.CompletedProcess(command, 0, stderr=b"")

        with (
            patch.object(accounts, "program", return_value="codex"),
            patch.object(accounts, "codex_env", return_value={}),
            patch.object(accounts.subprocess, "run", side_effect=fake_exec),
        ):
            self.assertEqual(accounts.run_model("Hello", route, [b"img"]), "ok")
        self.assertFalse(seen[0].exists())
        profile = {"kind": "compatible", "model": "chosen"}
        with (
            patch.object(accounts, "profile", return_value=profile),
            patch.object(
                accounts,
                "request_api",
                return_value={"choices": [{"message": {"content": "ok"}}]},
            ) as api,
        ):
            accounts.run_model("text", {"account": "demo"})
            payload = api.call_args.args[2]
            self.assertNotIn("reasoning_effort", payload)
            self.assertEqual(payload["messages"][0]["content"], "text")
            accounts.run_model("text", {"account": "demo", "effort": "high"}, [b"img"])
            payload = api.call_args.args[2]
            self.assertEqual(payload["reasoning_effort"], "high")
            self.assertEqual(
                payload["messages"][0]["content"][1]["image_url"]["url"],
                "data:image/png;base64,aW1n",
            )
            with self.assertRaises(HTTPException):
                accounts.run_model("text", {"account": "demo", "effort": "arbitrary"})
            self.assertEqual(api.call_count, 2)

    def test_front_matter_keeps_masthead_byline_and_title_continuation(self):
        out = io.BytesIO()
        doc = Canvas(out, pagesize=(600, 840))
        doc.setFont("Helvetica-Bold", 18)
        doc.drawCentredString(300, 798, "An Example Journal of Science")
        doc.setFont("Helvetica", 10)
        doc.drawCentredString(300, 771, "Journal homepage www.example.org")
        doc.setFont("Helvetica-Bold", 15)
        doc.drawCentredString(
            300, 724, "A network for interpreting discussions between"
        )
        doc.drawCentredString(300, 706, "Experts")
        doc.setFont("Helvetica-Bold", 11)
        doc.drawString(93, 672, "Alice Doe")
        doc.drawString(380, 672, "Bob Smith")
        doc.setFont("Helvetica", 9)
        doc.drawString(90, 656, "Department of Computing")
        doc.drawString(375, 656, "Institute of Research")
        doc.setFont("Helvetica-Bold", 11)
        doc.drawString(58, 610, "Abstract")
        doc.setFont("Helvetica", 10)
        for n in range(10):
            doc.drawString(
                58, 583 - n * 13, "The first column contains a paragraph about AI."
            )
            doc.drawString(
                320, 583 - n * 13, "The second column contains a separate paragraph."
            )
        doc.save()
        self.path.write_bytes(out.getvalue())
        library.index_pdf("fixture", self.path)
        blocks, _ = figures.prepare("fixture", 1)
        self.assertTrue(
            any(
                b["kind"] == "heading" and b["source"].endswith("between Experts")
                for b in blocks
            )
        )
        for part in [
            "Alice Doe",
            "Bob Smith",
            "Example Journal",
            "Institute of Research",
        ]:
            self.assertTrue(
                any(part in b["source"] and not b["translate"] for b in blocks), part
            )
        self.assertTrue(
            any("first column" in b["source"] and b["translate"] for b in blocks)
        )

    def test_rotated_compound_and_highlight_rules(self):
        sample = Image.new("RGB", (600, 600), "white")
        draw = ImageDraw.Draw(sample)
        draw.rectangle((50, 30, 300, 78), fill=(180, 225, 130))
        draw.line((50, 74, 299, 74), fill="black", width=3)
        self.assertEqual(
            len(
                list(
                    figures.colored_underlines(
                        sample, [((50, 30, 300, 78), (180, 225, 130))]
                    )
                )
            ),
            1,
        )

        def word(text, t, b):
            draw.line((76, t + 5, 76, b - 5), fill="black", width=3)
            return dict(
                x0=65,
                x1=85,
                top=t,
                bottom=b,
                text=text,
                upright=False,
                chars=[{"matrix": [0, -1]}],
            )

        entries = [
            word("Assistant", 108, 162),
            word("signals", 167, 208),
            word("BERT", 255, 304),
        ]
        labels = list(
            figures.vertical_labels(entries, [(40, 90, 200, 325)], sample, 600)
        )
        self.assertEqual(
            [(p["source"], p["rotation"]) for p in labels], [("Assistant signals", -90)]
        )
        label = {"source": "We received an offer from", "box": [0.1, 0.1, 0.5, 0.02]}
        figures.label_suffix(label, [dict(x0=60, top=74, text="LabTech!")], (600, 600))
        self.assertEqual(label["retainedSuffix"], "LabTech!")

    def test_desktop_binds_its_own_loopback_port(self):
        with desktop.bind(0) as first:
            first.listen(1)
            with desktop.bind(first.getsockname()[1]) as second:
                self.assertNotEqual(first.getsockname(), second.getsockname())
                self.assertEqual(second.getsockname()[0], "127.0.0.1")
