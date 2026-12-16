import { expect, mock, test } from 'claude-code/testing'

import type { HudSnapshot } from '../types'

// A snapshot as collect.py writes it: account A hot on its week, codex nearly dry with d logged
// out, the box unreachable and box2 up, one codex pool halfway and a claude pool with 4 jobs in flight.
const now = Date.now() / 1000
const SNAP: HudSnapshot = {
  t: now,
  machines: {
    mac: {
      t: now, ncpu: 8, load: 3.6, cpu: 46, mem: 69, mem_total: 16, swap: 5.1, agents_gb: 3.4, disk: [51.5, 460],
      claude: { A: { live: 2, headless: 6 }, B: { live: 1, headless: 0 } },
      codex: { a: 1 },
      pools: [{ pid: 1, kind: 'codex', name: 'gaps', model: 'gpt-6-sol', total: 200, base: 0, done: 100,
                failed: 2, inflight: { a: 30, b: 20 }, started: now - 600, t: now },
              { pid: 2, kind: 'claude', name: 'audit', model: 'haiku', total: 40, base: 0, done: 10,
                failed: 0, inflight: 4, started: now - 60, t: now }],
    },
    box: { error: 'ssh: connect to host box port 22: Operation timed out' },
    box2: {
      t: now, ncpu: 4, load: 0.2, cpu: 3, mem: 12, mem_total: 8, swap: 0, agents_gb: 0, disk: [70, 75],
      claude: {}, codex: {}, pools: [],
    },
  },
  claude: {
    A: { t: now, week: 96, week_reset: now + 86400 * 3, fable: 11 },
    B: { t: now, week: 1, week_reset: now + 86400 * 5, fable: 0 },
  },
  codex: {
    a: { t: now, week: 100, week_reset: now + 86400 },
    b: { t: now, week: 97, week_reset: now + 86400 * 4 },
    d: { t: now, error: 'logged out (401)' },
  },
  codex_read: { t: now },
  sessions: [],
  archive: { t: now, name: 'archive', free: 1006, total: 1024 },
  ghostty: null,
  muted: [],
  hist: { mac: [[now - 20, 40, 60], [now - 10, 95, 66], [now, 46, 69]] },
  cost: { wall_ms: 400, cpu_ms: 90 },
}

const paneAt = (surface: 'terminal' | 'desktop', bodyColumns: number, bodyRows: number) => ({
  plugin: 'agent-fleet', surface, component: 'Pane' as const, requestId: 'hud',
  props: { title: 'hud', isFocused: false, bodyColumns, placement: 'dock' as const, scroll: { offset: 0, bodyRows }, view: {} },
})

type Mounted = {
  findAll: (q: { type: string }) => Promise<{ props: Record<string, unknown>; text: string }[]>
  unmount: () => Promise<void>
}

/** A drawing's rows as text (draw makes each row one truncating Text around its spans), unmounted after. */
const rowsOf = async (view: Mounted) => {
  const rows = (await view.findAll({ type: 'Text' })).filter(t => t.props.wrap === 'truncate').map(t => t.text)
  await view.unmount()
  return rows
}

const band = (bodyColumns: number) => ({
  plugin: 'agent-fleet',
  surface: 'terminal' as const,
  component: 'AbovePrompt' as const,
  props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 10, bodyColumns, scroll: { offset: 0, bodyRows: 10 }, view: {} },
})

