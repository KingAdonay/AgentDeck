/**
 * Captures the README screenshots and the demo GIF frames from a
 * real build running against fabricated transcripts (see mock-data.ts).
 *
 * Not part of the e2e suite: run with `npm run media:capture` (macOS, a
 * Retina display gives 2x images). Output lands in test-results/media/:
 * PNG stills plus frames/ + frames.json for the GIF.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { launchApp } from '../launch'
import { writeArchive, writeLive } from './mock-data'

const OUT = process.env['MEDIA_OUT'] ?? join(__dirname, '..', '..', 'test-results', 'media')
const WIDTH = 1440
const HEIGHT = 860

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

/** A visible pointer for recordings (screenshots never include the OS cursor). */
async function installCursor(page: Page): Promise<void> {
  await page.evaluate(() => {
    const ns = 'http://www.w3.org/2000/svg'
    const cursor = document.createElement('div')
    cursor.style.cssText =
      'position:fixed;left:0;top:0;width:24px;height:24px;pointer-events:none;z-index:2147483647;' +
      'transform:translate(-100px,-100px);filter:drop-shadow(0 1px 2px rgba(0,0,0,.6))'
    const svg = document.createElementNS(ns, 'svg')
    svg.setAttribute('width', '24')
    svg.setAttribute('height', '24')
    svg.setAttribute('viewBox', '0 0 24 24')
    const path = document.createElementNS(ns, 'path')
    path.setAttribute('d', 'M3 2 L3 19 L7.5 14.8 L10.6 21.5 L13.4 20.2 L10.4 13.7 L16.5 13.7 Z')
    path.setAttribute('fill', '#ffffff')
    path.setAttribute('stroke', '#111111')
    path.setAttribute('stroke-width', '1.3')
    path.setAttribute('stroke-linejoin', 'round')
    svg.appendChild(path)
    cursor.appendChild(svg)
    document.body.appendChild(cursor)

    const ring = document.createElement('div')
    ring.style.cssText =
      'position:fixed;left:-14px;top:-14px;width:28px;height:28px;border-radius:50%;' +
      'border:2px solid rgba(255,255,255,.7);pointer-events:none;z-index:2147483646;opacity:0;' +
      'transition:opacity .35s ease-out, transform .35s ease-out'
    document.body.appendChild(ring)

    // Driven explicitly by Pointer rather than by mousemove listeners, so a
    // real OS pointer passing over the window can never leak into a recording.
    const w = window as unknown as Record<string, (x: number, y: number) => void>
    w['__demoCursor'] = (x, y) => {
      cursor.style.transform = `translate(${x - 3}px, ${y - 2}px)`
    }
    w['__demoClick'] = (x, y) => {
      ring.style.transition = 'none'
      ring.style.opacity = '1'
      ring.style.transform = `translate(${x}px, ${y}px) scale(.5)`
      requestAnimationFrame(() => {
        ring.style.transition = 'opacity .35s ease-out, transform .35s ease-out'
        ring.style.opacity = '0'
        ring.style.transform = `translate(${x}px, ${y}px) scale(1.4)`
      })
    }
  })
}

/** Eased, paced pointer movement so recordings show a glide, not a jump. */
class Pointer {
  private x = WIDTH / 2
  private y = HEIGHT - 40

  constructor(private readonly page: Page) {}

  /** Move the real (synthetic) mouse and the visible demo cursor together. */
  private async moveRaw(x: number, y: number): Promise<void> {
    await this.page.mouse.move(x, y)
    await this.page.evaluate(
      ({ cx, cy }) => {
        const draw = (window as unknown as Record<string, unknown>)['__demoCursor']
        if (typeof draw === 'function') (draw as (x: number, y: number) => void)(cx, cy)
      },
      { cx: x, cy: y }
    )
  }

  async moveTo(x: number, y: number, durationMs = 550): Promise<void> {
    const steps = Math.max(8, Math.round(durationMs / 16))
    const fromX = this.x
    const fromY = this.y
    for (let i = 1; i <= steps; i++) {
      const t = i / steps
      const eased = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2
      await this.moveRaw(fromX + (x - fromX) * eased, fromY + (y - fromY) * eased)
      await sleep(16)
    }
    this.x = x
    this.y = y
  }

