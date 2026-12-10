// What sessions on this machine share, as plain files under ~/.claude/cavalier0-theme/:
//   prefs.json     the colours and toggles: a change in one session reaches every open one
//   samples.json   rate-limit readings, for the pace forecast (the limits are account-wide)

import type { EngineInterface } from 'claude-code'

import type { Prefs } from '../types'
import { defaultPrefs, orderOf } from './look'
import type { Sample } from './usage'

type $ = EngineInterface

let rootCache: string | undefined

export async function rootOf($: $): Promise<string> {
  if (rootCache) return rootCache
  const home = (await $.env.get('USERPROFILE')) ?? (await $.env.get('HOME')) ?? '.'
  rootCache = `${home.replace(/\\/g, '/')}/.claude/cavalier0-theme`
  return rootCache
}

async function readJson<T>($: $, path: string): Promise<T | undefined> {
  try {
    if (!(await $.fs.exists(path))) return undefined
    return JSON.parse(String(await $.fs.read(path))) as T
  } catch {
    return undefined
  }
}

function writeJson($: $, path: string, value: unknown) {
  return $.fs.write(path, JSON.stringify(value, null, 1))
}

// ---------------------------------------------------------------- prefs

export const normalPrefs = (stored: Partial<Prefs> | undefined): Prefs => {
  const d = defaultPrefs()
  return {
    colors: { ...d.colors, ...(stored?.colors ?? {}) },
    sound: stored?.sound ?? d.sound,
    backdrop: stored?.backdrop ?? d.backdrop,
    folded: Array.isArray(stored?.folded) ? stored.folded : [],
    order: orderOf(stored?.order),
    band: stored?.band ?? d.band,
    oled: stored?.oled ?? d.oled,
  }
}

export async function readPrefs($: $): Promise<Prefs> {
  const root = await rootOf($)
  const fromFile = await readJson<Partial<Prefs>>($, `${root}/prefs.json`)
  // Before the shared file existed, prefs lived in the plugin's store.
  const legacy = fromFile ? undefined : ((await $.store.get('prefs').catch(() => undefined)) as Partial<Prefs> | undefined)
  return normalPrefs(fromFile ?? legacy)
}

export async function writePrefs($: $, prefs: Prefs) {
  return writeJson($, `${await rootOf($)}/prefs.json`, prefs)
}

export async function prefsStamp($: $): Promise<number> {
  try {
    return (await $.fs.stat(`${await rootOf($)}/prefs.json`)).mtimeMs
  } catch {
    return 0
  }
}

// ---------------------------------------------------------------- samples

export async function readSamples($: $): Promise<Sample[]> {
  return (await readJson<Sample[]>($, `${await rootOf($)}/samples.json`)) ?? []
}
export async function writeSamples($: $, s: Sample[]) {
  return writeJson($, `${await rootOf($)}/samples.json`, s)
}
