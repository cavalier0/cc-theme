// The build queue of a repo with a `.pipeline/config.yml`, as the overview pages' local server reports it.
//
//   http://127.0.0.1:8790/                     links to each site it serves
//   http://127.0.0.1:8790/<prefix>/queue.json  that repo's queue, its build trees and the cards waiting on the owner
//
// The server only runs once an overview page has been opened, so "off" is a normal state. A reading is a second of
// git calls on its side, so sessions share each one through ~/.claude/cavalier0-theme/queue-<site>.json.

import type { EngineInterface } from 'claude-code'

import type { QueueCard, QueueInfo, QueueSnap, QueueTree } from '../types'
import { pipelinePrefix } from './modes'
import { rootOf } from './shared'

type $ = EngineInterface

const SERVER = 'http://127.0.0.1:8790'
const RUNNING_MS = 10_000
const IDLE_MS = 60_000
const TIMEOUT_MS = 10_000

type Raw = Record<string, unknown>
const obj = (v: unknown): Raw => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Raw) : {})
const list = (v: unknown): Raw[] => (Array.isArray(v) ? v.map(obj) : [])
const text = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined)
const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined)
const time = (v: unknown): number | undefined => {
  const t = Date.parse(text(v) ?? '')
  return Number.isFinite(t) ? t : undefined
}

const STAGE: Record<string, string> = {
  run: 'building',
  plan: 'planning',
  merge: 'merging',
  close: 'merging',
  device: 'device step',
  queue: 'working',
  'reply-merge': 'merging',
  'reply-device': 'device step',
}

const treeOf = (t: Raw): QueueTree => {
  const lead = t.lead ? obj(t.lead) : undefined
  const suite = t.suite ? obj(t.suite) : undefined
  const count = obj(suite?.count)
  const kind = text(lead?.kind) ?? ''
  return {
    name: text(t.name) ?? '?',
    task: text(t.task),
    title: text(obj(t.info).title),
    stage: lead ? (STAGE[kind] ?? kind) : suite ? 'hand run' : t.branch ? 'holding' : 'idle',
    since: time(lead?.since) ?? time(suite?.started),
    step: text(suite?.step),
    stepSince: time(suite?.step_started),
    done: num(count.done),
    total: num(count.total),
    failed: num(count.failed),
    stuckSince: suite?.stuck === true ? time(suite.beat) : undefined,
    byQueue: lead !== undefined,
  }
}

/** Merges and plans first, as they hold up the queue; the newest first within each. */
const URGENCY = ['merge', 'plan']
const rank = (c: QueueCard) => (URGENCY.includes(c.kind) ? URGENCY.indexOf(c.kind) : URGENCY.length)

/** What the cockpit shows of a server reading; undefined when it is not one. */
export function snapOf(raw: unknown): QueueSnap | undefined {
  const d = obj(raw)
  if (!d.queue || !Array.isArray(d.trees)) return undefined
  const q = obj(d.queue)
  return {
    running: q.running === true,
    stopping: q.stopping === true,
    started: time(q.started),
    ended: time(q.ended),
    endReason: text(q.end_reason),
    pausedUntil: time(q.paused_until),
    trees: list(d.trees).map(treeOf),
    cards: list(obj(d.cards).act)
      .map(c => ({ task: text(c.task) ?? '?', kind: text(c.kind) ?? 'card', written: time(c.written) }))
      .sort((a, b) => rank(a) - rank(b) || (b.written ?? 0) - (a.written ?? 0)),
    finished: list(d.finished).length,
  }
}

type Shared = { at: number; snap: QueueSnap }

/** One site's reading: another session's when it is fresh enough, else the server's. Throws when the server is off. */
async function readSite($: $, site: string, now: number, had: QueueSnap | undefined, isOwn: boolean): Promise<QueueSnap | undefined> {
  const file = `${await rootOf($)}/queue-${site}.json`
  const shared = await $.fs.read(file).then(t => JSON.parse(String(t)) as Shared, () => undefined)
  const age = shared ? now - shared.at : Infinity
  if (shared?.snap && age >= 0 && age < (isOwn && shared.snap.running ? RUNNING_MS : IDLE_MS) - 1000) return shared.snap
  const r = await $.http.fetch(`${SERVER}/${site}/queue.json`, { timeoutMs: TIMEOUT_MS })
  if (!r.ok) return had // caught a file half-written: the last good reading stands until the next one
  const snap = snapOf(JSON.parse(r.text))
  if (snap) await $.fs.write(file, JSON.stringify({ at: now, snap } satisfies Shared)).catch(() => undefined)
  return snap ?? had
}

let sites: string[] = []
let sitesAt = -Infinity
const seen = new Map<string, { at: number; snap: QueueSnap | undefined }>()

/** The queue as this session shows it: this repo's own, and the cards waiting across every repo served. */
export async function readQueue($: $, now: number): Promise<QueueInfo> {
  const prefix = await pipelinePrefix($, now)
  try {
    if (now - sitesAt >= IDLE_MS) {
      const page = await $.http.fetch(`${SERVER}/`, { timeoutMs: TIMEOUT_MS })
      // Something else may answer on this port: only the overview server's own index counts.
      if (!page.ok || !page.text.includes('<title>Overviews</title>')) throw new Error('not the overview server')
      sites = [...page.text.matchAll(/href="\/([a-z0-9_-]+)\/"/g)].map(m => m[1]!)
      sitesAt = now
    }
    for (const site of sites) {
      const had = seen.get(site)
      const isOwn = site === prefix
      if (had && now - had.at < (isOwn && had.snap?.running ? RUNNING_MS : IDLE_MS)) continue
      seen.set(site, { at: now, snap: await readSite($, site, now, had?.snap, isOwn) })
    }
  } catch {
    sitesAt = -Infinity
    seen.clear()
    return { state: prefix ? 'off' : 'none', waiting: 0 }
  }
  const snap = prefix && sites.includes(prefix) ? seen.get(prefix)?.snap : undefined
  const waiting = sites.reduce((n, s) => n + (seen.get(s)?.snap?.cards.length ?? 0), 0)
  return snap ? { state: 'on', waiting, snap } : { state: 'none', waiting }
}
