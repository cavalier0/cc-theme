// Repo modes: switches a workflow keeps per clone, shown as chips in the cockpit.
//
// A mode is a JSON file in git's common directory (shared by the clone's main checkout and
// every worktree, never committed), named `<prefix>-<name>`, where the prefix is the
// `prefix:` key of the repo's `.pipeline/config.yml`. It is on while the file holds a JSON
// object whose `until` is missing, null or still ahead (a naive local ISO time). A missing,
// torn or corrupt file counts as off, as the workflow's own tools treat it.

import type { EngineInterface } from 'claude-code'

type $ = EngineInterface

export type ModeDef = { label: string; file: string }

/** The modes the cockpit looks for, in the order their chips are drawn. */
export const MODES: ModeDef[] = [
  { label: 'AFK', file: 'unattended' },
  { label: 'NUMEN', file: 'numen.json' },
]

type Where = { common: string; prefix: string } | null

/** Where this session's clone keeps its modes; looked up once, the prefix re-read with the branch. */
let where: { at: number; value: Where } | undefined
const WHERE_MS = 30_000

async function git($: $, cwd: string, args: string[]): Promise<string> {
  const r = await $.process.run(['git', '-C', cwd, ...args]).catch(() => undefined)
  return r && r.exitCode === 0 ? String(r.stdout).trim() : ''
}

async function whereOf($: $, now: number): Promise<Where> {
  if (where && now - where.at < WHERE_MS) return where.value
  const cwd = await $.session.cwd()
  const common = (await git($, cwd, ['rev-parse', '--path-format=absolute', '--git-common-dir'])).replace(/\\/g, '/')
  const top = (await git($, cwd, ['rev-parse', '--show-toplevel'])).replace(/\\/g, '/')
  let value: Where = null
  if (common && top) {
    const config = await $.fs.read(`${top}/.pipeline/config.yml`).then(String).catch(() => '')
    const prefix = /^prefix:\s*["']?([A-Za-z0-9_.-]+)/m.exec(config)?.[1]
    if (prefix) value = { common, prefix }
  }
  where = { at: now, value }
  return value
}

/** The `prefix:` of this clone's pipeline config; undefined outside a repo that has one. */
export async function pipelinePrefix($: $, now: number): Promise<string | undefined> {
  return (await whereOf($, now))?.prefix
}

/** Whether a mode file's content means the mode is on at `now`. */
export function isOn(text: string, now: number): boolean {
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    return false
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return false
  const until = (data as Record<string, unknown>).until
  if (until === undefined || until === null) return true
  if (typeof until !== 'string') return false
  const end = new Date(until).getTime() // no offset: read as local time, as the workflow writes it
  return Number.isFinite(end) && end > now
}

/** The labels of this clone's modes that are on now; none outside a repo with a pipeline config. */
export async function repoModes($: $, now: number): Promise<string[]> {
  const w = await whereOf($, now)
  if (!w) return []
  const on: string[] = []
  for (const m of MODES) {
    const text = await $.fs.read(`${w.common}/${w.prefix}-${m.file}`).then(String).catch(() => undefined)
    if (text !== undefined && isOn(text, now)) on.push(m.label)
  }
  return on
}
