# Agent Client Protocol: Antigravity, Gemini CLI, Claude Code, Codex or OpenCode as an agent's model

Some plans can be used only through the vendor's own program. Google's AI Pro and Ultra plans work
outside Google's apps only through Antigravity; Gemini CLI takes no plan, only a paid Gemini API key.
Anthropic has not said whether a Claude plan may be used outside Claude Code. pine can run such a
program, unchanged, as the model of an agent: it starts the program on your computer, you sign in
there with your own account, and pine talks to it over ACP, the Agent Client Protocol. The program does the thinking; pine does everything
else (tools, approvals, the sandbox, events, boards, sub-agents, the conversation and its history).

Your plan's terms decide whether this use is allowed. pine does not decide that, and does not hide
anything from the vendor: the program is the vendor's own, signed in as you.

## What pine offers

| Program | Id | Whose |
|---|---|---|
| Google Antigravity | `antigravity-acp` | Google |
| Gemini CLI (a Gemini API key, not an AI Pro or Ultra plan) | `gemini` | Google |
| Claude Agent (Claude Code through its ACP adapter) | `claude-acp` | Anthropic |
| Codex | `codex-acp` | OpenAI |
| OpenCode | `opencode` | Anomaly |

The list comes from the ACP Registry (`cdn.agentclientprotocol.com`), which pine reads only when you
ask for it. `pine acp available --any` shows every program the registry lists; pine knows nothing
more of those, and `pine acp add <id> --any` installs one anyway.

## Install, sign in, and run an agent on it

1. Install: `pine acp add antigravity-acp`, or Settings > Models > **Agent Client Protocol** in the
   Pine app. pine downloads the program the registry names for your system, checks it against the
   registry's checksum, and keeps it in `~/.pine/acp/<id>/`. An npm package is installed with its
   install scripts off (`--scripts` turns them on). Some programs are large (Claude Agent carries all of
   Claude Code, several hundred megabytes): both show how far the download is. To install a single
   self-contained executable already on your computer instead (for example a newer release before the
   registry catches up; not an `.app` bundle or a wrapper depending on sibling libraries), pass
   `--local <path>` (with `-- <args...>` to override its arguments, and `--any` for an id pine does not
   offer): pine refuses files inside pine's home or agent workspaces, copies the binary into
   `~/.pine/acp/<id>/<version>/`, records its sha256 (and, on macOS, reports its code signature and
   rejects tampered signed copies, while still allowing unsigned local builds), keeps
   `~/.pine/acp/<id>/home/`, and probes its models live. pine grants no sandbox access to the source
   folder (your home and pine's home stay closed). For `antigravity-acp`, files ending in `.par` get the
   legacy server's arguments and other binaries get the native CLI's; pass `-- <args...>` to override.
2. Sign in: **Sign in** beside the program in Settings > Models > **Agent Client Protocol**, or
   `pine acp login antigravity-acp` in a terminal. Either runs the program's own sign-in, in the
   program's sandbox. In the app you open the sign-in page from the dialog, and where the page shows a
   code at the end you paste it into the dialog; in a terminal the program opens your browser or prints
   an address, and asks for the code there. Programs whose sign-in is an interactive terminal picker
   (OpenCode) show the `pine acp login <id>` command to run in a terminal, after which **Ask for models
   again** reads the models it now has. What it keeps stays in the program's own home, `~/.pine/acp/<id>/home`, also for a
   program that would keep it in the macOS Keychain elsewhere (Claude Code): the sandbox has no
   Keychain, so it keeps it in a file there. pine never reads it.
3. Choose a model: the program's models are `acp-<id>/<model>`, and `acp-<id>/default` leaves the
   choice to the program. Pick one where you pick any model (Settings, `/model`,
   `pine agent update <agent> --model acp-antigravity-acp/default`, `defaults.model`).

`pine acp list` shows what is installed with its models; `pine acp models <id>` asks the program
again, after a sign-in or an update. `pine acp remove <id>` removes it with its sign-in; it refuses
while an agent runs on it.

## Commands

| Command | What it does |
|---|---|
| `pine acp available` | What the ACP Registry offers that pine runs, with the version installed |
| `pine acp add` | Install a program from the registry (checked against its checksum) or copy a local binary (`--local <path> [-- args...]`), and ask it for its models |
| `pine acp login` | Sign in to a program, its own way, in your terminal |
| `pine acp list` | The installed programs and their models |
| `pine acp models` | Ask a program again which models it has |
| `pine acp remove` | Remove a program with its sign-in |

The control API has the same: `GET /acp`, `GET /acp/available`, `POST /acp/add`,
`POST /acp/refresh`, `POST /acp/remove`, and for a sign-in `POST /acp/login`, `POST /acp/login/code`
and `POST /acp/login/cancel` ([api.md](api.md)). No agent has a tool for any of it: only
you install, sign in and remove.

## How a conversation runs on it

You write to the agent as always. pine hands your message to the program, and the program answers in
its own loop. When it wants to act, it calls one of pine's tools, which pine offers it as an MCP
server of its own: the same tools the agent has on any model. Each call goes through pine as any
model's would: the sandbox, the approvals, the outside-content mark, plan mode. A no from you
reaches the program as the tool's answer.

- **Its own tools are off.** Where the program lets pine say so (Claude Agent, Antigravity, OpenCode), a session is opened as
  a model and nothing more: without the program's own tools, and without what the account it is
  signed in with brings (its settings, its connectors and MCP servers, its skills and instructions), so
  it sees pine's prompt and pine's tools alone. Every program is offered no file system and no
  terminal, every permission it asks for a tool of its own is refused, and it runs in a sandbox of its own in every mode: it reads its own folder,
  writes its own home, and reaches the network (its vendor). It cannot read your files, pine's
  configuration or any agent's workspace. If it uses a tool of its own anyway, the answer says so in
  a line of pine's, and one that may have read something from outside (the web, a command) marks the
  conversation as having read outside content.
- **One program, many conversations.** pine starts a program at the first message to an agent that
  runs on it, and stops it after 15 minutes without work (`idleMinutes` in `~/.pine/acp/acp.json`).
  Each conversation and each sub-agent is a session of its own in it.
- **A long tool call.** A program waits only so long for a tool (`toolPatienceSec`; Antigravity three
  minutes). When a call takes longer, for example because pine waits for your yes, pine tells the
  program that it still runs, and hands it the result in a message when it is there.
- **History.** pine keeps the conversation as for any model. After a restart (of pine or of the
  program) a conversation takes up the program's own session again where the program can resume one
  (Claude Agent can) and the conversation is still what that session heard. After `/undo`, a branch
  or a move, or where the program does not know the session any more, it gets a new session and is
  told the conversation so far as text: what was said and which tools were called, not what they
  returned.
- **Usage limits.** Where a program says how much of its plan's limits is used (Claude Agent: the
  five-hour and the weekly limit), its row in Settings > Models and `pine acp list` show it, with when
  it resets. A turn that hits a limit fails with a message that names the limit and when it resets:
  choose another model for the agent until then, or wait. Google Antigravity says nothing about its
  limits until one is reached: a turn it ends at its quota fails with "quota exceeded".
