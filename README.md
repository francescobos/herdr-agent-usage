# herdr-agent-usage

A right-side panel mod for [Herdr](https://herdr.dev) that sits next to **Files** and **Changes** and shows remaining quota for **Antigravity CLI (`agy`)** (Gemini models) and **Claude Code (`claude`)**.

<p align="center">
  <img src="assets/preview.png" alt="Herdr Usage panel showing Agy and Claude remaining quotas" width="420">
</p>

## Features

- **Remaining percentage + progress bars** for both the 5-hour rolling window and the weekly (7-day) window, with color thresholds (`> 40%` green, `16–40%` amber, `≤ 15%` red) and reset countdowns.
- **Zero background polling:** no timers run while the panel is closed or open.
  - Opening the **Usage** panel immediately reads the local Claude cache file and runs `agy usage --json` only if the cached result is older than 5 minutes. The companion tab bar mod signals the opening, since Herdr doesn't draw hidden panels.
  - Clicking **Refresh** forces an immediate update of both sources.
- **No credentials touched, no undocumented APIs.**

## Why Claude uses a statusline cache

`agy` provides a built-in, structured `agy usage --json` subcommand. Claude Code does not expose an equivalent CLI subcommand yet.

Community tools often work around this by extracting Claude Code's OAuth token from the macOS Keychain (or `~/.claude/.credentials.json`) and calling Anthropic's undocumented `/api/oauth/usage` endpoint directly. That approach has three drawbacks:

1. It reads private authentication credentials outside Claude Code.
2. It relies on an undocumented internal endpoint that frequently rate-limits third-party callers with HTTP `429`.
3. It adds extra network traffic even when you are not actively using Claude.

Instead, Claude Code already passes `rate_limits.five_hour` and `rate_limits.seven_day` (including `used_percentage` and `resets_at`) on `stdin` to your configured [status line command](https://docs.anthropic.com/en/docs/claude-code/statusline) after every turn. Adding a small snippet to your statusline script atomically writes that payload to `~/.cache/herdr-agent-usage/claude.json`.

The Herdr mod simply reads that local JSON file with `herdr.readTextFile()` — zero network calls, zero Keychain access, zero rate-limit risk. If a cached window's `resets_at` timestamp has already passed, the panel displays `100% left` (`Window reset — awaiting next turn`).

## Contents

- `mods/agent-usage/` — the Usage side panel mod (`agent-usage`).
- `mods/sheet-tabs-usage/` — companion tab bar mod for Herdr's default `main` layout (`sheet-tabs` + the **Usage** button next to Files / Changes).
- `mods/tabs-usage/` — companion tab bar mod for layouts cloned from the earlier `tabs` bar (`tabs` + the **Usage** button).
- `claude-statusline-snippet.sh` — shell snippet to append to your Claude Code statusline script.

## Installation

### 1. Copy the mods into Herdr

Copy `agent-usage` and the tab-bar variant matching your layout (`sheet-tabs-usage` for modern `main`-based layouts, or `tabs-usage` for older `tabs`-based layouts):

```sh
cp -R mods/agent-usage ~/.config/herdr-app/mods/agent-usage

# Pick the one matching your layout:
cp -R mods/sheet-tabs-usage ~/.config/herdr-app/mods/sheet-tabs-usage
# or:
cp -R mods/tabs-usage ~/.config/herdr-app/mods/tabs-usage
```

Verify both mods pass Herdr's checker:

```sh
herdr-app check ~/.config/herdr-app/mods/agent-usage
herdr-app check ~/.config/herdr-app/mods/sheet-tabs-usage # or tabs-usage
```

### 2. Wire the panel into a personal layout

Herdr resets shipped layouts on startup, so clone `main` first if you don't already use a personal layout:

```sh
herdr-app do layout.clone '{"name":"main","as":"my-layout"}'
```

Edit `~/.config/herdr-app/layouts/<your-layout>.json`:

1. In the `tabs` block, replace `"mod": "sheet-tabs"` with `"mod": "sheet-tabs-usage"` (or `"mod": "tabs"` with `"mod": "tabs-usage"`).
2. In the `panel-body` stack (`children` array, alongside `files` and `changes`), add:

```json
{
  "id": "usage",
  "type": "block",
  "content": {
    "mod": "agent-usage",
    "props": {
      "bare": true
    }
  }
}
```

*(Omit `"props": { "bare": true }` if your layout uses the older card-style `files` / `changes` blocks without `bare: true`.)*

### 3. Enable Claude usage caching (optional)

If you use Claude Code with a custom `statusLine` script (configured in `~/.claude/settings.json`), append the contents of [`claude-statusline-snippet.sh`](claude-statusline-snippet.sh) to your statusline script right after `input=$(cat)`.

On your next Claude Code turn, `~/.cache/herdr-agent-usage/claude.json` will be created automatically.

## Uninstall

1. In your layout JSON, remove the `usage` block from `panel-body` and restore `"mod": "sheet-tabs"` (or `"mod": "tabs"`).
2. Remove `~/.config/herdr-app/mods/agent-usage` and `~/.config/herdr-app/mods/sheet-tabs-usage` (or `tabs-usage`).
3. Optionally remove the snippet from your Claude statusline script and delete `~/.cache/herdr-agent-usage`.

## License

MIT
