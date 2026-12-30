<p align="center"><img src="static/bird.svg" width="112" alt=""></p>
<h1 align="center">Xiaomaque · 小麻雀</h1>

<p align="center"><strong>Xiaomaque is a self-hosted Markdown notebook for one person.</strong><br>
Import a Yuque Exporter archive, edit your notes in a browser, and choose which notebooks an AI assistant can read.</p>

<p align="center">
  <a href="README.md">中文</a> ·
  <a href="#quick-start">Quick start</a> ·
  <a href="#import-from-yuque">Import from Yuque</a> ·
  <a href="#choosing-a-note-taking-tool">Compare tools</a> ·
  <a href="#give-an-ai-assistant-read-only-access">AI access</a> ·
  <a href="#performance">Performance</a>
</p>

![A birdwatching note in Xiaomaque](docs/images/reading.png)

The interface and detailed guides are in Chinese. The steps below include the labels you’ll see on screen.

## Will importing the same note again overwrite my edits?

**When Xiaomaque recognizes the same note, it keeps your edits and stores the latest import separately.** Reading and search use your edited version. If you’ve never edited the note, you’ll see the new import.

Suppose you added “Try shooting into the light next time” to a birdwatching note. A week later, the copy you export from Yuque includes a new sentence, “I photographed three sparrows this week.”

After importing it, open **Version history (版本历史) → Latest import (当前来源)**. The [comparison view](docs/images/compare.png) highlights both changes. Copy any lines you want into your version. Xiaomaque leaves the two versions separate and never writes back to Yuque.

