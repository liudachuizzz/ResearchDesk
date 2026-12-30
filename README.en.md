# ResearchDesk

[简体中文](README.md) · [Workflow guide in Chinese](docs/guide.md) · [Architecture and data flows](docs/architecture.md) · [Apache-2.0](LICENSE)

ResearchDesk is a personal research workspace that runs on your computer. Connect papers across fields, annotate a passage, sketch a model change, inspect the Python diff, then compare runs locally or over SSH. The interface is Chinese-first with English navigation and core controls. Some guidance and messages remain in Chinese.

Start with an empty library. Choose **Import** to add your PDFs or **Discover** to search by DOI, title or author. Choose **Import references** for BibTeX, BibLaTeX, RIS or CSL JSON from Zotero. Preview duplicates before importing. The application keeps your library in a separate local data folder.

**Try the interactive demo** from an empty library or from Preferences. The five fictional reading-lamp studies illustrate how a method evolves, how a dataset is reused and how a baseline differs from an extension. Edit a record, drag a node or draw a link. Changes stay in memory until you exit. The demo works without an AI account.

![Fictional reading-lamp graph with extensions, shared data and baseline comparisons](docs/demo-graph.jpg)

## Install

On Windows x64, run a local build of `ResearchDesk.exe` to open a dedicated window. The app includes its own Python runtime and the built UI. It requires .NET Framework 4.8 and WebView2. After installing the dependencies below, run `python scripts/build_desktop.py` and `python scripts/smoke_desktop.py` in the virtual environment. The default output is `ResearchDeskApp/ResearchDesk.exe` beside the checkout. Use `desktop/CreateShortcut.ps1` for a desktop icon. See [desktop setup](docs/desktop.md).

Use Python 3.13 and Node.js 24 for the tested setup. Place the checkout on a drive with room for your papers and training outputs. Windows users can double-click [Start.cmd](Start.cmd). The first run installs dependencies and builds the web app. Leave the terminal open while using the app. Run `Start.cmd --no-open` to skip opening a browser.

Manual installation on macOS or Linux uses a virtual environment.

```sh
python3 -m venv .venv
. .venv/bin/activate
python -m pip install -r requirements.txt
npm ci
npm run build
python -m server
```

Open [127.0.0.1:8726](http://127.0.0.1:8726/). Press Ctrl+C in the terminal to stop the web service. Run the install and build steps again after updating the checkout. [requirements.lock](requirements.lock) records the Windows Python 3.13 environment.

## Library

Organize papers in nested collections, filter by multiple tags and save searches. Select several rows to file, tag or cite papers together. The right pane shows the current record and its notes. Highlights can become quotations with links back to the original PDF page.

Use **Cite** for GB/T 7714—2015, IEEE or APA 7 in plain text. Exchange records as BibTeX, RIS or CSL JSON. **Share** saves a local HTML reading list with references and source links. Include individual highlights and comments only if desired. There is no automatic upload, group sync or word processor integration. See the [library guide in Chinese](docs/library.md) and [citation software and style credits](public/csl/NOTICE.txt).

![An example collection of five fictional reports with filters, a sortable table and details](docs/demo-library.jpg)

## Try it

1. Use the initial empty topic or create your own. Drop PDFs into **Import**. Open the pencil in the details panel to add tags, study notes, dates and evidence pages.
2. Link an existing paper into another topic to share the PDF and notes while keeping a separate graph. Arrange methods, citations, datasets and hypotheses in the graph. Switch between formal publication year and earliest documented public release. Filter edges by type or follow a link to the source page. Highlight or ink a PDF, write notes with images and LaTeX, and turn selected text into an idea. The whiteboard supports freehand drawing.
3. Choose an [account and model](http://127.0.0.1:8726/#models) in the header and set reasoning effort. The reader pairs the original PDF with a layout-preserving Chinese page, including labels inside diagrams. Approve a page or an entire paper once. The app reads text locally first and can send selected figure crops to the chosen model. Turn this off in Preferences to send text only. Leave the workbench open while switching papers or taking notes. Export paired pages, alternating pages or Chinese pages. The optional review tab supports selective retries and revision recovery.
4. Choose **Model designer** and create a PairLab example, or select files from a trusted Python project. The importer statically inspects modules and simple forward calls. Check inferred edges before editing. Change a node, answer up to three model questions and inspect the proposed diff. Saving creates another snapshot. Execution requires a separate confirmation.
5. Select a Python interpreter with PyTorch for PairLab. Try ReLU and GELU with the same seed and compare the recorded metrics. This is a synthetic software test. For a remote run, verify the SSH fingerprint independently, select your environment and review the transfer manifest before submission.

![A timeline of fictional studies showing the selected method, changes and limitations](docs/demo-timeline.jpg)

## Configuration and limits

| Variable | Purpose |
| --- | --- |
| `RESEARCHDESK_HOME` | Private data folder outside the repository. Defaults to `ResearchDeskData` beside the checkout. |
| `RESEARCHDESK_PORT` | Loopback HTTP port, default `8726`. |
| `RESEARCHDESK_TESSERACT` | Optional Tesseract executable with English language data for bitmap labels and local scan recognition. |
| `RESEARCHDESK_CODEX` | Optional Codex executable path. Otherwise the app looks on PATH. Sign in to the CLI first if you choose this provider. |
| `RESEARCHDESK_API_BASE`, `RESEARCHDESK_MODEL`, `RESEARCHDESK_API_KEY` | Chat Completions base URL including the version path, model ID and optional bearer token. |
| `OPENALEX_API_KEY` | Optional key for scholarly search. |
| `RESEARCHDESK_PDF2ZH`, `RESEARCHDESK_PDF2ZH_SERVICE` | Optional separate pdf2zh executable and service name. The built-in translation panel works independently. |

Chat history is stored locally by topic. Translations are saved by paper and page. The CLI uses [ephemeral execution](https://developers.openai.com/codex/noninteractive/) for each request. Provider usage and retention policies still apply. The built-in Codex profile follows the CLI login. Additional profiles use independent sign-in folders. For Chat Completions services, choose a model from the provider or enter its ID. Use HTTPS for remote APIs. The app can retain a key in memory until shutdown or, on Windows, protect it with user-scoped DPAPI. The backup excludes the accounts folder. Sign in again after restoring a backup. Layout copies may still contain the original text layer.

Use this single-user tool on a trusted local machine. External queries, selected model inputs and SSH transfers can leave it. Model usage and GPU leases may incur costs. Review the [data flows](docs/architecture.md) before handling confidential material. Training runs with the target user's privileges. Review code first. A separate working directory is not a security sandbox. Check the provider console for billing and shutdown status.

## Back up and test

Stop edits and running jobs before executing `python scripts/backup.py`. The resulting private ZIP contains a SQLite snapshot and local documents, code and run files. To restore, extract your own trusted backup to a new directory and point `RESEARCHDESK_HOME` at it before launching. Copy remote artifacts separately.

With the virtual environment active, run `python -m pip install -r requirements-dev.txt` and `npm test`. The [verification notes](docs/verification.md) describe automated coverage and integration limits. The tests include a local SSH/SFTP fixture. They require neither real credentials nor rented GPUs.

The application source is available under [Apache-2.0](LICENSE). [Third-party libraries](docs/architecture.md#components), papers, models and datasets retain their own licenses.
