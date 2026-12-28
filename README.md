# cavalier0-theme

A Claude Code mod for the desktop and mobile apps: one calm dark theme, tinted by where the session runs, and a cockpit pane beside the chat.

## What it does

- **Theme by environment.** Local sessions are teal, cloud sessions violet, git worktrees amber. Detected at session start. Change any colour in the cockpit's Settings; it is saved on that machine for every later session.
- **Cockpit pane.** Opens in every session as a small widget and expands when subagents start (`/cockpit` opens it, `/cockpit settings` jumps to settings). Reorder its sections in Settings.
  - **Usage:** 5-hour and weekly limits with reset countdowns and a pace forecast ("at this pace: full in 1h20, before it resets"), context fill, and the session's estimated cost at API prices, in pounds (≈£, converted from dollars at a fixed 0.79).
  - **Agents:** each subagent's task, what it is doing right now, steps done, model, elapsed time, tokens and cost.
  - **Background:** commands and watchers left running in the background, each as a tile with its latest output line (what it is doing now), how long it has run, and a Stop button. When one finishes or fails on its own you get a desktop notification. The app's sidebar dot only means "a turn is running", so it stays dark while background work runs; the band and the notification cover that gap.
  - **Queue:** in a repo with a `.pipeline/config.yml`, the build queue as the overview pages' local server reports it (`127.0.0.1:8790`): the cards waiting on you first, then each build tree at work with its Task, test step and time. The band shows trees at work there, and in every local session how many cards wait on you across the repos served. It says "server off" until an overview page has been opened; cloud sessions never ask.
  - Usage rows and background tasks are tiles like the agents', lit amber or red under pressure, in the small widget too; each section's body lines up under its heading.
- **Workflow modes.** When the session's repo has a `.pipeline/config.yml`, the cockpit reads that clone's mode files from git's common directory (`<prefix>-unattended` → **AFK**, `<prefix>-numen.json` → **NUMEN**) and shows each one that's on as a chip in the cockpit header and a pill on the band. A mode is on while its file holds JSON whose `until` is null or still ahead. Every worktree of the clone shows it; cloud sessions never do.
- **Band above the prompt.** One line of tinted pills in every session: 5-hour / weekly / context usage (amber at 75%, red at 90%), the session's ≈£ spend, a "● 1 bg · 3m" pill while background commands run, and a Cockpit button that opens or closes the pane. "Toggle cockpit" is in the right-click menu too. Switch the band off in Settings.
- **No session list.** The app's own sidebar shows which sessions are working or waiting on you, and archiving there sticks; the cockpit no longer duplicates it.
- **Transcript cards.** Shell output as a folded terminal card; markdown tables in replies as cards.
- **Extras, each switchable in Settings:** a slow drifting backdrop tinted by environment, and soft sound cues (desktop app, once the speaker in the title bar is on; needs Claude Code 2.1.330 or later).

The terminal and VS Code draw no themes; the cockpit still works there.

## Install

At the prompt of a terminal session:

```
/plugin install cavalier0-theme --marketplace cavalier0/cc-theme
```

From a shell:

```
claude plugin install cavalier0-theme --marketplace cavalier0/cc-theme
```

In the desktop app: click + next to the prompt box, then Plugins, Add marketplace with `cavalier0/cc-theme`, then Add plugin.

Replaces the `skins` and `savvy-progress` plugins: uninstall those so two themes don't compete.
