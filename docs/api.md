# TextFold local server API

`python -m textfold serve` (and the desktop app) runs a local HTTP server. A running server writes its address to
`server.json` in the data folder (`~/Library/Application Support/TextFold` on macOS, `%LOCALAPPDATA%\TextFold` on
Windows, `~/.local/share/textfold` on Linux, or the clone when run from one; the desktop app picks a free port from
31917, development defaults to 3017):

```json
{"format": "textfold/server", "version": 1, "url": "http://127.0.0.1:<port>", "port": <port>,
 "pid": <pid>, "textfold": "<version>", "started": "<UTC time>"}
```

Everything below is served from that origin. The format of a folded document is described in
[format.md](format.md); notes in [notes-format.md](notes-format.md); the library's folder in
[library-location.md](library-location.md); the browser WebMCP tools in [webmcp.md](webmcp.md).

## Conventions

- **Binding.** Loopback only (`127.0.0.1`). There is no authentication; other processes on the machine can call it.
- **Host.** A request whose `Host` header does not name `localhost`, `127.0.0.1` or `[::1]` (any port) is answered
  `421 {"error": "misdirected"}` (DNS rebinding protection).
- **Origin.** A `POST` with an `Origin` header from any other host is answered `403 {"error": "forbidden"}`.
- **Content types.** JSON replies are `application/json; charset=utf-8`. JSON requests send
  `Content-Type: application/json`. Pages are `text/html; charset=utf-8`.
- **Errors.** Errors are JSON of the form `{"error": "<code or message>"}` with an HTTP status. Some carry extra
  fields (documented per endpoint). An unexpected server exception is `500 {"error": "<message>"}`.
- **Sizes.** JSON request bodies over 12,000,000 bytes are refused with `413 {"error": "too-large"}`. File uploads
  (`/api/files`, `/api/pdfs`, `POST /api/pdf/<id>`) accept at most 100 MiB (`pdf.LIMIT`); larger is
  `413 {"error": "too-large"}`.
- **Unknown routes / methods.** `404 {"error": "not found"}`. Only `GET` and `POST` are served.
- **Document ids** (`<id>`): an arXiv id (`2512.23916`), `pmc<digits>`, `ppr<digits>`, `biorxiv-…`, `medrxiv-…`,
  `wiki-<lang>-<page>`, `gh-<owner>--<repo>`, `web-<host>-<hash>`, `pdf-<16 hex>`, `doc-<16 hex>` (other files read by
  the PDF engine), `md-…` (a Markdown file) or `shared-<12 hex>` (a text received by a link). Invalid shapes are
  rejected or treated as not found.
- **Note kinds** as counted by the server: `ask` (a question), `note` (text the reader wrote), `hl` (a highlight).
- **Times.** Timestamps are UTC. Note timestamps are ISO-8601 strings (`2026-12-18T22:55:42Z`); job and library
  times are Unix seconds (floats).
- **Cache.** Dynamic responses send `Cache-Control: no-store`. Static assets and pictures may be cached.

## Job objects

Generation (`POST /api/generate`), conversion (`POST /api/convert`, uploads), engine installation and reading
records (`POST /api/record`) run as jobs, listed by `GET /api/jobs`.

