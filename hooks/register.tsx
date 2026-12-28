import { atom, memberOf, read, update } from 'claude-code'
import type { EngineInterface, Register, RenderChildren } from 'claude-code'

import type { AgentRun, BgTask, EnvInfo, EnvKind, Prefs, QueueTree, UsageSnap } from '../types'
import { DEFAULT_COLORS, ENV_LABEL, PRESETS, SCENE, SECTIONS, defaultPrefs, isHex, lookFor, sceneSvg, tint } from './look'
import { SHELLS, replyWithTables, segmentsOf, shellCard, shellOutOf } from './cards'
import { repoModes } from './modes'
import { readQueue } from './queue'
import { prefsStamp, readPrefs, readSamples, writePrefs, writeSamples } from './shared'
import { addSample, dur, gbp, tokens, windowsOf } from './usage'

type $ = EngineInterface

const PANE = 'cockpit'
/** Cells a section's body sits in from its heading: the width of "▾ ", so it lines up with the title. */
const INDENT = 2
const TITLE = 'Cockpit'
const STEP_TOOL = 'mcp__cavalier0-theme__step'
const STEP_BRIEF =
  `\n\n(Progress: as you work, call ${STEP_TOOL} with done/total steps and a short note so the person can follow along. Optional and silent.)`

const envA = atom({ plugin: 'cavalier0-theme', key: 'env' } as const, null, { shape: 'env-1' })
const prefsA = atom({ plugin: 'cavalier0-theme', key: 'prefs' } as const, null, { shape: 'prefs-4' })
const usageA = atom({ plugin: 'cavalier0-theme', key: 'usage' } as const, null, { shape: 'usage-1' })
const tasksA = atom({ plugin: 'cavalier0-theme', key: 'tasks' } as const, [], { shape: 'tasks-1' })
const agentsA = atom({ plugin: 'cavalier0-theme', key: 'agents' } as const, [], { shape: 'agents-1' })
const queueA = atom({ plugin: 'cavalier0-theme', key: 'queue' } as const, null, { shape: 'queue-1' })
const viewA = atom({ plugin: 'cavalier0-theme', key: 'view' } as const, 'main')
const nowA = atom({ plugin: 'cavalier0-theme', key: 'now' } as const, 0)
const commandA = atom({ plugin: 'cavalier0-theme', key: 'command' } as const, '')
const outOpenA = atom({ plugin: 'cavalier0-theme', key: 'outOpen' } as const, false)

// ---------------------------------------------------------------- environment

const norm = (p: string) => p.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
const base = (p: string) => p.replace(/\\/g, '/').replace(/\/+$/, '').split('/').pop() ?? p

const detectEnv = async ($: $): Promise<EnvInfo> => {
  const remote = await $.env.get('CLAUDE_CODE_REMOTE')
  const info = await $.session.info()
  const cwd = await $.session.cwd()
  const repo = await $.session.repo().catch(() => null)
  if (remote === 'true' || info.isHosted === true) {
    return { kind: 'cloud', detail: repo?.name ?? base(repo?.root ?? cwd) }
  }
  const c = norm(cwd)
  const isWorktree =
    (repo !== null && !c.startsWith(norm(repo.root))) || /\/\.claude\/worktrees\/|\/\.git\/worktrees\/|\/worktrees\//.test(c + '/')
  if (isWorktree) return { kind: 'worktree', detail: base(cwd) }
  return { kind: 'local', detail: base(repo?.root ?? cwd) }
}

// ---------------------------------------------------------------- prefs + look

let prefsSeen = 0

const savePrefs = async ($: $, fn: (p: Prefs) => Prefs) => {
  const next = await update($, prefsA, p => fn(p ?? defaultPrefs()))
  if (next) {
    await writePrefs($, next)
    prefsSeen = await prefsStamp($)
  }
  return next
}

/** Another session changed the shared settings: take them up and repaint. */
const followPrefs = async ($: $) => {
  const stamp = await prefsStamp($)
  if (stamp === 0 || stamp === prefsSeen) return
  prefsSeen = stamp
  const prefs = await readPrefs($)
  const had = await read($, prefsA)
  if (JSON.stringify(had) === JSON.stringify(prefs)) return
  await update($, prefsA, () => prefs)
  await applyLook($)
}

const applyLook = async ($: $) => {
  const env = await read($, envA)
  const prefs = (await read($, prefsA)) ?? defaultPrefs()
  if (!env) return
  const { args, problems } = lookFor(env.kind, prefs, true)
  const unpainted = problems.find(l => l.startsWith("Desktop won't paint"))
  if (unpainted) $.ui.log(`cavalier0-theme: ${unpainted}`)
  try {
    // Not drawn yet is normal: a session starts before the app's window attaches, and the
    // theme stands and draws once it does. Nothing to tell the person.
    await $.theme.set(args)
  } catch (err) {
    // A build that does not take `sound` yet: set the look again without it, quietly.
    const { args: plain } = lookFor(env.kind, prefs, false)
    await $.theme.set(plain).catch(again => $.ui.log(`cavalier0-theme: ${String(err)} / ${String(again)}`))
  }
}

const accentOf = async ($: $): Promise<string> => {
  const env = await read($, envA)
  const prefs = await read($, prefsA)
  const kind: EnvKind = env?.kind ?? 'local'
  return prefs?.colors[kind] ?? DEFAULT_COLORS[kind]
}

// ---------------------------------------------------------------- usage

const refreshUsage = async ($: $, given?: Awaited<ReturnType<$['session']['usage']>>) => {
  const u = given ?? (await $.session.usage())
  const at = await $.clock.now()
  const five = u.rateLimits.find(l => l.kind === 'five_hour')
  const week = u.rateLimits.find(l => l.kind === 'seven_day')
  let samples = await readSamples($)
  if (five || week) {
    const grown = addSample(samples, {
      at,
      five: five?.percentUsed,
      fiveReset: five?.resetsAt,
      week: week?.percentUsed,
      weekReset: week?.resetsAt,
    })
    if (grown !== samples) {
      samples = grown
      await writeSamples($, samples)
    }
  }
  const model = await $.session.model().catch(() => undefined)
  // `context.window` is the model's own limit. The per-session context setting lowers the
  // compaction window, which only the breakdown reports (free: 'summary' estimates locally).
  const compact = (await $.session.usage({ breakdown: 'summary' }).catch(() => undefined))?.context.breakdown?.rawMaxTokens
  const window = compact && compact > 0 ? Math.min(compact, u.context.window || compact) : u.context.window
  const snap: UsageSnap = {
    ...windowsOf(u.rateLimits, samples, at),
    contextTokens: u.context.tokens,
    contextWindow: window,
    contextPercent: u.context.tokens !== undefined && window ? Math.min(100, (100 * u.context.tokens) / window) : u.context.percent,
    costUsd: u.cost?.usd,
    model,
  }
  await update($, usageA, () => snap)
}

