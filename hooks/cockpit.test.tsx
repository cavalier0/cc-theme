import { expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'

import { segmentsOf } from './cards'
import { windowsOf } from './usage'

const PANE = {
  plugin: 'cavalier0-theme',
  component: 'Pane',
  requestId: 'cockpit',
  props: { title: 'Cockpit', isFocused: false, bodyColumns: 50, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} },
} as const

const RESET = new Date(Date.UTC(2030, 0, 1)).toISOString()

/** Stands in for the engine beneath the mod. */
const NOW = Date.UTC(2029, 11, 31, 20)

const engine = (
  on: On,
  opts: { remote?: boolean; cwd?: string; repoRoot?: string | null; files?: Record<string, string>; firstPrompt?: string; env?: Record<string, string>; tools?: Record<string, unknown>; compact?: number; git?: string; realClock?: boolean; unplaced?: string; run?: (argv: string[]) => string | undefined } = {},
) => {
  // The engine resolves a Windows path against the working directory on other systems: keep the drive-rooted tail.
  const k = (p: string) => p.replace(/\\/g, '/').replace(/^.*?(?=[A-Za-z]:\/)/, '')
  on('session.messages', () => ({
    value: opts.firstPrompt ? [{ role: 'user', text: '<system-reminder>x</system-reminder>', toolUses: [] }, { role: 'user', text: opts.firstPrompt, toolUses: [] }] : [],
  }))
  const files = new Map<string, string>(Object.entries(opts.files ?? {}))
  on('fs.exists', (_, e) => ({ value: files.has(k(e.path)) }))
  on('fs.list', (_, e) => {
    // The directories directly under a path, from the fake files' paths.
    const dir = k(e.path).replace(/\/+$/, '') + '/'
    const names = new Set([...files.keys()].filter(p => p.startsWith(dir)).map(p => p.slice(dir.length).split('/')[0]!))
    return { value: [...names].map(name => ({ name, kind: 'dir', size: 0, mtimeMs: 0, isLink: false })) as never }
  })
  on('fs.read', (_, e) => {
    const text = files.get(k(e.path))
    if (text === undefined) throw new Error('missing')
    return { value: text }
  })
  on('fs.write', (_, e) => {
    files.set(k(e.path), e.text)
    return { value: undefined }
  })
  on('fs.stat', (_, e) => {
    if (!files.has(k(e.path))) throw new Error('missing')
    return { value: { kind: 'file', size: 1, mtimeMs: 1, isLink: false } as never }
  })
  if (!opts.realClock) on('clock.sleep', () => ({ value: undefined }))
  on('session.id', () => ({ value: 'me-session' }))
  const themes: unknown[] = []
  const opened: { id: string }[] = []
  const panes: string[] = []
  const store = new Map<string, unknown>()
  const logs: string[] = []
  on('store.get', (_, e) => ({ value: store.get(e.key) }))
  on('store.set', (_, e) => {
    store.set(e.key, e.value)
    return { value: undefined }
  })
  on('ui.log', (_, e) => {
    logs.push(JSON.stringify(e))
    return { value: undefined }
  })
  if (!opts.realClock) {
    on('clock.now', () => ({ value: NOW }))
    on('clock.every', () => ({ value: undefined }))
  }
  on('env.get', (_, e) => ({
    value: opts.env?.[e.name] ?? (e.name === 'USERPROFILE' ? 'C:\\Users\\me' : e.name === 'CLAUDE_CODE_REMOTE' && opts.remote ? 'true' : undefined),
  }))
  on('session.info', () => ({ value: { transcriptPath: '', platform: 'windows', isHosted: false } }))
  on('session.cwd', () => ({ value: opts.cwd ?? 'C:/code/app' }))
  on('session.repo', () => ({
    value: opts.repoRoot === null ? null : { root: opts.repoRoot ?? 'C:/code/app', remote: null, internal: false, name: null },
  }))
  on('session.model', () => ({ value: 'claude-opus-5-5' }))
  on('session.usage', (_, e) => ({
    value: {
      startedAt: 0,
      context: {
        tokens: 50_000,
        window: 200_000,
        percent: 25,
        ...(opts.compact && (e as { breakdown?: string }).breakdown ? { breakdown: { rawMaxTokens: opts.compact } } : {}),
      },
      rateLimits: [
        { kind: 'five_hour', percentUsed: 42, resetsAt: RESET },
        { kind: 'seven_day', percentUsed: 18, resetsAt: RESET },
      ],
      cost: { usd: 1.5 },
    },
  }))
  on('theme.set', (_, e) => {
    themes.push(e)
    return { value: { isDrawn: true, requestId: 't' } }
  })
  on('command.register', () => ({ value: { command: 'cockpit' } }))
  on('tool.register', () => ({ value: { tool: 'mcp__cavalier0-theme__step' } }))
  on('ui.open', (_, e) => {
    opened.push(e)
    if (!panes.includes(e.id)) panes.push(e.id)
    return { value: opts.unplaced ? { isPlaced: false as const, reason: opts.unplaced } : { isPlaced: true as const } }
  })
  on('agent.list', () => ({ value: [] }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  const called: { tool: string; input: unknown }[] = []
  on('tool.call', (_, e) => {
    called.push({ tool: String(e.tool), input: e })
    return { result: (opts.tools?.[String(e.tool)] ?? {}) as never }
  })
  const runs: string[][] = []
  on('process.run', (_, e) => {
    runs.push([...e.argv])
    const out = opts.run?.([...e.argv])
    if (out !== undefined) return { value: { exitCode: 0, stdout: `${out}\n`, stderr: '' } as never }
    return { value: { exitCode: opts.git && e.argv[0] === 'git' ? 0 : 1, stdout: opts.git ?? '', stderr: '' } as never }
  })
  return { themes, opened, logs, files, panes, called, runs }
}

test('a cloud session gets the violet look and the widget shows CLOUD', async ($, on) => {
  const { themes, opened, logs } = engine(on, { remote: true })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  expect(logs).toEqual([])

  expect(themes.length).toBeGreaterThan(0)
  expect(JSON.stringify(themes[0])).toContain('drift')
  expect(JSON.stringify(opened[0])).toContain('widget')

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop', props: { ...PANE.props, placement: 'widget' } })
  const chip = await ui.find({ type: 'Text', text: /CLOUD/ })
  expect(chip?.props.backgroundColor).toBe('#9a7fe0')
  const bar = (await ui.find({ text: /42%/ })) ?? (await ui.find({ type: 'Text', text: /42%/ }))
  expect(bar).toBeDefined()
  await ui.unmount()
})

test('a worktree is told apart from the main checkout', async ($, on) => {
  engine(on, { cwd: 'C:/code/app/.claude/worktrees/t-0003', repoRoot: 'C:/code/app' })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /WORKTREE/ })).toBeDefined()
  await ui.unmount()
})


