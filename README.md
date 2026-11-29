# cavalier0-theme

A Claude Code mod for the desktop and mobile apps: one calm dark theme, tinted by where the session runs, and a cockpit pane beside the chat.

## What it does

- **Theme by environment.** Local sessions are teal, cloud sessions violet, git worktrees amber. Detected at session start. Change any colour in the cockpit's Settings; it is saved on that machine for every later session.
- **Cockpit pane.** Opens in every session as a small widget and expands when subagents start (`/cockpit` opens it, `/cockpit settings` jumps to settings). Reorder its sections in Settings.
  - **Usage:** 5-hour and weekly limits with reset countdowns and a pace forecast ("at this pace: full in 1h20, before it resets"), context fill, and the session's estimated cost at API prices, in pounds (≈£, converted from dollars at a fixed 0.79).
  - **Agents:** each subagent's task, what it is doing right now, steps done, model, elapsed time, tokens and cost.
  - **Background:** commands and watchers left running in the background, how long they've run, and a Stop button.
- **Band above the prompt.** One line in every session: 5-hour / weekly / context usage, the session's ≈£ spend, and a Cockpit button that opens or closes the pane. "Toggle cockpit" is in the right-click menu too. Switch the band off in Settings.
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
