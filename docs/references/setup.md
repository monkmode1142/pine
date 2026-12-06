# Setup by asking an agent

Agents configure pine for you by calling setup tools. This reference covers who's allowed to set up
what, when pine asks for confirmation, and every tool an agent can call.

Agents never edit pine's config files directly because pine's home stays closed to their shell and
file tools in every mode, bypass included. Instead, each tool validates its inputs, asks for your
confirmation where it matters, and writes only the entries required. Removing an item cleans up
those entries too. You can still edit the files yourself ([configuration.md](configuration.md)) or
use the `pine` command ([commands.md](commands.md)).

## Who can set up what

| What | For one conversation | For the agent | For all agents |
|---|---|---|---|
| An event source, a subscription, a schedule, an MCP server (remote or local), a skill | any agent (`add_source`, `subscribe`, `add_schedule`, `add_mcp_server`, `add_skill`) | any agent, when you say so | main agent only |
| Any of these for another agent | | main agent only (the same tools, with `agent`) | |
| A route | | any agent, for its own routes (`add_route`) | main agent only |

Only the main agent can create, update, rename, or remove agents, change pine's settings, add
source types (programs), or add model servers and models. That's whichever agent `pine.json` names
under `"main"`, falling back to an agent called `main`, or the first agent configured. Ask it
whenever you want global changes; other agents can't use the global scope and will send you to the
main agent instead.

Setup and listing tools exist only in your own conversations. Neither sub-agents nor runs started
by outside events (such as webhooks) get them.

## Three scopes

| Scope | Who gets it | It lasts |
|---|---|---|
| **conversation** (`local`, the default) | That conversation and its sub-agents | Until the conversation is removed. A subscription also ends when its tab is closed or the conversation is reset |
| **agent** | Every conversation of the agent. A subscription wakes its main conversation | Until it is removed |
| **global** | Every agent | Until the main agent or you remove it |

Requests like "connect this server", "watch that folder", or "remind me at five" apply only to the
current conversation. An agent uses a wider scope only when you ask for it ("for you as an agent",
"always", "for all agents"). In an agent's main conversation, conversation and agent scope are the
same.

Deleting a conversation removes its own sources, subscriptions, schedules, MCP servers, and skills.
Renaming it carries them along.

## What you are asked

| An agent wants to | pine asks you |
|---|---|
| Add an MCP server | Outside `bypass` (and always in every mode when it needs secret inputs), with its URL or command, who gets it, and what a command will reach |
| Add a source that opens something new (a folder outside its workspace, a broker, a port), needs a secret, is trusted as yours, or is for all agents | Outside `bypass` (and always in every mode when it needs a secret), with what it will do. Not for a folder inside its workspace |
| Subscribe the agent from another conversation, or all agents | Outside `bypass`. Deny it if you meant this conversation only |
| Add a schedule or a skill for the agent from another conversation, or for all agents | Outside `bypass`, with the times and task, or the instructions |
| Remove something of the agent's (from another conversation) or of all agents | Outside `bypass` |
| Subscribe its own conversation, end its agent's subscription, add or remove what belongs to this conversation (or to itself, from its main conversation) | No |
| Create, update or rename an agent, change a setting, manage conversations/groups, add or remove a route, decision model, model server or model | Outside `bypass` (and always in every mode for secret inputs such as a model server or decision model key). For a new agent you see its id, purpose, model, tools and instructions |
| Remove an agent (`remove_agent`), register/remove a source type, or install/update/remove an extension | Always, in every mode, `bypass` included |

When you register a new source type, the dialog flags it as a program and shows its size, imports,
and file. For a model server, outside `bypass` you confirm the address before pine sends any
request; if the server wants a key, pine always asks you to enter it in a second dialog (in `bypass`
too).

In manual mode, and after reading outside content (outside active `bypass`), the "No" cases ask too
(ending a subscription still asks only in manual mode). Plan mode blocks all setup changes. Listing
tools (`sources`, `schedules`, `mcp_servers`, `skills`, `models`) never ask. See
[security.md](security.md), "What asks you".