test("a subagent's current action shows on its card", async ($, on) => {
  engine(on)
  on('agent.spawn', () => ({ model: 'claude-sonnet-5-5', agentId: 'ag1' }))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.agent.spawn({ prompt: 'Look through the save system', description: 'Audit saves', subagentType: 'Explore' } as never)
  await $.tool.call({ tool: 'Read', file_path: 'C:/code/app/save_manager.ts', agentId: 'ag1' } as never)

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: 'Audit saves' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: 'Reading save_manager.ts' })).toBeDefined()
  await ui.unmount()
})

test('settings change a colour and re-apply the look', async ($, on) => {
  const { themes } = engine(on)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'settings' })
  await ui.select({ key: 'sel-local', value: '#de8452' })
  expect(JSON.stringify(themes[themes.length - 1])).toContain('drift')
  expect(themes.length).toBeGreaterThan(1)
  await ui.unmount()
})

test('tables split out of a reply, code fences left alone', () => {
  const segs = segmentsOf('Intro\n\n| A | B |\n|---|--:|\n| 1 | 2 |\n\n```\n| x | y |\n|---|---|\n```')
  expect(segs?.filter(s => s.kind === 'table').length).toBe(1)
  expect(segmentsOf('no tables here')).toBeNull()
})

test('pace forecast warns when the window fills before reset', () => {
  const now = Date.UTC(2030, 0, 1) - 3 * 3600_000
  const samples = [{ at: now - 30 * 60_000, five: 30, fiveReset: RESET }]
  const w = windowsOf([{ kind: 'five_hour', percentUsed: 60, resetsAt: RESET }], samples, now)
  // 30 points in 30 min -> 40 min to full, resets in 3h.
  expect(Math.round(w.fiveHour?.fullInMin ?? 0)).toBe(40)
})

