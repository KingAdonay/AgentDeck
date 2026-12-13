# Architecture

## Process model

Electron gives us three isolation domains; AgentDeck uses them strictly:

- **Main process** — the only privileged code. Owns filesystem watching, transcript parsing, git subprocesses, notifications, tray, and settings. Organized as:
  - `agents/` — the adapter layer. An `AgentAdapter` discovers sessions and turns agent-specific transcript entries into normalized `AgentEvent`s. **Pure TypeScript, zero Electron imports**, fixture-tested.
  - `sessions/` — `SessionStore` reduces `AgentEvent`s into `SessionState`; contains the status state machine (`working | awaiting-input | idle | done`).
  - `history/` — durable task history in SQLite (see below).
  - `watchers/` — chokidar watching + byte-offset JSONL tailing so a 50 MB transcript is never re-read.
  - `git/` — `git diff --shortstat HEAD` + `git status --porcelain` per project worktree, polled every 10s for the 25 most recently active projects; broadcast only on change.
  - `notifications/` — a pure engine maps status transitions (especially → `awaiting-input`) to notifications per the user's preferences; a thin wrapper shows them natively and deep-links back to the session on click.
  - `tray/` — aggregate status icon and a quick-list of recent sessions (menu contents are a pure, unit-tested function).
  - `settings/` — schema-validated JSON preferences in `userData`, with defaults and migration.
  - `ipc/` — typed IPC router.
  - `window.ts` / `security.ts` — window options and app-wide hardening as pure, unit-testable functions.
- **Preload** — a minimal `contextBridge` API (`window.api`). Capabilities are added one at a time; `ipcRenderer` is never exposed wholesale.
- **Renderer** — sandboxed React SPA with no Node access. A Zustand store hydrates from an IPC snapshot and applies `session-updated` deltas. Two views: the **Board** (live sessions + detail timeline) and **History** (paged queries against the task history over IPC).

## Data flow

```
transcript JSONL ──(chokidar)──▶ tailer ──▶ adapter.parse ──▶ AgentEvent
    AgentEvent ──▶ SessionStore.reduce ──▶ SessionState (+ delta)
    delta ──(webContents.send)──▶ preload bridge ──▶ Zustand store ──▶ UI
```

The main process is the single source of truth. The renderer can always be rebuilt from `getSnapshot()` — this makes HMR, reconnects, and multi-window trivial. Git diff stats follow the same snapshot + delta pattern on their own channel (`workspace:updated`).

Status is re-derived from transcript timestamps on a clock: `working` (agent mid-turn, activity in the last 2 minutes), `awaiting-input` (agent ended its turn with a reply), `idle` (mid-turn but quiet for over 2 minutes), and `done` (no activity for an hour). The renderer ticks every 15s, so statuses decay without new events.

## Task history

Agents delete their own transcripts (Claude Code on re-login and after its retention window; Codex similarly), which would erase finished tasks from the board. `history/` keeps a durable, **metadata-only** record of every session AgentDeck has seen:

- **Stored** (`tasks` table): agent, session id, project path, branch, AI title, a highlight (the first prompt, whitespace-collapsed and capped at 200 chars), model, start/last-activity time, prompt and tool-call counts, token usage, and lines added/removed + files changed by the agent's own edits.
- **Never stored**: transcript content — no replies, tool inputs or outputs, file contents, or diffs.
- **Where**: `history.sqlite` in Electron's `userData` directory (e.g. `~/Library/Application Support/AgentDeck/` on macOS); delete the file to clear history. `AGENTDECK_HISTORY_DB` overrides the path (e2e tests use a temp file).
- **How**: `HistoryRecorder` subscribes to `SessionService` updates and upserts the latest state per session every 5s (and on quit). The startup replay backfills any transcript still on disk. Rows are never deleted when a transcript disappears, and an upsert never replaces a row with older `last_activity_at`.
- **Engine**: Node's built-in `node:sqlite` (Electron 43 / Node 24) — no native addon, so packaging stays `out/**` only. Schema migrations run off `PRAGMA user_version`.

Lines changed come from the transcripts themselves: Claude Code's Edit/Write results carry a `structuredPatch`; Codex's `apply_patch` calls carry the patch text. Edits made through shell commands (`sed`, heredocs) aren't visible this way and aren't counted.

## Why read transcripts instead of wrapping agent CLIs?

Wrapping (spawning agents inside our own PTY) requires users to change how they launch agents, breaks when CLIs update their flags, and can't see sessions started elsewhere. Transcripts are the agents' own durable record: reading them is zero-friction (works with sessions the user started in any terminal), read-only (we can't corrupt a session), and versionable via fixtures. Interactive control (M6) will add opt-in PTY launching _on top of_ passive observation, not instead of it.

## Security posture

- `sandbox: true`, `contextIsolation: true`, `nodeIntegration: false` on every window (unit-tested).
- App-wide `web-contents-created` policy: external navigation blocked, `<webview>` denied, all permission requests refused (unit-tested).
- CSP on the renderer document (regression-tested).
- External links open via `shell.openExternal`, never in-app.
- No remote content and no network requests; the app only reads local files.
- No auto-update code paths yet. macOS releases are signed and notarized (see [RELEASING.md](RELEASING.md)), so the GitHub-provider `electron-updater` path is unblocked when we want it.

## Testing strategy

| Layer                                              | Tool                  | Approach                                                                                                                                                                                         |
| -------------------------------------------------- | --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Adapters, parsers, status machine                  | Vitest                | fixture directories with sanitized real transcripts; table-driven transition tests                                                                                                               |
| Watcher                                            | Vitest                | temp dirs, real fs events                                                                                                                                                                        |
| IPC contract                                       | Vitest                | typed contract tests on both sides                                                                                                                                                               |
| Git diff stats, notifications, tray menu, settings | Vitest                | pure functions + fixture git repos / temp dirs                                                                                                                                                   |
| Task history                                       | Vitest                | real `node:sqlite` database in a temp dir; upsert ordering and query filters                                                                                                                     |
| UI flows                                           | Playwright (Electron) | built app launched with `AGENTDECK_CLAUDE_PROJECTS_DIR` / `AGENTDECK_CODEX_SESSIONS_DIR` pointing at fixture trees and a temp `AGENTDECK_HISTORY_DB`, asserting rendered board and history state |

Coverage is enforced in CI (`npm run test:coverage`): 80% statements, 70% branches, 80% functions, 85% lines across every file under `src/`, excluding the Electron wiring and React components that the Playwright suite covers instead.

The README and demo media are captured by a separate Playwright spec ([e2e/media/](../e2e/media/)) that drives the built app against fabricated transcripts. It has its own config and isn't part of the CI suite.
