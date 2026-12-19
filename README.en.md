<div align="center">

# ttFolio

**A local project file manager** — bring the project folders on your disk back into one window: browse files, flip through media, rename in bulk, and keep a dedicated desk for AI-assisted coding.

[简体中文](README.md) | English

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Platform](https://img.shields.io/badge/Platform-Windows%2010%2F11-0078D6.svg)](https://github.com/TT-Tao178/ttfolio/releases)
[![Version](https://img.shields.io/github/v/release/TT-Tao178/ttfolio?label=version&color=1677ff)](https://github.com/TT-Tao178/ttfolio/releases)
[![CI](https://github.com/TT-Tao178/ttfolio/actions/workflows/ci.yml/badge.svg)](https://github.com/TT-Tao178/ttfolio/actions/workflows/ci.yml)

</div>

Register a project folder once, and stop bouncing between Explorer, an image viewer, a terminal, an editor and a Git client.

- **A home for your projects** — register, analyze, group, tag and search; see language breakdown and recent changes at a glance
- **A read-only gallery for media** — two thumbnail tiers, dominant-color filter, perceptual-hash similar-image search; derived data never touches your project folders
- **A visible desk for AI coding** — integrated terminal, native window hosting, Git, and a Live tab that lists every round of edits by source (agent / this app / external)

## Features

### 1. Local project file management

- **Register & analyze** — paste paths, use the folder dialog, or batch-register children; automatic project type, language breakdown (Linguist-compatible), tech stack and Git summary
- **Browse & edit** — lazy-loading file tree, CodeMirror 6, image / PDF / Office preview; draft protection, external-change detection, three-way save conflict handling; UTF-8 / BOM / UTF-16 / GBK and CRLF / LF preserved as-is
- **File operations** — context menu (copy / move / rename / copy path / reveal in Explorer); every deletion goes to a restorable trash
- **Search** — `Ctrl+K` command palette with project / file name / file content search (SQLite FTS5, CJK friendly, incremental index)

### 2. Vibe coding desk: see what the agent actually changed

- **Live tab** — groups each round of edits into a burst and lists every created / modified / deleted file, with source badges for **agent / this app / external**. Open any file to read the current content, or diff it against the Git HEAD baseline — no scrolling through chat history
- **Integrated terminal** — collapsible bottom panel, multiple tabs, one shell each; project paths in output are clickable
- **Window hosting** — embed Cursor / VS Code / browser windows as native child windows inside a tab, with native keyboard, mouse and IME
- **Git** — status, diff, staging, commit, history and branch switching; no push/pull, no credentials stored
- **Session restore & todos** — tabs and positions survive a restart; includes a lightweight todo list and file compare

### 3. Image & asset management

- **Media library** — scans images / audio / video in your projects; two thumbnail tiers (640 grid / 1920 lightbox)
- **Find fast** — filter by one of 12 dominant colors; "find similar" in the lightbox via perceptual hash (Hamming distance ≤ 10)
- **Read-only safety** — thumbnails and derived data live only in the app data directory, never in your projects

### 4. Batch rename

- **Two modes** — files or folders; pick a directory and list everything
- **Edit like a spreadsheet** — type the new name inline; the extension stays fixed on the right
- **Rules** — replace (empty = delete), numbering (start / digits), one-click reset
- **Nine conflict checks** — target exists / duplicate in batch / illegal characters / Windows reserved names / trailing space or dot / empty name / too long / case-only / no permission; red inline with a reason, commit is blocked
- **Chunked execution** — 200 per chunk, progress and cancel; undo is session-scoped, cyclic renames (A→B, B→A) go through temporary names
- **Nothing goes stale** — thumbnails, media index, recent files and search index are updated together

### Also

- **Collections · tags · views** — nested collections, tag filters, custom views, card / table layouts, one-click relocate for missing folders
- **Dashboard** — KPIs, projects needing attention, aggregated language breakdown, cross-project recent commits
- **Docs & architecture** — Markdown discovery and rendering, external doc mounts; split HTML / image / text preview for architecture folders (dedicated read-only port + iframe sandbox)
- **Themes** — light / dark / electric-red / cyberpunk / minimal-sketch / follow system, with native title bar sync on desktop
- **Desktop app** — Electron + NSIS installer, in-process server, native dialogs, built-in update check

## Screenshots

> Project names and paths in the screenshots are synthetic placeholders.

Dashboard (light, default): KPIs, aggregated language breakdown, collections and last-opened time

![Dashboard](docs/images/overview.png)

File browsing & editing (electric-red theme): lazy-loading tree, CodeMirror 6, tags and notes

![Project files](docs/images/project-files.png)

Live tab: each round of edits grouped into a burst with source badges for **agent** / this app / external

![Agent changes at a glance](docs/images/agent-changes.png)

Git: working-tree status and commit history (no push/pull, no credentials stored)

![Git history](docs/images/git-history.png)

Batch rename: list a whole directory, generate names by rules, conflicts flagged inline, nothing touches disk until you confirm

![Batch rename](docs/images/batch-rename.png)

Command palette (`Ctrl+K`): project / file / content search with highlighted matches

![Command palette](docs/images/command-palette.png)

## Download & install

Grab `ttFolio-Setup-x.y.z.exe` from [Releases](https://github.com/TT-Tao178/ttfolio/releases).

- Windows 10/11 x64; no Node.js or other runtime required
- Custom install directory (non-ASCII paths supported), no admin rights needed
- Data lives in `%APPDATA%\ttFolio\`; uninstalling keeps your data by default
- The installer is **not code-signed**: on SmartScreen choose "More info → Run anyway"; the first launch may trigger a full antivirus scan (~1 min), later starts are usually within seconds

## Run from source

Requires Node.js ≥ 22. Git is optional (the Git tab is disabled without it; everything else works).

```bash
npm install
npm run dev        # backend 127.0.0.1:7717 + frontend localhost:5173
```

| Command               | Description                                                   |
| --------------------- | ------------------------------------------------------------- |
| `npm run dev`         | Development mode (Vite + Fastify hot reload)                  |
| `npm run typecheck`   | Strict TypeScript check (shared / server / web)               |
| `npm run lint`        | ESLint + Prettier, zero-warning policy                        |
| `npm run test`        | Vitest unit & integration tests (real SQLite / git fixtures)  |
| `npm run test:e2e`    | Playwright end-to-end tests                                   |
| `npm run build`       | Production build                                              |
| `npm run dist:win`    | Package the Windows installer (with artifact self-check)      |

> Packaging switches `better-sqlite3` in your local `node_modules` to the Electron ABI — run `npm rebuild better-sqlite3` (or `node scripts/check-abi.mjs --fix`) before continuing development.

## Tech stack & architecture

| Layer       | Choice                                                               |
| ----------- | -------------------------------------------------------------------- |
| Desktop     | Electron + NSIS (`titleBarOverlay`), node-pty, koffi                 |
| Frontend    | React + TypeScript + Vite, Ant Design 5, zustand, TanStack Query / Virtual, CodeMirror 6, xterm.js |
| Backend     | Fastify, better-sqlite3 (SQLite WAL), chokidar, zod, pino            |
| Shared      | `packages/shared`: types, zod schemas, error codes, constants        |
| Testing     | Vitest (unit / integration), Playwright (e2e)                        |

```text
React SPA (packages/web)
   │  HTTP /api/*  ·  SSE /api/events  ·  read-only content port /raw /thumbs
   ▼
Fastify (packages/server)
   ├─ routes/   zod validation → guards (pathGuard) → services → {ok,data} | {ok:false,error}
   ├─ core/     pure capabilities: fsx (atomic write / encoding), git, trash, search, watcher, tasks, analyzer, sse …
   ├─ db/       repo/* owns SQL; migrations/*.sql are append-only
   └─ static/   userContent.ts read-only port (media / raw files, supports Range)
   ▼
Disk (source of truth) + SQLite (index)
```

- Dependencies flow one way: `web → shared`, `server → shared`; `shared` depends on no other workspace package.
- In the desktop build, `electron/main.cjs` starts the server in-process (no system Node needed); the source/browser mode runs without the desktop shell and talks to the local server directly.

## Design & security

These are implementation constraints you can verify in the repository:

- **Local only** — servers bind to `127.0.0.1` only (main service defaults to `7717`, read-only content port `+100`); no telemetry; no outbound network except explicit user actions (update check, Git, reveal in Explorer, etc.)
- **Single path gate** — every user path goes through `core/pathGuard.ts` (hazard checks → realpath → allow-list containment); string `startsWith` is never used for containment
- **Disk is the source of truth** — analysis / browsing / search never write to your project; writes use a temp file in the same directory + fsync + rename
- **Delete means recycle** — deletions only move files to a restorable trash
- **Read-only content port** — raw files and thumbnails are served from a separate read-only port with a project-scoped content ticket; the only write entry is the main service
- **Derived data stays out** — thumbnails, indexes, backups and trash live only in the app data directory
- **Append-only migrations** — published `migrations/00XX_*.sql` files are never edited; startup verifies integrity and only renames a genuinely corrupted database
- **Credentials stay local** — the GitHub token is encrypted with Windows DPAPI in the app data directory, never logged or shipped to the frontend

Report security issues privately as described in [SECURITY.md](SECURITY.md).

## Status & known boundaries

- Version **0.8.4**; Windows-first, maintained by an individual. Issues and PRs are welcome, best-effort response.
- **Out of scope**: Git push/pull & credential management, multi-user / accounts, cloud sync, AI content generation, IDE features.
- **Known limitations**:
  - The installer is unsigned, so updates are "manual check + guided download" (no silent auto-update);
  - The file-tree cache is invalidated per project; external changes may lag by up to ~400 ms;
  - Large directories (> 200 entries) omit `size` / `mtime` up front and query them on demand;
  - A single analysis scans at most 200,000 files, then stops and marks the project as partial.
- **Registering a whole drive**: possible, but ttFolio asks for confirmation first. Registration triggers a recursive scan (skipping `node_modules` and `.git`), which can take a long time on hundreds of thousands of files, and the operation scope becomes the whole drive. Prefer specific project folders or a parent folder such as `D:\Projects` and group them with collections; avoid drive roots like `D:\` or `C:\`.

## Contributing

- Open an issue first to align on direction, then send a PR. See [CONTRIBUTING.md](CONTRIBUTING.md) for layout, naming, commit conventions and local gates.
- By participating you agree to follow the [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).
- This repository does **not** publish internal development logs or draft decision records; keep contributions to source, configuration and public documentation.

## Changelog & license

- Changes: [CHANGELOG.md](CHANGELOG.md)
- License: [MIT](LICENSE) © TT-Tao178