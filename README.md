# PST Lens

Open an Outlook `.pst` archive on your own computer, then browse it like a mail client, search all of it, see where the space goes, and export the attachments in an organized way.

![PST Lens showing a mailbox: folder tree, message list and reading pane](docs/screenshots/mail.png)

<sub>Screenshots use a made-up demo mailbox (`scripts/screenshots/`); no real mail.</sub>

> **Important**
> PST Lens works on **archived Outlook data files** (`.pst` exports and archives), not on a live mailbox or inbox. It never connects to a mail server. It reads the file you choose and never modifies it. It is built and tested for PST files; OST support is experimental.

## Features

### Import
- Imports PST files of several gigabytes. Messages are read one at a time in a background process, so the window stays responsive.
- Shows progress, speed and time remaining while it runs. **Stop** ends the import early and keeps everything read so far.
- Everything goes into one SQLite database file per PST, which you can keep, back up or query with any SQLite tool.
- Optionally **copies attachments into the database**, so it works without the PST. That needs roughly the PST's size again in disk space. Leave it off to keep the database small; attachments are then read from the PST when you open them.

### Browse
- Folder tree, a virtualized message list that stays fast with very large folders, and a reading pane.
- HTML mail is shown safely: scripts are blocked, remote images stay blocked until you click **Load images**, and inline (`cid:`) images are shown.
- **Save as .eml** for any message, including its attachments.

### Search
Full-text search (SQLite FTS5) across subject, sender, recipients, body, attachment names and the text of attached emails.

| Type this | To find |
|---|---|
| `budget report` | both words (each matches as a prefix) |
| `"exact phrase"` | the exact phrase |
| `gas OR power` | either word |
| `-newsletter` | leave out messages with this word |
| `from:alice` `to:bob` | sender, recipient |
| `subject:invoice` `body:refund` `attachment:contract` | a word in one field |
| `has:attachment` `ext:pdf` | messages with attachments, or with a file type |
| `after:2021-01-01` `before:2021-07-01` `on:2021-03-15` | dates |

### Attachments
- A list of every attachment with name, type, size, sender, email and date. Filter by name or type, sort by date, size or name, open a file, or save one, the selected ones, or every matching attachment.
- **Organized export:** save by year/month, by sender, both at once, or all in one folder:
  ```
  By date/2021/03-Mar/2021-03-14 Quarterly report.pdf
  By sender/alice@example.com/2021-03-14 Quarterly report.pdf
  ```
- **Identical files are stored once.** Each attachment gets a SHA-256 fingerprint. A file is written to disk once, and the other places it belongs (for example each sender who sent it) get a hard link that takes no extra space. Drives that can't hold hard links (FAT/exFAT) get no extra entries instead of extra copies.
- **Inline images** such as logos and signature pictures are skipped by default.
- Exporting again into the same folder only adds new files. `attachments-index.csv` lists every attachment with its date, sender, subject, saved location and fingerprint.

![The attachment list with export options](docs/screenshots/attachments.png)

### Insights
- Messages per month, top senders and recipients, a weekday × hour heatmap, largest folders and attachment types. Charts are clickable and jump to the matching mail.
- An **Attachments** section: storage by year, files by size range, types by total size, senders by total attachment size, the largest and oldest attachments, and duplicate files. **Find duplicate attachments** fingerprints every file and shows how much space repeated copies take.
- The summary cards are clickable and open the attachment list. Most charts can also be shown as a table.

| | |
|---|---|
| ![Insights: messages per month, top senders and recipients](docs/screenshots/insights.png) | ![Insights in dark mode: activity heatmap, attachment types, largest folders and attachment storage](docs/screenshots/insights-dark.png) |

### Settings
- **Appearance:** System, Light or Dark. System follows your computer's setting.
- **Language:** English, Français or Español. The whole interface switches immediately, including dates, numbers and file sizes, without restarting. The first time it starts, PST Lens picks French or Spanish if your computer uses one of them, otherwise English.
- Open Settings with the gear button (on the start screen and at the bottom of the sidebar), or with **Cmd+,** on a Mac and **Ctrl+,** on Windows.

### Private by design
Everything runs on your computer. PST Lens makes no network connections of its own, and remote images in mail stay blocked unless you load them.

## Download and install