// ---------------------------------------------------------------- background tasks

/** The branch checked out in the session's folder, or undefined outside a repository. */
/** Re-reads the clone's workflow modes; a change redraws the band and the cockpit header. */
async function refreshModes($: $) {
  const modes = await repoModes($, await $.clock.now())
  await update($, envA, en => (!en || JSON.stringify(en.modes ?? []) === JSON.stringify(modes) ? en : { ...en, modes }))
}

let queueBusy = false
/** Re-reads the build queue; a cloud session cannot reach this machine's server, so it never asks. */
async function refreshQueue($: $) {
  if (queueBusy || (await read($, envA))?.kind === 'cloud') return
  queueBusy = true
  try {
    const next = await readQueue($, await $.clock.now())
    await update($, queueA, had => (JSON.stringify(had) === JSON.stringify(next) ? had : next))
  } finally {
    queueBusy = false
  }
}

/** A mode's colour: AFK in amber, NUMEN in magenta, anything else amber. */
const MODE_COLOR: Record<string, string> = { AFK: '#d9a04a', NUMEN: '#e879f9' }
const modeColor = (m: string) => MODE_COLOR[m] ?? '#d9a04a'

async function branchOf($: $): Promise<string | undefined> {
  const cwd = await $.session.cwd()
  const r = await $.process.run(['git', '-C', cwd, 'rev-parse', '--abbrev-ref', 'HEAD']).catch(() => undefined)
  const name = r && r.exitCode === 0 ? String(r.stdout).trim() : ''
  return name && name !== 'HEAD' ? name : undefined
}

/** Task notices seen while drawing (a drawing may not write state); the heartbeat applies them. */
const endedTasks = new Map<string, BgTask['status']>()
/** A background task we never hear back about is dropped after this long. */
const TASK_MAX_MS = 6 * 3600_000
/** When a running task was first missing from the engine's own list of background work (at a turn's end). */
const missingSince = new Map<string, number>()
/** How long a task may be missing before we call it ended: its own end notice gets this long to arrive first. */
const MISSING_GRACE_MS = 60_000

async function settleTasks($: $) {
  const at = await $.clock.now()
  const list = await read($, tasksA)
  if (!list.some(t => t.status === 'running')) return
  const next = list.map(t => {
    if (t.status !== 'running') return t
    const ended = endedTasks.get(t.id)
    if (ended) return { ...t, status: ended, endedAt: at }
    const gone = missingSince.get(t.id)
    if (gone !== undefined && at - gone > MISSING_GRACE_MS) return { ...t, status: 'ended' as const, endedAt: at }
    if ((t.deadline && at > t.deadline + 60_000) || at - t.startedAt > TASK_MAX_MS) return { ...t, status: 'done' as const, endedAt: at }
    return t
  })
  if (JSON.stringify(next) === JSON.stringify(list)) return
  await update($, tasksA, () => next)
  // Tell the person when one finishes on its own; one they stopped needs no news.
  for (const t of next) {
    const was = list.find(o => o.id === t.id)
    if (was?.status !== 'running' || (t.status !== 'done' && t.status !== 'failed')) continue
    const took = dur(((t.endedAt ?? at) - t.startedAt) / 60_000)
    const text = `${t.status === 'failed' ? '✕ Failed' : '✓ Finished'} after ${took}: ${t.label}`
    void $.ui.notify(text, { title: 'Background task', key: `bg-${t.id}` }).then(
      r => (r.isSent ? undefined : $.ui.toast(text)),
      () => $.ui.toast(text),
    )
  }
}

const ANSI = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07]*\x07/g

/** The last line a command wrote, cleaned for one row. */
const lastLineOf = (text: string): string | undefined => {
  const lines = text.replace(ANSI, '').split(/\r?\n|\r/).map(l => l.trim()).filter(Boolean)
  const last = lines[lines.length - 1]
  return last ? clip(last, 140) : undefined
}

/** Reads the tail of each running command's output, so the cockpit can say what it is doing. */
async function tailTasks($: $) {
  const list = await read($, tasksA)
  const live = list.filter(t => t.status === 'running' && (t.outPath || t.outTries?.length))
  if (!live.length) return
  const lines = new Map<string, string>()
  const found = new Map<string, string>()
  for (const t of live) {
    let path = t.outPath
    if (!path) {
      // Not found yet: try each place it may be, and keep the first that exists.
      for (const p of t.outTries ?? []) {
        if (await $.fs.stat(p).then(() => true, () => false)) {
          path = p
          found.set(t.id, p)
          break
        }
      }
      if (!path) continue
    }
    try {
      const { size } = await $.fs.stat(path)
      if (!size) continue
      const offset = Math.max(0, size - 4096)
      const text = (await $.fs.read(path, { offset, length: size - offset })) as string
      const line = lastLineOf(text)
      if (line && line !== t.lastLine) lines.set(t.id, line)
    } catch {
      // Not written yet, or gone: try again on the next beat.
    }
  }
  if (lines.size || found.size)
    await update($, tasksA, l =>
      l.map(t => {
        const p = found.get(t.id)
        const line = lines.get(t.id)
        return p || line ? { ...t, ...(p ? { outPath: p, outTries: undefined } : {}), ...(line ? { lastLine: line } : {}) } : t
      }),
    )
}

/** The engine's own list of background work, at a turn's end: a task of ours it no longer lists has ended. */
async function reconcileTasks($: $, inFlight: readonly { id: string }[]) {
  const at = await $.clock.now()
  const live = new Set(inFlight.map(b => b.id))
  for (const t of await read($, tasksA)) {
    if (t.status !== 'running') continue
    if (live.has(t.id)) missingSince.delete(t.id)
    else if (!missingSince.has(t.id)) missingSince.set(t.id, at)
  }
}

/**
 * Where a background command's output may land, most likely first: what the result says, beside
 * the scratchpad, then `<temp>/claude*\/<folder slug>/<session>/tasks/<id>.output` under each temp folder.
 */
