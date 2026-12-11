# Operating apps on the computer

The bundled `computer` MCP server lets an agent operate apps on the machine running pine—reading windows, pressing controls, setting text, picking menus, clicking, and typing—for apps without a CLI or web interface.

Works on macOS, Windows, and Linux under X11. Unavailable under Wayland or without a display (`pine check` reports this on the agent's `apps` line). `pine init` adds `"computer": { "pine": "computer" }` to `pine.json`, and existing homes receive it automatically on startup once; remove it or set `"enabled": false` to disable.

## Who gets it

App control runs with your full account, so pine registers it only for owner conversations of agents in `auto` or `bypass` mode (such as `main` by default). Sub-agents inherit access and existing per-app approvals when `subagents.mcp` is on (default), but cannot prompt you for a new app.

Agents in `safe` or `manual` mode and runs triggered by outside events do not get app control. `request_access` cannot enable it—switch the agent to `auto` (`/mode auto`, or `mode` in `agent.json`; [security.md](security.md)).

## Accessibility outline vs. screenshots

- **Outline (`app_snapshot`)**: Works with any model. Reads the window's accessibility tree into a compact text outline with control references (`[ref=e7]`) for `app_press` and `app_set_text`. References invalidate when the window changes; take a fresh snapshot after acting.
- **Screenshots (`app_screenshot`)**: For vision models, drawings, maps, custom canvases, games, or visual checks. `app_click`, `app_drag`, and `app_scroll` take pixel coordinates (`x`, `y`) relative to the last screenshot regardless of window position or display scaling. Covered windows can still be captured; menus or sheets bring the app forward.

Prefer `app_snapshot` when it works. Browser-based apps (Slack, VS Code) often expose fuller accessibility trees starting on the second snapshot.

## Tools

Registered as `mcp__computer__<tool>` (or actions of the `computer` tool in owner conversations). Every tool except `apps` takes `app`: the name from `apps` (case-insensitive, e.g. `TextEdit`), a macOS bundle id (`com.apple.TextEdit`), or on Windows/Linux the program or window class (`notepad`, `gedit`). Calls execute serially.

| Tool | What it does |
|---|---|
| `apps` | Lists running apps (front first), windows, and screens (when multiple). Never prompts |
| `app_open` | Launches an app by name (never a path; `.app` suffix stripped) or brings it forward |
| `app_snapshot` | Window accessibility outline (`window`: index or title substring; default front). Cut at 24,000 chars |
| `app_press` | Presses control `ref` (button, checkbox, link, tab, row); falls back to clicking its center |
| `app_set_text` | Replaces text in field `ref` (falls back to click + select-all + type). Search/address fields still need `app_key` `return` |
| `app_menu` | Picks `path` like `"File > Save"` (trailing `…`/`...` ignored; macOS skips Apple menu). Empty `path` lists menus; a menu name lists its entries. Inspecting menus is read-only; picking a leaf acts |
| `app_screenshot` | Captures a window (`app`, `window`) or whole display (`screen`, default `1`) as PNG/JPEG |
| `app_click` | Clicks `x`, `y` in the last screenshot. `button`: `"left"` (default) or `"right"`; `count`: `1`–`3` (default `1`) |
| `app_drag` | Drags from `x`, `y` to `to_x`, `to_y` in the last screenshot |
| `app_scroll` | Scrolls at `x`, `y` in `direction` (`up`, `down`, `left`, `right`); `amount`: `1`–`100` lines (default `5`) |
| `app_type` | Types `text` at the cursor; newlines press return (25 s timeout). Subject to app autocorrect (`app_set_text` writes literally) |
| `app_key` | Presses space/comma-separated keys: `return`, `tab`, `space`, `delete`, `forwarddelete`, `escape`, arrows, `home`, `end`, `pageup`, `pagedown`, `f1`–`f12`, or single characters (aliases: `enter`, `esc`, `backspace`, `del`, `pgup`/`pgdn`), with modifiers `cmd`, `ctrl`, `alt`, `shift`, `fn` (e.g. `cmd+shift+z`). On Windows/Linux `cmd` maps to `ctrl` and `fn` is refused |

## Approvals and boundaries

- **Per app**: Asked once per app per conversation on the first call naming it. Holds for the conversation and its sub-agents until reset or restart. "Always" approves every app for that conversation. Refusing stops the agent without retries.
- **Whole screen**: Asked once per conversation for `app_screenshot` without `app`. `apps` never asks.
- **Modes**: `bypass` never asks; `plan` mode on an `auto`/`bypass` session allows only read-only tools (`apps`, `app_snapshot`, `app_screenshot`); switching mid-conversation to a sandboxed mode (`safe`, `manual`) blocks calls. `"approve": "always"` on the server prompts on every call.

Everything read from a window marks the conversation as tainted ([security.md](security.md)). Actions are bound to the approved app: references must belong to its PID, coordinates must land inside its window, and keystrokes target only it. When pine takes over focus, mouse, or keyboard (`app_open`, `app_click`, `app_drag`, `app_scroll`, `app_type`, `app_key`, menu picks, or accessibility fallbacks), a click-through pmndre green (`#5de4c7`) border glows around that display and fades out after about 5.5 s idle, with a brief centered "Pine is using your computer" pill that fades away on its own as the burst starts. Read-only calls and direct `app_press`/`app_set_text` edits don't trigger it, and it stays out of screenshots.

pine refuses to click, type, or pick menu items in the terminal running pine or in the Pine app itself (read-only inspection still works). No other apps are blocked—approving a terminal or Finder grants full access there.

## Options

| Option | Default | Meaning |
|---|---|---|
| `images` | `true` | `false` hides `app_screenshot`, `app_click`, `app_drag`, and `app_scroll` |
| `imageSize` | `1280` | Max edge in pixels (clamped `320`–`4000`; total area capped at 1,150,000 px) |
| `block` | none | Tool names to omit, e.g. `["app_type", "app_key"]` |

Standard MCP keys (`description`, `enabled`, `agents`, `approve`, `timeout`) also apply ([mcp.md](mcp.md)).

## Platform setup

### macOS

The host app running pine (the Pine app or your terminal) needs two one-time grants under **System Settings > Privacy & Security**:

| Grant | Required for | Location |
|---|---|---|
| Accessibility | Everything except `apps` and `app_open` | Privacy & Security > Accessibility |
| Screen Recording | `app_screenshot` | Privacy & Security > Screen & System Audio Recording (or Screen Recording), then relaunch host app and restart pine |

pine compiles `mcp/computer.swift` with `swiftc` on first use (~30 s; calls wait up to 20 s before asking to retry shortly). The Pine app ships a prebuilt binary. If command line tools are missing, run `xcode-select --install`.

### Windows

Compiles `mcp/computer.cs` with Windows' built-in C# compiler (`csc.exe`, or uses the Pine app's prebuilt binary). No extra system grants are needed. Input targets the foreground window, so pine activates the app, re-checks focus before each key/click, and aborts if another window takes focus. Administrator apps require running pine as administrator. `app_menu` opens menus to read items (close with `app_key` `escape`); menus drawn outside the parent window appear only in full-screen shots. `app_open` accepts program names (`notepad`, `excel`) or Start menu entries. Pine inside WSL cannot control Windows apps.