const ROOT = 'C:/Users/me/.claude/cavalier0-theme'


test('settings are read from, and saved to, the shared file', async ($, on) => {
  const { files, themes } = engine(on, {
    files: { [`${ROOT}/prefs.json`]: JSON.stringify({ colors: { local: '#c873c4' }, sound: false, backdrop: true, folded: [] }) },
  })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  expect(JSON.stringify(themes[0])).not.toContain('"sound"')
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect((await ui.find({ type: 'Text', text: / LOCAL / }))?.props.backgroundColor).toBe('#c873c4')
  await ui.press({ key: 'settings' })
  await ui.press({ key: 'backdrop' })
  expect(JSON.parse(files.get(`${ROOT}/prefs.json`) ?? '{}').backdrop).toBe(false)
  await ui.unmount()
})






test('sections can be reordered in settings, and old sections drop out', async ($, on) => {
  const { files } = engine(on, { files: { [`${ROOT}/prefs.json`]: JSON.stringify({ order: ['sessions', 'usage', 'agents', 'tasks', 'plan'] }) } })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: 'settings' })
  await ui.press({ key: 'down-usage' })
  expect(JSON.parse(files.get(`${ROOT}/prefs.json`) ?? '{}').order).toEqual(['agents', 'usage', 'tasks', 'queue'])
  await ui.unmount()
})

test('the band shows usage and spend in pounds, and its button toggles the cockpit', async ($, on) => {
  const { panes } = engine(on)
  on('ui.panes', () => ({ value: panes.map(id => ({ id })) as never }))
  on('ui.close', (_, e) => {
    panes.splice(panes.indexOf(e.id), 1)
    return { value: undefined }
  })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const band = await $.ui.mount({ plugin: 'cavalier0-theme', surface: 'desktop', component: 'AbovePrompt', props: { hasSurvey: false } as never })
  expect(await band.find({ type: 'Text', text: '5h' })).toBeDefined()
  expect(await band.find({ type: 'Text', text: '42%' })).toBeDefined()
  // $1.50 at the fixed rate.
  expect(await band.find({ type: 'Text', text: '≈£1.19' })).toBeDefined()
  expect(await band.find({ type: 'Text', text: /waiting on you/ })).toBeUndefined()
  expect(panes).toEqual(['cockpit'])
  await band.press({ key: 'cockpit-toggle' })
  expect(panes).toEqual([])
  await band.press({ key: 'cockpit-toggle' })
  expect(panes).toEqual(['cockpit'])
  await band.unmount()
})

test('the band can be switched off in settings', async ($, on) => {
  engine(on, { files: { [`${ROOT}/prefs.json`]: JSON.stringify({ band: false }) } })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const band = await $.ui.mount({ plugin: 'cavalier0-theme', surface: 'desktop', component: 'AbovePrompt', props: { hasSurvey: false } as never })
  expect(await band.find({ type: 'Button', key: 'cockpit-toggle' } as never)).toBeUndefined()
  await band.unmount()
})







