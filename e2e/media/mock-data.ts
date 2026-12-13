/**
 * Fabricated transcripts for README and demo captures: fake projects under
 * /Users/alex, fake prompts, fake token counts. Timestamps are relative to the
 * moment of generation so the board shows every status (working, needs input,
 * idle, done) when the app boots against it.
 *
 * Two datasets:
 * - `writeArchive` — older tasks whose transcripts are later "deleted"; they
 *   only survive in the task history database.
 * - `writeLive`    — what's on disk right now, i.e. the board.
 */
import { randomUUID } from 'node:crypto'
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

const MIN = 60_000
const HOUR = 60 * MIN
const DAY = 24 * HOUR

const HOME = '/Users/alex/dev'

interface Usage {
  input: number
  cacheRead: number
  cacheCreation: number
  output: number
}

interface FileChange {
  file: string
  added: number
  removed: number
  /** Claude Code `Write` creating a new file (empty structuredPatch + content). */
  create?: boolean
}

// ---------------------------------------------------------------------------
// Claude Code

type ClaudeStep =
  | { at: number; user: string }
  | { at: number; say: string; usage?: Usage }
  | { at: number; tool: string; description?: string; usage?: Usage }
  | { at: number; result: true; error?: boolean; change?: FileChange }

interface ClaudeSession {
  cwd: string
  branch: string
  model: string
  title: string
  steps: ClaudeStep[]
  /** Multiplier applied to the default per-message usage. */
  usageScale?: number
}

const claudeSlug = (cwd: string): string => cwd.replace(/[/-]/g, '-')

const iso = (ms: number): string => new Date(ms).toISOString()

function patchLines(added: number, removed: number): string[] {
  return [
    ...Array.from({ length: removed }, (_, i) => `-old line ${i}`),
    ...Array.from({ length: added }, (_, i) => `+new line ${i}`)
  ]
}

function claudeLines(session: ClaudeSession, sessionId: string): string[] {
  const scale = session.usageScale ?? 1
  const defaultUsage: Usage = {
    input: Math.round(900 * scale),
    cacheRead: Math.round(38_000 * scale),
    cacheCreation: Math.round(2_400 * scale),
    output: Math.round(260 * scale)
  }
  const base = {
    isSidechain: false,
    userType: 'external',
    cwd: session.cwd,
    sessionId,
    version: '2.4.1',
    gitBranch: session.branch
  }
  const lines: string[] = []
  let lastToolId = ''
  let n = 0
  const usageJson = (u: Usage = defaultUsage): object => ({
    input_tokens: u.input,
    cache_read_input_tokens: u.cacheRead,
    cache_creation_input_tokens: u.cacheCreation,
    output_tokens: u.output
  })

  for (const step of session.steps) {
    n += 1
    if ('user' in step) {
      lines.push(
        JSON.stringify({
          ...base,
          type: 'user',
          uuid: `u-${n}`,
          timestamp: iso(step.at),
          message: { role: 'user', content: step.user }
        })
      )
    } else if ('say' in step) {
      lines.push(
        JSON.stringify({
          ...base,
          type: 'assistant',
          uuid: `a-${n}`,
          timestamp: iso(step.at),
          message: {
            model: session.model,
            id: `msg_${sessionId.slice(0, 8)}_${n}`,
            type: 'message',
            role: 'assistant',
            content: [{ type: 'text', text: step.say }],
            stop_reason: 'end_turn',
            usage: usageJson(step.usage)
          }
        })
      )
    } else if ('tool' in step) {
      lastToolId = `toolu_${sessionId.slice(0, 8)}_${n}`
      const input: Record<string, string> = {}
      if (step.description !== undefined) input['description'] = step.description
      lines.push(
        JSON.stringify({
          ...base,
          type: 'assistant',
          uuid: `a-${n}`,
          timestamp: iso(step.at),
          message: {
            model: session.model,
            id: `msg_${sessionId.slice(0, 8)}_${n}`,
            type: 'message',
            role: 'assistant',
            content: [{ type: 'tool_use', id: lastToolId, name: step.tool, input }],
            stop_reason: 'tool_use',
            usage: usageJson(step.usage)
          }
        })
      )
    } else {
      const change = step.change
      const toolUseResult =
        change === undefined
          ? { stdout: 'ok', stderr: '', interrupted: false }
          : change.create === true
            ? {
                type: 'create',
                filePath: `${session.cwd}/${change.file}`,
                content: Array.from({ length: change.added }, (_, i) => `line ${i}`).join('\n'),
                structuredPatch: []
              }
            : {
                type: 'update',
                filePath: `${session.cwd}/${change.file}`,
                structuredPatch: [{ lines: patchLines(change.added, change.removed) }]
              }
      lines.push(
        JSON.stringify({
          ...base,
          type: 'user',
          uuid: `r-${n}`,
          timestamp: iso(step.at),
          message: {
            role: 'user',
            content: [
              {
                tool_use_id: lastToolId,
                type: 'tool_result',
                content: step.error === true ? 'Error: command failed' : 'ok',
                is_error: step.error === true
              }
            ]
          },
          toolUseResult
        })
      )
    }
  }
  lines.push(JSON.stringify({ type: 'ai-title', aiTitle: session.title, sessionId }))
  return lines
}