Once a conversation has read outside content (a web page or someone else's message):

- pine refuses these outright without asking: `update_agent`, `rename_agent`, `remove_agent`,
  `set_setting`, `set_conversation`, `remove_conversation`, `rename_group`, `remove_group`,
  `sign_in`, `sign_out`, `sign_in_mcp_server`, `add_source_type`, `add_extension`,
  `update_extension`, `remove_extension`, `add_model_server`, `add_model`, `configure_model`, and
  any route with `trust: "owner"`. Clear the outside-content mark with `/untaint` ("Trust thread" in
  the Pine app), start a new conversation, or run `/reset` instead. When you explicitly keep
  `bypass` on a marked conversation ("bypass here anyway" or `security.bypassWhenTainted`), routine
  admin and model tools are unblocked while `add_extension`, `update_extension`, `remove_extension`,
  `add_source_type`, and sign-in tools stay refused.
- pine asks before running `add_route`, `remove_route`, `add_decision_model`, or
  `remove_decision_model`, naming the outside content (unless `bypass` is kept active).
- pine shows every `add_skill` with its instructions and every `add_schedule` with its task (unless
  `bypass` is kept active).

## The main agent administers pine

You don't have to edit pine's configuration by hand. Each admin tool validates a small set of named
values, and pine rolls back any change its own loader can't read back.

| Tool | Does |
|---|---|
| `agents` [`id`] | Lists the agents with purpose, model, mode, reach and what each has. With `id`, one in full |
| `update_agent` `id` [`color`] [`initials`] [`scroll`] [`instructions`] [`soul`] [`tooling`] [`model`] [`thinking`] [`mode`] [`tools`] [`delegates`] [`network`] [`read`] [`write`] [`forget`] [`listen`] [`subagentWait`] | Changes only what is given, after you confirm. `listen`: the topics of your own that the agent's routes may hear ([events.md](events.md), "The `listen` list"). `subagentWait`: `agent`, `always`, `never` (the agent's `subagents.wait`), or `default` to follow `defaults.subagentWait`. See "Changing and removing an agent" |
| `rename_agent` `id` `to` | Gives an agent another id ("Renaming an agent") |
| `remove_agent` `id` [`keep_files`] | Deletes an agent for good; `keep_files` keeps its folder |
| `settings` | Lists what `set_setting` can change, with current values |
| `cleanup` [`agent`] [the settings] [`protect`] [`now`] [`remove`] [`review`] [`dry`] [`days`] | An agent's own cleanup: what pine deletes for it and when, what is never removed, cleaning up now. With `agent`, the main agent's for another agent; `review` starts the whole tidying now. Deleting sooner is put to you; `remove` and `now` also ask in `manual` mode or after outside content, and `remove` asks when `trashDays` is `0` ([cleanup.md](cleanup.md), "An agent's own cleanup") |
| `storage` | What pine's home holds and what goes by itself, per agent ([cleanup.md](cleanup.md)) |
| `workspace_files` [`agent`] [`folder`] [`ask`] | Lists an agent's workspace by name, with sizes, ages and what pine knows of each file. With `ask`, the agent first says itself what it no longer needs (blocked in `plan` mode). Marks the conversation as having read outside content |
| `clean_workspace` [`agent`] `remove` [`why`] [`ask`] [`dry`] [`days`] | Takes the named files out of an agent's workspace into pine's trash (`~/.pine/trash/<agent>`). By the agent's `cleanup.tidy` nobody is asked (then only what the agent released and nothing used goes) or you confirm ([cleanup.md](cleanup.md), "Tidying a workspace") |
| `set_setting` `key` `value` | Changes one setting in `pine.json`; `"default"` removes the entry |
| `agent`, `conversation` (parameters) | Make the tools for sources, MCP servers, skills and schedules act for another agent (as in its main conversation) or one of its conversations |

To set something up for another agent, the main agent passes `agent`. For example, "add a schedule
for books" calls `add_schedule` with `agent: "books"`, running through that agent's own tool under
its rules. Taking anything away from another agent (`remove_*`, `unsubscribe`) asks you every time.

## Creating an agent

Tell the main agent something like "create an agent that keeps my books". `create_agent` takes an
id (lowercase letters, digits, `-`, `_`), instructions whose opening paragraph says what the agent
is for (other agents read it to choose where to delegate work), and optionally a model, built-in
tools (all enabled by default), and a `color`. If anything won't work, pine says so before asking
you to confirm. After you approve, the agent exists right away and opens in a tab with no MCP
servers or sources ([agents.md](agents.md), "Creating an agent").

