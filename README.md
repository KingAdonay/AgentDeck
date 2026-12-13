# AgentDeck

**Mission control for your coding agents.** Monitor every Claude Code and Codex CLI session on your machine from one window — see who's working, who's blocked waiting for your input, and who's done.

![AgentDeck board with Claude Code and Codex CLI sessions grouped by project, and a session timeline open on the right](docs/media/board.png)

## Why

The way we build software changed: one developer now supervises several coding agents running in parallel — Claude Code in two git worktrees, Codex CLI on a refactor, another session reviewing a PR. What didn't change is the tooling: that fleet lives in a pile of terminal tabs, and the human has become a scheduler with no scheduler UI.

You don't know which agent is blocked on an approval prompt, which finished twenty minutes ago, and which is quietly burning tokens down a rabbit hole. AgentDeck makes the fleet visible.

## What it does

- **Discovers sessions automatically** by reading the transcripts agents already write to disk (`~/.claude/projects`, `~/.codex/sessions`) — no wrappers, no shims, your workflow doesn't change.
- **Live status board**: sessions grouped by project with derived status — `working`, `needs input`, `idle`, `done` — filterable by status and sortable by recent activity or tokens.
- **Native notifications** the moment an agent needs you; click to jump straight to that session.
- **System tray** with aggregate status and a quick-list of recent sessions.
- **Session detail**: a timeline of prompts, replies, and tool calls (failures highlighted).
- **Workspace context**: git diff summary per project worktree, plus model, token usage, and lines changed per session, with token rollups per project.
- **Task history**: a searchable record of every task (title, first-prompt highlight, date, project, branch, model, tokens, lines changed) that survives after Claude Code or Codex deletes its transcripts. Metadata only — transcripts are never copied.

![Demo: a Codex session flips to "needs input" live, its timeline opens, the board is filtered, and task history is searched](docs/media/demo.gif)

### Task history

![History tab listing past tasks with date, project, branch, model, lines changed and tokens](docs/media/history.png)

Filter by agent and time range, or search across title, prompt, project, and branch. History is stored locally in `history.sqlite` in the app's data directory; delete that file to clear it.

## Install

Installers for macOS (signed and notarized), Windows, and Linux are attached to the [latest release](https://github.com/KingAdonay/AgentDeck/releases/latest):

| Platform | Download                                                      |
| -------- | ------------------------------------------------------------- |
| macOS    | `.dmg` (Apple silicon or Intel), or the `.zip`                |
| Windows  | `AgentDeck-Setup-<version>.exe`, or the portable `.zip`       |
| Linux    | `.AppImage` (`chmod +x` and run), or `.deb` for Debian/Ubuntu |

Windows builds aren't code-signed yet: if SmartScreen warns, choose **More info → Run anyway**.

Or build from source (requires Node 24):

```bash
git clone https://github.com/KingAdonay/AgentDeck && cd AgentDeck
npm install
npm run dist        # installers in dist/, or `npm run dev` to just run it
```

## Architecture

```
┌────────────────────── Main process (privileged) ──────────────────────┐
│  agents/         AgentAdapter interface + per-agent implementations   │
│  sessions/       SessionStore: events → SessionState (status machine) │
│  watchers/       chokidar + byte-offset JSONL tailing                 │
│  history/        durable task history (node:sqlite, metadata only)    │
│  git/            worktree diff stats (spawned git)                    │
│  notifications/  status transitions → native notifications            │
│  tray/           aggregate status + quick-list                        │
│  settings/       schema-validated preferences in userData             │
│  ipc/            typed IPC router (snapshot + delta protocol)         │
└──────────────┬────────────────────────────────────────────────────────┘
               │  contextBridge: minimal typed `window.api`
┌──────────────┴────────── Renderer (sandboxed, zero Node) ─────────────┐
│  React + Zustand · board · session timeline · history                 │
└────────────────────────────────────────────────────────────────────────┘
```

Design rules that keep this codebase contributable:

1. **The agent adapter layer is pure TypeScript** — no Electron imports, tested against fixture directories. Supporting a new agent means implementing one interface; the Codex adapter (~300 lines + fixtures) is the reference. See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) and the [ADRs](docs/adr/).
2. **Strict Electron security posture**: sandboxed renderer, context isolation, no node integration, locked-down navigation and permissions, CSP — all enforced by unit and e2e tests.
3. **Main process is the single source of truth**; the renderer hydrates from a snapshot and applies deltas. Status is a pure function of transcript timestamps, so every behavior is deterministic and testable.

## Development

```bash
npm install
npm run dev            # launch with HMR
npm test               # unit tests (Vitest)
npm run test:coverage  # unit tests with the coverage gate CI enforces
npm run test:e2e       # Playwright against the built app
npm run lint           # ESLint (type-aware)
npm run typecheck      # tsc, node + web + e2e projects
npm run dist           # package installers
```

Requires Node 24 (see `.nvmrc`).

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) and the [good first issues](docs/good-first-issues.md). The [roadmap](docs/ROADMAP.md) is broken into commit-sized, individually testable tasks.

## Security

Found a vulnerability? Please report it privately: see [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE)