### Linux

Requires an X11 session (e.g. "Ubuntu on Xorg" at login) and system packages (run via `/usr/bin/python3 -I` on `mcp/computer-linux.py`):

```bash
# Debian / Ubuntu
sudo apt install python3-pyatspi python3-xlib xdotool imagemagick
# Fedora
sudo dnf install python3-pyatspi python3-xlib xdotool ImageMagick
```

Focus handling matches Windows. Apps must expose AT-SPI (GTK, Qt, Firefox, LibreOffice); enable if needed with `gsettings set org.gnome.desktop.interface toolkit-accessibility true` and log out/in. GNOME apps without a menu bar return nothing from `app_menu`—use the menu button in `app_snapshot`.

## Troubleshooting

| Message | Meaning |
|---|---|
| `macOS does not let pine operate apps yet` | Grant Accessibility permission |
| `macOS does not let pine take pictures of the screen yet` | Grant Screen Recording permission and restart host + pine |
| `App control needs Apple's command line developer tools` | Run `xcode-select --install` |
| `pine is building the helper for app control` | First-use compile still running; retry shortly |
| `Another window came to the front ...` | Focus changed during input (Windows/Linux); re-inspect before retrying |
| `That app runs as administrator` | Elevated Windows app; run step manually or run pine elevated |
| `does not describe its windows` | No accessibility support or started before AT-SPI; use `app_screenshot` or restart the app |
| `That window is put away in the Dock / taskbar` | Minimized window; bring forward with `app_open` first |
| `At that position is ..., not ...` | Another app covers those coordinates; take a fresh `app_screenshot` or target that app |
| `... is the app pine itself runs in` / `... is the Pine app` | pine will not act where approval prompts are answered |
| `... could not be brought to the front` | Blocked by a system dialog or full-screen app |
| `Operating apps uses your owner's whole account` | Conversation is in a sandboxed mode (`safe`/`manual`); switch to `auto` |
| Tools missing from list | `safe`/`manual` mode, outside run, Wayland/headless Linux, or `computer` disabled |