async function outPathsOf($: $, id: string, out: Record<string, unknown>): Promise<string[]> {
  const said = str(out.backgroundOutputPath) ?? str(out.outputFile)
  if (said) return [said]
  const named = JSON.stringify(out).match(/([^"\s]*[\\/]tasks[\\/][^"\s\\/]+\.output)/)
  if (named?.[1]) return [named[1].replace(/\\\\/g, '\\')]
  const tries: string[] = []
  const pad = (await $.session.info().catch(() => undefined))?.scratchpadDir
  if (pad) tries.push(`${pad.replace(/\\/g, '/').replace(/\/+$/, '').split('/').slice(0, -1).join('/')}/tasks/${id}.output`)
  const sid = await $.session.id().catch(() => undefined)
  const cwd = await $.session.cwd().catch(() => undefined)
  if (sid && cwd) {
    const slug = cwd.replace(/[^a-zA-Z0-9]/g, '-')
    const temps = new Set<string>()
    const named = [
      await $.env.get('CLAUDE_CODE_TMPDIR').catch(() => undefined),
      await $.env.get('TMPDIR').catch(() => undefined),
      await $.env.get('TEMP').catch(() => undefined),
      await $.env.get('TMP').catch(() => undefined),
    ]
    for (const v of named) if (v) temps.add(v.replace(/\\/g, '/').replace(/\/+$/, ''))
    temps.add('/tmp')
    for (const tmp of temps) {
      const dirs = await $.fs.list(tmp).catch(() => [])
      for (const d of dirs) if (d.kind === 'dir' && d.name.startsWith('claude')) tries.push(`${tmp}/${d.name}/${slug}/${sid}/tasks/${id}.output`)
    }
  }
  return [...new Set(tries)]
}

async function stopTask($: $, id: string) {
  try {
    await $.tool.call({ tool: 'TaskStop', task_id: id } as never)
    const at = await $.clock.now()
    await update($, tasksA, list => list.map(t => (t.id === id ? { ...t, status: 'stopped' as const, endedAt: at } : t)))
  } catch {
    $.ui.toast('Could not stop that task')
  }
}

/** Records a command or watcher the main loop left running, from its call and its result. */
async function recordBackground($: $, tool: string, input: Record<string, unknown>, result: unknown) {
  const isMonitor = tool === 'Monitor'
  if (!isMonitor && input.run_in_background !== true) return
  const out = (result ?? {}) as Record<string, unknown>
  const id = str(out.backgroundTaskId) ?? str(out.taskId)
  if (!id) return
  const at = await $.clock.now()
  const timeout = typeof out.timeoutMs === 'number' && out.timeoutMs > 0 ? out.timeoutMs : undefined
  const outTries = isMonitor ? [] : await outPathsOf($, id, out).catch(() => [])
  const task: BgTask = {
    id,
    kind: isMonitor ? 'monitor' : 'shell',
    label: clip(str(input.description) ?? str(input.command) ?? tool, 80),
    startedAt: at,
    ...(timeout ? { deadline: at + timeout } : {}),
    ...(outTries.length ? { outTries } : {}),
    status: 'running',
  }
  await update($, tasksA, list => [...list.filter(t => t.id !== id), task].slice(-30))
}

// ---------------------------------------------------------------- agents

const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined)
const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + '…' : s)

/** What a tool call is doing, in a few words. */
const describe = (tool: string, input: Record<string, unknown>): string => {
  const file = str(input.file_path) ?? str(input.path) ?? str(input.notebook_path)
  switch (tool) {
    case 'Read':
      return `Reading ${file ? base(file) : 'a file'}`
    case 'Edit':
    case 'MultiEdit':
      return `Editing ${file ? base(file) : 'a file'}`
    case 'Write':
      return `Writing ${file ? base(file) : 'a file'}`
    case 'Grep':
      return `Searching for "${clip(str(input.pattern) ?? '', 40)}"`
    case 'Glob':
      return `Finding ${clip(str(input.pattern) ?? 'files', 40)}`
    case 'Bash':
    case 'PowerShell':
      return str(input.description) ?? `Running ${clip(str(input.command) ?? 'a command', 50)}`
    case 'WebFetch':
      return `Fetching ${clip(str(input.url) ?? 'a page', 50)}`
    case 'WebSearch':
      return `Searching the web: ${clip(str(input.query) ?? '', 40)}`
    case 'Agent':
    case 'Task':
      return `Delegating: ${clip(str(input.description) ?? 'a subagent', 40)}`
    case STEP_TOOL:
      return 'Reporting progress'
    default:
      return tool.startsWith('mcp__') ? `Using ${tool.split('__').slice(1).join(' ')}` : `Using ${tool}`
  }
}

const syncAgents = async ($: $) => {
  const list = await read($, agentsA)
  if (!list.some(a => a.status === 'running')) return
  const infos = await $.agent.list().catch(() => [])
  const at = await $.clock.now()
  await update($, agentsA, runs =>
    runs.map(a => {
      const info = infos.find(i => i.id === a.id)
      if (!info) return a
      const ended = info.status === 'completed' || info.status === 'failed' || info.status === 'killed'
      return {
        ...a,
        model: info.model ?? a.model,
        tokens: info.tokenCount || a.tokens,
        contextWindow: info.contextWindowSize ?? a.contextWindow,
        costUsd: info.cost?.usd ?? a.costUsd,
        ...(ended && a.status === 'running'
          ? { status: info.status === 'completed' ? ('done' as const) : ('failed' as const), endedAt: at, action: undefined }
          : {}),
      }
    }),
  )
}

const cardsText = (n: number) => `${n} card${n === 1 ? '' : 's'}`

/** Opens the cockpit full size, or closes it when it is up. */
async function toggleCockpit($: $) {
  const isUp = (await $.ui.panes()).some(p => p.id === PANE)
  if (isUp) await $.ui.close({ id: PANE })
  else await $.ui.open({ id: PANE, title: TITLE })
}

/** Opens the cockpit full size; resolves why not when the app leaves it undrawn. */
const expand = async ($: $): Promise<string | undefined> => {
  try {
    const opened = await $.ui.open({ id: PANE, title: TITLE })
    return opened.isPlaced ? undefined : opened.reason
  } catch (err) {
    return err instanceof Error ? err.message : String(err)
  }
}

