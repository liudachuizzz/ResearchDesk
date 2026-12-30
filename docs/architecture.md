# Architecture and data flows

[Home](../README.en.md) · [Chinese user guide](guide.md)

## Process boundaries

The browser or Windows WebView2 window loads a React application from a loopback FastAPI process. The server validates the local Host and Origin, rejects cross-site requests and requires a custom request header on writes. This is a single-user desktop tool. It has no user authentication and assumes a trusted operating-system account. Keep the port private. Do not put it behind a public proxy.

| Boundary | Code | Data |
| --- | --- | --- |
| Desktop | [launcher](../desktop/Launcher.cs), [window](../desktop/WebShell.cs), [server](../server/desktop.py) | A per-library activation event prevents duplicate windows. The packaged server binds its own loopback socket and exits when the parent pipe closes. The WebView2 profile and extracted runtime live in the private cache. |
| Personal library | [store](../server/store.py), [library](../server/library.py) | SQLite records and a page index, original files in `pdf/`. A new database starts with a single empty topic. Starting an existing database preserves the user's graph and notes. References match by normalized DOI or URL. Optional per-topic terminology lives under `data/glossaries/` in the private data directory. |
| Interactive example | [demo](../src/demo.jsx), [fictional data](../src/sampleData.js) | A separate React context holds fresh in-memory records. The example reuses the timeline and graph. It has no account route, upload action or database writer. Closing the dialog discards changes. Explicit exports create local files. |
| Reading tools | [reader](../src/reader.jsx), [notes](../src/notebook.jsx), [board](../src/board.jsx) | Page-relative ink, highlights, rich-text documents and drawing scenes. Embedded images live in local records. |
| Search and downloads | [library](../server/library.py), [extensions](../server/extensions.py) | Explicit scholarly queries and DOI lookups go to the selected providers. Automatic PDF retrieval accepts a limited list of HTTPS hosts. Other files can be attached manually. |
| Identity and routing | [accounts](../server/accounts.py), [selector](../src/models.jsx) | Each model request selects a profile, model and optional reasoning effort. The application database keeps the selection and non-secret display metadata. Extra CLI login folders and protected Windows credentials live under `accounts/`. Unremembered API keys live in process memory. |
| Model calls | [assistant](../server/assistant.py), [projects](../server/projects.py) | Selected page text, glossary and permitted diagram crops, paper evidence context, chat context, or selected Python sources and graph edits travel to the configured provider after confirmation. Treat external documents as untrusted input. |
| Translation | [reading order](../server/reading.py), [figure detection](../server/figures.py), [local OCR](../server/ocr.py), [review](../server/translation.py), [PDF](../server/translated_pdf.py), [math](../server/mathpdf.py) | Text boxes, optional context, translations, corrections and one previous revision per page. A conditional transaction rejects stale edits. PDF generation is local. |
| Versions | [projects](../server/projects.py) | A reviewed file selection becomes a private snapshot under `projects/`. Static parsing never imports the selected project. Proposed source is syntax checked and displayed as a unified diff. |
| Training | [jobs](../server/jobs.py), [worker](../server/worker.py) | Each run has a source copy, command specification, status, console log and environment report. Metrics are parsed from recent log lines. The worker serializes jobs per working root. It does not isolate the operating system. |
| Remote host | [remote](../server/remote.py) | SSH host keys are pinned. Passwords and private key contents are not saved to the application database. Remote paths, usernames and host keys are stored. A connected SSH session is kept in memory. |
| Recovery | [backup](../scripts/backup.py) | SQLite online snapshot plus local documents and run files. The archive excludes `accounts/`, temporary files, exports and dependency caches. Reconfigure profiles after recovery. It contains private information and may include remote paths. |

Model integrations are optional. The CLI uses a fresh working directory, read-only sandbox and ephemeral execution. Never rely on model instructions to contain untrusted code. Only run reviewed sources in an environment you control. Review logs, package listings, exported notes, metadata and filenames before sharing them.

## Translation and accounts