- **Its notices go to pine's log.** What the program says about itself (an MCP server that did not
  start, another model it fell back to after a refusal) is not part of the answer: pine writes it into
  its log (`~/.pine/data/pine.log`, a line `ACP <id> in <conversation>: ...`).
- **Reasoning.** The agent's reasoning setting (`off` to `max`) is passed to the program's
  `thought_level` option when it exposes one.
- **No compaction by pine.** The program keeps its own context; when it reports its context
  occupancy and window size (`usage_update`), pine displays them in the context indicator.
- **The judge of a goal, the checker of a swarm.** Asked as one prompt in a session of its own,
  without tools.
- **Cost.** Shown where the program reports a cost (`usage_update.cost`). Subscription programs
  that report tokens without a price (such as Antigravity) show token and context usage only.

## Keys of acp.json

`~/.pine/acp/acp.json` is written by `pine acp` and the control API. Edit it only to change these:

| Key | What it is |
|---|---|
| `idleMinutes` | Minutes without work after which a program is stopped. 15 by default |
| `toolPatienceSec` | Per program: how long it waits for a tool call. pine answers a longer call as still running a little before |

## What does not work yet

- A program on Windows outside WSL: pine has no sandbox there.
- Programs of Python's packaging (`uvx` in the registry).
- Reasoning levels are set only where the program offers them as an option.

## Problems

| What you see | What to do |
|---|---|
| `this computer has no sandbox for it` | pine runs ACP programs only in its sandbox: on Linux install bubblewrap (`pine init`) |
| The answer is an error that the program wants a sign-in (`Authentication required`) | **Sign in** in Settings > Models > Agent Client Protocol, or `pine acp login <id>` and then `pine acp models <id>` |
| `... runs on <program>. Choose another model there first.` | Another model for that agent (or the judge, the checker), then remove |
| The agent says pine's tools are not there, or answers differently than the model you chose would | Look for the program's notices in `~/.pine/data/pine.log` (`ACP <id> in ...`): a server that did not start, a fallback to another model |
| A line `[pine: <program> used a tool of its own ...]` | The program acted by itself; the sandbox held it. If it marked the conversation, what it read counts as outside content |