test('the band fits its width and the pane shows every section', { timeoutMs: 30_000 }, async ($, on) => {
  mock.env(on, { HOME: '/h' })
  mock.store(on)
  const clock = mock.clock(on, { now: Date.now() })
  on('command.register', () => ({ value: { command: 'hud' } }))
  on('ui.panes', () => ({ value: [] }))
  on('ui.toast', () => ({ value: undefined }))
  on('session.start', (_$, e) => ({ cwd: e.cwd }))
  on('session.id', () => ({ value: 'sid-1' }))
  on('session.cwd', () => ({ value: '/h/dotfiles' }))
  on('settings.read', () => ({ value: {} }))
  on('fs.stat', () => ({ value: { kind: 'file', size: 1, mtimeMs: Date.now(), isLink: false } }))
  on('fs.read', () => ({ value: JSON.stringify(SNAP) }))
  on('fs.write', () => ({ value: undefined }))
  on('process.run', () => ({ value: { exitCode: 0, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
  await $.session.start({ cwd: '/h/dotfiles', surface: 'terminal', isInteractive: true })
  await clock.settle() // the first poll reads the snapshot

  const wide = await $.ui.mount(band(200))
  const wideText = (await wide.findAll({ type: 'Text' })).map(t => t.text).join('')
  expect(wideText).toContain('claude A')
  expect(wideText).toContain('codex a 100 b 97 d ✕')
  expect(wideText).toContain('box ✕')
  expect(wideText).toContain('box2 3·12')
  expect(wideText).toContain('⇶ 60 agents') // 6 headless + 50 codex pool turns + 4 claude pool jobs
  await wide.unmount()

  const narrow = await $.ui.mount(band(40))
  const narrowText = (await narrow.findAll({ type: 'Text' })).map(t => t.text).join('')
  expect(narrowText).not.toContain('claude')
  expect(narrowText).toContain('cx97') // tight tiers show the live codex account with the most room
  expect(narrowText).toContain('b ✕ b2 12') // box2's initial keeps its digit, apart from its number
  await narrow.unmount()

  for (const surface of ['terminal', 'desktop'] as const) {
    const text = (await rowsOf(await $.ui.mount(paneAt(surface, 52, 60)))).join('\n')
    for (const part of ['Claude', 'Codex', 'd ✕ logged out (401)', 'mac', 'box2', 'disk 70G', 'Fan-out', '100/200', 'disk 52G', 'archive 1006G free of 1024G', '✕ ssh: connect to host box']) {
      expect(text).toContain(part)
    }
    expect(text).toContain('gpt-6-sol · in flight a 30 b 20') // room for each pool's detail row
  }

  // A 12-row pane (a short split) keeps quota, the machines and the fan-out, in the rows it has.
  const short = await rowsOf(await $.ui.mount(paneAt('terminal', 60, 12)))
  expect(short.length).toBeLessThanOrEqual(12)
  for (const part of ['A●', 'Codex', 'mac', 'box2', '⇶ 60', 'gaps']) expect(short.join('\n')).toContain(part)
  expect(short.join('\n')).toMatch(/\bbox\b/) // box itself, not only as part of box2

  // Short and wide (inline above the prompt): two columns side by side.
  const wide2 = await rowsOf(await $.ui.mount(paneAt('terminal', 180, 14)))
  expect(wide2.length).toBeLessThanOrEqual(14)
  expect(wide2.some(r => r.includes('Claude') && r.includes('Fan-out'))).toBe(true)
})

test('a session the snapshot mutes (another in its Ghostty tab shows the hud) draws no band', async ($, on) => {
  mock.env(on, { HOME: '/h' })
  mock.store(on)
  const clock = mock.clock(on, { now: Date.now() })
  on('command.register', () => ({ value: { command: 'hud' } }))
  on('ui.panes', () => ({ value: [] }))
  on('ui.toast', () => ({ value: undefined }))
  on('ui.close', () => ({ value: undefined }))
  on('ui.render', $ => { const { Text } = $.ui.resolve({ surface: 'terminal', component: 'AbovePrompt' }); return <Text>engine</Text> })
  on('session.start', (_$, e) => ({ cwd: e.cwd }))
  on('session.id', () => ({ value: 'sid-1' }))
  on('session.cwd', () => ({ value: '/h/dotfiles' }))
  on('settings.read', () => ({ value: {} }))
  on('fs.stat', () => ({ value: { kind: 'file', size: 1, mtimeMs: Date.now(), isLink: false } }))
  on('fs.read', () => ({ value: JSON.stringify({ ...SNAP, muted: ['sid-1'] }) }))
  on('fs.write', () => ({ value: undefined }))
  on('process.run', () => ({ value: { exitCode: 0, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
  await $.session.start({ cwd: '/h/dotfiles', surface: 'terminal', isInteractive: true })
  await clock.settle()

  const view = await $.ui.mount(band(200))
  const text = (await view.findAll({ type: 'Text' })).map(t => t.text).join('')
  expect(text).toBe('engine') // the hook stood aside for the engine's own band
  await view.unmount()
})

test('a stalled local reading shows its error and keeps the pools it read without ps', async ($, on) => {
  mock.env(on, { HOME: '/h' })
  mock.store(on)
  const clock = mock.clock(on, { now: Date.now() })
  on('command.register', () => ({ value: { command: 'hud' } }))
  on('ui.panes', () => ({ value: [] }))
  on('ui.toast', () => ({ value: undefined }))
  on('session.start', (_$, e) => ({ cwd: e.cwd }))
  on('session.id', () => ({ value: 'sid-1' }))
  on('session.cwd', () => ({ value: '/h/dotfiles' }))
  on('settings.read', () => ({ value: {} }))
  on('fs.stat', () => ({ value: { kind: 'file', size: 1, mtimeMs: Date.now(), isLink: false } }))
  const mac = SNAP.machines.mac
  if (!mac || 'error' in mac) throw new Error('the fixture mac has a reading')
  const stalled = { ...SNAP, machines: { ...SNAP.machines, mac: { error: 'RuntimeError: ps timed out after 10s', pools: mac.pools } } }
  on('fs.read', () => ({ value: JSON.stringify(stalled) }))
  on('fs.write', () => ({ value: undefined }))
  on('process.run', () => ({ value: { exitCode: 0, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
  await $.session.start({ cwd: '/h/dotfiles', surface: 'terminal', isInteractive: true })
  await clock.settle()

  const view = await $.ui.mount(band(200))
  const text = (await view.findAll({ type: 'Text' })).map(t => t.text).join('')
  expect(text).toContain('mac ✕')
  expect(text).toContain('⇶ 54 agents') // both pools; the 6 headless runs needed ps
  await view.unmount()

  const pane = (await rowsOf(await $.ui.mount(paneAt('terminal', 52, 60)))).join('\n')
  for (const part of ['✕ RuntimeError: ps timed out after 10s', '100/200', 'Claude']) expect(pane).toContain(part)
})

test("a measurement's weekly window reaches the session's beat", async ($, on) => {
  mock.env(on, { HOME: '/h' })
  mock.store(on)
  const clock = mock.clock(on, { now: Date.now() })
  on('command.register', () => ({ value: { command: 'hud' } }))
  on('ui.panes', () => ({ value: [] }))
  on('ui.toast', () => ({ value: undefined }))
  on('session.start', (_$, e) => ({ cwd: e.cwd }))
  on('session.id', () => ({ value: 'sid-1' }))
  on('session.cwd', () => ({ value: '/h/dotfiles' }))
  on('settings.read', () => ({ value: {} }))
  on('fs.stat', () => ({ value: { kind: 'file', size: 1, mtimeMs: Date.now(), isLink: false } }))
  on('fs.read', () => ({ value: JSON.stringify(SNAP) }))
  const beats: string[] = []
  on('fs.write', (_$, e) => {
    if (e.path === '/h/.cache/hud/sessions/sid-1.json') beats.push(e.text)
    return { value: undefined }
  })
  on('process.run', () => ({ value: { exitCode: 0, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
  on('session.measure', (_$, e) => ({ changed: e.changed }))
  await $.session.start({ cwd: '/h/dotfiles', surface: 'terminal', isInteractive: true })
  await clock.settle()

  // Claude reports only the week: there is no 5-hour window to wait for.
  const resetsAt = '2026-11-15T16:00:00.000Z'
  await $.session.measure({
    context: { window: 200_000 },
    rateLimits: [{ kind: 'seven_day', percentUsed: 42, resetsAt }],
    changed: ['rateLimits'],
  })
  const last = beats.at(-1)
  if (!last) throw new Error('the measurement wrote no beat')
  expect(JSON.parse(last).limits).toMatchObject({ week: 42, week_reset: Date.parse(resetsAt) / 1000 })
})