- The default Codex profile uses the local CLI login. Additional profiles use separate `CODEX_HOME` directories. Model discovery calls `account/read` and `model/list` and only passes a masked identity to the UI. Reasoning levels follow each model's advertised capabilities when available. The CLI uses `--effort` for explicit selections. The CLI handles authentication. The app does not import browser cookies.
- Compatible endpoints support `/models` and `/chat/completions`, receive `reasoning_effort` for explicit selections, use HTTPS except for loopback HTTP, and do not follow HTTP redirects. Creating an API profile requests its model list. A manually entered model can still work if discovery is unavailable. Token storage is session-only by default. Windows users can opt into user-scoped DPAPI. An unavailable profile fails the operation.
- Built-in translation sends the paper title, page number, selected text and glossary. By default it includes up to 360 characters each from the preceding and following pages. This option can be turned off. A partial retry can include up to four short excerpts from the same page. The [figure detector](../server/figures.py) locates vector labels and optionally runs Tesseract locally on raster regions. When confirmed, up to four complex diagram crops per page can accompany text, using PNG attachments on the CLI or inline image data in Chat Completions. Full-page scans use local OCR. Disable figure sharing in Preferences for a text-only workflow. Model-proposed boxes must be inside a crop and avoid existing text. The built-in request omits the PDF file and workbench ink and notes. Visible content within a crop may include annotations baked into the source material. The optional external pdf2zh integration uses its own configuration and can process the entire file.
- [Batch translation](../src/translationTasks.js) keeps a confirmed model selection while the workbench stays open. It prioritizes the current page and saves each result transactionally. An interrupted batch can resume from the saved pages. A missing segment can trigger one text-only repair request. A [temporary CLI call](https://developers.openai.com/codex/noninteractive/) leaves no normal resumable session in Codex. The workbench stores chat by topic and translations by paper and page. Provider usage, logs and retention are separate.
- The [parallel reader](../src/parallel.jsx) composes a transparent Chinese layer over the original PDF.js canvas. The layout exporter reuses the same layer in paired, alternating and Chinese-only copies. The original text layer can remain accessible. This is a reading aid, unsuitable for redaction. Annotations, signatures, forms, links and reading order may change in derived files. Use the source copy for verification. Local math rendering uses [Matplotlib text paths](https://matplotlib.org/stable/api/textpath_api.html) with external TeX disabled. Complex regions can be left intact, with translations on supplemental pages.

## Components

The [Windows build](desktop.md) bundles the [CPython embeddable distribution](https://www.python.org/downloads/windows/) and [WebView2 SDK](https://www.nuget.org/packages/Microsoft.Web.WebView2/). It uses the installed WebView2 runtime, optional [Tesseract](https://github.com/tesseract-ocr/tesseract) and local fonts. [Build steps](../scripts/build_desktop.py) include SDK notices, wheel licenses and the generated UI license file.

The application is built on [React](https://react.dev/), [Vite](https://vite.dev/), [FastAPI](https://fastapi.tiangolo.com/), [Uvicorn](https://www.uvicorn.org/) and SQLite. [PDF.js](https://github.com/mozilla/pdf.js), [pdfplumber](https://github.com/jsvine/pdfplumber), [Matplotlib](https://matplotlib.org/), [pypdf](https://github.com/py-pdf/pypdf), [pypdfium2](https://github.com/pypdfium2-team/pypdfium2) and [ReportLab](https://www.reportlab.com/) handle PDF workflows. [Tiptap](https://github.com/ueberdosis/tiptap), [KaTeX](https://katex.org/), [Excalidraw](https://github.com/excalidraw/excalidraw), [Cytoscape.js](https://js.cytoscape.org/), [React Flow](https://reactflow.dev/) and [Lucide](https://lucide.dev/) support editing and visualization. [Paramiko](https://www.paramiko.org/) provides SSH and SFTP.

[PDFMathTranslate](https://github.com/Byaidu/PDFMathTranslate), [Tesseract](https://github.com/tesseract-ocr/tesseract), the model provider and PyTorch are optional external tools. They are installed separately and have their own requirements and terms. Dependency versions are recorded in [package-lock.json](../package-lock.json) and [requirements.lock](../requirements.lock). The Apache-2.0 license in this repository covers the project's own source.

## Verification

```sh
python -m pip install -r requirements-dev.txt
npm ci
npm run build
npm test
```

Run these commands inside a virtual environment. Fixtures use generated PDFs, synthetic programs and a temporary loopback SSH server. The Windows fixture emulates a POSIX background launch while running the real worker subprocess. A passing test does not establish connectivity to a particular cloud instance or provider. The external pdf2zh adapter requires an independently configured service. The built-in layout exporter runs offline. See the [verification report](verification.md).
