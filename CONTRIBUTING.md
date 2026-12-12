# Contributing to AgentDeck

Thanks for your interest! This project is deliberately structured so that contributions stay small and safe.

## Ground rules

- **Every task on the [roadmap](docs/ROADMAP.md) is commit-sized and has an explicit acceptance test.** PRs should map to one task (or one focused fix).
- **The agent adapter layer (`src/main/agents`, `src/main/sessions`) must stay pure TypeScript** — no Electron imports. It is tested with Vitest against fixture directories next to each adapter (`src/main/agents/claude-code/__fixtures__`, `src/main/agents/codex-cli/__fixtures__`).
- **Never weaken the security baseline** (`src/main/window.ts`, `src/main/security.ts`). The unit tests around it are load-bearing; a PR that touches them will get extra scrutiny.
- All privileged operations live in the main process behind a typed IPC channel. The renderer never gets raw `ipcRenderer` or Node access.
- **Task history stores metadata only.** Never persist transcript content (replies, tool inputs/outputs, file contents, diffs) — see [Task history](docs/ARCHITECTURE.md#task-history).

## Adding support for a new agent

The most valuable contribution: implement the `AgentAdapter` interface for your agent CLI (Gemini CLI, opencode, Cursor, ...):

1. Add fixture transcripts under `src/main/agents/<agent>/__fixtures__/` (sanitize any real data!).
2. Implement discovery + parsing to the normalized `AgentEvent` model ([ADR 0001](docs/adr/0001-domain-model.md)). If the agent's transcripts record file edits, attach them to tool events so lines changed show up on cards and in history.
3. Table-driven tests for the status transitions your agent supports.
4. Register the adapter in `src/main/index.ts`, with an env override for its root directory so e2e tests can point it at fixtures.

The Codex adapter (`src/main/agents/codex-cli/`, [ADR 0002](docs/adr/0002-codex-adapter.md)) is the reference implementation.

## Workflow

`stage` is the default branch; `main` is the release branch.

1. Fork the repo and create a branch from **`stage`**.
2. Make your change; add or update unit tests next to the code (`*.test.ts`) and e2e tests in `e2e/` when behavior is user-visible.
3. Run the same checks CI runs:

   ```bash
   npm install
   npm run dev                  # run the app with HMR
   npm run format:check && npm run lint && npm run typecheck
   npm run test:coverage        # unit tests + coverage thresholds
   npm run test:e2e             # builds, then runs Playwright
   ```

4. Open a PR against `stage`. Before it can merge:
   - a maintainer has approved it, and any commits pushed after that approval are approved again;
   - every check in the table below is green;
   - your branch is up to date with `stage` (use **Update branch** on the PR, or merge `stage` into your branch);
   - every review conversation is resolved.

   CI runs on outside contributors' PRs start once a maintainer approves them, so there may be a short delay. PRs are squash-merged; nobody pushes to `stage` or `main` directly.

Requires Node 24 (see `.nvmrc`).

### What CI checks

| Check                          | What it runs                                                                                    |
| ------------------------------ | ----------------------------------------------------------------------------------------------- |
| `quality`                      | Prettier check, ESLint, typecheck (node + web + e2e projects)                                   |
| `unit`                         | `npm run test:coverage` — fails below 80% statements / 70% branches / 80% functions / 85% lines |
| `e2e`                          | Production build + the Playwright suite (under `xvfb` on Linux)                                 |
| `build (ubuntu/macos/windows)` | Production build + an unsigned `electron-builder --dir` package on each OS                      |

### Pointing the app at test data

These environment variables let you run the app (or e2e tests) against fixture trees instead of your real sessions:

| Variable                            | Effect                                                      |
| ----------------------------------- | ----------------------------------------------------------- |
| `AGENTDECK_CLAUDE_PROJECTS_DIR`     | Claude Code transcripts root (default `~/.claude/projects`) |
| `AGENTDECK_CODEX_SESSIONS_DIR`      | Codex CLI sessions root (default `~/.codex/sessions`)       |
| `AGENTDECK_HISTORY_DB`              | Task history database path                                  |
| `AGENTDECK_DISABLE_NOTIFICATIONS=1` | No native notifications                                     |
| `AGENTDECK_DISABLE_TRAY=1`          | No system tray icon                                         |

## Updating screenshots and the demo GIF

The images in `docs/media/` come from a real build running against fabricated transcripts (fake `/Users/alex/dev/...` projects), so no real project data appears in them. The mock data lives in [e2e/media/mock-data.ts](e2e/media/mock-data.ts).

```bash
npm run media:capture   # macOS; a Retina display gives 2x images
npm run media:gif       # frames → test-results/media/demo.gif (needs: pip install pillow numpy)
```

`media:capture` opens the app for about a minute. Don't use the window while it runs: it ignores the OS pointer and draws its own cursor. Output goes to `test-results/media/` (git-ignored): PNG stills plus `frames/` and `frames.json`, the timed screencast frames that [scripts/encode-gif.py](scripts/encode-gif.py) turns into the demo GIF (2880 px wide by default; pass `-- --width 1440` for a smaller one). Then update `docs/media/`: copy `detail.png` to `docs/media/board.png` (the README's main image shows the board with a session open), and copy `history.png` and `demo.gif` as they are. The frames take several hundred MB, so delete `test-results/media/frames/` when you're done.

## Commit style

Conventional commits (`feat:`, `fix:`, `chore:`, `docs:`, `ci:`, `test:`). Keep the subject imperative and under ~70 chars. PRs are squash-merged, so your **PR title** becomes the commit subject on `stage`: give it the same form.

## Reporting security issues

Don't open a public issue for a vulnerability; follow [SECURITY.md](SECURITY.md) instead.
