<div align="center">

# ttFolio

**A local project file manager**

[简体中文](README.md) | English

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Platform](https://img.shields.io/badge/Platform-Windows%2010%2F11-0078D6.svg)](../../releases)
[![Version](https://img.shields.io/github/v/release/TT-Tao178/ttfolio?label=version&color=1677ff)](CHANGELOG.md)

</div>

ttFolio brings project folders, image assets and quick AI-assisted coding sessions into one window:
browse files, flip through media, rename in bulk — and when the agent is done editing, see exactly which
files it touched.

## What it does

Four jobs, one window.

### Local project file management

- **Register & analyze** — paste paths / folder dialog / batch-register children; automatic project type, language breakdown (Linguist-compatible), tech stack and Git summary
- **Browse & edit** — lazy-loading file tree, CodeMirror 6, draft protection, external-change detection, three-way save conflicts; UTF-8/BOM/UTF-16/GBK and CRLF/LF preserved as-is
- **File operations** — context menu (copy / move / rename / copy paths / reveal in Explorer), breadcrumb navigation; deletions always go to a restorable trash
- **Search** — Ctrl+K command palette; project / file / content search (SQLite FTS5, CJK friendly, incremental index)

### Small "vibe coding" projects

- **See what the agent actually changed** — the biggest difference from "terminal + AI": the Live tab groups
  each round of edits into a burst and lists every created / modified / deleted file, with source badges for
  **agent / this app / external**. Open any file to read it, or diff the round against a baseline (git HEAD).
  No scrolling back through chat history, no guessing which files were touched
- **Integrated terminal** — collapsible bottom panel, multiple tabs, one shell each; project paths in output are clickable
- **Window hosting** — embed Cursor / VS Code / browser windows as native child windows inside a tab; real keyboard, mouse and IME
- **Git** — status, diff, staging, commit, history and branch switching; no push/pull, no credentials stored
- **Session restore** — tabs and positions survive a restart; plus a lightweight todo list

### Image & asset management

- **Media library** — scans images / audio / video in your projects; two thumbnail tiers (640 grid / 1920 lightbox)
- **Find fast** — filter by one of 12 dominant colors; "find similar" in the lightbox via perceptual hash (Hamming distance ≤ 10)
- **Read-only safety** — thumbnails and derived data stay in the app data directory, never in your project

### Batch rename

- **Two modes** — files or folders; pick a directory and list everything
- **Edit like a spreadsheet** — type the new name inline; the extension stays fixed on the right; caret lands at the end
- **Rules** — replace (empty = delete), numbering (start / digits), one-click reset
- **Nine conflict checks** — target exists / duplicate in batch / illegal characters / Windows reserved names / trailing space or dot / empty name / too long / case-only / no permission; red inline with a reason, commit is blocked
- **Chunked execution** — 200 per chunk, with progress and cancel; undo is session-scoped, cyclic renames (A→B, B→A, A→B→C) go through temp names
- **Nothing goes stale** — thumbnails, media index, recent files and search index are updated together

### Also

- **Collections · tags · views** — group projects, collapsible browsing, tag filters, card/table views, one-click relocate for missing directories
- **Dashboard** — KPIs, projects needing attention, aggregated language breakdown, cross-project recent commits
- **Docs & architecture** — Markdown discovery and rendering, external doc mounts, HTML / image / text split preview (read-only port + iframe sandbox)
- **Themes** — light / dark / electric-red / cyberpunk / minimal-sketch / follow system; native title bar follows
- **Desktop** — Electron + NSIS installer, in-process server, native dialogs, built-in update check

## Screenshots

Dashboard (light, default): KPIs, aggregated language breakdown, collections and last-opened times:

![Dashboard](docs/images/overview.png)

File browsing & editing (electric-red theme): lazy-loading tree, CodeMirror 6, tags & notes:

![Project files](docs/images/project-files.png)

Git: working-tree status and commit history (no push/pull, no credentials stored):

![Git history](docs/images/git-history.png)

Batch rename: list a whole directory, generate names by rules, extensions stay fixed on the right,
conflicts flagged inline — nothing touches the disk until you confirm:

![Batch rename](docs/images/batch-rename.png)

The Live tab: each round of edits grouped into a burst, with a source badge for **agent** (purple) /
this app / external; read the current content or diff against a baseline on the right:

![Agent changes at a glance](docs/images/agent-changes.png)

Command palette (Ctrl+K): project / file / content search with highlighted matches:

![Command palette](docs/images/command-palette.png)

## Registering a whole drive

You can, but ttFolio asks you to confirm first — the costs are real:

- **One recursive scan**: analysis starts immediately and walks the whole tree
  (skipping `node_modules`, `.git`); with hundreds of thousands of files this can take a long time
- **Index & thumbnails**: indexable text goes into the FTS library (files ≤ 1 MB), images/audio/video
  get thumbnails; the data directory grows noticeably
- **Write scope becomes the whole drive**: delete / rename / move are allowed anywhere on it
  (deletions still go to a restorable trash), so the mistake surface is much larger
- **Scan cap**: a single analysis counts at most 200,000 files, then stops and marks the project
  as partial, suggesting a more specific folder

**Recommendation**: register specific project folders (e.g. `D:////Projects`) and use collections to group
them; avoid drive roots such as `D:////` or `C:////`. On the system drive you will also hit permission errors.

## Download

Grab `ttFolio-Setup-x.y.z.exe` from [Releases](../../releases).

- Windows 10/11 x64; no Node.js or other runtime required
- Custom install directory (non-ASCII paths supported), no admin rights needed
- Data lives in `%APPDATA%\ttFolio\`; uninstalling keeps your data
- Installer is unsigned: choose "More info → Run anyway" on SmartScreen; the first launch may trigger a full antivirus scan (~1 min), subsequent starts take under 4 seconds

## Run from source

Requires Node.js ≥ 22. Git is optional (Git tab disabled without it).

```bash
npm install
npm run dev        # backend 127.0.0.1:7717 + frontend localhost:5173
```

| Command             | Description                                                  |
| ------------------- | ------------------------------------------------------------ |
| `npm run dev`       | Development mode (Vite + Fastify hot reload)                 |
| `npm run typecheck` | Strict TypeScript check (shared / server / web)              |
| `npm run lint`      | ESLint, zero-warning policy                                  |
| `npm run test`      | Vitest unit & integration tests (real SQLite / git fixtures) |
| `npm run build`     | Production build                                             |
| `npm run dist:win`  | Package the Windows installer (with artifact self-check)     |

> Packaging flips better-sqlite3 in your local `node_modules` to the Electron ABI — run `npm rebuild better-sqlite3` before continuing development.

## Feedback

[Issues](../../issues) welcome.

## License

[MIT](LICENSE) © TT-Tao178
