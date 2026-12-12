# Good first issues

Candidates for labeled `good first issue` GitHub issues. Each is self-contained, has an obvious test
strategy, and touches the contributor-friendly pure-TypeScript layers or a single UI surface.

1. **New agent adapter: Gemini CLI**: implement `AgentAdapter` for
   `~/.gemini/tmp/<hash>/chats` (or its current location), with fixtures. The interface
   is documented in [ADR 0001](adr/0001-domain-model.md); the Codex adapter
   (`src/main/agents/codex-cli/`) is the reference implementation.
2. **Cost estimates**: an optional per-model pricing table (user-editable in settings)
   that turns token counts into dollar estimates on cards, project rollups, and History rows.
3. **Board search**: a filter box on the board matching title, prompt, project, and branch.
   The History tab already has one (`HistoryView.tsx`, with a 250 ms debounce); the board
   version can filter client-side in `lib/boardView.ts`, which has unit tests.
4. **Settings UI**: a preferences pane for notification rules. `SettingsStore`
   (`src/main/settings/`) persists and validates them already; this needs a typed IPC
   channel (`src/shared/ipc.ts` + preload) and a renderer surface.
5. **Tray-resident lifecycle on Windows/Linux**: keep running in the tray when the
   window closes. Today `window-all-closed` quits on every platform except macOS; see the
   known gap in [the tray checklist](testing/tray-checklist.md).
6. **Timeline virtualization**: replace `content-visibility` in `DetailPanel.tsx` with real
   windowing for very long sessions (>1000 events).
7. **Relative-time i18n**: use `Intl.RelativeTimeFormat` in `src/renderer/src/lib/format.ts`
   (`relativeTime` is hand-rolled English today).
8. **Export task history to CSV**: a button in the History tab that exports the
   current filtered query. Metadata only, same columns as the table.
9. **Clear task history from the app**: today the only way is deleting `history.sqlite`.
   Add a store method + IPC channel + a confirm button (pairs well with #4).
10. **Open a History row's session**: when a task's transcript still exists on disk,
    clicking its row switches to the board and opens the session detail (the
    `sessions:reveal` deep-link path already does the board side).
