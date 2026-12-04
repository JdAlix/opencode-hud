# OpenCode HUD

A persistent status HUD for the **OpenCode 2 TUI**, patched for the OpenCode 2.4
theme API and visually inspired by [claude-hud](https://github.com/jarrodwatts/claude-hud).

It replaces the prompt footer with a compact, aligned status block:

```text
[DeepSeek] │ my-project git:(main*)
Context ██████░░░░ 62% │ 124k / 200k
◐ edit: auth.ts | ✓ read ×3 | ✓ grep ×2
```

Running subagents are right-aligned on the same block, at most three at a time:

```text
[DeepSeek] │ my-project git:(main*)          ◐ explore [haiku]: Finding auth code (2m 15s)
Context ██████░░░░ 62% │ 124k / 200k         ◐ general [sonnet]: Reviewing tests (48s)
◐ edit: auth.ts | ✓ read ×3 | ✓ grep ×2     +2 more
```

Click a subagent to open its session, click `+N more` for the full list, and
click a `shell` tool to open the shell menu with command, status, cwd, and
output.

## Why this fork?

`@ndom91/opencode-hud@0.2.3` was written against an older OpenCode theme API
(`text.default`, `text.subdued`, `text.status.running.default`). OpenCode 2.4
uses `text.base`, `text.muted`, and `text.feedback.*.base`, so the upstream HUD
crashed as soon as a tool, shell, subagent, or compaction was running.

This fork:

- fixes the theme tokens for OpenCode 2.4.x;
- restyles the HUD after claude-hud: model badge, project, git branch, context
  bar, then compact activity lines;
- keeps the original OpenCode-specific rows (tools, agents, shell, compaction).

## Install

Add the plugin to the `plugins` array in `~/.config/opencode/cli.json`.
Paths are resolved relative to that file, so a checkout in
`~/.config/opencode/plugins/opencode-hud` is:

```json
{
  "plugins": [
    "./plugins/opencode-hud"
  ]
}
```

Or, if you publish/install it as a package:

```json
{
  "plugins": [
    "@jd-alix/opencode-hud"
  ]
}
```

OpenCode loads the package and watches the config; use `/reload` or restart the
TUI if the HUD does not appear immediately.

## Options

Disable individual groups with the object form:

```json
{
  "plugins": [
    {
      "package": "./plugins/opencode-hud",
      "options": {
        "agents": true,
        "codexUsage": false,
        "compaction": true,
        "context": true,
        "git": true,
        "shell": true,
        "tools": true
      }
    }
  ]
}
```

| Option | Controls |
| --- | --- |
| `agents` | Running subagents, elapsed time, model, and context usage |
| `codexUsage` | Optional Codex 5-hour / weekly usage (disabled by default) |
| `compaction` | Active compaction state and the 80% context warning |
| `context` | Context bar, percentage, and token usage |
| `git` | Project name, branch, dirty marker, and change summary |
| `shell` | Running shell commands |
| `tools` | Recent tool activity and brief tool-failure row |

## Compatibility

- OpenCode 2.4.x
- OpenCode 2 TUI plugin API (`@opencode/plugin/tui`)
- Theme tokens: `text.base`, `text.muted`, `text.feedback.*.base`, `hue.accent`

## Credits

- Based on [`@ndom91/opencode-hud`](https://github.com/ndom91/opencode-hud) by
  Nico Domino (MIT).
- Visual inspiration from [`jarrodwatts/claude-hud`](https://github.com/jarrodwatts/claude-hud)
  by Jarrod Watts (MIT).

## License

MIT. See [LICENSE](./LICENSE).
