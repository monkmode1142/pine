# Security and its limits

pine runs models that read untrusted text and execute commands. No model reliably separates instructions from data, so pine enforces boundaries by **input origin**, **agent mode**, and **OS sandboxing** rather than trusting the model to refuse.

## Modes

Each agent has a mode that controls both OS sandboxing and owner prompts. Runs triggered by outside events (webhooks, strangers' messages, untrusted sources) always run in the `safe` sandbox regardless of mode.

| Mode | Sandbox | Prompts |
|---|---|---|
| `auto` | Off (full user account and network) | Critical actions, `approve` list, outgoing actions after outside content |
| `safe` | On (agent folders only; default for non-main agents) | Same as `auto`, plus out-of-sandbox access (`request_access`) and own memory/instructions/skills after outside content |
| `manual` | On (where the OS has one) | Every mutating or outgoing action unless allowed "always" here, plus out-of-sandbox access and own memory/instructions/skills after outside content |
| `bypass` | Off | None for routine calls; pauses to `auto` after outside content unless overridden (see exceptions below) |
| `plan` | Same as underlying mode | None: non-`look` actions are refused without asking |

*Main agent default:* `auto`. *Other agents' default:* `safe`.

### Action matrix

("After taint" = once the conversation has read outside content.)

| Action | `bypass` | `auto` | `safe` | `manual` | `plan` |
|---|---|---|---|---|---|
| Read-only calls (`read`, `grep`, `find`, `ls`, read-only shell/MCP, web search/fetch) | runs | runs | runs | runs | runs |
| Local workspace writes (including own `MEMORY.md`/instructions before taint), `send` to owner-only source (e.g. Telegram), sub-agents | runs | runs | runs | asks | refused |
| Editing files outside workspace (`~/...`), `npm install`, `git commit` in project | runs | runs | asks once per path | asks | refused |
| Shell network access (`curl`, `git push`) | runs | runs | asks once | asks | refused |
| Critical actions (`sudo`, force push, `git reset --hard`, `curl \| sh`, shell rc files, SSH keys) | runs | asks | asks | asks | refused |
| Tool matching agent `approve` list or MCP `approve: "always"` | runs | asks | asks | asks | asks if `look`, else refused |
| Sending out (non-owner `send`, `publish_event`, `delegate`, `start_conversation`, `ask_conversation`, `subscribe`, watched MCP) after taint | asks (paused) | asks | asks | asks | refused |
| Own `MEMORY.md`, `AGENTS.md`, `SOUL.md`, `TOOLS.md`, own skill folders (plus shared `AGENTS.md`/`TOOLS.md`/`USER.md` for main) after taint | runs | runs | asks once/conv | asks once/conv | refused |
| `CLAUDE.md`, `AGENTS.override.md`, `SYSTEM.md`, nested `AGENTS.md`, `.pi/`, `.agents/`, `.git/hooks`, `.git/config` after taint | runs (if active); asks (paused) | asks (file tools via `critical`; shell naming hooks/config via `critical`) | refused | refused | refused |
| Local/LAN address in bundled browser | runs | asks once per `host:port` | asks once per `host:port` | asks once per `host:port` | refused |
| App control (`computer` MCP server) | runs | asks once per app/screen | unavailable | unavailable | look runs (after yes), act refused |

### Setting the mode

| Where | Scope | Persistence |
|---|---|---|
| `agent.json` (`mode`) / `pine.json` (`defaults.mode`) | Agent / all agents | Persistent config |
| `pine mode <agent> <mode>` | Agent default | `auto`/`safe`/`manual` saved to `agent.json`; `bypass`/`plan` until daemon restart |
| TUI `/mode` or `shift+tab` | Current conversation only | `auto`/`safe`/`manual` saved per conversation in daemon KV (`mode:<agent>:<session>`, not `agent.json`); `bypass`/`plan` until restart |

**Sub-agents** inherit their conversation's grants, "always" answers, folder, and taint mark, and never prompt: any call that would ask fails with a refusal telling the parent conversation to ask. **Delegated** tasks run with the target agent's permissions capped by the caller's mode where stricter ([agents.md](agents.md)).

### Plan mode

Only calls classified as `look` run; everything else is refused without prompting. `look` includes `read`, `grep`, `find`, `ls`, read-only shell commands (no redirects, subshells, background `&`, or mutating flags like `find -delete`, `git diff --output`), web search/fetch, MCP tools with `readOnlyHint: true`, list/inspection tools (`manual`, `state_get`, `events`, `sources`, `read_source`, `schedules`, `mcp_servers`, `skills`, `models`, `agents`, `settings`, `routes`, `conversations`, `read_conversation`, `boards`, `board_read`, `extensions`, `storage`, `workspace_files` without `ask`, `cleanup` without mutating args, `remove_worktree` without `name`), `question`, `todo`, `stop_program`, unnamed conversation-board writes (`board_post`/`claim`/`done`/`answer`), `design` (except `export`), `open_file`, and `computer` look tools (after app/screen approval). Outside runs also obey `plan`. Plan mode is not a security boundary: shell classification is lexical, MCP `readOnlyHint` is server-declared, and the sandbox stays at the underlying mode.

### Bypass mode, pausing, and exceptions

When a conversation becomes tainted, `bypass` automatically pauses and runs as `auto` (TUI shows `bypass (paused)`). To resume without resetting:
- Clear taint with `/untaint` (TUI), **Trust thread** (Desktop), or `POST /agents/<id>/untaint`.
- Choose **"bypass in this one anyway"** when picking `bypass` on a tainted conversation (lasts until reset, `/untaint`, or mode change).
- Set `security.bypassWhenTainted: true` in `pine.json` to keep `bypass` active across tainted conversations globally.

Even when `bypass` is active (including `bypassWhenTainted` or bypass-anyway), these tools **still require confirmation**:

| Category | Tools that still confirm in active `bypass` |
|---|---|
| Owner-typed secrets | `add_source`, `add_mcp_server`, `add_decision_model`, `add_model_server` (whenever secret inputs are required) |
| Host code | `add_extension`, `update_extension`, `remove_extension`, `add_source_type`, `remove_source_type` |
| Authentication | `sign_in`, `sign_out`, `sign_in_mcp_server` |
| Destructive / shared | `remove_agent`, `cleanup` (setting changes that shorten retention), `clean_workspace` (`tidy: "ask"`, `ask: true`, or `days < idleDays`), `board_remove` (shared `agent`/`global` boards) |

Routine setup/admin tools (`create_agent`, `update_agent`, `rename_agent`, `set_setting`, `add_route`, `remove_route`, `add_schedule`, `remove_schedule`, `add_skill`, `remove_skill`, `remove_source`, `remove_mcp_server`, `remove_model_server`, `add_model`, `configure_model`, `remove_model`, `set_conversation`, `remove_conversation`, `rename_group`, `remove_group`, `cleanup` with `now`/`remove`, `subscribe`, `unsubscribe`, and secret-free `add_source`/`add_mcp_server`/`add_decision_model`/`add_model_server`) skip confirmation in active `bypass`.

### Tainted-refused tools

| Refusal scope | Tools |
|---|---|
| Always refused when tainted (even in active `bypass`) | `add_source_type`, `add_extension`, `update_extension`, `remove_extension`, `sign_in`, `sign_out`, `sign_in_mcp_server` |
| Refused when tainted outside active `bypass` | `add_model_server`, `add_model`, `configure_model`, `update_agent`, `rename_agent`, `remove_agent`, `set_setting`, `add_route` (with `trust: "owner"`), `set_conversation`, `remove_conversation`, `rename_group`, `remove_group` |

## Action classes and gate order

Every tool call passes through `coreExtension()` (`src/agents.ts`) and is classified into one of eight `ActionClass` values (`src/actions.ts`). No reviewer model is used.

| Class | Meaning | Examples |
|---|---|---|
| `look` | Read-only; never prompts unless on `approve` | `read`, `grep`, `find`, `ls`, read-only `bash`, `readOnlyHint` MCP, inspection tools, `question`, `todo`, `open_file`, `stop_program`, conversation's own board |
| `local` | Mutates inside agent's own folders or opened folder | `write`/`edit` in workspace/sandboxHome/folder, sandboxed `bash` without network, `download` from reachable origin, `design` `export`, `give_files`, named-board writes, `board_remove`, `remove_worktree` with `name`, un-watched MCP/app acts |
| `reach` | Acts beyond agent folders | Unsandboxed/networked `bash`, `write`/`edit` outside own folders, `download` needing network |
| `send` | Sends data out or wakes another agent/conversation | `publish_event`, non-owner `send`, `approveWhenTainted` matches, `delegate`, `start_conversation`, `ask_conversation`, MCP tools with `approve: "tainted"` |
| `tell` | `send` through an owner-only source (`toOwner`, e.g. paired Telegram) | Runs without asking even after taint (unless on `approve`) |
| `own` | Modifies agent's own persistent prompt/skills | `write`/`edit`/`bash` touching `MEMORY.md`, `AGENTS.md`, `SOUL.md`, `TOOLS.md`, shared files (main), own skill folders; `add_skill` |
| `critical` | Runs code for others, touches keys/hooks, or bulk-destroys | `sudo`, `curl \| sh`, `rm -rf ~`/`/`, `chmod -R ~`, force push, `git reset --hard`, `git clean -f`, `git checkout -- .`, `git restore .`, `launchctl load`/`systemctl enable`/`crontab`, shell startup/SSH/cloud/package credential files, `.git/hooks`, `.git/config`, `.husky`, `write`/`edit`/`download` on instruction paths when tainted, unsandboxed mutating `bash` naming pine's code |
| `setup` | Modifies pine config or requests access; tool handles its own confirmation | `request_access`, `subscribe`, `unsubscribe`, `cleanup` (mutating), `workspace_files` (`ask: true`), `clean_workspace`, `add_*`/`remove_*`/`update_*`/`set_*`/`sign_*` |

### Exact `tool_call` gate order

1. **`bash` pre-checks**: `bashDeny` regex match; `find /` whole-disk walk in sandbox; cap `timeout` at `bashTimeoutSec`; `background: true` checks (refused for untrusted runs, max 8 per conversation, refused on Linux when tainted); no shell in `safe` without an OS sandbox; `pineOwn` check for unsandboxed `bash` (blocks pine home except read-only `received`/ACP output folders, writes to pine code, invoking `pine`/`pine.js`, or targeting pine's control port).
2. **`plan` mode**: `classify()` — anything other than `look` is blocked without asking.
3. **`ownAsks` (`safe` and `manual`)**: in owner turns that are tainted and not yet allowed, any `write`, `edit`, or `bash` targeting own memory/instructions/skills prompts once per conversation.
4. **Path checks and automatic access prompts**:
   - File tools run `checkPath`; if blocked only because the path is outside sandbox roots and `security.askAccess` is on, pine prompts via `request_access` before the call.
   - Sandboxed `bash` scans named paths (`reaches`) before running when `security.askAccess` is on; prompts for out-of-sandbox paths and reminds the agent when `~`/`$HOME` meant the owner's home instead of `sandbox/<id>/`.
5. **Bundled `browser` local-address gate**: blocks pine's control port outright; prompts once per `host:port` for `localhost`/`.local`/`.internal`/private IPs (skipped in `bypass` or with `allowPrivate`).
6. **Bundled `computer` app-control gate**: requires unsandboxed mode (`auto`/`bypass`); prompts once per named app or whole screen ("Always" covers all apps, persisting across taint).
7. **Classification approval gate**: `bypass` skips -> `agent.approve` glob or MCP `approve: "always"` always asks (no "Always") -> `critical` asks unless remembered for that critical reason -> `readOnly` or valid remembered "Always" skips -> `manual` asks (unless just granted in step 4) -> tainted `send` or `subscribe` asks.
8. **Taint propagation**: if the tool is a taint source, marks the conversation tainted.

### Own memory, instructions, and skills after taint (`ownAsks`)

In both **`safe` and `manual`** modes, once a conversation is tainted, the first `write`, `edit`, or `bash` touching `MEMORY.md`, `AGENTS.md`, `SOUL.md`, `TOOLS.md`, shared `AGENTS.md`/`TOOLS.md`/`USER.md` (main agent), or workspace skill folders (`ownDirs`) prompts once per conversation. Concurrent calls wait on one prompt.
- **Yes**: opens all own files and skill folders until conversation reset (survives daemon restart; `/undo` of the tainting turn reverts it). `AGENTS.md`/`CLAUDE.md`/git hooks inside a skill folder stay closed even after Yes.
- **No**: blocks further changes in the current turn; a later user message can prompt again. Timeout/no answer prompts again next call.
- **Unlisted shell writes**: refused by the sandbox; the agent is told to use `write`/`edit`.
- **Sub-agents / delegates**: sub-agents follow the parent conversation's decision; delegated agents ask about their own files once for that task.
- **`auto` and `bypass`**: do not run `ownAsks` (without a sandbox, shell writes cannot be intercepted reliably). Untrusted runs never write own files.

### Automatic access prompts (`request_access`)

When `security.askAccess` is `true` (default; Desktop: **Settings > Safety & Limits** -> *Ask when an agent needs more*), pine prompts automatically in `safe` and `manual` when a file tool or shell command needs a path outside sandbox roots, or (on macOS, via sandbox denial logs; on Linux, via failure stderr heuristics) when a command fails on an unnamed path or missing network. Grants last for the conversation (and its sub-agents) until reset or restart; denials last for the current turn. Pine home, pine code, and other agents' workspaces are never grantable. Untrusted runs never prompt.

## Security settings

Configure under `"security"` in `pine.json` or in Desktop **Settings > Safety & Limits** (and per-agent `approve`, `approveWhenTainted`, `untrusted`, `sandbox` in `agent.json`).

| Key | Default | Meaning |
|---|---|---|
| `security.approvalTimeout` | `5m` | Time before an unanswered approval becomes Deny. Answering one approval refreshes the timeout for sibling approvals of the same turn/agent. |
| `security.taint` | `session` | Taint lifetime: `session` (until `/untaint` or `/reset`), `run` (clears after task ends), `off` (never taints). |
| `security.taintTools` | `[]` | Tool name globs whose results taint the session (in addition to MCP servers with `taints: true` and `read_source`). |
| `security.bypassWhenTainted` | `false` | Keep `bypass` active after outside content instead of pausing to `auto`. |
| `security.unattendedApproval` | `"deny"` | When an unattended background event run hits an unapproved gate, fail fast and emit `approval/blocked` instead of stalling the conversation (`"ask"` prompts normally). |
| `security.askAccess` | `true` | Auto-prompt when sandboxed file/shell calls need paths or network outside the sandbox. |
| `agent.approve` | `[]` | Tool/argument globs (`"bash:*git push*"`, `"send:telegram"`, `"mcp__cal__delete_*"`) that always prompt outside `bypass` (no "Always" option). |
| `agent.approveWhenTainted` | `["publish_event", "send"]` | Tools treated as `send` (prompt after taint; owner-only `send` is `tell` and exempt). |
| `agent.allowWhenTainted` | `[]` | Persistent tainted-run allowlist for `send`, `publish_event`, and non-app MCP tools (survives restarts and `fresh` sessions). Never bypasses critical commands, own files (`ownAsks`), `agent.approve`, MCP `approve: "always"`, `manual` mode, `delegate`, `ask_conversation`, `subscribe`, or sandbox boundaries. |
| `agent.unattendedApproval` | inherits `security.unattendedApproval` | Per-agent override (`"deny"` or `"ask"`) for unattended background event approvals. |

## Layers of defence

### 1. Entry points and authentication

| Surface | Guard |
|---|---|
| Telegram | Paired account or `allow` user IDs only; others ignored silently. |
| Control API | Loopback (`127.0.0.1`) by default; Bearer token in `data/http-token` (mode `600`) on all routes except `GET /health` and webhooks. Rejects `Origin`, `Sec-Fetch-Site`, and unexpected `Host` (blocks browser CSRF/DNS rebinding). Body cap 1 MB (64 MB for prompt/file uploads). |
| Webhooks | Per-hook Bearer/HMAC secret unless `open: true`; 120 req/min rate limit; fixed topic; rejects browser `Origin`/`Sec-Fetch-Site` (allows tunnels via skipped `Host` check). |
| Remote / browser access | Off by default; paired Ed25519 device keys approved locally ([desktop.md](desktop.md)). |
| Event sources | Inactive unless subscribed (or `start: "always"`). Events are `untrusted` unless marked `trust: "owner"`. |

### 2. Trust and untrusted profile

Events carry `trust: "owner"` only from paired/allowed Telegram, authenticated control API, schedules, `trust: "owner"` sources/routes, or `publish_event` from an untainted conversation. Everything else is `untrusted`.

An untrusted-triggered task runs in a separate `<session>~u` session, always sandboxed (`safe`), with only the `untrusted` profile registered:
- **Default**: built-in `read`, `grep`, `find`, `ls` only; no shell, no writes, no MCP, no delegation, no `publish_event`, no state writes, no sub-agents, no boards, no setup/`request_access`/`question`/`todo`/`manual`/`download`, no background commands, no goals/swarms, no app control, no visible browser.
- **Customizable** per agent: `"untrusted": { "tools": [...], "mcp": [...], "delegates": [...], "publish": [...], "stateWrite": true, "subagents": true, "board": true }` or `"untrusted": false` to refuse all untrusted tasks. Downstream tasks stay `untrusted`.
- **Subscribed conversations**: events from a source subscribed to an owner conversation enter that conversation framed as data and taint it (use `separate: true` on the subscription for an isolated `~u` run instead).

### 3. OS sandbox (macOS, Linux, Windows)

`safe`, `manual`, and all untrusted runs execute both shell commands and file tools (`read`, `write`, `edit`, `grep`, `find`, `ls`) inside the OS sandbox. `auto` and `bypass` run unsandboxed in owner turns; daemon checks (`checkPath`, `pineOwn`) guard pine home, other agents' workspaces, and pine code (a lexical net, bypassable via scripts/variables).

| Capability | Sandboxed (`safe`/`manual`/`untrusted`) | Unsandboxed (`auto`/`bypass`) |
|---|---|---|
| Read | Workspace, `agents/<id>/designs`, private home (`sandbox/<id>/`), skills, `docs/`, `sandbox-bin/`, `received` source dirs (`data/sources/<name>/`), read-only ACP output dirs, system outside `~` | Whole user account except pine home (other than own folders, `received`, ACP outputs) and other agents' workspaces |
| Write | Workspace, `designs`, private home, temp (and shared `AGENTS.md`/`TOOLS.md`/`USER.md` for main; opened folder if any) | Whole user account except pine home, pine code, and other agents' workspaces |
| Environment | Minimal (`PATH`, `LANG`, `HOME=sandbox/<id>/`, `TMPDIR`, `GIT_CONFIG_GLOBAL`, `PINE_AGENT`) + `sandbox.env`; no daemon secrets | Owner's `HOME` and env minus `PI_*`/`PINE_*` and credential-like names (`KEY`, `TOKEN`, `SECRET`, `PASSWORD`, `CREDENTIAL`, `AUTH`; keeps `SSH_AUTH_SOCK`) + `sandbox.env` |
| Network & IPC | Off unless `sandbox.network: true` or granted; no signals/inspection of host processes, no keychain/clipboard/AppleScript/session bus/SSH agent/container daemon | Full host network, processes, and apps |

**Platform specifics:**

| Aspect | macOS (`sandbox-exec`) | Linux (`bwrap`) | Windows |
|---|---|---|---|
| Mechanism | Seatbelt profile; GPU/Neural Engine allowed for local compute | Mount/PID/IPC/net namespaces + `--cap-drop ALL` + seccomp `AF_UNIX` filter when network is off (blocks 32-bit syscalls) | **No native OS sandbox** (AppContainer cannot run Git's bash/git). Use **pine in WSL** (`Settings > Environments`) for `safe` mode |
| Home / pine home | Denied | Empty read-only `--tmpfs` with own paths bind-mounted | Daemon `checkPath`/`pineOwn` only; `safe` (explicit) and untrusted runs get no `bash`; default unset agents run in `auto`; `command` sources disabled |
| Tainted instruction/git-hook protection | Denied at any depth by profile regex | Existing files mounted RO; post-command `Guard` removes newly created ones up to depth 6 / 20,000 dirs (past cap, file tools refuse writes) | Case-folded daemon checks (`realish` resolves short names); PowerShell profiles and Startup folder are `critical` paths; `pine check` audits NTFS ACLs via `icacls` |
| Sockets with network granted | IP allowed; Unix sockets blocked outside own writable dirs (excludes `/tmp`) | `/run/user`, `/tmp/.X11-unix`, `/tmp/.ICE-unix`, and `/run` sockets closed; sockets in `/tmp` reachable | Full host access |
| Background commands | Allowed (persist past command) | Refused when tainted (post-command `Guard` needs command exit); sandboxed processes die with command | Allowed (unsandboxed) |

**Linux setup**: `pine init` installs `bwrap`, writes `/etc/apparmor.d/bwrap` on Ubuntu 24.04+ when unprivileged userns are restricted, and installs Playwright browser libs. In containers (Docker/Podman), `bwrap` needs `--cap-add SYS_ADMIN --cap-add NET_ADMIN --security-opt seccomp=unconfined --security-opt apparmor=unconfined` (plus `--security-opt systempaths=unconfined` if non-root). Systemd units with `RestrictNamespaces=` or `PrivateUsers=` disable `bwrap`. Without a working sandbox, unset agents fall back to `auto`, explicit `safe` and untrusted runs lose `bash`, and `command` sources do not run.

**Opened folders & worktrees**: Only the owner opens folders/worktrees (never pine home, pine code, or another agent's workspace). Worktrees grant writes only to the worktree, shared git objects/index/HEAD, and `refs/heads/pine/*`; `.worktreeinclude` directories are mounted read-only; `.git/config`, hooks, other branches, and `.pine/worktrees` stay closed; pine's own git calls disable hooks/filters/merge drivers; `remove_worktree` removes only the caller's own open sub-task worktrees. Editor/file-tree writes run via a folder-scoped `helperArgv()` sandbox (refused without a sandbox).

**MCP servers & `trustWorkspace`**: Owner-added local MCP servers run unsandboxed unless `sandboxed: true`; agent-added servers (`add_mcp_server`) always run `sandboxed: true`. `trustWorkspace` stays `false` by default (never executes workspace `.pi/extensions`).

### 4. Taint, approvals, and `/untaint`

A conversation is tainted when it: calls a `taints: true` MCP server (`web`, `browser`, `computer`), matches `security.taintTools`, calls `read_source` or `workspace_files`, reads an untrusted event via `events`, receives an answer from a tainted delegate/conversation, reads a tainted conversation, downloads from a non-MCP or tainting server, or reads a board item from a tainted/untrusted run. Tainted conversations publish `untrusted` events.

**Approvals**: Delivered via TUI/Desktop dialogs (batched per turn), Telegram buttons (one per request; agent-owned bots show only their own), or CLI (`pine approvals`, `pine approve <id> [--always]`, `pine deny <id>`). "Always here" scopes to the whole MCP server, single tool, or specific critical-action reason until reset (survives daemon restart; `/undo` reverts it; never offered for `approve` list or MCP `approve: "always"`). Clean-session "Always" grants do not carry across taint.

**Clearing taint**:

| Action | Effect |
|---|---|
| `/untaint` (TUI) | Clears taint and any `bypassAnyway` state on the current owner conversation without resetting history |
| **Trust thread** (Desktop) | Same as `/untaint` |
| `POST /agents/<id>/untaint` | Control API (`{ "session": "..." }`); owner-only (no agent tool); refused on `~u` sessions |
| `/undo` | Rewinds taint mark and grants to before the undone user message |
| `/reset` / `pine reset` | Starts a clean conversation; clears taint, grants, and "Always" memory |

Branching copies taint at the branch point without copying grants or "Always" answers.

## Other boundaries

- **Downloads (`download`)**: Writes byte-for-byte through the sandbox (cap `limits.maxDownloadMb`, default `200`). Unavailable to untrusted runs. Fetches an agent's remote MCP origins without asking (no cross-origin redirects; server `headers` attach only to exact URLs that server returned in the same conversation, never on redirects or `taints: true` servers). With `web`/`browser`, fetches public `https` honoring `web` `allowHosts`/`denyHosts`/`allowPrivate`. Otherwise requires network access and public `https` only (blocks private/local IPs via `publicOnlyAgent` at connect time). Non-MCP or tainting-server downloads taint the session.
- **Media & sandbox links**: Web images in answers load only on click; workspace media routes verify content type and real path (no symlink escapes) behind auth; media decodes offline; tool images expire with `cleanup.eventDays` (`data/media/tool`, mode `600`). Sandboxed `open`/`xdg-open` (`sandbox-bin/`) forwards checked `http(s)` URLs to the owner's browser and asks in `manual` mode or when tainted.
- **Event sources & source types**: Listening types (`ftp`, `smtp`, `syslog`, `webhook`) receive only; outbound types enforce connect-time public-only DNS unless confirmed `local: true`; sending types (`telegram`, `mail`, `slack`, `matrix`, `discord`, `zulip`, `mqtt`) enforce their own recipient/channel/topic allowlists; `command` sources always run sandboxed with no network (no `follow` on Linux; disabled without sandbox); `http` with `render` uses pine's guarded browser without tools/cookies/tokens; `read_source` checks listening scope and taints; status lines repeat only a number or single word. Custom `sourceTypes`/`use` run unsandboxed in the daemon from a daemon-owned snapshot, require main-agent untainted confirmation every time, and are listed by `pine check`.
- **Reserved topics**: No agent or route can publish to pine's reserved topics: `approval/#`, `agent/#`, `pine/#`, `state/#`, `timer/#`, `board/#`, `question/#`.
- **Skills**: Managed skills live read-only in pine's home (written only by `add_skill`, symlinks refused). `add_skill` confirms after taint, for `global` scope, for `agent` scope from a side conversation, or in `manual` mode. Workspace skill folders are guarded by `ownAsks`.
- **Secrets**: Stored in `.env` and interpolated into config — never exported to `process.env`. Values of 8+ chars (plus bot/control tokens) are replaced with `[redacted]` in events, logs, and outgoing messages. Secret prompts collect input directly via approval `inputs` so models never see them.
- **Cleanup**: Rule-based deletions run inside folder-scoped `helperArgv()` sandboxes; workspace tidying requires agent release (`release_files`), conversation consensus, main-agent `clean_workspace`, and `idleDays` ([cleanup.md](cleanup.md)).
- **Autonomous work**: Schedules count as owner turns (`add_schedule` confirms after taint, for `global`, for `agent` from side chats, or in `manual`). `/goal` and `/swarm` are owner-only control-API loops whose continuation prompts contain only owner words + pine boilerplate, capped by `limits.goalRounds` / `limits.swarmRounds`. Background commands (`background: true`) run in the conversation's sandbox (owner turns only, max 8, blocked on Linux when tainted) and are daemon-tracked. `/undo` is owner-only, restores from daemon-owned `data/snapshots` without running repo hooks or following symlinks, and never widens taint/grants.

## Recommended agent split

Keep private data, untrusted web input, and outbound actions on separate agents:

| Agent | Has | Lacks |
|---|---|---|
| `main` | Owner chats, `auto` mode, delegation | Web/browser tools |
| `scout` | `web`/`browser`, `safe` mode | Private files, `delegates: []`, shared state |
| Specialists | Own repo and scoped MCP servers | Web tools, shell network |
| Watchers | Untrusted event sources, narrow `state.write` | Shell, network |

## Unsolved limits

| Limit | Impact & mitigation |
|---|---|
| Exfiltration over allowed channels | An agent holding private data + web access can leak data via URL parameters. Split roles as above. |
| Unsandboxed modes (`auto`/`bypass`) | `pineOwn` is lexical and misses scripts/variables; tainted shells can still write hooks/instructions unless caught by pattern. Keep web-reading agents in `safe`; reserve `bypass` for watched, non-web tasks. |
| Own memory/skills after taint | Unchecked in `auto`/`bypass`, and unchecked after Yes in `safe`/`manual`. Put strict rules in `agents/<id>/AGENTS.md` (outside workspace). |
| External model servers & ACP harnesses | Remote operators see prompts (use `https`). ACP harnesses run sandboxed from your files/pine home, but have network access and an opaque internal loop ([acp.md](acp.md)). |
| Extensions, custom source types, unsandboxed MCP | Run with daemon/user rights outside any sandbox; mark sensitive MCP servers `approve: "tainted"` or `"always"`. |
| Shell network (`sandbox.network`) | Reaches internet, LAN, localhost ports, and (on Linux) `/tmp` sockets. Prefer `web` or `commands` MCP servers. |
| App control & signed-in/own browser | Act with your real apps/logins; Chrome/Brave/Edge extension bypasses pine's local-network browser guard. Restrict to watched tasks. |
| OS kernel / local accounts / Linux depth | Sandbox relies on the OS kernel; local users who can read pine's home own everything (keep mode `700`); Linux `Guard` stops at depth 6 and removes new instruction files only after command exit. |

## Security audit (`pine check`)

Run `pine check` to verify configuration hygiene. It reports:
- Readable permissions on `.env`, `auth.json`, `models.json`, `pine.json` (want `600` / owner-only `icacls`) and pine home (want `700` / owner-only `icacls`).
- Missing OS sandbox, agents falling back to `auto`, non-main agents in `auto` with `bash`, agents in `bypass` (noting `security.bypassWhenTainted` when an agent is in `bypass` — no separate note is emitted if no agent uses `bypass`), `sandbox.network` with `bash`, `trustWorkspace: true`, workspace containing pine home, and `untrusted` profiles with `bash`/`write`/`edit`.
- Installed extensions, custom `sourceTypes` / source `use` modules, non-loopback `http.host`, secretless HTTP hooks, `open: true` webhooks, `syslog` without `allow`, `trust: "owner"` on non-Telegram sources or routes, and misconfigured decision models.
