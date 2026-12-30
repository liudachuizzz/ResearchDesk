"""Local-only tests for previewing, reusing and attaching records."""

import io
import tempfile
import unittest
from contextlib import ExitStack
from pathlib import Path
from unittest.mock import patch

from fastapi import HTTPException
from fastapi.testclient import TestClient
from reportlab.pdfgen.canvas import Canvas

from server import bibliography, library, store
from server.main import app

TITLE = "A Timer for a Reading Lamp"
DOI = "10.1234/lamp.001"
SAMPLE = {"title": TITLE, "doi": DOI, "year": 2020}


def small_pdf():
    stream = io.BytesIO()
    doc = Canvas(stream)
    doc.setTitle(TITLE)
    doc.drawString(20, 760, TITLE)
    doc.drawString(20, 710, "DOI: " + DOI)
    doc.save()
    return stream.getvalue()


class BibliographyTest(unittest.TestCase):
    def setUp(self):
        stack = ExitStack()
        self.addCleanup(stack.close)
        home = Path(stack.enter_context(tempfile.TemporaryDirectory())).resolve()
        (home / "pdf").mkdir()
        stack.enter_context(patch.object(store, "HOME", home))
        for mod in (store, bibliography, library):
            stack.enter_context(patch.object(mod, "PDF", home / "pdf"))
        store.init()
        store.put("ui:topics", [{"id": "inbox"}, {"id": "second"}])
        self.client = TestClient(
            app, base_url="http://127.0.0.1:8726", headers={"x-researchdesk": "1"}
        )
        self.addCleanup(self.client.close)

    def send(self, items, **opts):
        return self.client.post("/api/bibliography", json={"items": items, **opts})

    def save(self, item=SAMPLE, **opts):
        plan = self.send([item], **opts).json()["plan"]
        return self.send([item], choices=plan, **opts).json()["saved"][0]["id"]

    def test_no_writes_on_preview_and_no_imported_private_fields(self):
        item = {
            **SAMPLE,
            "authors": "Sam Doe",
            "id": "external",
            "file": "file:///private.pdf",
            "note": "private",
            "archived": True,
            "alsoIn": ["second"],
            "url": "https://example.org/a",
            "tags": ["  light", "light", "test"],
            "entryType": "article-journal",
            "volume": 4,
            "issue": "3",
            "citationPages": "2-9",
            "creators": [{"given": "Sam", "family": "Doe", "email": "secret"}],
        }
        with patch.object(library, "download", side_effect=AssertionError):
            self.assertEqual(self.send([item]).json(), {"plan": [{"action": "new"}]})
            self.assertEqual(store.records("paper:"), {})
            key = self.save(item)
        saved = store.paper(key)
        self.assertNotEqual(key, "external")
        self.assertEqual(saved["project"], "inbox")
        self.assertEqual(saved["tags"], ["light", "test"])
        self.assertEqual(saved["creators"], [{"given": "Sam", "family": "Doe"}])
        self.assertEqual(saved["volume"], "4")
        self.assertEqual(saved["year"], "2020")
        self.assertFalse(set(saved) & {"file", "note", "archived", "alsoIn"})
        self.assertFalse(any(store.PDF.iterdir()))

    def test_multiple_formats_and_title_year_collisions(self):
        rows = [
            SAMPLE,
            {"title": "Changed", "doi": "https://doi.org/" + DOI.upper()},
            {"title": " A timer—for a reading lamp.", "year": "2020"},
            {"title": TITLE, "year": 2021},
            {**SAMPLE, "doi": DOI + "v2"},
        ]
        plan = self.send(rows).json()["plan"]
        self.assertEqual(
            [v["action"] for v in plan], ["new", "duplicate", "duplicate", "new", "new"]
        )
        self.assertEqual(plan[1]["reason"], "doi")
        self.assertEqual(plan[2]["reason"], "title")
        plan[1] = plan[2] = None
        result = self.send(rows, choices=plan).json()
        self.assertEqual([r["index"] for r in result["saved"]], [0, 3, 4])
        self.assertEqual(len(store.records("paper:")), 3)

    def test_stale_or_invalid_choice_rolls_back_entire_batch(self):
        rows = [{"title": "Another light"}, SAMPLE]
        plan = self.send(rows).json()["plan"]
        key = self.save()
        self.assertEqual(self.send(rows, choices=plan).status_code, 409)
        self.assertEqual(list(store.records("paper:")), ["paper:" + key])
        self.assertEqual(self.send(rows, choices=[]).status_code, 400)

    def test_cross_topic_link_and_repeat_never_overwrite_metadata_or_notes(self):
        key = self.save()
        store.put("ui:note_" + key, {"text": "keep"})
        row = {**SAMPLE, "title": "Other title", "tags": ["new"]}
        step = self.send([row], project="second").json()["plan"][0]
        self.assertEqual(step["action"], "link")
        self.assertNotIn("alsoIn", store.paper(key))
        self.assertEqual(self.save(row, project="second"), key)
        self.assertEqual(
            self.send([row], project="second").json()["plan"][0]["action"], "existing"
        )
        self.assertEqual(self.save(row, project="second"), key)
        self.assertEqual(store.paper(key)["alsoIn"], ["second"])
        self.assertEqual(store.paper(key)["title"], TITLE)
        self.assertEqual(store.paper(key)["tags"], [])
        self.assertEqual(store.get("ui:note_" + key), {"text": "keep"})

    def test_ambiguous_or_archived_cannot_be_accepted(self):
        key = self.save()
        library.edit(key, {"archived": True})
        for action in ("archived", "ambiguous"):
            plan = self.send([SAMPLE]).json()["plan"]
            self.assertEqual(plan[0]["action"], action)
            self.assertEqual(self.send([SAMPLE], choices=plan).status_code, 409)
            store.put(
                "paper:other", {**store.paper(key), "id": "other", "archived": False}
            )

    def test_limits_bad_urls_and_bad_names_fail_cleanly(self):
        for row in [
            {"title": " "},
            {"year": "202x"},
            {"doi": "bogus"},
            {"creators": ["Jane"]},
            {"tags": "not a list"},
            {"entryType": "invalid"},
            {"url": "file:///a.pdf"},
            {"url": "https://user:pass@example.org"},
            {"url": "https://[invalid"},
            {"url": "https://example.org:bad/"},
        ]:
            with self.subTest(row=row):
                self.assertEqual(self.send([{**SAMPLE, **row}]).status_code, 400)
        self.assertEqual(self.send([SAMPLE] * 1001).status_code, 400)
        self.assertEqual(self.send([SAMPLE], project="missing").status_code, 400)
        self.assertEqual(store.records("paper:"), {})

    def test_edit_authors_clears_stale_structured_creators(self):
        key = self.save(
            {
                **SAMPLE,
                "authors": "Sam Doe",
                "creators": [{"family": "Doe", "given": "Sam"}],
            }
        )
        self.assertIn("creators", library.edit(key, {"year": "2021"}))
        self.assertNotIn("creators", library.edit(key, {"authors": "Jay Doe"}))

    def test_explicit_first_page_doi_only(self):
        self.assertEqual(
            library.doi_hint(
                "Lamp LabDOI: 10.1234/lamp.\n001.\nReferences\nDOI: 10.1234/other"
            ),
            DOI,
        )
        self.assertEqual(
            library.doi_hint("https://doi.org/" + DOI + "\nDOI: " + DOI.upper()), DOI
        )
        for text in [
            DOI,
            "References\nDOI: " + DOI,
            "DOI: " + DOI + "\nDOI: 10.1234/other",
        ]:
            self.assertEqual(library.doi_hint(text), "")

    def test_pdf_after_record_preserves_identity_and_annotations(self):
        data = small_pdf()
        key = self.save()
        store.put("ui:note_" + key, {"text": "draft"})
        response = self.client.post(
            "/api/upload?project=inbox",
            files={"file": ("lamp.pdf", data, "application/pdf")},
        )
        self.assertEqual(response.json()["id"], key)
        self.assertEqual(
            self.client.get(f"/api/paper/{key}/identifier").json()["doi"], DOI
        )
        self.assertEqual(library.save_pdf(data, {}, "renamed")["id"], key)
        self.assertEqual(store.get("ui:note_" + key), {"text": "draft"})
        self.assertEqual(store.paper(key)["year"], "2020")
        self.assertEqual(len(store.records("paper:")), 1)
        self.assertEqual(len(list(store.PDF.glob("*.pdf"))), 1)
        result = self.send([SAMPLE], choices=self.send([SAMPLE]).json()["plan"])
        self.assertTrue(result.json()["saved"][0]["available"])

    def test_pdf_matching_rejects_wrong_or_ambiguous_facts(self):
        data = small_pdf()
        record = store.paper(self.save())
        for change in [
            {"title": "Wrong article title"},
            {"title": "A Timer"},
            {"doi": DOI + "x"},
            {"project": "second"},
            {"archived": True},
        ]:
            self.assertIsNone(
                library.unattached_reference(data, [{**record, **change}], "inbox")
            )
        self.assertIsNone(
            library.unattached_reference(
                data, [record, {**record, "id": "other"}], "inbox"
            )
        )

    def test_pdf_first_missing_metadata_requires_opt_in(self):
        original = library.save_pdf(small_pdf(), {}, "unlabelled")
        key = original["id"]
        library.edit(key, {"authors": "User correction", "tags": ["priority"]})
        item = {
            **SAMPLE,
            "authors": "Other name",
            "creators": [{"literal": "Other name"}],
            "tags": ["external"],
            "volume": 2,
        }
        plan = self.send([item]).json()["plan"]
        self.assertEqual(plan[0]["missing"], ["doi", "volume", "year"])
        self.assertEqual(plan[0]["action"], "existing")
        self.assertEqual(self.send([item], choices=plan).json()["saved"][0]["id"], key)
        self.assertEqual(store.paper(key)["year"], "")
        self.assertEqual(
            self.send([item], choices=plan, fillMissing=True).status_code, 200
        )
        saved = store.paper(key)
        self.assertEqual(saved["year"], "2020")
        self.assertEqual(saved["volume"], "2")
        self.assertEqual(saved["doi"], DOI)
        self.assertEqual(saved["authors"], "User correction")
        self.assertEqual(saved["tags"], ["priority"])
        self.assertNotIn("creators", saved)
        self.assertEqual(
            self.send([item], choices=plan, fillMissing=True).status_code, 409
        )
        self.assertEqual(len(store.records("paper:")), 1)

    def test_different_front_page_doi_does_not_collide_by_title(self):
        library.save_pdf(small_pdf(), {}, "lamp")
        plan = self.send([{**SAMPLE, "doi": DOI + "x"}]).json()["plan"]
        self.assertEqual(plan, [{"action": "new"}])

    def test_local_search_uses_visible_text_only_and_scopes_notes(self):
        key = self.save()
        other = self.save({"title": "Other lamp"}, project="second")
        note = {
            "type": "doc",
            "content": [
                {
                    "type": "paragraph",
                    "content": [
                        {"type": "text", "text": "One "},
                        {
                            "type": "text",
                            "text": "idea",
                            "marks": [
                                {
                                    "type": "link",
                                    "attrs": {"href": "https://example.org/private"},
                                }
                            ],
                        },
                    ],
                },
                {"type": "image", "attrs": {"src": "data:image/png;base64,private"}},
            ],
        }
        for suffix in [key, other, "project_inbox"]:
            store.put("ui:note_" + suffix, note)

        def search(term):
            return self.client.post(
                "/api/match", json={"project": "inbox", "q": term}
            ).json()

        self.assertEqual(search("ONE IDEA"), [{"id": key, "note": True}])
        self.assertEqual(search("private"), [])
        library.save_pdf(small_pdf(), {}, "lamp", key)
        self.assertEqual(search("reading lamp"), [{"id": key, "page": 1}])
        library.edit(key, {"archived": True})
        self.assertEqual(search("one idea"), [])

    def test_invalid_fields_do_not_leave_attachments_or_index(self):
        with self.assertRaises(HTTPException):
            library.save_pdf(small_pdf(), {"entryType": "unrecognized"}, "lamp")
        self.assertFalse(any(store.PDF.iterdir()))
        with store.db() as db:
            self.assertEqual(db.execute("SELECT count(*) FROM pages").fetchone()[0], 0)