Download from the [Releases](https://github.com/nanusdad/pst-lens/releases) page:

| System | File |
|---|---|
| Mac with Apple Silicon | `PST.Lens-<version>-arm64.dmg` |
| Mac with Intel | `PST.Lens-<version>.dmg` |
| Windows, installer | `PST.Lens.Setup.<version>.exe` |
| Windows, portable (no install) | `PST.Lens.<version>.exe` |

The builds are not code-signed yet, so the first launch shows a warning:

- **macOS:** open the .dmg and drag PST Lens to Applications. The first time, right-click (or Control-click) PST Lens in Applications and choose **Open**, then **Open** again. If macOS still refuses, go to **System Settings → Privacy & Security** and click **Open Anyway**.
- **Windows:** if SmartScreen says "Windows protected your PC", click **More info**, then **Run anyway**.

### Why the warning, and how to check your download

Code-signing certificates cost money every year, and this is a free side project, so the builds aren't signed yet. The warning means "this app isn't from an identified developer". It doesn't mean anything was found wrong with the app. If you'd rather not take the build on trust:

- **Check the checksum.** Each release includes `SHA256SUMS.txt`. Compare it with your download:
  ```bash
  shasum -a 256 PST.Lens-0.1.0-arm64.dmg          # macOS
  certutil -hashfile "PST.Lens.Setup.0.1.0.exe" SHA256   # Windows
  ```
- **Build it yourself.** The full source is here, and `npm run dist:mac` or `npm run dist:win` builds the installers on your own machine (see [Build from source](#build-from-source)).
- **Watch the network.** PST Lens makes no network connections of its own, which you can confirm with Little Snitch, LuLu or Windows Firewall.

If PST Lens is useful to you, [sponsoring](#support) helps toward the cost of signed builds.

## How to use it

1. Click **Import a PST file…** and choose the file.
2. Choose where to save the database, and whether to copy attachments into it, then click **Start import**.
3. When it finishes, click **Open mailbox**. Pick a folder on the left, or type in the search box.
4. Open **Attachments** to filter and save files. Choose a layout under **Organize** to export organized by date and/or sender.
5. Open **Insights** for the charts. Click any bar, name or card to jump to the matching mail or files.
6. Later, use **Open an imported database…** to open a database again without importing.

## Build from source

Requires Node.js 22 or newer.

```bash
npm install
npm start
```

Installers:

```bash
npm run dist:mac     # .dmg for Apple Silicon and Intel
npm run dist:win     # Windows installer and portable .exe
npm run dist:linux   # AppImage and .deb (configured, not yet tested)
```

The Mac and Windows builds have been made on macOS. Output goes to `dist/`.

## Command-line import

```bash
npm run import -- /path/to/mail.pst /path/to/mail.sqlite [--no-attachments]
```

## Database layout

| Table | Contents |
|---|---|
| `meta` | import details: source PST, counts, status |
| `folders` | folder tree (`parent_id`, `path`, item counts) |
| `messages` | one row per item: subject, sender, display recipients, dates (Unix ms), flags, snippet |
| `message_bodies` | plain text, HTML and transport headers |
| `recipients` | To/Cc/Bcc (`type` 1/2/3), name, email |
| `attachments` | file name, extension, MIME type, size, content ID, SHA-256 fingerprint |
| `attachment_data` | attachment bytes, when copied in |
| `messages_fts` | FTS5 index (`rowid` = `messages.id`) |

Example: the newest messages that mention "invoice":

```sql
SELECT m.date, m.sender_email, m.subject
FROM messages_fts
JOIN messages m ON m.id = messages_fts.rowid
WHERE messages_fts MATCH 'invoice'
ORDER BY m.date DESC
LIMIT 20;
```

## Tests

```bash
npm test                                   # search, translations, attachment export and database tests
PST_TEST_FILE=/path/to/small.pst npm test  # plus an end-to-end import of your file
```

Benchmarks use a generated database of made-up mail (100,000 messages by default, about 1.2 GB, written to your system's temp folder):

```bash
node scripts/bench/make-bench-db.js        # build it
node scripts/bench/bench.js                # time the main queries
```

## Tech stack

Electron · [pst-extractor](https://www.npmjs.com/package/pst-extractor) (pure-JavaScript PST reader) · [better-sqlite3](https://www.npmjs.com/package/better-sqlite3) with FTS5 · [rtf-stream-parser](https://www.npmjs.com/package/rtf-stream-parser) for RTF-only bodies · [iconv-lite](https://www.npmjs.com/package/iconv-lite) · electron-builder. No UI framework.

## Privacy

- PST Lens reads your PST and writes a database and any exported files only to places you choose.
- It sends no telemetry, has no accounts, and does not upload anything.
- The database contains your mail. Treat it with the same care as the PST.

## Support

PST Lens is free and open source. If it saves you time, you can support its development on [GitHub Sponsors](https://github.com/sponsors/nanusdad) or [Ko-fi](https://ko-fi.com/ajzech). Thank you!

## Trademarks

Microsoft Outlook is a trademark of Microsoft Corporation. PST Lens is not affiliated with or endorsed by Microsoft.

## License

[MIT](LICENSE)