test('the Agents header sums the agents and their cost', async ($, on) => {
  engine(on)
  on('agent.spawn', () => ({ model: 'claude-sonnet-5-5', agentId: 'ag1' }))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const dock0 = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await dock0.find({ type: 'Text', text: /^\s*none$/ })).toBeDefined()
  await dock0.unmount()
  await $.agent.spawn({ prompt: 'p', description: 'Audit saves', subagentType: 'Explore' } as never)
  const dock = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await dock.find({ type: 'Text', text: /1 total/ })).toBeDefined()
  await dock.unmount()
})

test('a command left running in the background is listed, and can be stopped', async ($, on) => {
  const { called } = engine(on, { tools: { Bash: { stdout: '', stderr: '', backgroundTaskId: 'bg1' } } })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.tool.call({ tool: 'Bash', command: 'make test', description: 'Run the full suite', run_in_background: true } as never)
  const dock = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await dock.find({ type: 'Text', text: 'Run the full suite' })).toBeDefined()
  expect(await dock.find({ type: 'Text', text: /1 running/ })).toBeDefined()
  await dock.press({ key: 'stop-bg1' })
  expect(called.some(c => c.tool === 'TaskStop' && (c.input as { task_id?: string }).task_id === 'bg1')).toBe(true)
  expect(await dock.find({ type: 'Text', text: /command · stopped/ })).toBeDefined()
  await dock.unmount()
})

test('a running command shows its latest output line, the band counts it, and its end is notified', async ($, on) => {
  const out = '/tmp/s/tasks/bg2.output'
  const clock = mock.clock(on, { now: NOW })
  engine(on, {
    realClock: true,
    tools: { Bash: { stdout: '', stderr: '', backgroundTaskId: 'bg2', backgroundOutputPath: out } },
    files: { [out]: 'compiling…\n\x1b[32m  ✓ 41 of 60 tests passed\x1b[0m\n' },
  })
  const notes: string[] = []
  on('ui.notify', (_, e) => {
    notes.push(e.text)
    return { value: { isSent: true, channel: 'desktop' } as never }
  })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.tool.call({ tool: 'Bash', command: 'npm test', description: 'Run tests', run_in_background: true } as never)
  await clock.advance(2000)
  const dock = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await dock.find({ type: 'Text', text: '✓ 41 of 60 tests passed' })).toBeDefined()
  await dock.unmount()
  const band = await $.ui.mount({ plugin: 'cavalier0-theme', surface: 'desktop', component: 'AbovePrompt', props: { hasSurvey: false } as never })
  expect(await band.find({ type: 'Text', text: /^1 bg · / })).toBeDefined()
  await band.unmount()
  // The engine's task notice arrives as a message; the heartbeat settles it.
  const msg = await $.ui.mount({
    plugin: 'cavalier0-theme',
    surface: 'desktop',
    component: 'UserMessage',
    props: { text: '', origin: { kind: 'task-notification' }, task: { id: 'bg2', status: 'completed' } } as never,
  })
  await msg.unmount()
  await clock.advance(3000)
  expect(notes.some(n => /Finished after .*: Run tests/.test(n))).toBe(true)
})

test('a task the engine no longer lists at a turn end is marked ended, without a notification', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  engine(on, { realClock: true, tools: { Bash: { stdout: '', stderr: '', backgroundTaskId: 'old1' } } })
  const notes: string[] = []
  on('ui.notify', (_, e) => {
    notes.push(e.text)
    return { value: { isSent: true, channel: 'desktop' } as never }
  })
  on('classic.Stop', () => ({}) as never)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.tool.call({ tool: 'Bash', command: 'render.sh', description: 'Render preview', run_in_background: true } as never)
  // Still in flight at the first turn end: stays running.
  await $.classic.Stop({ stop_hook_active: false, background_tasks: [{ id: 'old1', type: 'shell', status: 'running', description: 'Render preview' }] } as never)
  await clock.advance(90_000)
  let dock = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await dock.find({ type: 'Text', text: /command · running/ })).toBeDefined()
  await dock.unmount()
  // Gone at the next (a restart killed it): ended after the grace period.
  await $.classic.Stop({ stop_hook_active: false, background_tasks: [] } as never)
  await clock.advance(90_000)
  dock = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await dock.find({ type: 'Text', text: /command · ended/ })).toBeDefined()
  await dock.unmount()
  expect(notes).toEqual([])
})