// ---------------------------------------------------------------- register

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const started = await next(e)
    await update($, envA, () => null)
    const env = await detectEnv($).catch((): EnvInfo => ({ kind: 'local', detail: '' }))
    const prefs = await readPrefs($)
    prefsSeen = await prefsStamp($)
    await update($, envA, () => env)
    const branch = await branchOf($).catch(() => undefined)
    if (branch) await update($, envA, en => (en ? { ...en, branch } : en))
    await refreshModes($).catch(() => undefined)
    await update($, prefsA, () => prefs)
    await applyLook($)

    await $.command.register({ name: 'cockpit', description: 'Open the cockpit pane (usage, agents, background tasks); `/cockpit settings` for colours and toggles' })
    await $.tool.register({
      name: 'step',
      description:
        'For subagents: report progress on your own task to the cockpit pane. Call it with `total` (your plan in 3-8 steps) and `done: 0` once you have a plan, then again as each step finishes. Cheap and silent.',
      inputSchema: {
        type: 'object',
        properties: {
          done: { type: 'integer', minimum: 0, description: 'Steps finished so far.' },
          total: { type: 'integer', minimum: 1, description: 'Steps planned.' },
          note: { type: 'string', description: 'The step in progress, a few words.' },
        },
        required: ['done'],
      },
      isDeferred: false,
    })

    await refreshUsage($).catch(() => undefined)
    void $.ui.open({ id: PANE, title: TITLE, placement: 'widget' })

    void refreshQueue($).catch(() => undefined)

    // A light heartbeat: clocks for running agents every second, usage every minute.
    let ticks = 0
    $.clock.every(1000, () => {
      void (async () => {
        ticks++
        const t = await $.clock.now()
        const list = await read($, agentsA)
        const running = list.some(a => a.status === 'running')
        if (running || ticks % 30 === 0) await update($, nowA, () => t)
        if (running && ticks % 2 === 0) await syncAgents($)
        if (ticks % 60 === 0) await refreshUsage($).catch(() => undefined)
        if (ticks % 30 === 0) {
          const branch = await branchOf($).catch(() => undefined)
          await update($, envA, en => (en && en.branch !== branch ? { ...en, branch } : en))
        }
        if (ticks % 2 === 0) await refreshModes($).catch(() => undefined)
        if (ticks % 3 === 0) await settleTasks($).catch(() => undefined)
        if (ticks % 2 === 0) await tailTasks($).catch(() => undefined)
        if (ticks % 5 === 0) {
          await followPrefs($).catch(() => undefined)
          void refreshQueue($).catch(() => undefined)
          await update($, nowA, () => t)
        }
      })()
    })
    const t = await $.clock.now()
    await update($, nowA, () => t)
    return started
  })

  on('session.measure', async ($, e, next) => {
    await refreshUsage($, { startedAt: 0, context: e.context, rateLimits: e.rateLimits, cost: e.cost }).catch(() => undefined)
    return next(e)
  })

  on('command.run', { command: 'cockpit' }, async ($, e) => {
    const wantsSettings = (e.args ?? '').trim().startsWith('settings')
    await update($, viewA, () => (wantsSettings ? 'settings' : 'main'))
    const why = await expand($)
    if (why !== undefined) return { text: `Cockpit is open but the app isn't drawing it: ${why}` }
    return { text: wantsSettings ? 'Cockpit settings opened.' : 'Cockpit opened.' }
  })

  // ---- subagents
  on('agent.spawn', async ($, e, next) => {
    const started = await next({ ...e, prompt: e.prompt + STEP_BRIEF })
    if (started.deny !== undefined) return started
    const at = await $.clock.now()
    const run: AgentRun = {
      id: started.agentId ?? e.tool_use_id,
      type: e.subagentType,
      description: e.description,
      brief: clip(e.prompt.replace(/\s+/g, ' ').trim(), 280),
      model: started.model,
      status: 'running',
      startedAt: at,
      actions: 0,
      tokens: 0,
    }
    await update($, agentsA, list => [...list.filter(a => a.id !== run.id), run].slice(-50))
    await update($, nowA, () => at)
    await expand($)
    return started
  })

  // ---- background commands and watchers
  on('tool.call', { tool: 'Bash' }, async ($, e, next) => {
    const ran = await next(e)
    if (!e.agentId) await recordBackground($, 'Bash', e as unknown as Record<string, unknown>, ran.result).catch(() => undefined)
    return ran
  })
  on('tool.call', { tool: 'PowerShell' }, async ($, e, next) => {
    const ran = await next(e)
    if (!e.agentId) await recordBackground($, 'PowerShell', e as unknown as Record<string, unknown>, ran.result).catch(() => undefined)
    return ran
  })
  on('tool.call', { tool: 'Monitor' }, async ($, e, next) => {
    const ran = await next(e)
    if (!e.agentId) await recordBackground($, 'Monitor', e as unknown as Record<string, unknown>, ran.result).catch(() => undefined)
    return ran
  })

  // At each turn's end the engine lists the background work still in flight: what it no longer lists has ended,
  // including what a restart killed.
  on('classic.Stop', async ($, e, next) => {
    const inFlight = (e as unknown as { background_tasks?: { id: string }[] }).background_tasks
    if (Array.isArray(inFlight)) await reconcileTasks($, inFlight).catch(() => undefined)
    return next(e)
  })

  on('tool.call', { tool: 'TaskStop' }, async ($, e, next) => {
    const ran = await next(e)
    const input = e as unknown as Record<string, unknown>
    const id = str(input.task_id) ?? str(input.shell_id)
    if (id) endedTasks.set(id, 'stopped')
    return ran
  }).catch(($, e, next) => next(e))

  on('ui.render', { component: 'UserMessage' }, ($, e, next) => {
    const task = e.props.task
    if (e.props.origin.kind === 'task-notification' && task?.id) {
      const s = String(task.status ?? '')
      endedTasks.set(task.id, s === 'failed' ? 'failed' : s === 'killed' ? 'stopped' : 'done')
    }
    return next(e)
  })

  on('tool.call', { tool: STEP_TOOL }, async ($, e) => {
    const input = e as unknown as { done?: number; total?: number; note?: string }
    const agentId = e.agentId
    if (!agentId) return { result: 'ignored: only subagents report steps' }
    await update($, agentsA, list =>
      list.map(a => {
        if (a.id !== agentId) return a
        const total = Math.max(0, Math.round(input.total ?? a.stepTotal ?? 0))
        const done = Math.max(0, Math.round(input.done ?? a.stepDone ?? 0))
        return { ...a, stepTotal: total || undefined, stepDone: total ? Math.min(total, done) : done, stepNote: str(input.note) }
      }),
    )
    return { result: 'ok' }
  })

  on('tool.call', async ($, e, next) => {
    const tool = String(e.tool)
    const input = e as unknown as Record<string, unknown>

    if (SHELLS.has(tool) && typeof input.command === 'string') {
      const command = input.command.replace(/\s+/g, ' ').trim()
      await update($, memberOf(commandA, { requestId: e.tool_use_id }), () => command)
    }

    if (e.agentId && tool !== STEP_TOOL) {
      const id = e.agentId
      const action = describe(tool, input)
      await update($, agentsA, list => (list.some(a => a.id === id) ? list.map(a => (a.id === id ? { ...a, action, actions: a.actions + 1 } : a)) : list))
    }

    return next(e)
  }).catch(($, e, next) => next(e)) // an observer: a failure here never blocks the call

  on('turn.complete', async ($, e, next) => {
    if (e.agentId) {
      const id = e.agentId
      const at = await $.clock.now()
      await update($, agentsA, list =>
        list.map(a =>
          a.id === id && a.status === 'running'
            ? { ...a, status: e.reason === 'answer' ? ('done' as const) : ('failed' as const), endedAt: at, action: undefined }
            : a,
        ),
      )
      await syncAgents($).catch(() => undefined)
    }
    return next(e)
  })

  // ---- transcript cards (desktop and mobile; the terminal keeps its own rows)
  on('ui.render', { component: 'ToolResult' }, async ($, e, next) => {
    if ((e.surface !== 'desktop' && e.surface !== 'mobile') || !SHELLS.has(String(e.props.tool))) return next(e)
    const out = shellOutOf(e.props.output)
    if (!out) return next(e)
    const ui = $.ui.resolve(e)
    const open = memberOf(outOpenA, e)
    return shellCard(ui, await accentOf($), await read($, memberOf(commandA, e)), out, e.props.isErrored === true, await read($, open), () =>
      void update($, open, v => !v),
    )
  })

  on('ui.render', { component: 'AssistantMessage' }, async ($, e, next) => {
    if (e.surface !== 'desktop' && e.surface !== 'mobile') return next(e)
    const segments = segmentsOf(e.props.text)
    if (!segments) return next(e)
    return replyWithTables($.ui.resolve(e), await accentOf($), segments)
  })

  // ---- the band above the prompt: usage, spend, and the cockpit's toggle
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const prefs = (await read($, prefsA)) ?? defaultPrefs()
    if (e.props.hasSurvey || !prefs.band) return next(e)
    const { Box, Button, Text } = $.ui.resolve(e)
    const usage = await read($, usageA)
    const accent = await accentOf($)
    const tasks = await read($, tasksA)
    const now = (await read($, nowA)) || Date.now()
    const tone = (pct: number | undefined) => (pct === undefined ? undefined : pct >= 90 ? 'error' : pct >= 75 ? 'warning' : undefined)
    const pct = (w: UsageSnap['fiveHour']) => (w ? `${Math.round(w.percent)}%` : '–')
    // A pill: a tinted chip, the label in the environment's colour, the value plain unless under pressure.
    const pill = (key: string, label: string, value: string, p?: number) => {
      const warn = tone(p)
      return (
        <Box key={key} flexDirection="row" gap={1} paddingX={1} backgroundColor={warn ? tint(warn === 'error' ? '#e5534b' : '#d9a04a', 0.22) : tint(accent)}>
          <Text color={warn ?? accent} bold>{label}</Text>
          <Text color={warn}>{value}</Text>
        </Box>
      )
    }
    const live = tasks.filter(t => t.status === 'running')
    const oldest = live.reduce((m, t) => Math.min(m, t.startedAt), Infinity)
    const modes = (await read($, envA))?.modes ?? []
    const queue = await read($, queueA)
    const qs = queue?.snap
    return (
      <Box flexDirection="row" gap={1} alignItems="center">
        <Box flexDirection="row" gap={1} flexGrow={1} flexShrink={1} alignItems="center" flexWrap="wrap">
          {modes.map(m => (
            <Box key={`mode-${m}`} flexDirection="row" paddingX={1} backgroundColor={tint(modeColor(m), 0.3)}>
              <Text color={modeColor(m)} bold>{m}</Text>
            </Box>
          ))}
          {pill('5h', '5h', pct(usage?.fiveHour), usage?.fiveHour?.percent)}
          {pill('wk', 'wk', pct(usage?.week), usage?.week?.percent)}
          {usage?.contextPercent !== undefined ? pill('ctx', 'ctx', `${Math.round(usage.contextPercent)}%`, usage.contextPercent) : null}
          {usage?.costUsd !== undefined ? pill('cost', 'spend', gbp(usage.costUsd)) : null}
          {live.length ? (
            <Box key="bg" flexDirection="row" gap={1} paddingX={1} backgroundColor={tint(accent, 0.3)}>
              <Text color={accent}>●</Text>
              <Text>{`${live.length} bg · ${dur((now - oldest) / 60_000)}`}</Text>
            </Box>
          ) : null}
          {qs?.running ? pill('queue', 'queue', qs.pausedUntil ? 'paused' : `${qs.trees.filter(t => t.byQueue).length}/${qs.trees.length}`) : null}
          {queue?.waiting ? (
            <Box key="cards" flexDirection="row" paddingX={1} backgroundColor={tint('#d9a04a', 0.22)}>
              <Text color="warning" bold>{cardsText(queue.waiting)}</Text>
            </Box>
          ) : null}
        </Box>
        <Button key="cockpit-toggle" label="Cockpit" onPress={() => void toggleCockpit($)} />
      </Box>
    )
  })

  on('ui.render', { component: 'ContextMenu' }, ($, e) => {
    const { Box, Button, Text } = $.ui.resolve(e)
    return (
      <Box flexDirection="column">
        <Button key="toggle-cockpit" onPress={() => void toggleCockpit($)}>
          Toggle cockpit <Text dimColor>Usage, agents, background tasks</Text>
        </Button>
      </Box>
    )
  })

  // ---- backdrop
  on('ui.render', { component: 'Backdrop' }, async ($, e, next) => {
    if ((e.surface !== 'desktop' && e.surface !== 'mobile') || e.props.scene !== SCENE) return next(e)
    const { Svg } = $.ui.resolve(e)
    return <Svg source={sceneSvg(await accentOf($), (await read($, prefsA))?.oled === true)} alt="Slow drifting light, tinted by environment" />
  })

  // ---- the cockpit
  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button, Progress, Select, Input } = $.ui.resolve(e)
    const env = await read($, envA)
    const prefs = (await read($, prefsA)) ?? defaultPrefs()
    const usage = await read($, usageA)
    const agents = await read($, agentsA)
    const view = await read($, viewA)
    const now = (await read($, nowA)) || Date.now()
    const kind: EnvKind = env?.kind ?? 'local'
    const accent = prefs.colors[kind] ?? DEFAULT_COLORS[kind]
    const isWidget = e.props.placement === 'widget'

    const level = (pct: number | undefined) => (pct === undefined ? accent : pct >= 90 ? 'error' : pct >= 75 ? 'warning' : accent)
    const chip = (
      <Box flexDirection="row" gap={1} alignItems="center">
        <Text backgroundColor={accent} color="#101010" bold>
          {` ${ENV_LABEL[kind]} `}
        </Text>
        {(env?.modes ?? []).map(m => (
          <Text key={`hm-${m}`} backgroundColor={modeColor(m)} color="#101010" bold>
            {` ${m} `}
          </Text>
        ))}
        {env?.detail ? <Text dimColor wrap="truncate">{env.branch ? `${env.detail} · ${env.branch}` : env.detail}</Text> : null}
      </Box>
    )

    // A tile, as the agents have: a rounded border, lit when it needs a look.
    const tileProps = (lit?: string) => ({
      flexDirection: 'column' as const,
      borderStyle: 'round',
      borderColor: lit,
      borderDimColor: lit === undefined,
      paddingX: 1,
    })
    const windowRow = (key: string, label: string, w: UsageSnap['fiveHour']) => {
      if (!w) return <Text key={key} dimColor>{label}: no reading yet</Text>
      const beatsReset = w.fullInMin !== undefined && (w.resetInMin === undefined || w.fullInMin < w.resetInMin)
      const warn = w.percent >= 75 ? level(w.percent) : beatsReset ? 'warning' : undefined
      return (
        <Box key={key} {...tileProps(warn)}>
          <Progress label={label} value={w.percent} max={100} valueText={`${Math.round(w.percent)}% · resets ${dur(w.resetInMin)}`} color={level(w.percent)} />
          {!isWidget && (
            <Text size="footnote" color={beatsReset ? 'warning' : undefined} dimColor={!beatsReset}>
              {w.fullInMin === undefined
                ? 'Pace: steady'
                : beatsReset
                  ? `At this pace: full in ${dur(w.fullInMin)}, before it resets`
                  : `At this pace: ${dur(w.fullInMin)} to full, resets first`}
            </Text>
          )}
        </Box>
      )
    }

    const ctxPct = usage?.contextPercent ?? (usage?.contextTokens && usage.contextWindow ? (100 * usage.contextTokens) / usage.contextWindow : undefined)
    const contextBar = (
      <Progress
        key="ctx"
        label="Context"
        value={ctxPct ?? 0}
        max={100}
        valueText={ctxPct === undefined ? '–' : `${Math.round(ctxPct)}% · ${tokens(usage?.contextTokens ?? 0)}/${tokens(usage?.contextWindow ?? 0)}`}
        color={level(ctxPct)}
      />
    )
    const contextRow = (
      <Box key="ctx-tile" {...tileProps(ctxPct !== undefined && ctxPct >= 75 ? level(ctxPct) : undefined)}>
        {contextBar}
        {!isWidget && usage?.costUsd !== undefined && <Text dimColor size="footnote">{`This session ${gbp(usage.costUsd)} at API prices`}</Text>}
      </Box>
    )

    const running = agents.filter(a => a.status === 'running')
    const queue = await read($, queueA)
    const qs = queue?.snap
    const working = qs?.trees.filter(t => t.byQueue).length ?? 0

    if (isWidget && view !== 'settings') {
      return (
        <Box flexDirection="column" gap={1}>
          {chip}
          {windowRow('5h', '5h', usage?.fiveHour)}
          {windowRow('wk', 'Week', usage?.week)}
          {contextRow}
          {running.length > 0 && (
            <Box key="w-agents" {...tileProps(accent)}>
              <Text color={accent}>{`● ${running.length} agent${running.length > 1 ? 's' : ''} working`}</Text>
            </Box>
          )}
          {qs && (qs.running || qs.cards.length > 0) && (
            <Box key="w-queue" {...tileProps(qs.trees.some(t => t.stuckSince) ? 'error' : qs.running ? accent : 'warning')}>
              <Box flexDirection="row" justifyContent="space-between" gap={1}>
                <Text color={qs.running ? accent : undefined}>{qs.running ? `● Queue ${working}/${qs.trees.length}` : 'Queue not running'}</Text>
                {qs.cards.length > 0 ? <Text color="warning">{cardsText(qs.cards.length)}</Text> : null}
              </Box>
            </Box>
          )}
        </Box>
      )
    }

    // ---- settings view
    if (view === 'settings') {
      const kinds: EnvKind[] = ['local', 'cloud', 'worktree']
      return (
        <Box flexDirection="column" gap={1}>
          <Box flexDirection="row" justifyContent="space-between">
            <Text bold>Settings</Text>
            <Button key="back" label="Done" onPress={() => void update($, viewA, () => 'main')} />
          </Box>
          <Text dimColor size="footnote">Colours are saved on this machine and used by every session here.</Text>
          {kinds.map(k => {
            const cur = prefs.colors[k] ?? DEFAULT_COLORS[k]
            const preset = PRESETS.find(p => p.hex.toLowerCase() === cur.toLowerCase())
            return (
              <Box key={`env-${k}`} flexDirection="column" gap={0}>
                <Box flexDirection="row" gap={1}>
                  <Text backgroundColor={cur} color="#101010" bold>{` ${ENV_LABEL[k]} `}</Text>
                  {k === kind ? <Text dimColor>(this session)</Text> : null}
                </Box>
                <Select
                  key={`sel-${k}`}
                  label="Colour"
                  value={preset?.hex ?? 'custom'}
                  options={[...PRESETS.map(p => ({ value: p.hex, label: p.label })), { value: 'custom', label: preset ? 'Custom…' : `Custom (${cur})` }]}
                  onSelect={value => {
                    if (!isHex(value)) return
                    void (async () => {
                      await savePrefs($, p => ({ ...p, colors: { ...p.colors, [k]: value } }))
                      await applyLook($)
                    })()
                  }}
                />
                <Input
                  key={`hex-${k}`}
                  label="Hex"
                  placeholder="#3fb3a8"
                  value={cur}
                  submitLabel="Set"
                  onSubmit={text => {
                    const v = text.trim()
                    if (!isHex(v)) return
                    void (async () => {
                      await savePrefs($, p => ({ ...p, colors: { ...p.colors, [k]: v.toLowerCase() } }))
                      await applyLook($)
                    })()
                  }}
                />
              </Box>
            )
          })}
          <Box flexDirection="row" gap={1} flexWrap="wrap">
            <Button
              key="sound"
              label={`Sounds: ${prefs.sound ? 'on' : 'off'}`}
              onPress={() =>
                void (async () => {
                  await savePrefs($, p => ({ ...p, sound: !p.sound }))
                  await applyLook($)
                })()
              }
            />
            <Button
              key="backdrop"
              label={`Backdrop: ${prefs.backdrop ? 'on' : 'off'}`}
              onPress={() =>
                void (async () => {
                  await savePrefs($, p => ({ ...p, backdrop: !p.backdrop }))
                  await applyLook($)
                })()
              }
            />
            <Button
              key="oled"
              label={`OLED black: ${prefs.oled ? 'on' : 'off'}`}
              onPress={() =>
                void (async () => {
                  await savePrefs($, p => ({ ...p, oled: !p.oled }))
                  await applyLook($)
                })()
              }
            />
            <Button key="band" label={`Band: ${prefs.band ? 'on' : 'off'}`} onPress={() => void savePrefs($, p => ({ ...p, band: !p.band }))} />
            <Button
              key="reset"
              label="Reset colours"
              onPress={() =>
                void (async () => {
                  await savePrefs($, p => ({ ...p, colors: { ...DEFAULT_COLORS } }))
                  await applyLook($)
                })()
              }
            />
          </Box>
          <Text dimColor size="footnote">Sounds play once you turn on the speaker in the session's title bar.</Text>
          <Text bold>Section order</Text>
          {prefs.order.map((id, i) => {
            const move = (to: number) =>
              void savePrefs($, p => {
                const o = [...p.order]
                const [it] = o.splice(i, 1)
                if (it !== undefined) o.splice(to, 0, it)
                return { ...p, order: o }
              })
            return (
              <Box key={`ord-${id}`} flexDirection="row" gap={1} alignItems="center">
                <Box flexGrow={1}>
                  <Text>{`${i + 1}. ${SECTIONS.find(s => s.id === id)?.title ?? id}`}</Text>
                </Box>
                {i > 0 ? <Button key={`up-${id}`} plain label="↑" onPress={() => move(i - 1)} /> : null}
                {i < prefs.order.length - 1 ? <Button key={`down-${id}`} plain label="↓" onPress={() => move(i + 1)} /> : null}
              </Box>
            )
          })}
        </Box>
      )
    }

    // ---- main view
    const isFolded = (id: string) => prefs.folded.includes(id)
    const header = (id: string, title: string, extra?: string) => (
      <Button
        key={`h-${id}`}
        plain
        onPress={() => void savePrefs($, p => ({ ...p, folded: p.folded.includes(id) ? p.folded.filter(x => x !== id) : [...p.folded, id] }))}
      >
        <Text bold>{`${isFolded(id) ? '▸' : '▾'} ${title}`}</Text>
        {extra ? <Text dimColor>{`  ${extra}`}</Text> : ''}
      </Button>
    )

    const agentCard = (a: AgentRun) => {
      const elapsed = ((a.endedAt ?? now) - a.startedAt) / 60_000
      const dot = a.status === 'running' ? '●' : a.status === 'done' ? '✓' : '✕'
      const dotColor = a.status === 'running' ? accent : a.status === 'done' ? 'success' : 'error'
      const ctx = a.contextWindow && a.tokens ? ` · ctx ${Math.min(100, Math.round((100 * a.tokens) / a.contextWindow))}%` : ''
      return (
        <Box key={`a-${a.id}`} flexDirection="column" borderStyle="round" borderColor={a.status === 'running' ? accent : undefined} borderDimColor={a.status !== 'running'} paddingX={1}>
          <Box flexDirection="row" gap={1}>
            <Text color={dotColor}>{dot}</Text>
            <Text bold wrap="truncate">{a.description || a.type}</Text>
          </Box>
          {a.status === 'running' && <Text color={accent} wrap="truncate">{a.stepNote ?? a.action ?? 'Thinking…'}</Text>}
          {a.stepTotal ? <Progress label="Steps" value={a.stepDone ?? 0} max={a.stepTotal} valueText={`${a.stepDone ?? 0}/${a.stepTotal}`} color={accent} /> : null}
          {!isFolded('briefs') && <Text dimColor size="footnote" maxLines={2}>{a.brief}</Text>}
          <Text dimColor size="footnote">
            {`${a.model ?? a.type} · ${dur(elapsed)} · ${a.actions} actions · ${tokens(a.tokens)} tok${ctx}${a.costUsd !== undefined ? ` · ${gbp(a.costUsd)}` : ''}`}
          </Text>
        </Box>
      )
    }

    const tasks = await read($, tasksA)
    const liveTasks = tasks.filter(t => t.status === 'running')
    const pastTasks = tasks.filter(t => t.status !== 'running').slice(-3).reverse()
    const taskRow = (t: BgTask) => {
      const isLive = t.status === 'running'
      const took = dur(((t.endedAt ?? now) - t.startedAt) / 60_000)
      const mark = isLive ? '●' : t.status === 'done' ? '✓' : t.status === 'failed' ? '✕' : '■'
      const markColor = isLive ? accent : t.status === 'done' ? 'success' : t.status === 'failed' ? 'error' : undefined
      const room = Math.max(12, (e.props.bodyColumns ?? 40) - 16)
      return (
        <Box
          key={`t-${t.id}`}
          flexDirection="row"
          gap={1}
          borderStyle="round"
          borderColor={isLive ? accent : t.status === 'failed' ? 'error' : undefined}
          borderDimColor={!isLive && t.status !== 'failed'}
          paddingX={1}
        >
          <Box flexShrink={0}>
            <Text color={markColor} dimColor={!isLive && (t.status === 'stopped' || t.status === 'ended')}>{mark}</Text>
          </Box>
          <Box flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0} overflow="hidden">
            <Text bold={isLive} dimColor={!isLive} wrap="truncate-end">{clip(t.label, room)}</Text>
            {isLive && t.lastLine ? <Text color={accent} wrap="truncate-end">{clip(t.lastLine, room)}</Text> : null}
            {isLive && !t.lastLine && t.outPath ? <Text dimColor wrap="truncate-end">No output yet</Text> : null}
            <Text size="footnote" dimColor>{`${t.kind === 'monitor' ? 'watcher' : 'command'} · ${isLive ? 'running' : t.status} · ${took}`}</Text>
          </Box>
          {isLive ? (
            <Box flexShrink={0}>
              <Button key={`stop-${t.id}`} plain dimColor label="■ Stop" onPress={() => void stopTask($, t.id)} />
            </Box>
          ) : null}
        </Box>
      )
    }
    // ---- the build queue: what waits on you, then each tree at work
    const since = (at: number | undefined) => (at === undefined ? '' : ` · ${dur(Math.max(0, now - at) / 60_000)}`)
    const clockOf = (at: number) => new Date(at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
    const queueState = !qs
      ? 'server off'
      : qs.running
        ? qs.stopping
          ? `stopping · ${working} still working`
          : qs.pausedUntil
            ? `paused for usage until ${clockOf(qs.pausedUntil)}`
            : `${working} of ${qs.trees.length} trees${since(qs.started)}`
        : 'not running'
    const cardsTile = () => {
      if (!qs?.cards.length) return null
      const top = qs.cards.slice(0, 3)
      const kinds = new Map<string, number>()
      for (const c of qs.cards.slice(3)) kinds.set(c.kind, (kinds.get(c.kind) ?? 0) + 1)
      const rest = [...kinds].map(([k, n]) => `${n} ${k}`).join(', ')
      return (
        <Box key="q-cards" {...tileProps('warning')}>
          <Text color="warning" bold>{`${cardsText(qs.cards.length)} waiting on you`}</Text>
          {top.map(c => (
            <Box key={`q-${c.task}-${c.kind}`} flexDirection="row" justifyContent="space-between" gap={1}>
              <Text>{`${c.task} ${c.kind}`}</Text>
              {c.written !== undefined ? <Text dimColor size="footnote">{dur(Math.max(0, now - c.written) / 60_000)}</Text> : null}
            </Box>
          ))}
          <Text dimColor size="footnote">{rest ? `+${qs.cards.length - 3} more: ${rest} · /cards` : 'Answer with /cards'}</Text>
        </Box>
      )
    }
    const treeTile = (t: QueueTree) => {
      const color = t.stuckSince !== undefined ? 'error' : accent
      const count = t.total ? ` · ${t.done ?? 0}/${t.total}${t.failed ? `, ${t.failed} failed` : ''}` : ''
      return (
        <Box key={`q-${t.name}`} {...tileProps(color)}>
          <Box flexDirection="row" gap={1}>
            <Text color={color}>●</Text>
            <Text bold wrap="truncate-end">{[t.task, t.title].filter(Boolean).join(' ') || t.name}</Text>
          </Box>
          <Text color={color} wrap="truncate-end">
            {t.stuckSince !== undefined ? `Stuck: no sign of life${since(t.stuckSince)}` : t.step ? `${t.step}${count}${since(t.stepSince)}` : 'No tests running'}
          </Text>
          <Text dimColor size="footnote" wrap="truncate-end">{`${t.name} · ${t.stage}${since(t.since)}`}</Text>
        </Box>
      )
    }
    const holding = qs?.trees.filter(t => t.stage === 'holding') ?? []
    const queueFoot = qs
      ? [
          !qs.running && qs.endReason ? `Last run ended: ${qs.endReason}${qs.ended !== undefined ? `, ${dur(Math.max(0, now - qs.ended) / 60_000)} ago` : ''}` : '',
          holding.length ? `Holding a branch: ${holding.map(t => t.task ?? t.name).join(', ')}` : '',
          qs.finished ? `${qs.finished} finished ${qs.running ? 'this' : 'last'} run` : '',
        ].filter(Boolean)
      : ['Open the overview page to start its local server.']
    const finished = agents.filter(a => a.status !== 'running').slice(-5).reverse()
    const agentsCost = agents.reduce((sum, a) => sum + (a.costUsd ?? 0), 0)
    const agentsSummary = agents.length
      ? [
          running.length ? `${running.length} running` : '',
          `${agents.length} total`,
          agents.some(a => a.costUsd !== undefined) ? gbp(agentsCost) : '',
        ]
          .filter(Boolean)
          .join(' · ')
      : 'none'
    const blocks: Record<string, RenderChildren> = {
      usage: (
        <Box key="b-usage" flexDirection="column" gap={1}>
          {header('usage', 'Usage', usage?.model)}
          {!isFolded('usage') && (
            <Box flexDirection="column" gap={1} paddingLeft={INDENT}>
              {windowRow('5h', '5-hour', usage?.fiveHour)}
              {windowRow('wk', 'Weekly', usage?.week)}
              {contextRow}
            </Box>
          )}
        </Box>
      ),
      agents: (
        <Box key="b-agents" flexDirection="column" gap={1}>
          {header('agents', 'Agents', agentsSummary)}
          {!isFolded('agents') && (
            <Box flexDirection="column" gap={1} paddingLeft={INDENT}>
              {agents.length === 0 && <Text dimColor size="footnote">Subagents show up here with what they're doing.</Text>}
              {running.map(agentCard)}
              {finished.map(agentCard)}
            </Box>
          )}
        </Box>
      ),
      tasks: (
        <Box key="b-tasks" flexDirection="column" gap={1}>
          {header('tasks', 'Background', liveTasks.length ? `${liveTasks.length} running` : 'none')}
          {!isFolded('tasks') && (
            <Box flexDirection="column" gap={1} paddingLeft={INDENT}>
              {tasks.length === 0 && <Text dimColor size="footnote">Commands and watchers left running in the background show up here.</Text>}
              {liveTasks.map(taskRow)}
              {pastTasks.map(taskRow)}
            </Box>
          )}
        </Box>
      ),
      queue:
        queue && queue.state !== 'none' ? (
          <Box key="b-queue" flexDirection="column" gap={1}>
            {header('queue', 'Queue', queueState)}
            {!isFolded('queue') && (
              <Box flexDirection="column" gap={1} paddingLeft={INDENT}>
                {cardsTile()}
                {qs?.trees.filter(t => t.stage !== 'idle' && t.stage !== 'holding').map(treeTile)}
                {queueFoot.map((line, i) => <Text key={`q-foot-${i}`} dimColor size="footnote">{line}</Text>)}
              </Box>
            )}
          </Box>
        ) : null,
    }

    return (
      <Box flexDirection="column" gap={1}>
        <Box flexDirection="row" justifyContent="space-between" alignItems="center">
          {chip}
          <Button key="settings" label="Settings" onPress={() => void update($, viewA, () => 'settings')} />
        </Box>

        {prefs.order.map(id => blocks[id] ?? null)}
      </Box>
    )
  })
}