Sub-agents aren't new agents; any agent starts them with `subagent` ([agents.md](agents.md),
"Sub-agents").

## Changing and removing an agent

With `update_agent`, the main agent gives another agent a different model, mode, or tools, or lets
it read a folder. Only the fields you pass are updated:

| Value | What it is |
|---|---|
| `color` | Its color in the Pine app, `#rrggbb`, or `"none"`; other values are refused |
| `initials` | What its avatar shows in the Pine app in place of the first letter of its name: one or two characters, such as initials (`"AB"`), or `"none"`; other values are refused. Its name does not change |
| `scroll` | `top` (the default: your message moves to the top) or `follow` (it stays at the bottom and the answer is followed, as in a terminal) |
| `instructions` | The whole new `AGENTS.md`, replacing the old one (read it first with `agents`) |
| `soul` | The whole new `SOUL.md`: its character, tone and personality |
| `tooling` | The whole new `TOOLS.md` of its own; empty clears it |
| `model`, `thinking` | Its model (`"default"` for pine's) and reasoning level |
| `mode` | `auto`, `safe`, `manual`, `bypass`, `plan` or `default` ([security.md](security.md), "Modes: how much an agent does without asking") |
| `tools` | Its built-in tools, the whole list |
| `delegates` | Agents it may hand work to, the whole list; `*` is all but the main one |
| `network` | Whether its shell may use the network in the sandbox |
| `read`, `write`, `forget` | Folders outside its workspace to read, to read and change, or to take away |

The dialog highlights anything that widens access (the whole account, network access, or bypass
mode), and updates take effect on the agent's next message. pine's home, pine's code, and other
agents' workspaces are refused. From a shell, run `pine agent update <id>`
([commands.md](commands.md)).

`remove_agent` lists everything that'll go: conversations, sources, MCP servers, schedules,
skills, routes that wake it, and the number of files. Once you confirm, pine stops its work,
removes those items (including source secrets in `.env`), updates other agents' `delegates` and
all-agent server and source lists, and deletes `agents/<id>`, `sandbox/<id>` and `trash/<id>` along with
everything stored under its name. Passing `keep_files` moves the folder to `removed/<id>-<time>`
instead. Workspaces outside pine's home and the event log stay untouched. The main agent isn't
allowed to remove itself; from a shell, run `pine agent remove <id>`.

## Renaming an agent

You can rename an agent in Settings > Agents in the Pine app (click its name), with Rename in the
sidebar's menu, by asking the main agent ("call the books agent ledger"), or with
`pine agent rename <id> <new-id>`. Ids must start with a letter.

Everything carrying the id moves with it: folders, routes, source and schedule topics
(`source/papers@<new-id>/...`), other agents' `delegates`, all-agent lists, `main` in `pine.json`,
and secret names in `.env`. Any agent-owned webhook source moves to `/hook/<name>@<new-id>`, and
its conversations and sources restart under the new name. Instructions aren't rewritten
automatically, so fix `AGENTS.md` yourself if it mentions the old name; the event log keeps it too.

Renames are refused while the agent (or an agent working for it) is busy, or while a program it
started is still running. The main agent can't rename itself, so use the app or a shell.

## pine's settings

Here are the keys `set_setting` accepts (`settings` lists them with current values):

| Setting | What it is |
|---|---|
| `defaults.model` | The model of agents without their own |
| `defaults.thinking` | Reasoning level of agents that set none |
| `defaults.mode` | Mode of agents that set none. Rules for all agents go into `AGENTS.md` or `TOOLS.md` in pine's home instead ([agents.md](agents.md), "What holds for all agents") |
| `defaults.introduce` | Agents introduce themselves once, in their first answer to you |
| `defaults.judge` | Model of goal mode's judge; not set: the agent's own |
| `defaults.checker` | Model of the sub-agent that checks a swarm's answer; not set: the agent's own |
| `defaults.search` | The engine of web search when a search names none: `brave`, `keenable`, `duckduckgo`; not set: Brave with a key, else Keenable with a key, else DuckDuckGo ([mcp.md](mcp.md), "Search engines") |
| `defaults.subagentWait` | Whether agents wait for their sub-agents: `agent` (the agent decides), `always`, `never` (their answers come later as one message); an agent's `subagents.wait` overrides it |
| `defaults.bashTimeoutSec` | Longest shell command, in seconds (from the next start) |
| `defaults.taskTimeoutSec` | Longest task, in seconds (from the next start) |
| `limits.maxConcurrentRuns` | Agents and sub-agents at work at once, all conversations together; 8 |
| `limits.maxSubagents` | Sub-agents one conversation runs at once; 4 |
| `limits.maxPoolTasks` | Largest batch of sub-agent tasks in one pool; 100 |
| `limits.maxDownloadMb` | Largest download, in megabytes |
| `security.askAccess` | Whether pine asks you when a sandboxed agent needs a path outside or the network |
| `security.approvalTimeout` | How long an approval waits before it counts as no (from the next start). An agent's question is no approval: it is answered by your next message |
| `security.taint` | How long pine asks before sending out after outside content: `session`, `run`, `off` |
| `security.bypassWhenTainted` | Whether bypass mode stays after outside content |
| `ui.theme` | The Pine app's theme, by name (`dracula`) |
| `ui.view` | The view the Pine app draws beside a conversation, by name (`office`), or `off` |
| `ui.toolCalls` | How a turn's tool calls show while an agent works: `compact`, `standard`, `extended` |

Each prompt shows the old and new values and calls out anything that relaxes a safeguard. Unless
noted above, settings take effect right away. No agent can change the control API or secrets; edit
other `pine.json` keys by hand and restart pine. See [configuration.md](configuration.md) for
defaults.

## Adding a model server

Tell the main agent something like "add my llama server at http://100.64.0.7:8080 as studio". Here's
what `add_model_server` does:

1. You confirm the address every time, in every mode, because agents on it send full conversations
   there.
2. pine queries the server for its models, context windows, picture support, and thinking levels
   (llama.cpp reports all of these; other servers report less). If it doesn't report its context,
   the agent asks you.
3. If the server needs a key, a second dialog collects it and saves it to `.env` as
   `PINE_MODEL_<NAME>_API_KEY`, out of every agent's reach. A refused key isn't kept.
4. pine writes `models.json`, and you pick a model with `/model studio/<model>`.

Server names can't match a built-in provider's (`anthropic`, `openai`, ...). From a shell, run
`pine model add <name> <address>`. See [configuration.md](configuration.md), "models.json" for the
format.

### A model server on this computer

**Onboarding** in the Pine app offers **A model on this computer** ([desktop.md](desktop.md)). pine
looks for local model servers running on this computer and lists what it finds, so you don't have
to type an address. It probes only these ports on `127.0.0.1` and never touches another host:

| Port | Offered as |
|---|---|
| 8080 | **llama.cpp**, or **Pinecone** when its MCP server answers on 8090 |
| 11434 | **Ollama** |
| 1234 | **LM Studio** |

Scanning adds nothing until you pick a server, which adds it using the same flow above. Picking
**Pinecone** also registers its `pinecone` MCP server for all agents. Nothing gets installed.

## Setting up a model

pine learns what a model supports from its server when you add the server. If your server later
loads another model or restarts with a different context window, tell the main agent; its `models`
list shows everything a server serves that pine doesn't know about.

A provider you signed in to (`pine login`, Settings > Models) ships with pine's bundled model list,
which is as old as pine's version of pi. Any model the provider released since can be added as
`provider/model` with its context window, reusing your existing sign-in without logging in twice.

| You say | The main agent calls |
|---|---|
| "studio serves gemma now too" | `add_model` `studio/gemma`. The server must list it (load it, or `--alias` for llama-server) |
| "opencode-go has hy4-flash now, with 1M context" | `add_model` `opencode-go/hy4-flash` `context: 1048576`, with the model's name as the provider writes it. It is set up like the provider's model whose name is most like it (here `hy4-flash-free`): its address, API and thinking levels. `like` names another one. The question shows which and where requests go |
| "I restarted the server with 64k context" | `configure_model` `studio/qwen3-coder` `context: 65536`: one request's context, for llama-server `-c` divided by `-np`. Too large fails long conversations, too small compacts early |
| "let it write longer answers" | `configure_model` with `max_output` (without it, at most half the context) |
| "it can see pictures" | `configure_model` with `pictures` |
| "turn thinking off for it" | `configure_model` with `reasoning` ([configuration.md](configuration.md), "Thinking levels") |
| "only one at a time on the laptop's model" | `configure_model` with `runs: 1` (`limits.models`), for any model; `runs: 0` falls back to `limits.maxConcurrentRuns`. For your own server, use its slots (`-np`) |
| "take the old model out" | `remove_model` `studio/old`, not while in use or for the server's last model |

You confirm every change. Built-in provider models (Claude, ChatGPT, ...) accept only `runs`,
whereas models you've added to a provider support every option a server's model takes, plus
`remove_model`. Once a newer version of pi lists the model itself, remove your manual entry so pine
can use pi's pricing and full metadata. To set an agent's model, use `update_agent` with `model`,
or set `defaults.model` for all agents ([api.md](api.md) for programs).

## Routes

A route is a rule in `pine.json` that reacts to events by writing state, calling a model,
publishing, running a script, or waking an agent ([events.md](events.md), "Routes"). Most common
automations only need a subscription.

| Tool | Does |
|---|---|
| `routes` | Lists the routes, their conditions and actions |
| `add_route` `name` `on` [`when`] [`agent` `prompt` `session`] [`set`] [`publish_topic` `publish_payload`] [`call_prompt` `call_system` `call_model`] [`ask_questions` `ask_data` `ask_model`] [`run_command` `run_agent`] [`throttle`] [`debounce`] [`trust`] | Adds a route after you confirm; it works at once |
| `remove_route` `name` | Removes one after you confirm. To change a route, remove and add it |
| `add_decision_model` `name` (`server` [`model`] or `url` `model` [`local`] [`key`]) | Adds a decision model routes ask by name: from a model server of pine's (Pinecone), TypeSafe's Jev (`server: "typesafe"`, after `sign_in`), or by `url` ([configuration.md](configuration.md), "Decision models") |
| `remove_decision_model` `name` | Removes one after you confirm, not while a route asks it |

`add_route` checks every field up front: a free name, existing agents and models, valid JSON and
times, at least one action, no pine-reserved topics, and typed questions without `{{...}}`.

Other agents also have `routes`, `add_route`, and `remove_route` in your conversations for their
own rules. They can listen to their sources, readable shared state, their own tasks and schedules,
boards, pine's start, and any topics you listed in `listen`, acting strictly within themselves and
never setting `trust` ([events.md](events.md), "An agent's own routes"). They can ask existing
decision models, though only the main agent adds and removes them.

Setting `trust: "owner"` makes every event on the route count as your own words, giving whoever
triggered it the agent's full tools; the dialog warns you about this. `reply`, `whenBusy`,
`priority`, `key`, and `label` are edited in `pine.json` by hand.

## Conversations and tabs

Every agent (in your conversations, not sub-agents or untrusted runs) can list, read and message its
own conversations and those of agents it may delegate to ([agents.md](agents.md), "Talking to
another conversation"). The main agent sees every agent and also manages tabs, pins, names and
groups: ask it things like "which conversations are there?", "what did the books agent say about the
invoice?", "pin that one", "open it in a tab", "close the tab", or "put the okapi conversations into
a group Okapi". To open or close a tab for your owner on a conversation, use `set_conversation` with
`tab`.

| Tool | Does |
|---|---|
| `conversations` [`agent`] | Lists reachable conversations (every agent for main) with group, pin, tab, activity, folder or worktree, messages, last use, removal date and outside-content mark |
| `read_conversation` `name` [`agent`] [`last`] [`before`] | Messages and answers, newest last (`last`: 10, at most 30; `before`: further back). Tool calls show only name and subject |
| `ask_conversation` `name` `message` [`agent`] [`wait`] [`files`] | Sends a message to an existing conversation so it runs there with its own history and folder and brings its answer back ([agents.md](agents.md), "Talking to another conversation") |
| `set_conversation` `name` [`agent`] [`pinned`] [`tab`] [`rename`] [`group`] | Main agent only. Pins, opens or closes a tab, renames, or sets a group (made if missing; `""` removes it). A new name with `tab: true` opens a new conversation |
| `remove_conversation` `name` [`agent`] | Main agent only. Removes a conversation for good, with what was set up for it alone. You confirm every time |
| `rename_group` `name` `to` [`agent`] | Main agent only. Renames a group. Asks only in manual mode |
| `remove_group` `name` [`agent`] | Main agent only. Removes a group and its conversations for good. You confirm every time ([agents.md](agents.md), "Groups of conversations") |

- Renaming a conversation keeps its history, pin, tab, group, and local setup, and grouping a
  conversation brings its branches along. Names accept any text, with spaces and emoji ("Login fix
  🔐"), and appear as written; `conversations` lists both the name and key, and `name` accepts
  either.
- Tabs the agent opens appear behind yours. Closing a tab ends its conversation-scoped
  subscriptions (after asking you) while keeping the conversation.
- `read_conversation` omits tool results, so it can't bypass another agent's sandbox. Reading a
  conversation with outside content (or one ending in `~u`) marks the reader too.
- `ask_conversation` works only on existing conversations (never `~u` sessions), keeps the target's
  own folder and worktree, prevents circular waits, propagates outside-content taint both ways, and
  refuses calls from a stricter mode into a wider agent.
- No tool can remove or rename the agent's own conversation or any agent's `main`, or set a
  conversation's folder or goal.

## What an agent has

Agents can't read pine's configuration, so they inspect what they've been given through listing
tools: `mcp_servers` (including whether each server's tools are loaded), `skills`, `models` (and
which one the agent runs on), `sources` (and who's subscribed), and `schedules`. Each tool reports
the scope of every item (this conversation, the agent, or all agents) and notes anything scoped
only to another conversation.

## The tools

Here's every tool pine gives an agent, grouped by purpose. The main agent's tools for agents,
settings, routes, and conversations are in the sections above.

| Tool | Does |
|---|---|
| **Events** | |
| `sources` | Lists the event sources this conversation can use and who is subscribed |
| `add_source` `name` `type` `description` [`options`] [`scope`] [`note`] [`when`] [`throttle` \| `debounce`] [`fresh`] [`own`] [`ask`] | Sets up a source ([source-types.md](source-types.md)); with `note` it also subscribes, with `when`, `throttle` or `debounce`, and `fresh` as `subscribe` takes them. `own: true`: your own device or folder, whose events are trusted. `ask`: secrets you type into the dialog |
| `subscribe` `source` [`scope`] [`note`] [`when`] [`throttle` \| `debounce`] [`fresh`] | Starts being woken by a source. `throttle`: wake on the first event, then at most once in that time, with what came meanwhile (default 10 seconds; `"0s"`: every event by itself). `debounce`: wait until the source is quiet, then wake once with the whole burst, such as files saved into a folder. One of the two. `when`: only matching events. `fresh`: each event in a new conversation ([sources.md](sources.md), "How often the agent is woken") |
| `unsubscribe` `source` [`scope`] | Ends it; scope `all` ends all of the agent's on that source |
| `send` `source` [`text`] [`file`] [`data`] | Sends through a source that can (Telegram, MQTT); `file` attaches a workspace picture, video or sound. A message to you on Telegram is never held for approval |
| `read_source` `source` [`data`] | Reads earlier messages through a source that can be asked (a Slack channel or thread: `data` is `{"channel": "C0123", "thread": "..."}`). Not asked about; the result is outside content |
| `remove_source` `name` | Stops and deletes a source, with its subscriptions and folder access |
| `add_source_type` `name` `file`, `remove_source_type` `name` | Main agent only. Registers a module as a new source type, or removes one ([sources.md](sources.md)) |
| **Extensions** | |
| `extensions` | Main agent only. Lists the installed extensions |
| `add_extension` `source` [`agent`] [`scripts`], `update_extension` `source` [`agent`], `remove_extension` `source` [`agent`] | Main agent only. Installs, updates or removes a pi extension or package; you confirm each ([extensions.md](extensions.md)) |
| **Schedules** | |
| `schedules` | Lists the agent's schedules and when each is next due |
| `add_schedule` `name` `task` + one of `cron`, `every`, `at`, `in`, `start` [`scope`] | Runs the task at set times, repeatedly, once, or with `start: true` each time pine starts ([events.md](events.md), "Schedules") |
| `remove_schedule` `name` | Ends a schedule |
| **MCP servers** | |
| `mcp_servers` | Lists this conversation's servers, whom each is for, and whether its tools are there or missing (it did not start, or needs a sign-in) |
| `add_mcp_server` `name` `url` or `command` [`secrets`] [`description`] [`scope`] | Proposes a remote (https `url`) or local (`command`) server. A local one runs where the agent's commands run (its sandbox, or none in auto and bypass mode); `secrets` are key names you type into the dialog. Added again with `scope: "agent"`, a conversation's server becomes the agent's ([mcp.md](mcp.md)) |
| `remove_mcp_server` `name` | Removes a server, also from the conversation it belongs to |
| **Skills** | |
| `skills` | Lists this conversation's skills and whom each is for |
| `add_skill` `name` `description` `instructions` [`files`] [`scope`], or `folder` | With a name: writes or replaces a skill that pine keeps; `files` is a workspace folder to copy along. With `folder` alone: makes that folder of the agent's workspace a skill folder, whose skills the agent edits itself as files; you are asked in every mode ([agents.md](agents.md), "Two kinds of skills") |
| `remove_skill` `name` or `folder` | With a name: deletes a skill that pine keeps (not one you listed under `skills`). With `folder`: stops using a skill folder; you confirm, the files stay |
| **Agents** | |
| `create_agent` `id` `instructions` [`model`] [`tools`] [`color`] | Main agent only. See "Creating an agent" |
| **Model servers and models** | |
| `add_model_server` `name` `url` [`context`] | Main agent only. See "Adding a model server" |
| `remove_model_server` `name` | Main agent only. Removes a server and its key; refused while an agent, the default, `defaults.judge`, `defaults.checker` or a route's `call` uses its models |
| `add_model` `model` [`context`] [`like`] | Main agent only. Adds a model a server serves, as `server/model`, or a newer model of a provider pine is signed in to, as `provider/model` with `context` ("Setting up a model") |
| `configure_model` `model` [`context`] [`max_output`] [`pictures`] [`reasoning`] [`runs`] | Main agent only. Changes only what is given ("Setting up a model") |
| `remove_model` `model` | Main agent only. Removes a model of a server, or one added to a provider, from pine; refused while used, or for a server's last model |
| `models` | Lists models (`provider/model`), what each can do, and the agent's own. For the main agent, also what your servers serve that pine lacks or no longer finds |
| **Signing in** | |
| `sign_in` `provider` [`way`] | Main agent only. Logs pine in to a provider, such as a Claude or ChatGPT subscription (`way`: `browser`) or an API key (`key`); `typesafe` for Jev. `brave` or `keenable`: a key for the agents' web search, kept in `.env` ([mcp.md](mcp.md), "A key for Brave or Keenable"). After you confirm, pine's own dialog takes the page, key or code, which never reaches the agent; it is kept in `auth.json`. Same as `pine login` |
| `sign_out` `provider` | Main agent only. Removes a sign-in and names the agents that use it |
| `sign_in_mcp_server` `name` [`agent`] | Main agent only. After you confirm, signs in to a remote MCP server in the browser of pine's computer; pine keeps the token. Same as `pine mcp login <name>` |
| **Asking, and keeping track** | |
| `question` `question` [`header`] [`options`] [`multiSelect`] | Asks the owner one question the agent cannot go on without: two to six `options` (`{ label, description? }`, best first), a `header` of up to 12 characters, `multiSelect` for several. One question per call, several calls for several questions. It returns at once ("Asked as Q1": its number in the turn, by which an answer to several names it, "Q1: sqlite"); the agent then ends its turn unless it can go on without the answer. The owner answers with their next message, which may be about other things too. Works in plan mode and in every run started in the owner's name (schedules, Telegram, trusted events). Not in an untrusted run, never for a sub-agent, not in a `delegate` task or a one-off conversation (`session: "new"`): there the agent says what it needs in its answer |
| `todo` `items` | The agent's list of steps, sent whole: each `pending`, `in_progress` (one) or `done`, up to 30. The owner sees it; pine reminds the agent after six tool calls without a change, and drops a list with open steps that an answer to the owner's next message left as it was. Not in a run the owner did not start |
| **Other tools** | |
| `stop_program` [`id`] | Stops a program the conversation's commands left running or started with `background: true`; without `id`, lists them. Never asks. Only with `bash` ([coding.md](coding.md)) |
| `request_access` [`path`] [`write`] [`network`] `reason` | Asks you for a path outside the workspace (`write: true` to change it) or the network, until reset or restart ([security.md](security.md), "When a call needs something outside: pine asks you") |
| `delegate` `agent` `task` [`wait`] [`thread`] [`worktree`] [`files`] | Hands a task to another agent; `files` are files of the caller's that go along as copies ([agents.md](agents.md), "Handing work to another agent") |
| `conversations` [`agent`], `read_conversation` `name` [`agent`] [`last`] [`before`], `ask_conversation` `name` `message` [`agent`] [`wait`] [`files`] | Lists reachable conversations, peeks at what was said, or sends a message to an existing conversation so it answers from its own history and folder ([agents.md](agents.md), "Talking to another conversation") |
| `give_files` `files` | In a task another agent handed on (`delegate` or cross-agent `ask_conversation`): gives that agent copies of files, in its own workspace. How a picture or a document gets from one agent to another ([agents.md](agents.md), "Files between agents") |
| `subagent` `tasks` [`stages`] [`model`] [`thinking`] [`worktree`] [`pool`] [`ids`] [`note`] [`check`] [`verify`] | Runs copies of the agent side by side ([agents.md](agents.md), "Sub-agents"; [boards.md](boards.md)) |
| `download` `url` `path` | Fetches a file from the web into the workspace ([mcp.md](mcp.md), "Files and pictures from a remote server") |
| `boards`, `board_read`, `board_post`, `board_claim`, `board_done`, `board_answer`, `board_remove` | Tasks and notes of a job several agents share ([boards.md](boards.md)) |
| `publish_event` `topic` [`text`] [`data`] | Publishes on a topic of the agent's `publish` list; without one there is no such tool ([events.md](events.md)) |
| `state_get` `key`, `state_set` `key` `value` | Shared state within `state.read` and `state.write` ([agents.md](agents.md), "Shared state") |
| `manual` [`search`] [`read`] | Searches and reads this manual ([agents.md](agents.md), "The manual tool") |

Built-in tools (`read`, `bash`, `edit`, `write`, `grep`, `find`, `ls`) are chosen via `tools` in
`agent.json`. Updates take effect on the agent's next message without a restart, and after
`add_mcp_server`, pine calls the agent again immediately with the new tools.

## What is written

Setup tools write only the entries below. Anything scoped to a conversation carries its name under
`session`, so pine knows where it belongs.

```jsonc
// agents/main/agent.json after: a server and a schedule for the agent, a source and a subscription for the conversation "taxes"
{
  "mcp": { "notes": { "url": "https://mcp.example.com/mcp", "approve": "tainted" } },
  "sources": { "scans": { "type": "folder", "description": "what the scanner saves", "session": "taxes", "dir": "/Users/me/Scans" } },
  "sandbox": { "read": ["/Users/me/Scans"] },
  "subscribe": [{ "source": "scans", "note": "Say which document arrived.", "session": "taxes" }],
  "schedules": [{ "name": "brief", "cron": "30 7 * * 1-5", "task": "Prepare the morning brief." }]
}
```

Deleting "taxes" removes its source, subscription, and folder read access while leaving the server
and schedule intact.

A skill managed by pine doesn't need a config entry: its folder on disk (holding `SKILL.md` and its
files) determines who gets it. Agents can read these folders but can't write them, and `pine skills`
lists them. The one kind with an entry in `agent.json` (under `skills`) is a skill folder in an
agent's workspace that the agent edits itself.

```
~/.pine/
  skills/<name>/                                       all agents
  agents/<id>/skills/<name>/                           that agent
  agents/<id>/conversations/<session>/skills/<name>/   that one conversation
```

## What stays yours

Some settings stay strictly out of reach for agents: the control API and its token, secrets in
`.env`, a route's `reply`, local MCP servers running outside an agent's sandbox, a server's options
once added, and source types you write yourself. Change those in the files or with `pine`; most
need a restart ([configuration.md](configuration.md)).