test('a command\'s output is found under the Windows temp folder when the result names no path', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  const out = 'C:/Users/me/AppData/Local/Temp/claude/C--code-app/me-session/tasks/bg3.output'
  engine(on, {
    realClock: true,
    env: { TEMP: 'C:\\Users\\me\\AppData\\Local\\Temp' },
    tools: { Bash: { stdout: '', stderr: '', backgroundTaskId: 'bg3' } },
    files: { [out]: 'frame 1200/2880\n' },
  })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.tool.call({ tool: 'Bash', command: 'ffmpeg …', description: 'Render', run_in_background: true } as never)
  await clock.advance(4000)
  const dock = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await dock.find({ type: 'Text', text: 'frame 1200/2880' })).toBeDefined()
  await dock.unmount()
})

test('a watcher is listed until its deadline', async ($, on) => {
  engine(on, { tools: { Monitor: { taskId: 'm1', timeoutMs: 600_000 } } })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.tool.call({ tool: 'Monitor', description: 'Wait for release build to finish', timeout_ms: 600_000 } as never)
  const dock = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await dock.find({ type: 'Text', text: /watcher · running/ })).toBeDefined()
  await dock.unmount()
})

test('the header shows the git branch beside the folder', async ($, on) => {
  engine(on, { git: 'main\n' })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const dock = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await dock.find({ type: 'Text', text: 'app · main' })).toBeDefined()
  await dock.unmount()
})


test('the cockpit has no session list or plan, and shows spend in pounds', async ($, on) => {
  engine(on)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.tool.call({ tool: 'mcp__ccd_turn__update_plan', items: [{ content: 'Fix the bug', status: 'in_progress' }] } as never)
  const dock = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await dock.find({ type: 'Text', text: /Sessions/ })).toBeUndefined()
  expect(await dock.find({ type: 'Text', text: 'Fix the bug' })).toBeUndefined()
  expect(await dock.find({ type: 'Text', text: 'This session ≈£1.19 at API prices' })).toBeDefined()
  await dock.unmount()
})

// ---- repo modes (AFK, NUMEN): files in git's common directory, named by the pipeline's prefix
const GIT_COMMON = 'C:/code/app/.git'
const modeEngine = (on: On, files: Record<string, string>) =>
  engine(on, {
    files: { 'C:/code/app/.pipeline/config.yml': 'name: x\nprefix: harness   # P3\n', ...files },
    run: argv =>
      argv.includes('--git-common-dir') ? GIT_COMMON : argv.includes('--show-toplevel') ? 'C:/code/app' : argv.includes('--abbrev-ref') ? 'main' : undefined,
  })

test('AFK shows in the header and on the band while the unattended file is on', async ($, on) => {
  modeEngine(on, { [`${GIT_COMMON}/harness-unattended`]: '{"start": "2029-12-31T07:00:00", "until": null}' })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const dock = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await dock.find({ type: 'Text', text: ' AFK ' })).toBeDefined()
  await dock.unmount()
  const band = await $.ui.mount({ plugin: 'cavalier0-theme', surface: 'desktop', component: 'AbovePrompt', props: { hasSurvey: false } as never })
  expect(await band.find({ type: 'Text', text: 'AFK' })).toBeDefined()
  await band.unmount()
})

test('no chip once the mode has ended, by its end time or its .ended record', async ($, on) => {
  modeEngine(on, {
    [`${GIT_COMMON}/harness-unattended`]: '{"start": "2029-12-01T07:00:00", "until": "2029-12-02T07:00:00"}',
    [`${GIT_COMMON}/harness-unattended.ended`]: '{"start": "x", "end": "y", "reason": "time"}',
  })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const dock = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await dock.find({ type: 'Text', text: ' AFK ' })).toBeUndefined()
  await dock.unmount()
})