function writeClaude(root: string, session: ClaudeSession): string {
  const sessionId = randomUUID()
  const file = join(root, claudeSlug(session.cwd), `${sessionId}.jsonl`)
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, claudeLines(session, sessionId).join('\n') + '\n')
  return file
}

// ---------------------------------------------------------------------------
// Codex CLI

type CodexStep =
  | { at: number; user: string }
  | { at: number; say: string }
  | { at: number; shell: string; exitCode?: number }
  | { at: number; patch: FileChange[] }

interface CodexSession {
  cwd: string
  branch: string
  model: string
  steps: CodexStep[]
  /** Final cumulative usage; reported in growing snapshots along the way. */
  totalInput: number
  totalCached: number
  totalOutput: number
}

function codexPatch(changes: FileChange[]): string {
  const body = changes.flatMap((change) => [
    `*** ${change.create === true ? 'Add' : 'Update'} File: ${change.file}`,
    '@@',
    ...patchLines(change.added, change.removed)
  ])
  return ['*** Begin Patch', ...body, '*** End Patch'].join('\n')
}

function codexTokenLine(session: CodexSession, at: number, fraction: number): string {
  const f = Math.min(1, fraction)
  return JSON.stringify({
    timestamp: iso(at),
    type: 'event_msg',
    payload: {
      type: 'token_count',
      info: {
        total_token_usage: {
          input_tokens: Math.round(session.totalInput * f),
          cached_input_tokens: Math.round(session.totalCached * f),
          output_tokens: Math.round(session.totalOutput * f)
        }
      }
    }
  })
}

function codexLines(session: CodexSession, sessionId: string, start: number): string[] {
  const lines: string[] = [
    JSON.stringify({
      timestamp: iso(start),
      type: 'session_meta',
      payload: {
        id: sessionId,
        timestamp: iso(start),
        cwd: session.cwd,
        originator: 'codex_cli_rs',
        cli_version: '0.61.0',
        git: { commit_hash: 'a1b2c3d', branch: session.branch }
      }
    }),
    JSON.stringify({
      timestamp: iso(start),
      type: 'turn_context',
      payload: { cwd: session.cwd, approval_policy: 'on-request', model: session.model }
    })
  ]
  let n = 0
  const total = session.steps.length
  for (const step of session.steps) {
    n += 1
    if ('user' in step) {
      lines.push(
        JSON.stringify({
          timestamp: iso(step.at),
          type: 'response_item',
          payload: {
            type: 'message',
            role: 'user',
            content: [{ type: 'input_text', text: step.user }]
          }
        })
      )
      continue
    }
    if ('say' in step) {
      lines.push(
        JSON.stringify({
          timestamp: iso(step.at),
          type: 'response_item',
          payload: {
            type: 'message',
            role: 'assistant',
            content: [{ type: 'output_text', text: step.say }]
          }
        })
      )
    } else if ('shell' in step) {
      const callId = `call_${n}`
      lines.push(
        JSON.stringify({
          timestamp: iso(step.at),
          type: 'response_item',
          payload: {
            type: 'function_call',
            name: 'shell',
            arguments: JSON.stringify({ command: step.shell }),
            call_id: callId
          }
        }),
        JSON.stringify({
          timestamp: iso(step.at + 1500),
          type: 'response_item',
          payload: {
            type: 'function_call_output',
            call_id: callId,
            output: JSON.stringify({
              output: '',
              metadata: { exit_code: step.exitCode ?? 0, duration_seconds: 1.4 }
            })
          }
        })
      )
    } else {
      const callId = `call_${n}`
      lines.push(
        JSON.stringify({
          timestamp: iso(step.at),
          type: 'response_item',
          payload: {
            type: 'custom_tool_call',
            name: 'apply_patch',
            input: codexPatch(step.patch),
            call_id: callId
          }
        }),
        JSON.stringify({
          timestamp: iso(step.at + 800),
          type: 'response_item',
          payload: { type: 'custom_tool_call_output', call_id: callId, output: 'Success' }
        })
      )
    }
    lines.push(codexTokenLine(session, step.at, n / total))
  }
  return lines
}

