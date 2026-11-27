# PST Explorer (pst2db)

A desktop app that imports an Outlook `.pst` / `.ost` file into a single SQLite database, then lets you browse it like a mail client, full-text search everything, and extract attachments. Everything runs locally; nothing is uploaded.

## Features

- **Import** any size PST/OST. Messages are streamed one at a time in a background process, with a progress bar, speed, time remaining and a Stop button (a stopped import keeps everything read so far).
- **Browse** the folder tree, a fast virtualized message list (handles 100k+ items), and a reading pane that renders HTML mail safely (scripts blocked, remote images blocked until you click *Load images*, inline `cid:` images shown).
- **Search** with SQLite FTS5 across subject, sender, recipients, body, attachment names and the text of attached emails. Syntax:
  - `budget report` both words (prefix match) · `"exact phrase"` · `gas OR power` · `-newsletter`
  - `from:alice` `to:bob` `subject:invoice` `body:refund` `attachment:contract`
  - `has:attachment` `ext:pdf` `after:2021-01-01` `before:2021-07-01` `on:2021-03-15`
- **Attachments** view: filter by name or type, sort by size/date, open, save one, save selected, or save every matching attachment into a folder.
  - **Organize** by year/month, by sender, or both at once (`By date/2021/03-Mar/…` and `By sender/alice@x.com/…`). Files are named `YYYY-MM-DD original name`.
  - **Save identical files once:** every attachment gets a SHA-256 fingerprint. A file is written to disk once; the other places it belongs (for example each sender who sent it) get a hard link, which uses no extra space. Drives that can't hold links (FAT/exFAT) get no extra entries instead of copies.
  - **Skip inline images** (logos, signature pictures) by default.
  - Exporting again into the same folder only adds what's new. `attachments-index.csv` lists every attachment with its date, sender, subject, where it was saved and its fingerprint.
- **Insights**: messages per month, top senders and recipients, a weekday × hour heatmap, attachment types and largest folders. Everything is clickable and jumps to the matching mail.
- **Save as .eml** for any message (with its attachments).
- Option to **copy attachments into the database** (self-contained, about the PST's size again) or leave them in the PST and read them on demand (much smaller database).

## Run from source

Requires Node.js 22+.

```bash
npm install
npm start
```

## Build an installer

```bash
npm run dist:mac     # .dmg for Apple Silicon and Intel (run on a Mac)
npm run dist:win     # .exe installer (run on Windows)
npm run dist:linux   # AppImage + .deb
```

Output goes to `dist/`. Builds are unsigned; on macOS a locally built app opens normally. If you copy the .dmg to another Mac, right-click the app and choose **Open** the first time.

## Command-line import

```bash
npm run import -- /path/to/mail.pst /path/to/mail.sqlite [--no-attachments]
```

## Database layout

| Table | Contents |
|---|---|
| `folders` | folder tree (`parent_id`, `path`) |
| `messages` | one row per item: subject, sender, recipients display, dates (unix ms), flags, snippet |
| `message_bodies` | plain text, HTML and transport headers |
| `recipients` | To/Cc/Bcc (type 1/2/3), name, email |
| `attachments` | file name, extension, MIME type, size, content-id |
| `attachment_data` | attachment bytes (when copied in) |
| `messages_fts` | FTS5 index (rowid = `messages.id`) |
| `meta` | import details: source PST, counts, status |

Example: `SELECT subject FROM messages_fts JOIN messages m ON m.id = messages_fts.rowid WHERE messages_fts MATCH 'invoice' ORDER BY m.date DESC;`

## Tests

```bash
npm test                                  # query-parser tests
PST_TEST_FILE=/path/to/small.pst npm test # plus an end-to-end import
```

## Stack

Electron 45 · [pst-extractor](https://www.npmjs.com/package/pst-extractor) (pure-JS PST reader) · [better-sqlite3](https://www.npmjs.com/package/better-sqlite3) with FTS5 · rtf-stream-parser (RTF-only bodies) · electron-builder. No UI framework.