| Field | Meaning |
| --- | --- |
| `id` | 10 hex characters |
| `kind` | `generate`, `convert`, `install` or `record` |
| `pid` | the document's id (`""` until known for a record/install) |
| `lang` | the target language code (or `null`/`""` for the text's own) |
| `force` | whether `POST /api/generate` asked for every level to be written again |
| `status` | `queued`, `running`, `done`, `error`, `stopped`, or `moved` (the job handed over to `next`) |
| `stage` | current step (`queued`, `fetch`, `ladder`, `links`, `translate`, `done`, `write`, …) |
| `done`, `total` | progress counters (pages, model calls) |
| `error` | error text when `status` is `error` (e.g. `no-model`, `needs-engine`) |
| `log` | the last 40 log lines; repeated lines with only numbers differing are collapsed as `"… (×N)"` |
| `created`, `finished` | Unix seconds (`finished` is `null` while unfinished) |
| `created`→`started` | `started` is set when the job begins |
| `readable` | true when the document can be opened already (its text is stored) |
| `title` | the document's title once known (`name` for a conversion, from the upload) |
| `attach`, `attached` | a PDF uploaded with a reference, and whether it was kept |
| `model` | the resolved model id of a generation |
| `tier`, `replace`, `file`, `name` | a conversion's tier, whether it replaces a stored document, its source path and name |
| `next` | id of the follow-up job when `status` is `moved` |
| `stopping` | true after a stop was requested for a running job |
| `shown` | number of translation sections already displayable |

`GET /api/jobs` returns jobs that are `queued`, `running`, or finished within the last 600 seconds. For a running
`convert`/`install` job it adds `ran` (seconds since start), and for a running conversion also `quiet` (seconds
since the engine last wrote a line).

## Pages and static files

| Method and path | Description |
| --- | --- |
| `GET /` | The landing/library page (HTML) |
| `GET /notes` | All notes of the library in one page (HTML) |
| `GET /usage` | The usage page: tokens by task and by document, newest calls (HTML; reads `GET /api/usage`) |
| `GET /p/<id>` | A document in the reader (HTML). `302` to `/` when the document has no text yet. Marks the document as opened in the library |
| `GET /p/<id>/img/<name>` | A picture kept with the document (`image/png`, `jpeg`, `gif`, `webp`), cached for a day; `404` otherwise |
| `GET /static/<name>` | App scripts and styles (`app.js`, `app.css`, `reader.js`, `reader.css`, `i18n.js`, `tutorial.js`, `webmcp.js`, `notes.js`, `notes.css`, `usage.js`, `usage.css`). With `?v=<sha256 of the file>` the response is cached as immutable for a year; otherwise `no-store` |
| `GET /static/vendor/<path>` | Vendored fonts, KaTeX, PDF.js files under `web/vendor` (whitelisted extensions only), cached for a day |
| `GET /static/news/<name>` | Pictures of What's new under `web/news`, cached for a day |
| `GET /favicon.ico` | `204` with an empty body |

## Library and documents

### `GET /api/papers`

The library's documents, sorted by `updated` descending: an array of

```json
{"id": "2512.23916", "title": "…", "titles": {"zh": "…"}, "authors": ["Chen, Xia"],
 "langs": ["en", "zh"], "updated": 1792000000.0, "notes": 3,
 "added": 1791000000.0, "opened": 1792000000.0, "name": "Smith 2024 review"}
```

Optional fields: `zotero` (`true` when read from a Zotero item), `pending` (`true` when an edited text waits to be
generated again), `shared` (id of the paper a received text first was), `summary` (`{made, notes, texts}` when a
summary of the reader's notes was made), `citekey` (from a linked Zotero item). `name` is present only when the reader
renamed it in the library; `opened` is `null` until first opened. Listing dates newly seen documents.

### `POST /api/papers/delete`

- `{"paper": "<id>"}` — move one document to `papers/.trash` (kept 30 days). Reply: the paper list (as
  `GET /api/papers`). `404 {"error": "no such paper"}`; `409 {"error": "busy"}` while it has a queued/running job.
- `{"papers": ["<id>", …]}` — delete each that can go. Reply:
  `{"papers": [...], "deleted": [ids], "busy": [ids]}`. Unknown ids are ignored.

### `POST /api/papers/restore`

`{"papers": ["<id>", …]}` — restore documents from `papers/.trash` with their folder, name and dates. Reply:
`{"papers": [...], "folders": {...}, "restored": [ids]}`.

### `POST /api/papers/name`

`{"paper": "<id>", "name": "…"}` — the name shown in the library. An empty string or `null` returns to the document's
own title. Reply: the paper list. `404 {"error": "no such paper"}`.

### `GET /api/folders` · `POST /api/folders`

`GET` returns `{"folders": [{"id": "f-3a9c01d2", "name": "Thesis", "parent": "f-…"?}, …], "of": {"<document id>": "<folder id>"}}`.
A folder without `parent` is at the top; `of` lists only documents in a folder.

`POST` applies one change and returns the same shape:

| `op` | Fields | Effect |
| --- | --- | --- |
| `new` | `name`, optional `parent`, optional `papers: [ids]` | Create a folder; move those documents into it |
| `rename` | `id`, `name` | Rename |
| `delete` | `id` | Delete; its documents and subfolders move up to its parent |
| `nest` | `id`, `parent` (`null` for the top) | Move a folder inside another |
| `move` | `papers: [ids]`, `folder` (`null` to move out) | Move documents into a folder |

`400 {"error": "…"}` for an unknown folder, an empty name, a folder inside itself, or an unknown `op`.

### `GET /api/langs`

The languages a text can be read in: `[{"code": "en", "name": "English"}, {"code": "zh", "name": "简体中文"}, …]`,
each by its own name, in the server's language order (`textfold/langs.py`).

### `GET /api/storage` · `POST /api/storage`

`GET` describes where the library lives and any pending move:
`{"backend": "local", "path": "<current library folder>", "pending": "<next folder or empty>", "mode": "copy"|"existing", "error": ""}`.

`POST` schedules or cancels the move performed at the next start (`POST {"path": "<absolute folder>", "mode": "copy"|"existing"}`;
`{"cancel": true}` cancels). Reply: the same status as `GET`. Errors `400 {"error": "…", "code": "…"}` (codes include
`path`, `inside`, `not_empty`, `not_library`, `links`). See [library-location.md](library-location.md).

### `GET /api/text/<id>`

`{"text": "<Markdown>", "original": "<Markdown or null>"}` — the document's text as Markdown, to edit and send back
to `POST /api/import` with `id`; `original` is the text it had when last generated (null when none). `404 {"error": "no text to edit"}`.

### `POST /api/import`

`{"name": "document.md", "text": "<Markdown>"}` stores a new Markdown document; reply `{"paper": "<id>", "title": "…"}`.
Empty text: `400 {"error": "empty"}`; not Markdown: `400 {"error": "not-markdown"}`.

`{"id": "<existing id>", "text": "<Markdown>", "name"?: "…"}` replaces an existing document's text in place:
`{"paper": "<id>", "title": "…", "replaced": true, "pending": [langs waiting to be generated again]}`. `404 {"error": "no such document"}`;
`409 {"error": "busy"}` while it has a queued/running job. Notes are re-anchored, the old text kept as edit history,
and levels are regenerated by a following `POST /api/generate`.

### `GET /api/doc/<id>?lang=<code>`

The document in the TextFold format (`textfold/doc`, version 0 — see [format.md](format.md)), from stored layers
only; no model is called. `lang` defaults to the text's own language. Errors: `404 {"error": "no such paper"}`,
`400 {"error": "unknown language <lang>"}`.

### `GET /api/ids/<id>?u=<unit ids>&s=<section ids>`

What paragraph and section ids name now, comma-separated lists (up to 1000 each):
`{"units": {id: {"here": true} | {"gone": true, "section": "<id or null>"} | {"unknown": true}},
"sections": {id: {"here": true} | {"now": "<id>"} | {"gone": true} | {"unknown": true}}}`.
`404 {"error": "no such paper"}`.

### `POST /api/places`

`{"id": "<document id>", "spans": [[from, to], …]}` (character offsets in `GET /api/text/<id>`) — where each span is
read on the page: `{"places": [{"words": [{"unit": "u3", "tokens": [first, last]}], "at": {"unit": "u3", "token": 4, "after": false}} | {"section": "S2"} | null, …]}`.
`404 {"error": "no text"}`; `400 {"error": "spans: [[from, to], ...]"}`.

### `GET /api/check/<id>`

A page saved from the browser (`snapshot.html`) checked against TextFold's reading of it, for the reader to review:
`{"article", "missing", "missing_eg", "short", "short_eg", "formulas", "formulas_eg", "not_on_page", "not_on_page_eg",
"outside", "outside_eg", "f_page", "f_reading", "edited", "not_folding", "missing_share", "frames", "frames_eg", "fr_page"}`.
`404 {"error": "no page to check against"}` when no page snapshot is kept.

## Notes

### `GET /api/notes`

Every note of the library for the notes page:
`{"papers": {<id>: {"title", "name", "lang", "summary": bool}}, "notes": [<note> + "paper": id, newest first],
"summaries": {<id>: {"title", "made"}}, "used": {"<paper>|<note>": [<record ids>]}}`.
`papers` includes the documents from which a summary was made; `used` names the reading records each note went into.

### `GET /api/notes/<id>`

The reader's notes on a document in the notes format (`textfold/notes`, version 1; see [notes-format.md](notes-format.md)):
`{"format": "textfold/notes", "version": 1, "paper": {"id", "version", "title", "url"}, "notes": [...], …}`.
`404 {"error": "not found"}` for an unknown document.

### `POST /api/notes/<id>`

- `{"op": "put", "note": {...}}` — add a note or replace the one with the same `id` (`id` starts with `n-`, `anchor` is
  an object); the server sets `created`/`updated`.
- `{"op": "delete", "id": "<note id>"}` — remove a note.

Reply: the full notes document. `400 {"error": "bad note"}` for a malformed note; `404` for an unknown document.

### `POST /api/ask`

`{"paper": "<id>", "id": "<note id>", "question": "…", "req"?: "<request id>", "tools"?: bool, "ui"?: "<language code>"}` —
answers a question in that note's conversation and stores the turn. `tools: true` lets an agent on this computer
look it up on the web with its own tools. Reply: the updated note (its `thread` has the new turn).
Errors: `404 {"error": "no such paper"}`, `400 {"error": "no such note"}`, `409 {"error": "stopped"}`,
`502 {"error": "<model failure>"}`.

### `POST /api/ask/stop`

`{"req": "<request id>"}` — a question stopped: its answer, when it arrives, is not stored. Reply `{"ok": true}`.

### `GET /api/jobs`

The jobs list (see the job object above): queued and running jobs, and those finished within the last 600 seconds.

### `POST /api/jobs/stop`

`{"id": "<job id>"}` — stop a job. A queued job is dropped (`status: "stopped"`); a running one is asked to stop
(`stopping: true`, then `status: "stopped"` when it ends: an agent's call under way ends at once, an API's when it
returns). Replies answered before it stays in the cache, so starting it again continues from there. Reply: the job.
`404 {"error": "no such job"}`.

## Generation, conversion and the PDF engine

### `POST /api/generate`

`{"paper": "<reference>", "lang"?: "<code>", "force"?: bool}` — queue a generation job. `paper` is an arXiv id or
link, a PMC/PPR id, a DOI, a bioRxiv/medRxiv/Wikipedia/GitHub/web link, or a stored document's id. `lang` must be a
known language code. Reply: the job. Errors: `400 {"error": "unknown language <lang>"}`,
`400 {"error": "bad-ref" | "no-fulltext" | "no-article"}`.

### `POST /api/convert`

`{"paper": "<pdf-… or doc-… id>", "tier"?: "fast" | "accurate", "lang"?: "<code>"}` — convert a stored PDF or file
again at another tier (default `accurate`), replacing its text; its levels follow. Reply: the conversion job
(with `replace: true`). Errors: `404 {"error": "no such PDF"}`, `409 {"error": "needs-engine"}`. Non-PDF documents
other than pictures are read in the `fast` tier only and refuse `accurate` with 404.

### `GET /api/engine`

Engine status: `{"installed": bool, "path": "<folder>", "version": "4.0.10", "tiers": ["fast", "accurate"],
"supported": bool, "legacy": bool, "bytes": <size when installed>, "pending": [upload ids waiting for the engine]}`.

### `POST /api/engine/install`

Optional `{"path": "<empty absolute folder>"}` chooses where to install. Reply: the install job. Errors:
`409 {"error": "busy"}` when an install is already queued or the engine is installed; `400 {"error", "code"}` for a
refused folder (see [library-location.md](library-location.md) for the same folder rules).

### `POST /api/engine/remove`

Removes the engine and its folder. Reply: engine status. `409 {"error": "busy"}` while an install or conversion is
queued/running.

### `POST /api/files` · `POST /api/pdfs`

Upload a file as raw bytes (not JSON). Headers: `X-Name` (URL-encoded file name, default `document.pdf`),
`X-Lang` (language code), for PDFs also `X-Refs` (URL-encoded JSON array of references such as arXiv ids or DOIs found
in the page). Limit 100 MiB (`413 {"error": "too-large"}`).

Replies:

- A PDF: `{"job": <job>, "via": "online", "ref": "<reference>"}` when it names a paper that can be read online;
  `{"job": <job>, "via": "pdf"}` when converted or read from its own text; `{"paper": "<id>", "job": <job>, "via": "pdf"}`
  when TextFold reads it itself at once; `{"needs": "engine", "upload": "<id>", "name": "…", "engine": {...}}` for a scan
  without the engine (it converts automatically once the engine is installed). Already-stored files return a
  generation job with `via: "pdf"`.
- A saved TextFold page (`id="paper-data"` in the bytes): `{"paper": "<shared-…>", "via": "file"}`.
- Another supported file (Word, PowerPoint, Excel, OpenDocument, RTF, EPUB, HTML, CSV, OFD, picture): `{"job": ..., "via": "file"}`,
  or with TextFold's own reader `{"paper", "job", "via": "file"}`, or `{"needs": "engine", …}`. An already-converted file
  returns a generation job with `via: "file"`.

Errors: `400 {"error": "not-pdf"}`, `400 {"error": "not-supported"}`.

### `GET /api/pdf/<id>`

The document's original PDF bytes (`application/pdf`), fetched and kept on first request. `404 {"error": "no-pdf", "open": "<where the reader can open it>"}`.

### `POST /api/pdf/<id>`

Raw PDF bytes (the reader's own copy) kept as the document's `source.pdf`. Reply `{"ok": true}`. Errors:
`404 {"error": "no such paper"}`, `413 {"error": "too-large"}`, `400 {"error": "not-pdf"}`.

### `GET /api/pdfmap/<id>`

For a converted PDF (`pdf-…`): `{<unit id>: {"page": <1-based page number>, "boxes": [[x0, y0, x1, y1], …]}}`, the
paragraphs' places on the pages. For a received text (`shared-…`): the stored `pdfmap.json` as it came. `404` otherwise.

### `POST /api/pdf-figures/<id>`

`{}` cuts an arXiv paper's drawings out of its PDF (once): `{"cut": <count>}`; `502 {"error": "no-pdf"}` when the PDF
cannot be had. `{"back": true}` puts back the ones the HTML had: `{"cut": 0}`.

## Usage

### `GET /api/usage`

Every model request logged in `usage.jsonl` (`textfold/usage.py`), added up. This is what the `/usage` page shows.

Query parameters (all optional, combined with AND):

| Parameter | Effect |
| --- | --- |
| `task` | Only records of that task (`ladder`, `links`, `ask`, `translate`, `translate_titles`, `relevel`, `record_ask`, `record_digest`, `record_compose`, `test`; records without a task count as `unknown`) |
| `paper` | Only records whose `paper` equals this document id (or reference) |
| `since` | Only records whose `at` is at or after this string: an ISO date (`2026-12-18`) or UTC time (`2026-12-18T02:00:00Z`); compared lexicographically against the record's `at` |

Response:

```json
{
  "totals": {"calls": 4, "ok": 3, "failed": 1, "input": 180, "output": 35, "cache_read": 40, "cache_write": 0,
             "reasoning": 5, "total": 215, "cost": 0.01, "seconds": 3.7},
  "by_task": {"ladder": {"calls": 2, "ok": 1, "failed": 1, "…": "…"}, "translate": {"…": "…"}},
  "by_paper": {"2512.23916": {"calls": 3, "…": "…"}},
  "recent": [{"at": "2026-12-18T02:00:00Z", "task": "ladder", "paper": "2512.23916", "lang": "zh",
              "model": "…", "model_id": "…", "provider": "…", "effort": null,
              "ok": true, "error": null, "seconds": 1.234,
              "input": 120, "output": 30, "cache_read": 40, "cache_write": null, "reasoning": 5,
              "total": 150, "cost": null}]
}
```

- A bucket (`totals`, each value of `by_task` and `by_paper`) has `calls`, `ok`, `failed`, and the sums of `input`,
  `output`, `cache_read`, `cache_write`, `reasoning`, `total`, `cost`, `seconds`. Missing or `null` record values
  add 0. `cost` is rounded to 6 decimals and `seconds` to 2; token fields stay integers.
- `by_task` has an entry for every task in the filtered set (`unknown` for records with no task). `by_paper` has an
  entry only for records with a non-empty `paper`.
- `recent` holds the newest up to 50 matching records, newest first.
- Malformed lines in the log (for instance a half-written last line) are skipped. No log yet gives empty totals,
  empty maps and `[]`.

**Record fields** (one JSON line per real model request):

| Field | Meaning |
| --- | --- |
| `at` | UTC time of the request's end, `YYYY-MM-DDTHH:MM:SSZ` |
| `task` | what the call was for (`ladder`, `links`, `ask`, `translate`, `translate_titles`, `relevel`, `record_ask`, `record_digest`, `record_compose`, `test`, or `unknown`) |
| `paper` | the document id (or reference), or `null` |
| `lang` | the language code the call was made for, or `null` |
| `model` | the model name the provider was given |
| `model_id` | TextFold's catalog id (e.g. `claude/claude-code/sonnet`, `<provider>/<model>`) |
| `provider` | provider or agent label when known, else `null` |
| `effort` | reasoning effort sent, or `null` |
| `ok` | `true` for a reply, `false` for a failed request |
| `error` | the failure message (first 300 characters) when `ok` is `false`, else `null` |
| `seconds` | request duration, 3 decimals |
| `input`, `output`, `cache_read`, `cache_write`, `reasoning`, `total` | token counts as reported by the backend, or `null` when it reported none (e.g. Codex and Antigravity CLI) |
| `cost` | cost in USD only when the provider reports it (OpenRouter `usage.cost`, Claude Code/CodeBuddy `total_cost_usd`, Pi `usage.cost.total`); otherwise `null` |

A reply served from the local cache writes no record. A request that fails writes one with `ok: false` and `null`
tokens. When a reasoning level is refused and the call is retried without it, both requests are recorded (the first
failed, the second with `effort: null`).

**Where the log is.** By default `usage.jsonl` in the data folder (`store.DATA`: the clone's root when run from
source, the system app-data folder for an installed or desktop build). `TEXTFOLD_USAGE_LOG` names another file (tests
use this). There is no endpoint to edit or clear the log; the file is plain JSONL and may be managed by hand.

## Translations and corrections

### `GET /api/translation/<id>?lang=<code>&unit=<unit id>&sents=0,1&section=<section id>`

A translation as editable text, plus where the selected sentences are in it:
`{"text": "<Markdown>", "at": [from, to] | null}`. `sents` is a comma-separated list of sentence indices in that unit;
if no unit is given and a section is named, `at` covers the section's title. Errors: `404 {"error": "no such paper"}`
or `404 {"error": "…"}` when there is no such translation/unit.

### `POST /api/translation/parts`

`{"id": "<id>", "lang": "<code>", "units": [ids], "chunks": [ids]}` — the translation as it is being made, minus the
parts the page already has: `{"units": {...}, "chunks": {...}, "title": "…", "partial": bool, "version": "…"}`.
With no translation stored yet: `{"units": {}, "chunks": {}, "title": null, "partial": true}`. Bad id/lang:
`404 {"error": "no such paper"}`.

### `POST /api/translation`

`{"id": "<id>", "lang": "<code>", "text": "<edited translation>", "relevel"?: bool}` — keep a translation as the
reader edited it; `relevel: true` marks changed paragraphs to have their levels written again at the next generation.
Reply: `{"changed": <count>, "relevel": <count>}`. Errors: `404 {"error": "no such paper"}`,
`409 {"error": "busy"}`, `400 {"error", "line", "want", "got"}` when the text does not read back one-to-one.

## Reading records

### `GET /api/record/templates?ui=<code>`

Ways to write from notes: the three built in (`recap`, `themes`, `related`) then the reader's own:
`[{"id": "recap", "name": "…", "own": false}, …, {"id": "t-…", "name": "…", "prompt": "…", "own": true}]`.
`ui` is an interface language code, default `en`.

### `POST /api/record/templates`

`{"op": "put", "id"?: "<t-…>", "name": "…", "prompt": "…", "ui"?: "<code>"}` stores or updates one of the reader's
own templates; `{"op": "delete", "id": "<t-…>", "ui"?: "<code>"}` removes one. Reply: the updated template list.
`400 {"error": "a template needs a name and what to write"}`.

### `POST /api/record/raw`

`{"items": [{"paper": "<id>", "note": "<note id>"}, …], "ui"?: "<code>"}` — the notes as Markdown for Obsidian, no
model call: `{"name": "<file name>", "text": "<Markdown>"}`. `400 {"error": "…"}` when no notes are found.

### `POST /api/record`

`{"items": [{"paper": "<id>", "note": "<note id>"}, …], "ui"?: "<code>", "kind"?: "digest" | "ask" | "template", "question"?: "…", "template"?: "<template id>"}`
makes a document of the library from those notes, in the records folder, as a job (the job is returned with
`kind: "record"`, `status: "running"`, and `status: "done"` with `pid` and `title` when finished). `digest` is the
overview (without a model, the notes alone); `ask` answers `question`; `template` writes as the template asks
(`template: "recap"` is the overview). Errors: `400 {"error": "…"}` (no notes, unknown template),
`503 {"error": "no-model"}` for `ask`/`template` without a model.

### `GET /api/record/<id>/obsidian`

The same record as Markdown for Obsidian, as it was made: `{"name": "<file name>", "text": "<Markdown>"}`.
`404 {"error": "no such record"}`.

## Export and sharing

### `POST /api/export`

`{"paper": "<id>", "lang"?: "<code>", "langs"?: "current" | "all", "kinds"?: ["hl", "note", "ask"], "pdf"?: bool}` —
the document as one HTML file (`text/html; charset=utf-8`). `lang` defaults to the text's own language;
`langs: "current"` includes only that language's levels, anything else all of them. `kinds` chooses which notes are
included. `pdf: true` embeds the original PDF (with PDF.js) for the side-by-side view. `404 {"error": "no such paper"}`.

### `POST /api/share`

Same body as `/api/export`, plus `"name"?: "<page name>"`. Creates a share link (14 days):
`{"id", "url", "expires"}`. If the PDF is over 10 MB it is left out of the page and the reply adds
`"pdf_left_out": {"mb": <size>, "open": "<where to open it>"}`. Errors: `404 {"error": "no such paper"}`, or
`{"error": "<code>"}` with the share server's status (`too-big` 413, `old-version`/`not-release` 409, `limit` 429,
`offline`/`bad-answer` 502).

### `GET /api/shares?paper=<id>`

The links made here that still open (for one document when `paper` is given), newest first:
`{"links": [{"id", "url", "expires", "paper", "title"}], "pdf": {"mb": <size or null>, "over": bool, "open": "<url>"} | null}`.
`pdf` describes the document's stored original PDF when `paper` is a stored document.

### `POST /api/share/revoke`

`{"id": "<link id>"}` — take a link down. Reply `{"removed": "<link id>"}`. Errors `{"error": "<code>"}` with the
share server's status (`no-such-link` 404, `offline` 502).

### `POST /api/receive`

`{"link": "https://…/s/<id>"}` — bring a text shared by a link into the library:
`{"paper": "shared-…", "title": "…"}`. Errors: `{"error": "not-shared"}` (400) for anything that is not a share link
of TextFold's share server; `{"error": "<code>"}` with its status when the link is gone, offline or too big.

## Models, agents, providers and settings

### `GET /api/models` · `GET /api/settings`

Both return the same payload (saved configuration and last discovery results; no service is probed):

```json
{"models": [{"id", "name", "kind": "agent"|"api", "group", "efforts": [], "defaultEffort"}],
 "selected": "<model id or null>", "selectedName": "…", "askModel": "…|null", "askEffort": "…|null", "askName": "…",
 "efforts": {"<model id>": "<effort>"}, "bridge": {"running": bool, "…": "…"},
 "discovery": {"refreshing": bool, "ready": bool, "error": "…"},
 "agents": [{"runtime", "label", "binary", "path", "version", "runnable", "error", "models": <count>}],
 "scanning": bool, "scannedAt": <time or null>,
 "customAgents": [{"key", "name", "command", "protocol", "models": [ids]}],
 "protocols": {"claude-code": "Claude Code", "codex": "Codex", "pi": "Pi", "agy": "Antigravity"},
 "providers": [{"key", "name", "source", "base", "protocol", "preset", "models": [ids], "hasKey": bool}],
 "presets": [{"id", "name", "base", "…": "…"}],
 "useThoughtdagEnv": bool, "thoughtdagEnv": bool,
 "pdfTier": "fast"|"accurate", "pdfOnline": bool, "engine": {...}, "storage": {...},
 "arxivSource": "html"|"ar5iv"|"pdf", "lang": "<code>"|null}
```

`lang` is the reader's interface language as the page last saved it (`null` until it has).

### `POST /api/models/select`

- `{"model": "<id>", "effort"?: "<effort>"}` — the model generations use, and optionally its reasoning effort
  (`null` clears a saved effort on this model).
- `{"task": "ask", "model": "<id or null>", "effort": "<effort or null>"}` — the model questions are answered with
  (`null`: the same as generations) and its reasoning effort.

Reply: the models payload.

### `POST /api/models/refresh`

Starts one shared background refresh of local model services (Ollama, the ChatGPT bridge); poll `GET /api/models`
for `discovery.refreshing` and `discovery.error`. Reply: the models payload.

### `POST /api/settings`

Updates any of: `{"lang": "<code>"}` (must be a known language, else `400 {"error": "unknown language <lang>"}`),
`{"use_thoughtdag_env": bool}`, `{"pdf_tier": "fast"|"accurate"}`, `{"pdf_online": bool}` (false: a PDF is read from
itself, not from the paper online it names), `{"arxiv_source": "html"|"ar5iv"|"pdf"}`. Note `pdf_tier` and
`arxiv_source` values not in their sets are ignored. Reply: the models payload.

### `POST /api/settings/test`

`{"model"?: "<id>"}` or `{"task": "ask"}` — one tiny model call (`task: "test"` in the usage log). Always `200`:
`{"ok": true, "model": "<id>", "seconds": <n>}` or `{"ok": false, "error": "<message>"}`.

### Agents

- `POST /api/agents/scan` — look for agents again (also done at startup). Reply: the models payload.
- `POST /api/agents/probe` — `{"command": "…", "protocol"?: "claude-code"|"codex"|"pi"|"agy"}`: a custom agent's
  program, version, protocol and models: `{"path", "version", "protocol", "models": [{"id", "name", "efforts"}], "error"}`.
  Errors: `400 {"error": "<message>"}`.
- `POST /api/agents/save` — `{"key"?: "…", "name"?: "…", "command": "…", "protocol": "…", "models": [{"id", "name"?, "efforts"?}] | ["<id>", …]}`:
  save a custom agent (a `key` is made from the name for a new one; a key travels with edits). Reply: models payload.
  `400 {"error": "a custom agent needs a command and the agent it speaks as"}`.
- `POST /api/agents/remove` — `{"key": "…"}`. Reply: models payload.

### Providers

- `POST /api/providers/probe` — `{"base": "<url>", "api_key"?: "…", "key"?: "<existing provider key>", "preset"?: "<preset id>", "minted"?: bool}`:
  the provider's `/models`. Reply `{"models": [{"id", …}], "picked": [<model ids>], "recommend": [ids]}`.
  `api_key` overrides `key`; `minted` uses the key just obtained by OpenRouter's OAuth flow. Presets with a fixed model
  list (Anthropic, MiniMax) return it without a request. Errors `400 {"error": "<message>"}`.
- `POST /api/providers/save` — `{"key"?: "…", "preset"?: "custom", "name"?: "…", "base": "<url>", "api_key"?: "…", "minted"?: bool, "models": ["<id>", …]}`:
  save a provider (at most 12 providers, 60 models each). Reply: models payload.
- `POST /api/providers/remove` — `{"key": "…"}`. Reply: models payload.

### ChatGPT bridge and OpenRouter

- `GET /api/bridge` — the local ChatGPT bridge (`127.0.0.1:10531`): `{"running": true, "models": [ids]}` or
  `{"running": false, "node": bool, "codexLogin": bool, "login"?: "<url>", "error"?: "<message>"}`.
- `POST /api/bridge/start` — start the bridge detached (polls may follow). Reply: the bridge status.
  `400 {"error": "Node.js (npx) was not found on this computer"}`.
- `POST /api/openrouter/start` — `{"back"?: "/path", "desktop"?: bool}`: reply `{"url": "<OpenRouter consent URL>"}`.
  `back` is where the browser returns after consent; `desktop` has the app wait for the key instead.
- `GET /oauth/openrouter?code=<code>` — OpenRouter's return address: exchanges the code (OAuth PKCE) for a key and
  answers an HTML page that redirects to `back#or-minted` or `#or-failed=<error>`. If `GET /api/openrouter/minted`
  is polled by the app, the key is handed over there: `{"minted": bool}`.

### What's new

- `GET /api/whatsnew` — `{"version": "<current>", "updated": bool, "news": [<release entries since last seen>], "last": <newest release entry>}`.
- `POST /api/whatsnew` — `{"seen"?: "<version>"}` (default the current version) marks a release as shown:
  reply `{"ok": true}`.

## Zotero

Zotero Desktop's local API (`localhost:23119`, read-only, enabled inside Zotero). A missing or disabled Zotero is
`503 {"error": "zotero-off" | "api-off"}`; bad parameters are `400 {"error": "<code>"}`.

- `GET /api/zotero` — `{"ok": bool, "library": "<chosen lib id>", "libraries": [{"id": "users/0", "name": "", "items": <n>?}, {"id": "groups/<id>", "name": "…", "items": <n>}, …]}`,
  or with `ok: false` also `"error"`.
- `GET /api/zotero/collections?lib=<users/0|groups/<id>>` — the library's collections, flat, sorted by name:
  `[{"key", "name", "parent": "<key or empty>", "items": <count>}]`.
- `GET /api/zotero/items?lib=…&collection=<key>&q=<search>` — top-level items of a collection or the library (or
  search by title/creator/year, `q` up to 200 characters). Each item has `key`, `type`, `title`, `authors`, `year`,
  `doi`, `arxiv`, `citekey`, `file`, `children`, plus `paper` (the id of the document it became here, or `""`).
- `POST /api/zotero/library` — `{"library": "users/0" | "groups/<id>"}`: choose the library to browse. Reply: status as `GET /api/zotero`.
- `POST /api/zotero/read` — `{"item": "<lib>/<key>", "lang"?: "<code>"}`: read an item by its best source. A paper
  online replies `{"ref": "<paper id>", "title": "…"}`; a file replies as `POST /api/files` would, plus `"name"`.
  Errors: `503`, `400 {"error": "no-file" | "no-fulltext" | "bad-library" | "bad-item" | "bad-ref"}`.
