export type EnvKind = 'local' | 'cloud' | 'worktree'

export type EnvInfo = {
  kind: EnvKind
  /** A short place name: the folder, the worktree or the cloud repo. */
  detail: string
  /** The git branch checked out, when the folder is a repository. */
  branch?: string
  /** The clone's workflow modes that are on (AFK, NUMEN), read from git's common directory. */
  modes?: string[]
}

/** A command or watcher left running in the background. */
export type BgTask = {
  id: string
  kind: 'shell' | 'monitor'
  label: string
  startedAt: number
  /** A watcher's own deadline, when it has one. */
  deadline?: number
  /** `ended`: gone from the engine's list of background work with no end notice, so its outcome is unknown. */
  status: 'running' | 'done' | 'failed' | 'stopped' | 'ended'
  endedAt?: number
  /** Where the command writes its output, once found. */
  outPath?: string
  /** Places its output may be, tried until one exists. */
  outTries?: string[]
  /** The latest line of that output: what it is doing now. */
  lastLine?: string
}

export type Prefs = {
  colors: Record<EnvKind, string>
  sound: boolean
  backdrop: boolean
  /** Sections of the cockpit folded shut. */
  folded: string[]
  /** The cockpit's sections, top to bottom. */
  order: string[]
  /** The one-line band above the prompt. */
  band: boolean
  /** True black grounds, no backdrop: OLED pixels stay off. */
  oled: boolean
}

export type Window = {
  percent: number
  resetsAt?: string
  /** Minutes until the window is full at the current pace; absent when no pace is known. */
  fullInMin?: number
  /** Minutes until the window resets. */
  resetInMin?: number
}

export type UsageSnap = {
  fiveHour?: Window
  week?: Window
  contextTokens?: number
  contextWindow: number
  contextPercent?: number
  costUsd?: number
  model?: string
}

export type AgentRun = {
  id: string
  type: string
  description: string
  brief: string
  model?: string
  status: 'running' | 'done' | 'failed'
  startedAt: number
  endedAt?: number
  action?: string
  actions: number
  tokens: number
  contextWindow?: number
  costUsd?: number
  stepDone?: number
  stepTotal?: number
  stepNote?: string
}

declare module 'claude-code' {
  interface PluginState {
    'cavalier0-theme': {
      env: Shaped<EnvInfo | null>
      prefs: Shaped<Prefs | null>
      usage: Shaped<UsageSnap | null>
      agents: Shaped<AgentRun[]>
      tasks: Shaped<BgTask[]>
      view: 'main' | 'settings'
      now: number
      /** A shell call's command, by tool_use_id. */
      command: StateFamily<string>
      /** Whether a shell card shows its whole output, by tool_use_id. */
      outOpen: StateFamily<boolean>
    }
  }
}