  async click(selector: ReturnType<Page['locator']>, durationMs?: number): Promise<void> {
    const box = await selector.boundingBox()
    if (box === null) throw new Error('element not visible')
    await this.moveTo(box.x + Math.min(box.width / 2, 60), box.y + box.height / 2, durationMs)
    await sleep(120)
    await this.page.evaluate(
      ({ cx, cy }) => {
        const ripple = (window as unknown as Record<string, unknown>)['__demoClick']
        if (typeof ripple === 'function') (ripple as (x: number, y: number) => void)(cx, cy)
      },
      { cx: this.x, cy: this.y }
    )
    await this.page.mouse.down()
    await sleep(60)
    await this.page.mouse.up()
  }

  /** Park the pointer somewhere neutral so no card shows a hover state. */
  async park(): Promise<void> {
    await this.page.mouse.move(WIDTH - 8, HEIGHT - 8)
    this.x = WIDTH - 8
    this.y = HEIGHT - 8
  }
}

async function sizeWindow(app: ElectronApplication): Promise<void> {
  await app.evaluate(
    ({ BrowserWindow }, size) => {
      const window = BrowserWindow.getAllWindows()[0]
      window?.setContentSize(size.width, size.height)
      window?.center()
      // The OS pointer must not hover or click anything mid-capture; Playwright's
      // input goes through CDP and still reaches the page.
      window?.setIgnoreMouseEvents(true)
    },
    { width: WIDTH, height: HEIGHT }
  )
}

interface Frame {
  file: string
  /** Seconds, from the compositor. */
  timestamp: number
}

async function startRecording(page: Page, dir: string): Promise<() => Promise<Frame[]>> {
  mkdirSync(dir, { recursive: true })
  const cdp = await page.context().newCDPSession(page)
  const frames: Frame[] = []
  cdp.on('Page.screencastFrame', (frame) => {
    const file = join(dir, `${String(frames.length).padStart(5, '0')}.png`)
    writeFileSync(file, Buffer.from(frame.data, 'base64'))
    frames.push({ file, timestamp: frame.metadata.timestamp ?? Date.now() / 1000 })
    void cdp.send('Page.screencastFrameAck', { sessionId: frame.sessionId }).catch(() => {})
  })
  await cdp.send('Page.startScreencast', {
    format: 'png',
    maxWidth: WIDTH * 2,
    maxHeight: HEIGHT * 2,
    everyNthFrame: 1
  })
  return async () => {
    await cdp.send('Page.stopScreencast')
    return frames
  }
}