function writeCodex(root: string, session: CodexSession): string {
  const sessionId = randomUUID()
  const first = session.steps[0]
  const start = (first?.at ?? Date.now()) - 2_000
  const d = new Date(start)
  const pad = (v: number): string => String(v).padStart(2, '0')
  const dateDir = join(String(d.getUTCFullYear()), pad(d.getUTCMonth() + 1), pad(d.getUTCDate()))
  const stamp = d.toISOString().slice(0, 19).replace(/:/g, '-')
  const file = join(root, dateDir, `rollout-${stamp}-${sessionId}.jsonl`)
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, codexLines(session, sessionId, start).join('\n') + '\n')
  return file
}

// ---------------------------------------------------------------------------
// Datasets

export interface MockDirs {
  claudeDir: string
  codexDir: string
}

export interface LiveHandles extends MockDirs {
  /** Project paths → fake `git diff` stats, pushed over the real IPC channel. */
  workspaceStats: Record<
    string,
    { filesChanged: number; insertions: number; deletions: number; untracked: number }
  >
  /** The working Codex session that ends its turn during the demo recording. */
  flipToNeedsInput: () => void
  /** Keep the working Claude session "working" while a recording runs. */
  keepWorking: () => void
  totalSessions: number
}

/** Older tasks (2–26 days ago) that will exist only in task history. */
export function writeArchive(root: string, now = Date.now()): MockDirs & { count: number } {
  const claudeDir = join(root, 'claude')
  const codexDir = join(root, 'codex')
  const at = (daysAgo: number, hour: number): number => {
    const day = new Date(now - daysAgo * DAY)
    day.setHours(hour, 0, 0, 0)
    return day.getTime()
  }
  const claudeTask = (
    project: string,
    branch: string,
    model: string,
    title: string,
    prompt: string,
    start: number,
    changes: FileChange[],
    scale: number
  ): void => {
    const steps: ClaudeStep[] = [{ at: start, user: prompt }]
    let t = start + 30_000
    for (const change of changes) {
      steps.push({ at: t, tool: change.create === true ? 'Write' : 'Edit' })
      steps.push({ at: t + 2_000, result: true, change })
      t += 4 * MIN
    }
    steps.push({ at: t, say: 'Done. Summary of the changes is above.' })
    writeClaude(claudeDir, {
      cwd: `${HOME}/${project}`,
      branch,
      model,
      title,
      steps,
      usageScale: scale
    })
  }
  const codexTask = (
    project: string,
    branch: string,
    model: string,
    prompt: string,
    start: number,
    changes: FileChange[],
    tokens: number
  ): void => {
    writeCodex(codexDir, {
      cwd: `${HOME}/${project}`,
      branch,
      model,
      totalInput: tokens,
      totalCached: Math.round(tokens * 0.78),
      totalOutput: Math.round(tokens * 0.04),
      steps: [
        { at: start, user: prompt },
        { at: start + 40_000, shell: 'rg -n TODO src' },
        { at: start + 6 * MIN, patch: changes },
        { at: start + 14 * MIN, say: 'Patch applied and tests pass.' }
      ]
    })
  }

  claudeTask(
    'checkout-service',
    'feat/idempotency-keys',
    'claude-opus-5-5',
    'Add idempotency keys to POST /payments',
    'Add idempotency keys to POST /payments so client retries never double-charge. Store keys in Redis with a 24h TTL.',
    at(4, 10),
    [
      { file: 'src/payments/idempotency.ts', added: 118, removed: 0, create: true },
      { file: 'src/payments/routes.ts', added: 34, removed: 12 },
      { file: 'src/payments/idempotency.test.ts', added: 96, removed: 0, create: true }
    ],
    3.2
  )
  codexTask(
    'checkout-service',
    'chore/webhooks-v2',
    'gpt-5.3-codex',
    'Migrate the Stripe webhook handlers to the v2 event format',
    at(9, 15),
    [
      { file: 'src/webhooks/handlers.ts', added: 71, removed: 58 },
      { file: 'src/webhooks/types.ts', added: 22, removed: 9 }
    ],
    640_000
  )
  claudeTask(
    'analytics-dashboard',
    'perf/lazy-charts',
    'claude-sonnet-5-5',
    'Lazy-load the heavy chart bundles',
    'The dashboard ships 1.4 MB of chart code on first load. Lazy-load the chart components behind Suspense.',
    at(2, 11),
    [
      { file: 'src/charts/index.ts', added: 28, removed: 41 },
      { file: 'src/pages/Overview.tsx', added: 17, removed: 6 }
    ],
    1.6
  )
  codexTask(
    'analytics-dashboard',
    'feat/csv-export',
    'gpt-5.3-codex',
    'Add CSV export to the revenue report',
    at(12, 9),
    [{ file: 'src/reports/exportCsv.ts', added: 64, removed: 0, create: true }],
    210_000
  )
  claudeTask(
    'api-gateway',
    'fix/keepalive-502',
    'claude-opus-5-5',
    'Fix 502s when upstream closes keep-alive connections',
    'We see sporadic 502s under load. I think the upstream closes idle keep-alive sockets before we do. Investigate and fix.',
    at(6, 14),
    [
      { file: 'src/proxy/agent.ts', added: 19, removed: 7 },
      { file: 'src/proxy/agent.test.ts', added: 52, removed: 0 }
    ],
    2.4
  )
  codexTask(
    'api-gateway',
    'chore/node-24',
    'gpt-5.2',
    'Bump Node to 24 and fix the deprecation warnings',
    at(15, 16),
    [
      { file: 'package.json', added: 3, removed: 3 },
      { file: 'src/server.ts', added: 11, removed: 14 },
      { file: '.nvmrc', added: 1, removed: 1 }
    ],
    180_000
  )
  claudeTask(
    'docs-site',
    'docs/webhook-retries',
    'claude-haiku-5-5',
    'Document the new webhook retry policy',
    'Write a docs page for the webhook retry policy: schedule, backoff, and how to verify signatures on retries.',
    at(5, 13),
    [{ file: 'content/webhooks/retries.mdx', added: 142, removed: 0, create: true }],
    0.8
  )
  claudeTask(
    'docs-site',
    'feat/dark-theme',
    'claude-sonnet-5-5',
    'Add dark mode to the docs theme',
    'Add a dark theme to the docs site that follows the system preference, with a manual toggle in the header.',
    at(20, 10),
    [
      { file: 'theme/colors.css', added: 88, removed: 12 },
      { file: 'theme/Header.tsx', added: 24, removed: 3 }
    ],
    1.3
  )
  codexTask(
    'mobile-app',
    'fix/android-deeplinks',
    'gpt-5.3-codex',
    'Crash on Android 15 when opening a deep link while the app is cold',
    at(8, 17),
    [{ file: 'android/app/src/main/java/app/DeepLinks.kt', added: 26, removed: 9 }],
    420_000
  )
  claudeTask(
    'mobile-app',
    'feat/offline-queue',
    'claude-opus-5-5',
    'Offline queue for checkout requests',
    'Queue checkout requests while offline and replay them in order when connectivity returns.',
    at(18, 11),
    [
      { file: 'src/net/offlineQueue.ts', added: 156, removed: 0, create: true },
      { file: 'src/checkout/submit.ts', added: 21, removed: 8 },
      { file: 'src/net/offlineQueue.test.ts', added: 110, removed: 0, create: true }
    ],
    3.8
  )
  claudeTask(
    'infra',
    'chore/staging-vpc',
    'claude-sonnet-5-5',
    'Move staging to the new VPC',
    'Move the staging environment to the new VPC module. Keep the old one until we verify traffic.',
    at(23, 15),
    [
      { file: 'terraform/staging/main.tf', added: 47, removed: 31 },
      { file: 'terraform/staging/network.tf', added: 38, removed: 0, create: true }
    ],
    1.9
  )
  codexTask(
    'infra',
    'perf/smaller-images',
    'gpt-5.2',
    'Shrink the api-gateway Docker image with a multi-stage build',
    at(3, 9),
    [{ file: 'docker/api-gateway.Dockerfile', added: 24, removed: 17 }],
    95_000
  )

  return { claudeDir, codexDir, count: 12 }
}