test("another prefix's mode file is not this repo's; NUMEN shows from its own file", async ($, on) => {
  modeEngine(on, {
    [`${GIT_COMMON}/aethon-unattended`]: '{"start": "2029-12-31T07:00:00", "until": null}',
    [`${GIT_COMMON}/harness-numen.json`]: '{"start": "2029-12-31T07:00:00", "until": "2030-01-05T07:00:00"}',
  })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const dock = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await dock.find({ type: 'Text', text: ' AFK ' })).toBeUndefined()
  expect(await dock.find({ type: 'Text', text: ' NUMEN ' })).toBeDefined()
  await dock.unmount()
})

test("/cockpit says why when the app leaves the pane undrawn", async ($, on) => {
  engine(on, { unplaced: 'the attached surfaces place no panes' })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const undrawn = await $.command.run({ command: 'cockpit' })
  expect(JSON.stringify(undrawn)).toContain("isn't drawing it: the attached surfaces place no panes")
})

test('/cockpit confirms when the pane is drawn', async ($, on) => {
  engine(on)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  expect(JSON.stringify(await $.command.run({ command: 'cockpit' }))).toContain('Cockpit opened.')
})

test('context is measured against the compaction window when a session sets a smaller one', async ($, on) => {
  engine(on, { compact: 100_000 })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const dock = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await dock.find({ type: 'Text', text: /50% · .*\/100k/ })).toBeDefined()
  await dock.unmount()
})

test('OLED black sets a true black ground and keeps the backdrop on its own switch', async ($, on) => {
  const { themes, logs } = engine(on, { files: { [`${ROOT}/prefs.json`]: JSON.stringify({ oled: true }) } })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const last = themes[themes.length - 1] as { backdrop?: unknown; colors: unknown }
  expect(last.backdrop).toBeDefined()
  expect(logs.join(' ')).not.toContain("won't paint")
  expect(JSON.stringify(last.colors).toLowerCase()).toContain('#000000')
})

// ---- the build queue, from the overview pages' local server
const ago = (min: number) => new Date(NOW - min * 60_000).toISOString()
const QUEUE = {
  queue: { running: true, stopping: false, started: ago(75), ended: null, end_reason: null, paused_until: null },
  trees: [
    { name: 'Build', branch: 't-0534-x', task: 'T-0534', info: { title: 'Correct the bullet' }, lead: { task: 'T-0534', kind: 'reply-merge', since: ago(4) }, suite: null },
    {
      name: 'Build-2', branch: 't-0557-x', task: 'T-0557', info: { title: 'Hide the row' }, lead: { task: 'T-0557', kind: 'run', since: ago(32) },
      suite: { started: ago(5), step: 'GUT tests', step_started: ago(3), beat: ago(0), count: { done: 40, total: 60, failed: 2 }, stuck: false },
    },
    { name: 'Build-3', branch: 't-0001-x', task: 'T-0001', lead: null, suite: null },
  ],
  finished: [{}, {}],
  cards: {
    act: [
      { task: 'T-0600', kind: 'device', written: ago(5000) },
      { task: 'T-0505', kind: 'plan', written: ago(220) },
      { task: 'T-0487', kind: 'merge', written: ago(6) },
      { task: 'T-0499', kind: 'merge', written: ago(4) },
    ],
    review: [],
  },
}
const INDEX = '<title>Overviews</title><p><a href="/aethon/">A</a></p><p><a href="/harness/">H</a></p>'
const NO_CARDS = { ...QUEUE, queue: { running: false }, trees: [], cards: { act: [{ task: 'T-1', kind: 'merge', written: ago(1) }] } }
/** The local server: a page by path; no pages means nothing is listening. */
const server = (on: On, pages: Record<string, string> | null) => {
  const asked: string[] = []
  on('http.fetch', (_, e) => {
    const path = e.url.replace('http://127.0.0.1:8790', '')
    asked.push(path)
    if (!pages) throw new Error('ECONNREFUSED')
    const text = pages[path]
    return { value: { status: text === undefined ? 404 : 200, ok: text !== undefined, headers: {}, text: text ?? '' } }
  })
  return asked
}
const PAGES = { '/': INDEX, '/harness/queue.json': JSON.stringify(QUEUE), '/aethon/queue.json': JSON.stringify(NO_CARDS) }
const BAND = { plugin: 'cavalier0-theme', surface: 'desktop', component: 'AbovePrompt', props: { hasSurvey: false } as never } as const
const pipelineRepo = (files: Record<string, string> = {}) => ({
  realClock: true,
  files: { 'C:/code/app/.pipeline/config.yml': 'prefix: harness', ...files },
  run: (argv: string[]) => (argv.includes('--git-common-dir') ? GIT_COMMON : argv.includes('--show-toplevel') ? 'C:/code/app' : undefined),
})