test('capture README and demo media', async () => {
  test.setTimeout(300_000)
  rmSync(OUT, { recursive: true, force: true })
  mkdirSync(OUT, { recursive: true })
  const root = mkdtempSync(join(tmpdir(), 'agentdeck-media-'))
  const historyDb = join(root, 'history.sqlite')

  // Phase 1: older tasks get recorded into history, then their transcripts "vanish".
  const archive = writeArchive(join(root, 'archive'))
  const first = await launchApp({
    AGENTDECK_CLAUDE_PROJECTS_DIR: archive.claudeDir,
    AGENTDECK_CODEX_SESSIONS_DIR: archive.codexDir,
    AGENTDECK_HISTORY_DB: historyDb
  })
  const firstPage = await first.firstWindow()
  await expect(firstPage.getByTestId('session-card')).toHaveCount(archive.count)
  await firstPage.getByTestId('view-history').click()
  await firstPage.getByTestId('history-range').selectOption('all')
  await expect(firstPage.getByTestId('history-row')).toHaveCount(archive.count, {
    timeout: 30_000
  })
  await first.close()

  // Phase 2: the live board, generated right before launch so statuses are fresh.
  const live = writeLive(join(root, 'live'))
  const app = await launchApp({
    AGENTDECK_CLAUDE_PROJECTS_DIR: live.claudeDir,
    AGENTDECK_CODEX_SESSIONS_DIR: live.codexDir,
    AGENTDECK_HISTORY_DB: historyDb
  })
  try {
    const page = await app.firstWindow()
    await sizeWindow(app)
    const pointer = new Pointer(page)
    const cards = page.getByTestId('session-card')
    await expect(cards).toHaveCount(live.totalSessions)

    // Mock projects don't exist on disk, so feed git diff stats through the
    // same IPC delta the WorkspaceStatsService broadcasts.
    await app.evaluate(
      ({ BrowserWindow }, payload) => {
        BrowserWindow.getAllWindows()[0]?.webContents.send('workspace:updated', payload)
      },
      { stats: live.workspaceStats }
    )
    await expect(page.getByTestId('diff-summary')).toHaveCount(3)
    await expect(page.getByTestId('count-working')).toContainText('2')
    await pointer.park()
    await sleep(400)
    await page.screenshot({ path: join(OUT, 'board.png') })

    // Session detail.
    await cards.filter({ hasText: 'Integration tests for the refund flow' }).click()
    const panel = page.getByTestId('detail-panel')
    await expect(panel.getByTestId('timeline-event').last()).toContainText('All 12 refund tests')
    await pointer.park()
    await sleep(400)
    await page.screenshot({ path: join(OUT, 'detail.png') })
    await panel.getByRole('button', { name: 'Close details' }).click()

    // Needs-input filter.
    await page.getByTestId('filter-awaiting-input').click()
    await expect(cards).toHaveCount(2)
    await pointer.park()
    await sleep(300)
    await page.screenshot({ path: join(OUT, 'filter-needs-input.png') })
    await page.getByTestId('filter-all').click()

    // Task history: live sessions + archived ones whose transcripts are gone.
    await page.getByTestId('view-history').click()
    await expect(page.getByTestId('history-row')).toHaveCount(archive.count + live.totalSessions, {
      timeout: 30_000
    })
    await pointer.park()
    await sleep(300)
    await page.screenshot({ path: join(OUT, 'history.png') })
    await page.getByTestId('view-board').click()
    await expect(cards).toHaveCount(live.totalSessions)

    // ---- Demo recording ----
    live.keepWorking()
    await installCursor(page)
    await pointer.moveTo(WIDTH / 2, HEIGHT - 40, 50)
    const stop = await startRecording(page, join(OUT, 'frames'))
    const datepickerCard = cards.filter({ hasText: 'DateRangePicker' })

    await sleep(1800)
    await pointer.moveTo(560, 470, 900)
    await sleep(600)

    // A Codex session ends its turn: the board flips it to "needs input" live.
    live.flipToNeedsInput()
    live.keepWorking()
    await expect(datepickerCard.getByTestId('status-badge')).toHaveAttribute(
      'data-status',
      'awaiting-input',
      { timeout: 10_000 }
    )
    await sleep(1800)
    await page.screenshot({ path: join(OUT, 'board-live-update.png') })

    await pointer.click(datepickerCard, 700)
    await expect(panel.getByTestId('timeline-event').last()).toContainText('50/50 runs green')
    await sleep(2800)
    await pointer.click(panel.getByRole('button', { name: 'Close details' }), 800)
    await sleep(700)

    await pointer.click(page.getByTestId('filter-awaiting-input'), 900)
    await expect(cards).toHaveCount(3)
    await sleep(2200)
    await pointer.click(page.getByTestId('filter-all'), 600)
    await sleep(900)

    await pointer.click(page.getByTestId('view-history'), 900)
    await expect(page.getByTestId('history-row').first()).toBeVisible()
    await sleep(2200)
    await pointer.click(page.getByTestId('history-search'), 700)
    await page.keyboard.type('refund', { delay: 110 })
    await expect(page.getByTestId('history-row')).toHaveCount(1)
    await sleep(2000)
    await page.getByTestId('history-search').fill('')
    await page.keyboard.type('checkout', { delay: 90 })
    // 4 checkout-service tasks + the mobile app's "checkout requests" queue.
    await expect(page.getByTestId('history-row')).toHaveCount(5)
    await sleep(2200)
    await page.getByTestId('history-search').fill('')

    await pointer.click(page.getByTestId('view-board'), 800)
    await sleep(1800)

    const frames = await stop()
    writeFileSync(join(OUT, 'frames.json'), JSON.stringify(frames, null, 2))
    expect(frames.length).toBeGreaterThan(20)
  } finally {
    await app.close()
    rmSync(root, { recursive: true, force: true })
  }
})