[Try the sample files](#try-two-imports) · [How matching works](docs/migrate.md#重导后怎么知道是同一篇)

## Choosing a note-taking tool

| Task | Another open-source option | When to choose Xiaomaque |
| --- | --- | --- |
| Save articles and images from Yuque | [Yuque Exporter](https://github.com/Clov614/yuque-exporter) downloads them to your computer. | If you also need to check for missing images, Xiaomaque lists the affected notes together. |
| Import a folder of Markdown files | [Joplin](https://joplinapp.org/help/apps/import_export/) preserves folders as nested notebooks. | If you regularly import the same Yuque documents, Xiaomaque can match their IDs and preserve your edits. |
| Manage Markdown on a server | [SiYuan](https://github.com/siyuan-note/siyuan) lists Markdown file import as a limitation of its Docker deployment. | If you want to upload several Markdown files directly from a browser, Xiaomaque supports batch uploads. |
| Limit what AI can read | [Trilium Notes](https://github.com/TriliumNext/Trilium/blob/main/docs/User%20Guide/User%20Guide/AI/MCP.md) lets you exclude notes with a label. | If different assistants need access to different notebooks, give each client its own permissions. |
| Revisit old notes | [Memos](https://github.com/usememos/memos) organizes notes on a timeline. | If you remember where you filed an article, browse the folder tree from the export. |
| Move existing documents to a web app | [Docmost](https://github.com/docmost/docmost) imports formats including Markdown, HTML and ZIP. | If you already have a Yuque `.lakebook` archive, you can upload it directly to Xiaomaque. |

Your phone and computer connect to the same server through a browser. You manage your own backups. Xiaomaque has no offline client, end-to-end encryption or real-time collaboration.

## Give an AI assistant read-only access

Suppose you keep separate notebooks for travel and a private journal. You want help finding a hotel policy while keeping your journal private.

1. Go to **Settings (设置) → AI access (AI 接入) → New key (新建密钥)**. Name the client and select only Travel (旅行).
2. Enable full-text search (全文检索) and reading (读取正文). Leave all write permissions off. Click **Generate key (生成密钥)** and save the key.
3. [Connect your client](docs/mcp.md) and try a question like this one.

> Did the hotel I stayed at in Hangzhou offer luggage storage? Give me the note title and quote the relevant sentence.

This key also covers future notes in Travel. It cannot read your journal or edit travel notes. Revoking the key stops future access. The client may retain information it already received.

Xiaomaque charges no connection or usage fees. Your model, client or hosting provider may charge separately.

<sub>AI clients connect through the Model Context Protocol (MCP). [Permissions](docs/mcp.md#先选范围再选权限) · [Settings screenshot](docs/images/mcp.png)</sub>

## Quick start

Install [Node.js](https://nodejs.org/) 22.16 or later and npm. Clone the repository or select **Code → Download ZIP** and unzip it. Run these commands in the directory containing `package.json`.

```sh
npm ci --omit=dev
npm run setup
npm start
```

Setup displays your password once. Save it, then sign in at [http://127.0.0.1:3789/library/](http://127.0.0.1:3789/library/). For subsequent starts, run `npm start`.

By default the app listens on the local machine only. It stores configuration, the SQLite database and attachments in `~/.xiaomaque`. For phone access, [configure HTTPS](docs/deploy.md). Before moving to another machine, [back up the entire data directory](docs/deploy.md#备份和搬迁).

### Try two imports

Open another terminal in the source directory and run `node scripts/example.mjs`. The script creates two ZIP files from a [sample note](docs/example/第一张清晰的麻雀照片.md) and its illustration, then prints their location. Imported samples stay in your library. You can [use a separate test library](docs/guide.md#单独启动体验库).

1. Click **Import notes (导入笔记)**. Select `01-首次导入.zip` and leave the notebook name (归入知识库) blank.
2. Open the note in 观鸟示例. Add “Try shooting into the light next time.” at the end and save.
3. Import `02-来源更新.zip`. Search for “Try shooting into the light” and open the result.
4. Choose **版本历史 → 当前来源**. Your sentence and the new observation from the import appear in the comparison.

![Comparing the two versions of the sample note in Chinese](docs/images/compare.png)

## Import from Yuque

**File imports require no Yuque API token.** Start with one notebook that contains images.

1. On Windows, sign in to [Yuque Exporter](https://github.com/Clov614/yuque-exporter/releases/tag/v1.0.7). Choose Markdown, enable image downloads and export all documents in the notebook.
2. Zip the entire `yuque_export` folder, including its `.assets` folders. Keep sign-in data out of the archive.
3. Click **导入笔记** and upload the ZIP. Leave **归入知识库** blank to group notes by folder. Check the counts under **导入记录** and review missing images under **需核对**.

Xiaomaque first checks the document ID, then the notebook ID and document URL together. If those identifiers are missing, keep the original notebook name and relative path.

You can also upload a `.lakebook` archive directly. For recurring imports, a read-only Yuque token lets you pull updates manually or every six hours. Stick to one import method per collection to avoid duplicates.

[Illustrated migration guide](docs/migrate.md)

## Reading, editing and exporting

- **Choose a theme** using the palette icon in the sidebar. [Preview the six themes](docs/images/themes.png) or follow your system with separate light and dark choices.
- **Search** titles, text, tags, paths and private remarks. Jump from a result to its folder.
- **Manage notebooks** from the sidebar. Create, pin or restore a notebook, and move a note to a different notebook or folder directly from the document tree. Pinned notebooks come first, followed by those you open most often.
- **Group related notes** from different notebooks under [one project](docs/guide.md#添加项目) without moving them.
- **Edit** the [formatted page](docs/images/live.png) directly. Paste Markdown to see headings, lists and tables immediately. Click the title to rename a note. Click the six dots beside a paragraph for block actions or drag to reorder. Use the table controls to resize columns. Open **…** to search for shortcuts, inspect the source or preview. Press Ctrl + S or ⌘ + S to save. Restoring a version adds a new entry to the history.
- **Export a note** as Markdown, download a ZIP with locally saved files referenced by relative paths, or print to PDF.

<details>
<summary>See the mobile reading view</summary>

<img src="docs/images/mobile.png" width="320" alt="A note in a mobile browser">

</details>

## Performance

On one Linux ARM64 machine running Xiaomaque 0.3.0, importing **1,000** synthetic notes into an empty library took **7.19 seconds**. Importing **3,000** into a separate empty library took **19.70 seconds**.

The table shows local request times in milliseconds. For each operation, we sorted 100 measurements from fastest to slowest. P50 is the 50th result and P95 is the 95th. For example, at least 95 of 100 searches across 3,000 notes finished within 53.46 ms.

| Operation | 1,000 notes P50 | 1,000 notes P95 | 3,000 notes P50 | 3,000 notes P95 |
| --- | ---: | ---: | ---: | ---: |
| List the first 60 notes | 3.81 | 4.91 | 5.30 | 6.92 |
| Open one note | 2.35 | 3.87 | 2.28 | 3.98 |
| Load a tree of 100 notes | 2.50 | 5.76 | 2.69 | 4.72 |
| Search all notebooks for one match | 17.84 | 19.70 | 50.16 | 53.46 |

<details>
<summary>Test conditions and reproduction</summary>

Run `node scripts/benchmark.mjs` after installation. The [script](scripts/benchmark.mjs) uses temporary databases and removes them after the test.

- Node.js 22.24.0, two available CPUs, 100 notes per notebook, about 1.83 KiB of Chinese Markdown per note, no history or attachments.
- Each import ran from ZIP upload to detected completion, checked roughly every 100 ms. After a connection reset during a trial run, the script used short connections to check import progress and reused connections for reads.
- Each operation ran 10 warm-ups and 100 sequential requests including JSON parsing. Each search matched one note near the end of its text. Search time depends on text volume.
- The benchmark excludes external network latency, browser rendering, concurrent users and AI calls.

</details>

## Author and contributions

**闲鱼王** · [reasonss@qq.com](mailto:reasonss@qq.com)

[Report an issue](https://github.com/reasonss1/xiaomaque/issues) with your browser, app version and steps to reproduce. Use fictional examples and remove private notes, credentials and keys before contributing.

[User guide](docs/guide.md) · [Editor](docs/editor.md) · [AI access](docs/mcp.md) · [Migration](docs/migrate.md) · [Deployment](docs/deploy.md) · [Third-party components](docs/third-party.md)

[MIT License](LICENSE) · Copyright © 2026 小麻雀贡献者. Third-party components retain [their own licenses](docs/third-party.md).