test("a pipeline repo shows its queue: cards first, then each tree at work", async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  server(on, PAGES)
  engine(on, pipelineRepo())
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await clock.advance(5000)
  const dock = await $.ui.mount({ ...PANE, surface: 'desktop' })
  for (const text of ['4 cards waiting on you', 'T-0499 merge', 'T-0505 plan', '+1 more: 1 device · /cards', 'T-0534 Correct the bullet', 'Build · merging · 4m', 'GUT tests · 40/60, 2 failed · 3m', 'Holding a branch: T-0001', '2 finished this run'])
    expect(await dock.find({ type: 'Text', text })).toBeDefined()
  expect(await dock.find({ type: 'Text', text: /2 of 3 trees · 1h15/ })).toBeDefined()
  await dock.unmount()
  const widget = await $.ui.mount({ ...PANE, surface: 'desktop', props: { ...PANE.props, placement: 'widget' } })
  expect(await widget.find({ type: 'Text', text: '● Queue 2/3' })).toBeDefined()
  await widget.unmount()
  const band = await $.ui.mount(BAND)
  expect(await band.find({ type: 'Text', text: '2/3' })).toBeDefined()
  expect(await band.find({ type: 'Text', text: '5 cards' })).toBeDefined() // this repo's and the other's
  await band.unmount()
})

test('any other repo gets the cards pill only', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  server(on, PAGES)
  engine(on, { realClock: true })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await clock.advance(5000)
  const dock = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await dock.find({ type: 'Text', text: /Queue/ })).toBeUndefined()
  await dock.unmount()
  const band = await $.ui.mount(BAND)
  expect(await band.find({ type: 'Text', text: '5 cards' })).toBeDefined()
  expect(await band.find({ type: 'Text', text: 'queue' })).toBeUndefined()
  await band.unmount()
})

test('with the server off, a pipeline repo says so and the band stays quiet', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  server(on, null)
  engine(on, pipelineRepo())
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await clock.advance(5000)
  const dock = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await dock.find({ type: 'Text', text: /server off/ })).toBeDefined()
  await dock.unmount()
  const band = await $.ui.mount(BAND)
  expect(await band.find({ type: 'Text', text: /cards?$/ })).toBeUndefined()
  await band.unmount()
})

test('a cloud session never asks the local server', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  const asked = server(on, PAGES)
  engine(on, { ...pipelineRepo(), remote: true })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await clock.advance(10_000)
  expect(asked).toEqual([])
})

test("a fresh reading from another session is used instead of asking again", async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  const asked = server(on, PAGES)
  const snap = { running: true, stopping: false, trees: [], cards: [], finished: 7 }
  engine(on, pipelineRepo({ [`${ROOT}/queue-harness.json`]: JSON.stringify({ at: NOW - 2000, snap }) }))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await clock.advance(1000)
  expect(asked).not.toContain('/harness/queue.json')
  await clock.advance(15_000)
  expect(asked).toContain('/harness/queue.json')
})