/** The live board: 7 sessions across 4 projects, every status represented. */
export function writeLive(root: string, now = Date.now()): LiveHandles {
  const claudeDir = join(root, 'claude')
  const codexDir = join(root, 'codex')
  const ago = (ms: number): number => now - ms

  const paymentRetry = writeClaude(claudeDir, {
    cwd: `${HOME}/checkout-service`,
    branch: 'feat/payment-retry',
    model: 'claude-opus-5-5',
    title: 'Refactor payment retry with exponential backoff',
    usageScale: 2.1,
    steps: [
      {
        at: ago(42 * MIN),
        user: 'Refactor the payment retry logic to use exponential backoff with jitter instead of the fixed 2s delay.'
      },
      { at: ago(41 * MIN), say: "I'll start with the retry helper and its call sites." },
      { at: ago(40 * MIN), tool: 'Read' },
      { at: ago(40 * MIN - 1000), result: true },
      { at: ago(36 * MIN), tool: 'Edit' },
      {
        at: ago(36 * MIN - 1000),
        result: true,
        change: { file: 'src/payments/retry.ts', added: 64, removed: 21 }
      },
      { at: ago(31 * MIN), tool: 'Bash', description: 'Run payment unit tests' },
      { at: ago(30 * MIN), result: true, error: true },
      {
        at: ago(29 * MIN),
        say: 'Two tests assume a fixed delay. Switching them to a seeded jitter source.'
      },
      { at: ago(27 * MIN), tool: 'Edit' },
      {
        at: ago(27 * MIN - 1000),
        result: true,
        change: { file: 'src/payments/retry.test.ts', added: 38, removed: 9 }
      },
      { at: ago(9 * MIN), user: 'Also cap the total retry time at 30 seconds.' },
      { at: ago(7 * MIN), tool: 'Edit' },
      {
        at: ago(7 * MIN - 1000),
        result: true,
        change: { file: 'src/payments/retry.ts', added: 12, removed: 2 }
      },
      { at: ago(15_000), tool: 'Bash', description: 'Run payment unit tests' }
    ]
  })

  writeClaude(claudeDir, {
    cwd: `${HOME}/checkout-service`,
    branch: 'test/refund-flow',
    model: 'claude-sonnet-5-5',
    title: 'Integration tests for the refund flow',
    usageScale: 1.4,
    steps: [
      {
        at: ago(55 * MIN),
        user: 'Write integration tests for the refund flow: happy path, double-refund rejection, and the webhook race we saw in prod last week.'
      },
      {
        at: ago(54 * MIN),
        say: 'Starting with the webhook race, since it needs a harness that can interleave events deterministically.'
      },
      { at: ago(53 * MIN), tool: 'Read' },
      { at: ago(53 * MIN - 1000), result: true },
      { at: ago(48 * MIN), tool: 'Write' },
      {
        at: ago(48 * MIN - 1000),
        result: true,
        change: { file: 'test/refunds.integration.test.ts', added: 186, removed: 0, create: true }
      },
      { at: ago(44 * MIN), tool: 'Bash', description: 'Run the refund integration suite' },
      { at: ago(43 * MIN), result: true, error: true },
      {
        at: ago(41 * MIN),
        say: 'The race reproduces: refund.settled can land before refund.created when the PSP retries. Pinning it with an ordered fake webhook bus.'
      },
      { at: ago(30 * MIN), tool: 'Edit' },
      {
        at: ago(30 * MIN - 1000),
        result: true,
        change: { file: 'test/support/webhookBus.ts', added: 54, removed: 6 }
      },
      { at: ago(9 * MIN), tool: 'Bash', description: 'Run the refund integration suite' },
      { at: ago(9 * MIN - 1000), result: true },
      {
        at: ago(4 * MIN),
        say: 'All 12 refund tests pass, including the webhook race. Should I also cover partial refunds and currency-mismatch rejections while the harness is open?'
      }
    ]
  })

  const datepicker = writeCodex(codexDir, {
    cwd: `${HOME}/analytics-dashboard`,
    branch: 'fix/flaky-datepicker',
    model: 'gpt-5.3-codex',
    totalInput: 96_000,
    totalCached: 71_000,
    totalOutput: 5_200,
    steps: [
      {
        at: ago(26 * MIN),
        user: 'DateRangePicker.test.tsx fails about once in five CI runs with an off-by-one at month end. Find the cause and fix it.'
      },
      { at: ago(25 * MIN), shell: 'rg -n "endOfMonth" src' },
      {
        at: ago(21 * MIN),
        say: 'The test builds dates in local time but the picker normalizes to UTC, so runs near midnight UTC cross a month boundary.'
      },
      {
        at: ago(14 * MIN),
        patch: [{ file: 'src/components/DateRangePicker.tsx', added: 9, removed: 4 }]
      },
      {
        at: ago(6 * MIN),
        patch: [{ file: 'src/components/DateRangePicker.test.tsx', added: 37, removed: 14 }]
      },
      { at: ago(30_000), shell: 'npx vitest run DateRangePicker --repeat 50' }
    ]
  })

  writeClaude(claudeDir, {
    cwd: `${HOME}/analytics-dashboard`,
    branch: 'chore/chart-lib-v5',
    model: 'claude-sonnet-5-5',
    title: 'Upgrade charting library to v5',
    usageScale: 1.6,
    steps: [
      {
        at: ago(100 * MIN + 5 * MIN),
        user: 'Upgrade the charting library to v5 and fix the breaking API changes.'
      },
      { at: ago(98 * MIN), tool: 'Bash', description: 'Install chart library v5' },
      { at: ago(97 * MIN), result: true },
      { at: ago(60 * MIN), tool: 'Edit' },
      {
        at: ago(60 * MIN - 1000),
        result: true,
        change: { file: 'src/charts/RevenueChart.tsx', added: 46, removed: 18 }
      },
      { at: ago(18 * MIN), tool: 'Bash', description: 'Type-check the chart components' },
      { at: ago(18 * MIN - 2000), result: true }
    ]
  })

  writeClaude(claudeDir, {
    cwd: `${HOME}/api-gateway`,
    branch: 'feat/request-id',
    model: 'claude-opus-5-5',
    title: 'Propagate request IDs across services',
    usageScale: 1.8,
    steps: [
      {
        at: ago(70 * MIN),
        user: 'Generate a request ID at the gateway and propagate it to every upstream call and log line.'
      },
      { at: ago(66 * MIN), tool: 'Grep' },
      { at: ago(66 * MIN - 1000), result: true },
      { at: ago(50 * MIN), tool: 'Edit' },
      {
        at: ago(50 * MIN - 1000),
        result: true,
        change: { file: 'src/middleware/requestId.ts', added: 28, removed: 4 }
      },
      { at: ago(30 * MIN), tool: 'Edit' },
      {
        at: ago(30 * MIN - 1000),
        result: true,
        change: { file: 'src/proxy/forward.ts', added: 11, removed: 2 }
      },
      {
        at: ago(11 * MIN),
        say: 'Request IDs now flow through the proxy and logger. Do you want the header named X-Request-Id or traceparent (W3C)?'
      }
    ]
  })

  writeCodex(codexDir, {
    cwd: `${HOME}/api-gateway`,
    branch: 'docs/openapi-v2',
    model: 'gpt-5.2',
    totalInput: 240_000,
    totalCached: 188_000,
    totalOutput: 6_800,
    steps: [
      {
        at: ago(2 * HOUR + 35 * MIN),
        user: 'Regenerate the OpenAPI spec for the v2 endpoints and make sure the examples still validate.'
      },
      { at: ago(2 * HOUR + 30 * MIN), shell: 'npm run openapi:generate' },
      {
        at: ago(2 * HOUR + 15 * MIN),
        patch: [{ file: 'openapi/v2.yaml', added: 212, removed: 97 }]
      },
      { at: ago(2 * HOUR + 5 * MIN), shell: 'npm run openapi:validate' },
      { at: ago(2 * HOUR), say: 'Spec regenerated; all 48 examples validate.' }
    ]
  })

  writeClaude(claudeDir, {
    cwd: `${HOME}/docs-site`,
    branch: 'main',
    model: 'claude-haiku-5-5',
    title: 'Fix broken links in getting-started guide',
    usageScale: 0.9,
    steps: [
      {
        at: ago(3 * HOUR + 20 * MIN),
        user: 'Find and fix the broken links in the getting-started guide.'
      },
      { at: ago(3 * HOUR + 18 * MIN), tool: 'Bash', description: 'Check links' },
      { at: ago(3 * HOUR + 17 * MIN), result: true },
      { at: ago(3 * HOUR + 10 * MIN), tool: 'Edit' },
      {
        at: ago(3 * HOUR + 10 * MIN - 1000),
        result: true,
        change: { file: 'content/getting-started.mdx', added: 7, removed: 7 }
      },
      { at: ago(3 * HOUR), say: 'Fixed 7 broken links; the link checker is clean.' }
    ]
  })

  return {
    claudeDir,
    codexDir,
    totalSessions: 7,
    workspaceStats: {
      [`${HOME}/checkout-service`]: {
        filesChanged: 3,
        insertions: 142,
        deletions: 38,
        untracked: 2
      },
      [`${HOME}/analytics-dashboard`]: {
        filesChanged: 2,
        insertions: 46,
        deletions: 18,
        untracked: 0
      },
      [`${HOME}/api-gateway`]: { filesChanged: 2, insertions: 39, deletions: 6, untracked: 1 }
    },
    flipToNeedsInput: () => {
      const t = Date.now()
      appendFileSync(
        datepicker,
        [
          JSON.stringify({
            timestamp: iso(t - 1500),
            type: 'response_item',
            payload: {
              type: 'function_call_output',
              call_id: 'call_live',
              output: JSON.stringify({ output: '', metadata: { exit_code: 0 } })
            }
          }),
          JSON.stringify({
            timestamp: iso(t),
            type: 'response_item',
            payload: {
              type: 'message',
              role: 'assistant',
              content: [
                {
                  type: 'output_text',
                  text: '50/50 runs green. The fix pins the test clock to UTC. Want me to open a PR?'
                }
              ]
            }
          })
        ].join('\n') + '\n'
      )
    },
    keepWorking: () => {
      const t = Date.now()
      appendFileSync(
        paymentRetry,
        JSON.stringify({
          isSidechain: false,
          type: 'user',
          uuid: `r-live-${t}`,
          timestamp: iso(t),
          cwd: `${HOME}/checkout-service`,
          gitBranch: 'feat/payment-retry',
          message: {
            role: 'user',
            content: [{ tool_use_id: 'toolu_live', type: 'tool_result', content: 'ok' }]
          }
        }) + '\n'
      )
    }
  }
}
