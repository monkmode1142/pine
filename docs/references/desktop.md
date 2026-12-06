# The Pine app

**Pine** is pine's desktop app for macOS, Linux and Windows. It does what the terminal UI does
(conversations in tabs, each turn's work, approvals) and adds an editor, a terminal, a browser,
settings, pictures, video and sound, menus and notifications. It's a client of the daemon, so a
conversation in the app is the same one the terminal UI or Telegram shows. How the app is built and
tested is in [dev/desktop.md](../dev/desktop.md).

## Getting it

Download the app from <https://github.com/pmndre/pine/releases/latest>:

| File | For |
|---|---|
| `Pine-<version>-arm64.dmg` | A Mac with Apple silicon |
| `Pine-<version>-x64.dmg` | A Mac with an Intel processor |
| `Pine-<version>-x86_64.AppImage`, `Pine-<version>-arm64.AppImage` | Linux, any distribution. Runs where it lies (`chmod +x` it first) |
| `Pine-<version>-amd64.deb`, `Pine-<version>-arm64.deb` | Debian and Ubuntu: `sudo apt install ./Pine-<version>-amd64.deb`, into `/opt/Pine` |
| `Pine-<version>-x64-setup.exe`, `Pine-<version>-arm64-setup.exe` | Windows 10 and 11. Installs for your user alone (no administrator), into `%LOCALAPPDATA%\Programs\Pine` or a folder you choose |

On a Mac, open the image and drag Pine into Applications (macOS 13.5 or later). Nothing else needs
installing: no Node, no `npm install`, no developer tools. The app carries pine (the same version
as the app), its Node, and pine's helpers for dictation, app control and the `system` event source.

With Homebrew (a cask named `pine` is another program):

```bash
brew tap pmndre/pine https://github.com/pmndre/pine
```

```bash
brew install --cask pmndre/pine/pmndre-pine
```

Use the full name: Homebrew refuses `brew install --cask pmndre-pine` from another tap until you
trust it with `brew trust`. `brew upgrade` leaves the app alone, since it updates itself.
`brew uninstall --zap --cask pmndre-pine` also removes the app's files under `~/Library`, never
pine's home (`~/.pine`).

Android phones and iPhones have their own app in the same release ([mobile.md](mobile.md)), which pairs with this
computer ([Browser access](#browser-access-a-browser-with-no-ssh-to-set-up)).

### A newer version

On a Mac the app updates itself. At the start it asks GitHub once for pine's latest release and
downloads a newer one without a dialog. The side bar's foot says **Downloading Pine <version>…**,
then **Restart to update**. The update installs when you click that or at the next quit; the app
never restarts by itself.

On Linux and Windows the app opens the new release's page. Download the new file, quit Pine and put
it in place of the old app (on Windows, run the new installer). AppImageUpdate or Gear Lever can
update an AppImage in place. Your pine home (`~/.pine`) lives outside the app and stays untouched.

| | |
|---|---|
| `Restart to update` | In the side bar's foot, Settings > General and **Check for Updates…**. The new app restarts every pine the old one started. A pine it only attached to (started in a terminal or at login) you restart yourself. While agents work, it warns how many conversations would be cut off: **Restart now**, **Restart when they are done** or **Cancel** |
| `Restart when they are done` | **Restarts when the work is done** waits in the side bar's foot. Click it, or **Cancel the wait** in Settings > General, to cancel |
| `Check for Updates…` | Asks again now. In the **Pine** menu (Help elsewhere), or `updates` in the palette |
| Settings > General | The version, **Check now**, **Check for updates at start**, and **Update automatically** (on by default) |
| `Pine <version> is available` | Shown when the app does not update itself (**Update automatically** off, or the download or install failed). A click opens the release's page |

A release counts once its file for your system is attached, a few minutes after pine is published.
Previews of pine are never offered. If you run Pine from the disk image or from a folder it can't
write to, it can't replace itself and asks you to move it to Applications. `pine update` in the
app's pine says that the app updates itself.

### The first start

| What the app finds | What it does |
|---|---|
| No pine home | Runs `pine init` without asking: copies the example home and fetches the browser (about 600 MB, once), and shows what it prints. If the browser cannot be fetched (offline), the app opens all the same and offers it again later. On Linux the sandbox needs an administrator (bubblewrap, sometimes an AppArmor rule): the app shows the commands, then **Try again**. Until then pine runs without the sandbox |
| The welcome | The main agent's own conversation opens with pine's welcome: the main agent is the administrator to ask; make one agent per purpose (coding, work, automation, chat); the first conversation is kept, others are cleared after a while unless pinned; what pine is for; a prompt to try (watching the Downloads folder); where pine keeps everything. pine wrote it and no model sees it |
| Nothing to answer with | While the main agent has no model that answers, the app opens **Onboarding**. Conversations show **Connect a model first** with **Set up a model…**, and Settings > Models lists each agent that cannot answer, and why. A message you send meanwhile says it was not answered. Send it again once a model is there |
| Skills that could not be loaded | One warning in the corner for all of them, with their names. It stays until you close it or the files are right, and comes back when other files fail. The agent is told with your next message ([agents.md](agents.md), "A skill that cannot be loaded") |
| A sign-in in Settings > Models | Sign in to a Claude, ChatGPT or Copilot subscription in the browser, or any provider with an API key. If the current model cannot answer, pine switches to the provider's usual one and says which (**Another one…**); else it offers **Choose the model your agents run on**. The choice is `defaults.model` |
| The first message | No agent writes first. Each introduces itself once, in its answer to your first message; `defaults.introduce` turns this off ([agents.md](agents.md), "Meeting an agent") |
| What pine tells or asks at a start | pine keeps one list of what it has to tell or ask you when it starts, and every UI reads it: the app shows one notice at a time, the terminal UI says them when it opens. Three kinds: something this pine needs and does not have, something it offers, and news. **Not now** is kept by pine, so no UI asks again: what pine needs is asked again by the next version of pine, an offer never (Settings still has it), news goes with **Got it**. A notice about pine's own computer is not shown by an app that uses the pine of another machine |
| The browser of the web tools is missing | Needed. Each pine version drives its own browser build. When it is not on this computer, pine asks to fetch it (**Download**; also in Settings > General, and `pine browser-install`). Until then the browser tools fail; web search and reading a page work |
| The extension for your own browser | An offer, made once while a Chrome, Brave or Edge is on this computer and pine's extension does not answer: **Get the extension** connects pine to the browsers here and opens the extension's page in the Chrome Web Store ([mcp.md](mcp.md), "Your own browser") |
| New views | News. pine has a view this home did not have, or pine updated one of its views that you had changed: yours is kept beside it under another name (`office-mine`), which the notice names ([views.md](views.md)) |

### Onboarding: getting started

**Onboarding** is where you set pine up and the one place to connect a model: the main agent's
conversation `setup`, pinned in the side bar. The app brings it to the front after pine is set up
and whenever the main agent has no model that answers (a new home, a sign-out, a removed model
server). It works the same in the Pine app, the mobile app and the web client.

Until a model answers, pine runs the steps itself as question cards above the input. No model reads
them and nothing of them is kept; a reload draws them again, finished steps marked done. Typing
works: a message that names an option of the open card picks it, in any case ("claude"). Anything
else gets "There is no model yet to answer that. Pick one of the options, or type its name: what
each one means is in its description." While the API key field is open, the input neither shows
nor keeps what you type: paste the key into the field.

| Step | What it asks |
|---|---|
| How should your agents run? | **A subscription** (recommended: Claude, ChatGPT or GitHub Copilot), **An agent CLI (ACP)** (Antigravity, Gemini CLI, Claude Code, Codex or OpenCode, where the computer has a sandbox), **An API key**, or **A model on this computer** |
| Which subscription? | Claude, ChatGPT or GitHub Copilot. **Back** returns |
| Which program? | An agent CLI from the ACP Registry (read only once you pick this step). Installing asks you to confirm first, then signs in in your browser, with a pasted code, or with a terminal command where the program needs a TTY ([acp.md](acp.md)) |
| Which server? | Servers found on this computer's usual ports (llama.cpp, Ollama, LM Studio, **Pinecone**), or **Another address**; a key or context size where needed ([setup.md](setup.md), "A model server on this computer") |
| The sign-in | The provider's page opens in your browser (**Open the sign-in page again**), with a code and **Copy** when there is one. **Cancel** goes back. Nothing typed reaches a model |
| Which provider? | Anthropic, OpenAI, Google Gemini, OpenRouter, xAI, or **Another…** (a search of every provider) |
| Your API key for … | A hidden field. **Save** stores the key in `auth.json` in pine's home, where no agent reads it; the conversation says only **Key saved for …**. A refused key says why, with **Try again** |
| Which default model should your agents run on? | The model every agent without its own runs on (`defaults.model`). First pine's choice (recommended: Enter or **1** keeps it), then up to four other models of the same provider, then **Another…** (a search of every model) |
| After that | pine sends one fixed message as yours: look at what is set up, then ask about the few things most worth setting up first, with a way to leave it for later. The main agent answers there, introduces itself, and asks its questions; answer with a pick on the card or in your own words |

### `pine` in a terminal

If you installed only the app, it can give your shell a `pine` command that runs the app's pine,
so everything in [commands.md](commands.md) works in a terminal (`pine status`, `pine agent add`).

| When | What happens |
|---|---|
| The first start from Applications (Mac) or the .deb (Linux) | The app links `pine` into `~/.local/bin` or `~/bin` if your PATH has one, else `/usr/local/bin` (or `/opt/homebrew/bin` on a Mac) if writable |
| No such folder | **Pine > pine in a Terminal…** or Settings > General installs it in `/usr/local/bin` with your password (`pkexec` on Linux; without it, Settings shows the `sudo` command) |
| Your shell already has a `pine` (npm, a checkout) | Left alone; Settings says where it is |
| The app runs from the disk image or Downloads (Mac) | Nothing. Move it into Applications first |
| The app was moved, or Linux, an AppImage | The link points at the app (or the AppImage file). Put it where it is to stay first; after a move, set the link up again in Settings > General |
| Windows | The installer puts `pine.cmd` on your user's PATH (open a new terminal); uninstalling removes it. Settings > General says whether another pine comes first |

Settings > General shows where the command is, with **Remove**. The app only removes or replaces a
link it made.

## The daemon: started or reused

You don't have to start pine first. The app asks `pine service` ([commands.md](commands.md), "A UI
of its own") for the daemon of your home.

| What it finds | What happens |
|---|---|
| A pine runs for this home (started in a terminal, at login, by the terminal UI) | The app attaches (`attached` in the side bar). Quitting the app leaves it running |
| `An older pine is running` | The attached pine is older than the app's; the side bar's foot and Settings > General show both versions. Restart it on the newer version, or stop it and let the app start its own |
| Nothing runs | The app starts one (`started here`), logging to `data/pine.log`, restarts it if it stops answering, and stops it when you quit |
| No pine home yet; no Node or pine | A screen offers `pine init`; a screen says what to install |

In Settings > General:

| Setting | What it does |
|---|---|
| Keep pine running after the app quits | Schedules fire, sources report and Telegram answers after you close the app; the next start attaches again |
| Home folder | A pine home other than `~/.pine` (another home is another pine) |
| Notifications | When an agent is done, fails, needs your approval or asks you something while Pine is in the background (no Pine window is focused). Shows a short plain-text preview (the action summary, question, answer snippet or error); plain approvals include action buttons (**Allow once** / **Allow**, **Always here** where safe, **Deny**) so you can answer without switching windows, and dismiss automatically once decided or when you return to Pine |
| Answer questions with a card | On by default. Off: an agent's questions get no card above the input; the conversation shows them in full and you answer by typing. Kept by the app (`prefs.json`), not a setting of pine's |

On a Mac, closing the window doesn't quit the app or a daemon it started (`⌘Q` does). On Linux and
Windows, closing the last window quits. If the app is newer than the attached pine, a page that
needs something new says so: update pine and restart it.

## The window

The side bar at the left lists the agents you pick with their conversations, or their automations, with
which pine answers at its foot. Tabs hold conversations, Settings, the event log, the files of pine's home, the code
panel (a conversation's files, terminal and browser) and the view.

The menu button (☰) at the right of the tab bar opens the code panel, View, Events, Files, Settings and the Manual (and on Linux and Windows, where the window has no menu bar, the app's menus too), and
`Ctrl` replaces `⌘` in every key (`⇧⌘T` is `Ctrl+Shift+T`). Drop a folder on the app's icon, or
type `Pine <folder>` in a terminal, for a conversation that works in it. The icon's badge counts
conversations that wait for you.

**The side bar.** At the top sits a drag bar holding the activity row (active agents beside the
window buttons, as many as fit while keeping drag space next to the collapse button) and the
collapse button (`⌘B`) at its upper right. Below it sit the lens bar (Agents, Work, Automations,
Search) and each lens's header: in Agents, Work and Automations, the agent picker and a toolbar
with its primary action plus a menu to group, sort, and filter the list (Group by, Sort by, Show,
Reset to defaults); in Search, a search box for agents, conversations, open tabs and projects. The
footer stays the same across lenses, showing pine's status, version, and active machine (adapting
to the side bar's width). Drag the right edge to resize.

**Lenses.** The lens bar picks what the side bar lists. A window starts in `Agents` and keeps its
lens. The agents shown in the picker hold in both. The agents shown, each lens's grouping and
filters, and the order are kept with the window (separately for All agents and for each single
agent): after a restart the side bar is as you left it.

| Lens | What it shows | Group by | Show only | Its toolbar starts |
|---|---|---|---|---|
| `Agents` | The agents shown, with their conversations | Agent (the default; Folder with one agent shown), Folder, Time, None | `Unread` (needs you, failed or a new answer), `Working`, `Pinned` | New conversation, or one in a folder you choose: with the one agent shown, else from a menu of the agents |
| `Automations` | Sources, schedules and routes with whom each wakes, when a source last reported and when a schedule runs next; a click opens it. Recently woke, always last: the conversations they wake, the newest first | `Kind`: Sources, Schedules, Routes (the default). `Agent`: All agents first, then a source under each agent it wakes, a route under its agent or else main (not offered with one agent shown). `None` | `With errors`: sources that fail | New automation: a source or a schedule (both also for All agents), or a route, each a submenu of the agents shown |

| Agents, grouped by | The list |
|---|---|
| Agent | A line per agent, and under it its own conversation, its groups, then the rest. An agent with only its own conversation is one line, which opens it. One agent shown alone has none (the picker is its line), and the menu calls this Groups |
| Folder | A line per folder, like an agent's, with the conversations that work in it (including conversations in worktrees of that repository, marked with a branch icon), then No folder (without the heading when there are no folders). The filter Pinned keeps all of a pinned folder |
| Time | Today, Yesterday, This week, Earlier, then Not used yet: conversations nothing was said in, such as a new agent's own |
| None | One list, the newest first |

In every grouping, Pinned sits at the top as a shortcut to pinned conversations for the agents
shown; each conversation still stays in its normal place below. Sort by (Last used or Name,
Descending or Ascending) orders the entire list. The menu button lights up whenever you've changed
from the defaults and shows how many filters are active. Clicking a group line or heading folds
what's under it (using the chevron at its start), and a folded section still displays the status
mark of what's inside (with `!` shown even when expanded). Folds, pins, and custom folder names
stay with the window.

| On a line | What it does |
|---|---|
| The plus | A new conversation there: with that agent, in that group, in that folder. On a git repository folder, opens a menu: New conversation or As worktree (a fresh conversation in a new worktree — no name dialog, auto-titled from your first message, with Worktree… in its menu and header to merge, update or discard it) |
| The folder button | A conversation with that agent in a folder you choose |
| More (⋯) or a right click, on an agent | The agent's menu: New Conversation, Open a Folder…, New Group…, Rename…, Avatar…, Agent Settings…, Remove… (not the main agent). Also on its row in the agent picker, and on the picker while it shows that agent alone |
| More (⋯) or a right click, on a folder | New Conversation, New Worktree, Rename… (a name of your own in the side bar; the folder keeps its name), Pin or Unpin: pinned, it goes first and has a star |

More (⋯) on any line or row opens the same menu as right-clicking it. Each conversation row
displays its status mark (or a star when pinned, a branch icon for a branch or worktree, or a
conversation icon), its name, when it was last used (`now`, `5 min`, `3 h`,
`2 d`, `Nov 12`, or blank if unused), and its agent's avatar (hidden when filtering to one agent or
grouping by Agent). Hovering swaps the trailing slot for the More button.

| In the agent picker | What it does |
|---|---|
| The picker | The agents the side bar shows: All agents, one agent with what it is for, or several. Opens a list: All agents, then every agent with its mark |
| `Find an agent` | The field at the top of the agent picker's list: type part of a name. Only the list of agents scrolls; the actions below stay in reach |
| An agent, All agents | Shows it alone, or all of them, and closes the list |
| The check box at the end of a row, `⌘`-click, `⌘↩` | Adds the agent to those shown or takes it away; the list stays open. A row shown has a check |
| New group…, Rename…, Avatar…, Agent settings…, Remove… | With one agent shown: for that agent |
| New agent… | Name, instructions, model; its conversation opens in a tab |

**Activity.** Under the picker sits a line of avatars: every agent that needs you, then those that
work, failed, or have a new answer, each with a dot (red for needs you and failed). The one agent
shown alone is left out. Clicking an avatar opens the conversation that needs attention. As many as
fit show, followed by `+N`, which opens the picker. When nothing's going on, the row hides itself.

| Mark | What it means |
|---|---|
| `!` (`needs you`) | It waits for you: an approval or a question |
| A pulsing dot (`working`) | It works, in a conversation open in a tab or not |
| A red cross (`failed`) | Its last run stopped with an error, and you have not opened that conversation since |
| A dot (`new answer`) | It answered, in a tab or in a conversation no tab shows, and you have not opened it since |

The marks of a run that ended are kept while the window is open; reloading it clears them.

A conversation's right click: Open, Pin, Rename, Branch, Move to Group and Move to Agent (submenus),
Select, Open in New Window, Remove. Agents
made or removed elsewhere (by the main agent, `pine agent add`, the terminal UI) show up or
go within seconds.

**Groups of conversations** ([agents.md](agents.md#groups-of-conversations)) show in Agents
grouped by Agent; New Group… is in the agent's menu. Any conversation can be
moved into a group. Without a mouse, use Move to Group or `Move conversation to group` in the
palette (`/group`). A group's Remove Group… asks first, then removes the group and its
conversations for good.

**Several at once.** `⌘`-click a conversation to select it or take it out; click one, then
`⇧`-click another, to select all between, as in an editor's file list. The toolbar's place then
says how many, with Worktrees (a dropdown menu when all selected are in worktrees), Pin, Remove
and `✕` (`esc`). The right click of a selected row is for all of them: Worktrees (a submenu
offering only the actions common to every selected worktree's chip: merge, squash, update, ask to
commit, discard), Pin, Move to Group, Move to Agent, and Remove, which asks once and removes them
all; what is for one conversation is greyed out.

**Dragging.** Drag a conversation, the selection, or a group by its line (which moves its
conversations with it) onto a group of the same agent, onto the agent's line to remove them from
their group, or onto Pinned to pin them. Drop them on another agent (its line or one of its groups)
to hand them over after a confirmation prompt
([agents.md](agents.md#moving-a-conversation-to-another-agent)). Valid drop targets show a ring,
and dragging near the top or bottom scrolls the list.

**The tab in front.** The side bar follows it: its agent is shown (in place of the one agent
shown), whatever holds its row is unfolded, the row is highlighted, and the list scrolls to it if
it's out of sight. Filters stay as you set them.

**Tabs.** A tab shows the same dot and `!` as the side bar, and `★` for a conversation kept for
good. `⌄` after a row lists its tabs. Drag a tab to reorder it, into another group or window. Its
right click: Close (`⌘W`), Close Others, Close to the Right, Close All, Split Right, Split Down,
Move to New Window, Pin or Unpin. Closing a tab keeps the conversation and your unsent text in the
side bar. With no tab open, `⌘W` closes the window. Close Others and the like keep a tab that waits
for your answer, and an approval with no tab open opens the agent's main conversation.

**With the keyboard.** In the side bar, Tab moves through the top bar (the activity row and the
collapse button), the lens bar (arrows move, Enter or Space picks a lens), the agent picker, the
toolbar, then the list: each line or title, then its rows. Arrows move and Enter opens. A row of tabs is one Tab stop (arrows, then Enter or Space). A row's
buttons (`⋯`, the folder button) show on hover or keyboard focus, always in a narrow window, and are
Tab stops after their row. The toolbar always shows.

**A conversation.** An empty conversation shows its agent's summary: purpose, model, mode,
delegates, skills, sources, schedules, and MCP servers. Each turn's work (tool calls, thoughts,
sub-tasks) collapses to a single line you can click to expand. While the agent works, that line
shows none, the last six, or all of its calls (`ui.toolCalls`, [tui.md](tui.md), "The tool calls of
a turn"), and `↳ … ↗` opens a sub-agent's or delegated task's work in a tab.

Hovering or focusing any of your messages (always visible on touch screens) reveals its timestamp
along with **Go back to before this message** (undoes that message and everything after it,
returning its text to the input; see [coding.md](coding.md), "Taking a message back"), **Branch
from here**, and **Copy**. A wavy line above your last message always shows **Undo** (`⇧⌘Z`). If
you scroll up, the view stays put and offers a button to jump back to the end. The header displays
the conversation (`main / notes`), its folder, and context usage; hover the percentage for cache
share, speed, and (on subscriptions) plan limits ("Subscription usage" below). Sending a message
jumps it to the top with the reply underneath, unless you've enabled follow-mode scrolling ("When
you send a message" in Settings > Agents, `scroll`), which keeps your message at the bottom like a
terminal.

**The input.**

| Key or part | What it does |
|---|---|
| `↩` | Sends. While the agent works, the message goes into that work, marked "not read yet" or "read 14:03"; until it is read, **send now** stops the current step so it is read at once, **edit** pulls it back into the input box (stashing any draft), and **cancel** removes it ([agents.md](agents.md#a-message-while-the-agent-works)) |
| `⌥↩` | Sends a message that waits its turn: it stays below the work going on, marked "queued", until its turn starts, with **edit** and **cancel** to pull it back or remove it. **Go back to before this message** also withdraws it (and any queued after it, which are kept as stashes) |
| `⇧↩`, `↑`, `esc` | A new line; earlier inputs; stops the agent |
| `/`, `@` | Commands; the folder's files and files attached to this message |
| The bar under the input | `+` attaches files (or drop up to 10, 20 MB each; a dropped folder is opened for the conversation; click an attached file to insert `@name` into the message), stash (puts the message aside: "Stashing a message", below), the microphone, model, reasoning, mode and folder. `outside content` shows once the conversation has read something from outside |
| The menu button (☰) at the top right | The code panel (`⌥⌘B`), View (`⇧⌘O`), Events, Files, Settings and the Manual |

`⌘T` (or `+` after the tabs) starts a conversation with the active tab's agent, and `⌘O` starts one in a folder. `⇧⌘T` always asks which agent to use, as does `⌘T` when you're on a tab without one.

**A narrow window.** The window shrinks down to phone width (360 pixels). Below 1024 pixels, a single row holds all tabs, the active tab fills the window, and the code panel and view open one at a time as a sheet from the right. Below 768 pixels, the side bar becomes a sheet from the left (toggle with its button or `⌘B`), and below 640 pixels sheets take the full width. Press `esc`, click outside a sheet, click `×`, or pick a conversation to dismiss it. Below roughly 720 pixels, Settings shows its pages as a row along the top. Zoom with `⌘+`, `⌘-`, and `⌘0`.

### The file browser: pine's home folder

Files in the top-right menu (or `Files` in the palette) opens pine's home folder in a tab, with the folder tree on the left and the selected file on the right in the same editor used for conversation files. Pictures, videos, and sounds open directly in an image view or player. Drag the divider between the tree and the file to resize them (double-click to reset). **Read the folders again** at the top of the tree refreshes the listing, and the button beside a file's name reveals it in Finder locally or downloads it on a remote environment (secret files are never downloaded). In a narrow tab, the tree and file view alternate.

| A file in pine's home | In the Files tab |
|---|---|
| In an agent's workspace; in `themes`, `views`, `skills`; `AGENTS.md`, `TOOLS.md`, `USER.md`; your rules for an agent (`agents/<id>/AGENTS.md`) | Yours to change: type, then **Save** (`⌘S`) |
| pine's configuration (`pine.json`, an agent's `agent.json`) | Shown, marked **read-only**: change it in Settings, where pine checks what you set |
| What pine keeps itself (`data/`, sessions, packages, the log) | Shown, marked **read-only** |
| What holds secrets (`.env`, `auth.json`, `models.json`, key and token files, the sign-ins under `data/`) | A lock, never its text: change keys and sign-ins in Settings |

Open files stay in sync with disk. Whenever an agent's tool call or task finishes, or when you
return to the window, pine reloads the file here, in the code panel beside a conversation, and in an
agent's Settings page. If you've typed unsaved edits, they stay intact with a note that the file
changed on disk.

### Groups of tabs

At 1024 pixels and wider, the window arranges tabs in groups like VS Code, side by side or stacked.
The code panel and the view open in their own groups on the right, and Split Right places two
conversations side by side.

| You do | What happens |
|---|---|
| Drag a tab onto a tab, a row's end, or a group's middle | It goes there, in that group |
| Drag a tab to a group's edge or the window's edge | A new group on that side |
| Split Right, Split Down | The tab gets its own group beside or under |
| Drag the edge between groups | Resizes (or Tab to it and use arrows; a double click shares equally) |
| Click into a group | `⌘T`, `⌃Tab` and `⌘1` to `⌘9` work there |

Empty groups close automatically. Your layout survives restarts, and moving a tab preserves its
scroll position and terminal shell. `browser_show`, a port link under Running, and links in an
answer all open the browser in the code panel.

### Multiple windows

Each window has its own tabs, groups, side bar and machine.

| Action | How |
|---|---|
| Open a new window | `⌘N`, File > New Window, the Dock's New Window, or the palette. A second window on the same pine starts empty |
| Open another machine in a new window | **Open in new window** in Settings > Environments, or `⌘`-click in the machine menu |
| Move a tab or a conversation to a new window | **Move to New Window** on a tab (with its unsent text, attachments, quotes and terminal), or **Open in New Window** in the side bar |
| Drag a tab out | Pull a conversation's tab outside every Pine window, and it opens in its own new window there, as in a web browser |
| Drag a tab to another window | Onto its tabs, or onto a window with none. Only between windows on the same pine |
| Close a tab or window | `⌘W` closes the tab, or the window when it has none; `⇧⌘W` closes the window |
| Quit and reopen | Both `⌘Q` and closing the last window keep and restore window position and size (including maximized/full-screen), open tabs (conversations, Settings, Files, Events, and Manual), split groups, active tab, code panel view and open file, and scroll positions |
| Notifications and badges | Open the window that holds the conversation. The badge counts what waits on every machine |

### Finding a conversation

`⌘K` (or Search at the top of the side bar) searches conversations by name and by what was said in
them, along with open tabs, projects and their worktrees, agents, settings pages, commands, and
individual settings (under In Settings). When you open a conversation from a search match, `↩` and
`⇧↩` step through the highlighted terms. Search covers the last thousand tasks across all agents;
for older messages, open the conversation and press `⌘F`. Unnamed conversations take their title
from your first message, and you can rename them via right click or `/rename`.

### Quoting part of a conversation

Select text in an answer and a small bar offers **Quote**, **Reply**, and **Bookmark**. **Quote**
adds it as a badge above the input (hover to preview, click to jump to it, `×` to remove), and you
can stack several quotes with or without your own text. **Reply** opens a field directly under the
badge for your response to that quote (`↩` or `esc` closes it). The agent receives each quote as
markdown (`> `) before your message, followed by its reply. Long quotes are truncated (`…`), though
your own text never is, and `/undo` restores your quotes.

A question's summary line ("Q1 · ...") can be quoted the same way, though it has no **Bookmark**
since those lines shift as questions fold and get answered. You can also quote other text in the
conversation (a pine note, a line of work, or an event), without jump-back or **Bookmark**, because
pine doesn't track those locations again.

### Subscription usage

On a Claude Pro/Max or ChatGPT sign-in, the context card (hover the percentage at the top right of
a conversation) also shows your plan's usage limits for both the 5-hour and weekly windows, along
with when each resets. Once the limiting window hits 65%, it appears on the top bar beside the
context (`5h 72%` in yellow, turning red at 85%). Those figures come straight from the provider
with each answer, and pine refreshes them when you open the card if they're more than a minute old.
API keys, self-hosted model servers, and other providers don't have these limits, so nothing is
shown for them.

### Bookmarks

**Bookmark** saves a selection for your own reference; the agent isn't told. A count button beside
the title opens the list, where clicking jumps to the spot and `×` deletes an entry. Bookmarks
survive renames, clear on reset or removal, and carry over to a branch for any messages it includes.

### Branches and worktrees

"Branch from here" in a message's right-click menu creates a new conversation containing everything
through the end of that turn, while Branch in the side bar copies the whole conversation. Until you
rename it, the branch appears under its original ("… · branch"), and the header shows a clickable
path (original, branch, folder). See [agents.md](agents.md#branching-a-conversation) for what a
branch copies.

A conversation can run in its own git worktree so parallel threads on the same project don't
overwrite each other ([coding.md](coding.md#a-worktree-for-a-conversation)). File > New
Conversation in a Worktree… (`⌥⌘T`) starts a fresh one, Conversation > Worktree… moves the active
conversation into a worktree, and "Branch from here into a worktree" or "Branch into a Worktree"
branches straight into one. Click the `pine/<name>` branch in the header to merge, squash, update,
ask the agent to commit, or discard it. Changes in the code panel shows how many commits it's ahead
by.

### The terminal UI's commands in the app

Modes, goals, swarms, approvals, questions, the steps list, sub-agents and `/undo` work as in
[tui.md](tui.md). A swarm (`/swarm` and the job, or Swarm in the palette) shows its round and
checking above the input, with pause, Resume and Clear; its tasks are in the code panel's Board.

| In the terminal UI | In the app |
|---|---|
| `/model`, `/reasoning`, `/mode`, `/folder` | Also the bar under the input, and the Conversation menu |
| `/sessions`, the conversation list | The side bar |
| `/code` | The code panel (`⌥⌘B`) |
| `/mcp`, `/sources`, `/subscribe` | Also Settings > MCP servers and Settings > Events |
| `/attach <path>`, `/paste` | Drop files, paste a picture, or `+` under the input |
| `/export` | Asks where to save the file |
| `/emit <topic> [json]` | The same; `/emit` alone or Publish… in the event log opens a form |
| `/voice`, `ctrl+r` | The microphone under the input, or `⌃R` |
| `/quit` | `⌘Q` |
| `shift+tab` (next mode) | The same, while the input is empty |
| `alt+1` … `alt+9` | `⌘1` … `⌘9`; `⌃⇥` is the next tab |

Everything is also in the menus with its key. `⌘F` finds text in the conversation.

### When the agent asks you something

An agent's `question` tool ([setup.md](setup.md)) doesn't block anything: you just answer with your
next message. While the latest turn has questions you haven't answered yet, they appear in a card
above the input rather than a modal dialog. Each option is listed with its number and description,
with the agent's pick tagged `recommended`. Pick an answer by clicking or using digits, Space, or
arrow keys, then press **Send** or `↩` to submit (for `multiSelect`, tick your choices and click
**Send**). Keyboard shortcuts go to the card only while the input box is empty.

| | |
|---|---|
| Several at once | The questions of one turn are one card: **Next**, **Previous**, **Skip**, and where you are ("1 / 2"). **Send** sends one message, a line per question answered ("Q1: sqlite") |
| Typed instead of picking | A message typed instead of picking an answer is an ordinary message: your answer in your own words, a question back, or something else |
| When it goes | At your next message, and when the agent's next turn begins; until then it comes back when you open the conversation again |
| Fold | The chevron in the card's top right corner folds it away; a line in its place ("main asks you 3 questions") brings it back. The conversation then shows the questions in full |
| No card at all | Settings > General > **Answer questions with a card**, off: no card and no button; the conversation shows each open question in full, read only, until your next message answers it. On again, an open question has its card back |
| Outside content | When the conversation has read outside content, the card says so |

While the card is visible, each question collapses to a single line in the conversation
("Q1 · Which database?"); fold the card away or disable it and the full question appears inline.
Permissions work differently and open an approval dialog. When several approvals wait at once in
the same conversation, they share one dialog (**N approvals needed**) with a collapsed row per
request, tagged `critical`, `after outside content`, or `for this conversation` where relevant.
**Allow all** (`a`) approves every row once (with a half-second pause after a new row joins),
**Deny all** (`d`) rejects the batch, and expanding any row gives you individual Allow, Always
here, and Deny controls ([tui.md](tui.md#several-at-once) explains which calls group together).

A sign-in that requires a choice (the main agent's `sign_in`, like Amazon Bedrock's "Bearer token"
or "AWS profile") reuses the question card without `recommended`. **No answer** cancels it, and any
secret key it needs goes into the approval dialog.

### Dictating a message

The microphone under the input (`⌃R`, `Ctrl+R` on Windows and Linux, or `/voice [language]`)
transcribes your speech into the input box for you to send. Press `↩` or start typing to stop
listening, or `esc` to discard what it captured. It always uses this computer's microphone, even
when you're connected to another machine's pine. See [tui.md](tui.md), "Dictating a message", for
what's recognised and how to troubleshoot. If a dependency is missing, the microphone button tells
you what to install. The phone apps don't include voice dictation.

### A sound in an answer

Pictures in an answer render inline (click to enlarge), and videos open in the system player. A
sound file in the workspace, `![caption](hello.wav)` (wav, mp3, m4a, ogg, or flac, up to 100 MB),
renders as a compact player with play/pause, frequency bars, filename, current time, and duration.

- A new sound that arrives while you're viewing its conversation plays right away (just the first
  if several arrive together). Older sounds won't auto-play and wait for a click, including after a
  restart.
- Only one sound plays at a time, and playback continues if you switch tabs. Pause it or play
  another clip to stop it; quitting the app stops playback.
- The bars show loudness from low frequencies (left) to high (right). Clips longer than ten minutes
  omit the bars.

| Unlike the terminal UI ([tui.md](tui.md), "Pictures") | |
|---|---|
| An aiff file, or a file that is not there | "cannot be played here" |
| A sound at a web address | A line to click, `Load audio · https://…`; the daemon fetches it then |
| A sound file opened in the code panel's Files | The system's player, which does not start by itself |
| `▸ open in player` | Not in the app |

## The code panel and the editor

The code panel (`⌥⌘B`) tracks the folder of the most recently active conversation (its opened
folder, or the agent's workspace if none is open). Keep it beside the conversation to watch files
change in real time.

| View | Shows |
|---|---|
| Files | The folder as a tree, a search by name or content, and the editor; changed files colored in a git repository ("Files") |
| Changes | **All changes** since the last commit, with diffs. **Last turn**: what your last message changed, with "Undo" (`/undo`, `/code turn`) |
| Output | The last messages' tool calls with all they printed |
| Terminal | A shell of your own in the folder (`` ⌃` ``, View > Terminal, `/terminal`; "The terminal") |
| Browser | The conversation's browser (`⇧⌘B`; "The browser") |
| Agent | The agent's purpose, model, reasoning and mode (a click changes each), delegates and current work. Then what this conversation has, in the order of the agent's page in Settings: skills, MCP servers, sources it listens to, schedules, routes (when one concerns the agent), then **Instructions** (`AGENTS.md`, `SOUL.md`, `TOOLS.md` and `MEMORY.md` as on the agent's page: read, change, **Save changes**; `MEMORY.md` is read only) and the workspace. A row says "all agents" or "this conversation" when the thing is not the agent's own. A skill, schedule or route opens from its row in the dialog Settings opens it in; a source or server row goes to its place in Settings; **Manage** goes to that part of the agent's page |
| Running | What the conversation's commands left running (a dev server): ports as links, last output, Stop. Shown while something runs, or with `/code running` |
| Board | The conversation's board ("The Board tab"). Shown while there is one, or with `/code board` |

An agent's active steps appear at the top of the panel.

### The Board tab

A board tracks a job that several workers do at once ([boards.md](boards.md)). The tab appears with
the board, counting unsettled tasks.

| On the tab | Meaning |
|---|---|
| A task | Number, text and state: open, waiting for other tasks, being worked on (by a sub-agent or a named agent), done, failed, or "Waiting for an answer". A click shows its result and notes |
| "Waiting for an answer" | Its worker needs a decision. The agent that gave out the work answers what it can, and you answer the rest on the line under the task. The task then opens again |
| The menu at a task's right | "Take it back" (stops its sub-agent; a new one takes it), "Reopen", "Mark as done", "Remove" |
| Notes | Findings and decisions with their writer, each with Remove. "from outside content" marks one by a run that read outside content |
| The line at the bottom | Adds your own task; a running pool takes it, else it waits for the agent |
| The list at the top left, Clear | Picks the board where there are several; Clear removes the board and everything on it |

### Files

Select files in the tree or search results to rename, copy, move, or delete them from the
right-click menu. Double-click or press Enter to open a file, Shift-click to select a range,
`⌘`-click to toggle a row, and `⌘A` to select everything visible. Right-clicking empty space beside
the rows acts on the folder itself.

Search matches filenames by default, and the button on its right switches to case-insensitive
full-text search. Inside a git repository it searches tracked and unignored files; elsewhere it
searches everything `.gitignore` doesn't exclude, always skipping `node_modules`.

An agent's instruction files at the root of its workspace (`AGENTS.md`, `SOUL.md`, `TOOLS.md`,
`MEMORY.md`) appear in grey. Since pine reads them as instructions, you can edit and copy them, but
you can't delete, cut, or rename them, and multi-select skips them. In a folder you opened
yourself, `AGENTS.md` behaves like any ordinary file.

| Entry | What it does | Mac | Windows, Linux |
|---|---|---|---|
| Open | In the editor (or the player) | `↩` | Enter |
| Show in Finder (Explorer, Files) | In the system's file manager, for a folder on this computer | `⌥⌘R` | Alt+Shift+R |
| Download… | On a remote environment (or the web client): saves a single file directly, or a folder / multi-file selection as a `.zip` archive (up to 100 MB / 2,000 files) | | |
| New File…, New Folder… | `docs/notes.md` makes the folders on the way | | |
| Cut, Copy | Keeps the rows for Paste and puts their paths on the clipboard | `⌘X`, `⌘C` | Ctrl+X, Ctrl+C |
| Paste | Within the conversation's folder. A copy onto a taken name is renamed (`notes copy.md`); a move onto one is refused | `⌘V` | Ctrl+V |
| Copy Path, Copy Relative Path | One path a line | `⌥⌘C`, `⌥⇧⌘C` | Alt+Shift+C, Ctrl+Alt+Shift+C |
| Rename… | Asks for the new name | F2 | F2 |
| Delete | Asks, then deletes for good (no trash) | `⌘⌫` | Delete |

**The editor.** Double-click a file (or click "Edit" on a diff) to open it with line numbers,
syntax highlighting, search (`⌘F`), undo, and `⌘S` to save. When the agent edits the file, the
editor updates automatically, or prompts you if you've made unsaved changes of your own. Binary
files and files over 2 MB open read-only.

The daemon writes your edits inside a sandbox scoped strictly to that folder, so a symlink an agent
planted can't redirect them ([security.md](security.md)). Without a sandbox it won't write, and the
app tells you why.

### The terminal

The Terminal view runs your own login shell (`$SHELL`, falling back to zsh on macOS, your account
shell or bash on Linux, and PowerShell on Windows) with your full environment, starting in the
conversation's folder (or the agent's workspace). It's not the agent's shell: there's no sandbox,
mode, or approval gate, and the agent can't see anything you type.

| | |
|---|---|
| One per window and conversation | Keeps running with its scrollback, and moves with its tab. It ends when its tab or window closes, the window switches machine, or Pine quits |
| ↻ | Starts a new shell. After `exit`, **Restart** |
| Keys, off a Mac | `Ctrl` and a letter go to the shell (`Ctrl+W`, `Ctrl+R`); `Ctrl+Shift`, `Ctrl+Alt`, `Ctrl` and a digit, `Ctrl+Tab`, `Ctrl+,` and `` Ctrl+` `` stay the app's. `Ctrl+Shift+C` copies, `Ctrl+Shift+V` pastes |

**Run (▶).** Shell code blocks in an answer (`bash`, `sh`, `zsh`, `shell`, `fish`, `ksh`) show a ▶
button that sends the command to the terminal and presses Enter. Nothing runs unless you click it,
and streaming blocks don't get the button until they finish. Any block containing hidden or
deceptive characters (control characters, escape sequences, direction overrides, zero-width
characters) is refused with the offending character named. While a command is already running, ▶
won't start another: wait for it to finish or stop it with Ctrl-C.

**The agent hears how it went.** When a ▶ block finishes, pine posts `terminal: ended` to the
conversation with the command, exit code (or Ctrl-C), and the last 30 lines of output so the agent
can continue. If a block is still running after 10 seconds (like a dev server), pine reports it as
running and sends a follow-up once it exits. The agent never blocks waiting on the terminal, and
anything you type yourself stays private. zsh, bash (including Git Bash), and PowerShell report
results; cmd.exe and fish run ▶ blocks without reporting back.

For an agent: when you want the owner to run a command, put it in a `bash` code block. In Pine it
gets a ▶ button and you'll hear back how it went; in other clients it's a block they can copy. The
note at the start of a message written in the app tells you it's being read in the Pine app. Send
one command at a time and wait for its result before giving the next.

## The browser

The code panel's browser (`⇧⌘B`, `/browser`, `/code browser`, View > Toggle Browser) is the
conversation's own browser, sharing the pages and logins the agent uses. It never spawns a separate
window.

| | |
|---|---|
| What you see | With this computer's pine, the live page, which you use while the agent drives it. With another machine's pine, the phone or the web client, a picture of it a few times a second. The page fits the panel's width; its tabs are a row above it |
| What you can do | Click, type, scroll, drag, paste, go back and forward, reload, open (`+`) and close tabs, type an address: enough to log in for the agent, solve a captcha or confirm something |
| An address of your own | Goes through pine's guard. Typing one on this computer or your network (`localhost:3000`) allows it for this conversation; pine's control port stays closed |
| When the agent wants you to look | It calls `browser_show` and the panel opens on the browser |
| What the agent knows | It sees your changes at its next look, and is told before it acts when you went elsewhere ([mcp.md](mcp.md), "Seeing the browser, and logging in yourself") |
| No page | Empty until someone opens a page. It closes after 15 idle minutes and when pine restarts; opening an address starts it again, logins kept |
| Running in this conversation | While no page is open: ports of programs this conversation left running |
| Opened earlier by the agent | While no page is open: the agent's last 12 addresses in this conversation, newest first, to get back to its page. Never one it was refused |

Custom pages the agent builds for you (boards, switches, forms) open here too, and interacting with
them wakes the agent ([interfaces.md](interfaces.md)). Pages don't get browser permissions (camera,
microphone, location, passkeys) and can't keep downloads, and their logins stay separate from the
headless browser pine starts when the app is closed. In picture mode there's no downloading,
uploading, copying, or input-method support; if you need those, have the agent show the browser
from the terminal UI or set `"headed": true` ([mcp.md](mcp.md)).

## The view

The view (`⇧⌘O`, View > Toggle View, the radar at the bottom of the side bar, or "View" in the
palette) shows all of pine at a glance in its own tab: every agent and its current work, hand-offs
between them, active sub-agents, and anything waiting on you. Views are scripts in pine's `views`
folder, selectable at the top of the panel (`ui.view`). Three come built in: `overview` (the
default, text-based), `office` (a house of robots), and `workshop` (Santa's workshop). See
[views.md](views.md) to write your own. If no view is installed, or `ui.view` is `off`, there's no
button or panel. The mobile app and web client don't include a view.

| | |
|---|---|
| On top | Each approval an agent waits for, and each conversation whose questions are open, with **Answer** |
| The view | A click shows an agent or a piece of work below; a double click opens it |
| Activity | Newest first, in plain words: what woke whom, what was handed on, who answered, what you were asked and said. Drag its top edge to resize |
| Looking closer | The chosen agent (mode, work, conversations, recent work), piece of work (origin, mode, outside content, hand-offs, questions, steps with tokens; **Open**), board or task (text, state, result, notes) |

The details shown below the view come from the app itself. View scripts only see pine's structure,
never a prompt, answer, file path, or event text ([views.md](views.md), "What a view cannot do").
In any view, `?` opens the legend and hovering names things. The camera automatically pans and
zooms to active work; scroll, drag, or pinch to take over, and click the eye button to follow
again.

**`office`** renders pine as a pixel-art tower house: the main agent under the roof, the other
agents on the floors below, and you at a desk in the hall. Each agent gets a room, a color-coded
robot, a door plate showing its name and mode, and a status bubble ("waiting for scout"). The sky
tracks your local clock and season, and idle agents sleep at night.

| In the house | What it is |
|---|---|
| A robot paces; sits at its desk, the screen full of lines | It thinks; it runs a command, edits a file or writes its answer |
| A robot at its shelf with a book | It reads or searches files. A starred book is a skill; a robot holding one reads that skill |
| A robot at the rack | It uses an MCP server's tool. Each lit slot is one of its MCP servers; the one in use blinks |
| An hourglass; a jump and a red "!" | It waits for delegated work or sub-agents; it asks you, and your desk's bell rings |
| Small robots beside it | Sub-agents |
| A letter with wings flies from one robot to another | A task handed on (`delegate`); the answer flies back with a tick, or a cross if it failed |
| A letter flies up to the dish on the roof | The agent sent something out (`send`, `publish_event`) |
| A capsule in the glass tube | An event, from your desk, a source's box in the hall, or the turret clock (a schedule) |
| Alarm clocks; the board on the wall | Its schedules; its conversations (a fork per branch, a leaf for a worktree, a flag for a goal) |
| A cork board on a trolley; a notice board in the hall | Its sub-agents' board, a card per task (paper to do, its color in progress, green done, amber a question, red failed); a board for all agents ([boards.md](boards.md)) |
| Shield, lock, bolt, warning sign, blueprint on a door plate | The mode: `safe`, `manual`, `auto`, `bypass`, `plan` |
| An amber lamp, amber eyes | The work read outside content, so sending out now asks you |
| Arms thrown up; a puff of smoke | Done; failed |

### The workshop

`workshop` shows the same as Santa's Christmas workshop at the North Pole: the main agent is Santa
under the roof, other agents are elves with caps in their color, and you stand at the mail room's
counter. Bubbles say the same as in `office`.

| In the workshop | What it is |
|---|---|
| Santa checks a long list | The main agent at rest (he sleeps at night) |
| Hammer, brush or wrench; tying a ribbon | A command or file edit; writing the answer |
| The gumball machine; Santa's tree | MCP tools. Each gumball or bauble is an MCP server; the one in use lights up |
| A glass of sand; a jack-in-the-box with "!" | Waiting for others; it asks you (your bell rings) |
| A flying present; one up to the sleigh | A delegated task; something sent out |
| A sweet in the glass chute; bells; a little tree with a star | An event; schedules; a goal |
| Snow globe, cookie jar, wind-up key, sparkler, gingerbread house | The modes `safe`, `manual`, `auto`, `bypass`, `plan` |
| An amber lantern or bobble | The work read outside content |
| Stockings; presents under the tree; the big wheel | One per agent (glowing while it works, red while it asks); work in the last half hour; turns faster while anybody works |

### The overview

`overview` lays out all of pine on one board in words: triggers, agents and their work, tools and
boards ([views.md](views.md) describes the layout).

| On the board | What it is |
|---|---|
| An agent's card | What it does ("Running a command", "Needs your answer", "Idle"), why ("delegated by main", "triggered by inbox"), how far ("step 2 of 5"), sub-agents below, mode as a badge |
| A board's card | Owner, progress ("7/24", "3 in progress · 14 to do") and a tile per task colored by state |
| A colored border and tint | Activity, in the agent's color; questions and failed sources have their own colors |
| A line between two boxes | Something happening between them now (trigger to agent, agent to tool or delegate, agent waiting on you), with a dot running the way things go. Hover a box for all its lines |
| A click; a double click | Shows an agent, board or task under the view; opens it |
| Dragging, scrolling, pinching | Moves and zooms (pinch, or scroll with `ctrl` or `cmd`); the camera stays put |
| The eye, at the top right | Follow activity (on at first), as does a double click on the empty board; the button beside it shows the whole board |
| Zooming out; zooming in | Far out, a name and state per box (`working`, `waiting`, `asks you`, `idle`); close in, every piece of work with time and tools, every task with its worker |

### Stashing a message

If you're mid-draft and want to send something else first, stash the message with the stash button
under the input, **Stash Message** (`⇧⌘S`, `Ctrl+Shift+S` elsewhere), or `/stash` in the palette.
It saves the entire draft at once: text, quotes and replies, files, and pictures.

A conversation can hold any number of stashes, listed newest first as badges above the input
showing a snippet, age, and quote/file counts. Clicking a badge restores it to the input,
automatically stashing whatever you were typing so nothing's lost, while `×` deletes it. Stashes
stay with the conversation across tab closes and reopens, just like unsent drafts, and clear when
you quit the app.

## The manual

**Manual** at the bottom of the side bar (or **Help › Pine Manual**, or `Manual` in the palette)
opens pine's documentation in a tab. It's the exact same text agents search with their `manual`
tool, served from the connected pine so it always matches that version.

| Part | What it is |
|---|---|
| Chapters, on the left | Every chapter by part (Start here, Where you talk to pine, Agents, Reacting to the world, Setting pine up, Reference). The open one lists its sections; the arrow shows or hides them |
| The chapter, in the middle | One chapter; links open in this tab; the next and previous chapters at its end |
| On this page, on the right | Its headings, marking where you are |
| Search the manual | At the top of the chapters (`⌘F`), the agents' search, with each hit's place and line. Enter opens the first, arrows step. A key, tool or command opens at its table row |
| The palette | `⌘K` lists manual hits under "In the manual" |

Below roughly 720 pixels the chapter list collapses into a menu above the text, and "On this page"
needs about 1000 pixels to appear. Pictures display as their text descriptions.

## Settings

`⌘,` opens (and closes) the settings panel in a tab, where you change pine's configuration by
clicking. The daemon validates every change the same way it validates the main agent's changes,
writes it, reloads the configuration, and rolls back anything that doesn't load. There's no
confirmation dialog because the app acts directly on your behalf, just like a `pine` command.

**Search** (`⌘F` in Settings, or under In Settings in `⌘K`) finds a setting by name, description, or
`pine.json` key, as well as anything pine has (an agent and its fields, a provider, a model server,
an MCP server, a skill, a source, a schedule, a route, a machine). Press Enter to jump straight to
it and highlight it.

Everything lives where it belongs. The MCP servers, Skills, and Events pages cover settings shared
across all agents, and end with **Agents' own** linking to any agent with its own entries. Each
agent's page lists its own skills, MCP servers, sources, schedules, and routes alongside
conversation-scoped ones (marked "only in" that conversation), each with an add button. Click a
route or schedule row to edit and **Save changes** or **Remove** it; routes using features beyond
the form (like a command or multiple actions) open read-only.

| Page | What you do there | By command or the main agent |
|---|---|---|
| General | **This app**: theme, window blur / backdrop and background opacity (Off / Subtle / Medium / Strong blur on macOS, Off / Mica / Acrylic on Windows 11, opt-in transparent window for blurring compositors on Linux), updates, notifications. **pine**: version, started or attached, sandbox, Show log, Restart, Keep pine running after the app quits, the `pine` command, the web tools' browser, your own browser ([mcp.md](mcp.md), "Your own browser"), the home folder. **Worth a look**: what `pine check` says. **Defaults for agents**, **Limits**, **Security**: starting model, reasoning and mode, whether agents wait for their sub-agents (**Wait for sub-agents**: Agent decides, Always wait, Never wait; `defaults.subagentWait`), time limits, how many agents work at once, what pine asks. **Cleanup**: what pine deletes by itself and after how long, how workspaces are tidied and how often ([cleanup.md](cleanup.md)). **Conversations**: how a turn's tool calls show while an agent works (`ui.toolCalls`: `compact`, `standard`, `extended`; [tui.md](tui.md), "The tool calls of a turn"). Hover a name for its key. Model-server tuning goes into `pine.json` by hand ([setup.md](setup.md), "pine's settings") | `set_setting`; `pine check`; `pine browser-install` |
| Agents | Every agent and **New agent**. An agent's page edits its avatar (color, and initials in place of its first letter), name, model and reasoning, "When you send a message", **Wait for sub-agents** (`subagents.wait`: **Use the global setting** with what Settings > General has now, or Agent decides, Always wait, Never wait; not shown for an agent without sub-agents), instructions (`AGENTS.md`, `SOUL.md`, `TOOLS.md`; `MEMORY.md`, and your rules when there are some, shown), permissions (mode, shell network, built-in tools, delegates, and for every agent but the main one **Events its routes can react to**: the `listen` list of [events.md](events.md)), folders outside the workspace (read only or read and write), **Cleanup** (workspace tidying: automatic, ask me or off; its own values where they differ from General > Cleanup; folders cleared by age; protected files and folders); lists its own skills (with **Add skill folder** for a folder of its workspace whose skills it edits itself, and each such folder with **Remove**), MCP servers, sources (and the sources for all agents it listens to, with **Listen to**), schedules and routes (its own, and those that wake it); opens its conversations; and removes it. **Instructions for all agents**: `AGENTS.md`, `TOOLS.md`, `USER.md` of pine's home | `create_agent`, `update_agent`, `rename_agent`, `remove_agent`; `pine agent …` |
| Models | What is missing and why, **Default model** (`defaults.model`), subscriptions and API keys (sign in by browser or key, sign out), your model servers with how many agents may use each model at once (`limits.models`, else `limits.maxConcurrentRuns`) and **Connect a server**, **Agent Client Protocol** (install Antigravity, Gemini CLI, Claude Code, Codex or OpenCode from the ACP Registry, **Sign in** (the program's own sign-in, a code pasted back where its page shows one, or the terminal command where it needs an interactive terminal), **Ask for models again**, remove: [acp.md](acp.md)), and **Decision models** for routes' typed questions ([events.md](events.md), "Typed questions") | `add_model_server`, `add_model`, `configure_model`, `remove_model`, `add_decision_model`; `pine model …`, `pine login`, `pine logout`, `pine acp …` |
| MCP servers | **Web search**: the engine agents search with when they name none (`defaults.search`), and an API key for Brave and for Keenable (**API key**, **Remove key**; pine tries a key with one search before it keeps it). Servers for all agents, whether each connects. **Add server**: an https address or a program on this computer, for all agents or one; browser sign-in for remote ones | `sign_in brave`, `set_setting`, `add_mcp_server`; `pine login brave`, `pine mcp …` |
| Skills | Skills for all agents: open one to read, change or remove it; add one for all or one agent. One in a folder your configuration names, or in an agent's skill folder, is read only here | `add_skill`, `remove_skill`; `pine skills` |
| Extensions | Extensions for all agents, with their versions: open one to see where it came from and what it brings, check for an update, or remove it. **Install extension** takes an npm or git source or a path, looks it up, and installs what it showed you, for all agents or one. **In pi** lists what pi has that pine does not ([extensions.md](extensions.md)) | `extensions`, `add_extension`, `update_extension`, `remove_extension`; `pine extensions` |
| Events | What is for all agents: **Sources** (status, who listens, last event; add by type with a form and a secret in its own field, subscribe, unsubscribe, remove), **Schedules** (at set times, every so often, once at a time, once after a while, when pine starts), **Routes** (often unneeded: subscribe instead, or use a schedule), shown as When and Then. A route has a topic, an optional condition, a pace (each event, limited, after a burst) and an action (wake an agent, set state, publish, ask a model, decide) | `add_source`, `subscribe`, `add_schedule`, `add_route`; `pine sources`, `pine subscribe`, `pine schedules` |
| Storage | What pine keeps on this computer, the largest agent first: conversations, sub-agent records, workspace, temp files, caches and trash, and pine's own database and log. **Tidy now** removes what the cleanup settings say goes; **Review workspaces** has the main agent go through each agent's files with it; **Clear** on an agent empties its caches, temp files or trash; **Trash** lets you inspect tidied files in `~/.pine/trash/<agent>`, **Put back** an item to its workspace, **Delete…** one item, or **Delete all…**; a worktree nobody works in is folded or discarded here ([cleanup.md](cleanup.md)) | `storage`; `pine storage` |
| Environments | This computer and your SSH machines: add, use, forget ("Environments: the pine of another machine") | `ssh` to the machine and `pine` there |
| Browser access | Paired devices and their switches ([Browser access](#browser-access-a-browser-with-no-ssh-to-set-up)) | None: it is the app's own |

Any secret you enter here (server keys, source tokens, API keys) goes straight to the daemon and
lands in pine's `.env` or `auth.json`. The app doesn't store or display it again, and no agent or
model ever sees it.

## Themes

Themes use VS Code's `.json` color theme format. Pick one in Settings > General or tell the main
agent ("make it dracula"). Because it's stored in pine's `ui.theme` setting, every Pine app
connected to that daemon uses it, and a window connected to another machine displays that machine's
theme. There's no separate light, dark, or system toggle; just pick a light theme when you want a
light window.

| Theme | Kind |
|---|---|
| `pmndre` | dark, pine's own and the default |
| `one-dark-pro`, `dracula`, `tokyo-night`, `catppuccin-mocha`, `nord`, `github-dark`, `gruvbox-dark` | dark |
| `github-light`, `one-light`, `catppuccin-latte`, `solarized-light`, `rose-pine-dawn` | light |

Theme files live in the `themes` folder of pine's home (`one-dark-pro.json` becomes
`one-dark-pro`), seeded once and then yours to customize. To add a new one, drop in its `.json`
file from a VS Code extension (usually under `themes/`) or `@shikijs/themes`. JSON comments and
trailing commas are fine, though `include` isn't supported. If Settings > General can't read a
file, it names the file and explains why.

pine maps the matching editor colors (`editor.background`, `editor.foreground`,
`sideBar.background`, `button.background`, `gitDecoration.*`, `terminal.ansi*` and others) and code
colors by TextMate scope, and derives the rest. A `pine` object, which editors ignore, sets any of
pine's own colors as `#rrggbb` or `#rrggbbaa`:

```json
{ "name": "Mine", "type": "dark", "colors": { ... }, "tokenColors": [ ... ],
  "pine": { "brand": "#7aa2f7", "faint": "#565f89", "code-keyword": "#bb9af7" } }
```

| `pine` key | What it colors |
|---|---|
| `bg`, `surface`, `raised`, `sunk`, `side` | The page, cards and popovers, buttons, what lies below, the side bar |
| `text`, `text-muted`, `faint` | Text, quieter text, the quietest (hints, times, icons) |
| `line`, `line-soft`, `hover`, `press`, `select` | Borders, soft dividers, a row under the pointer, the side bar's row in front, selected text |
| `brand`, `on-accent` | The accent (what is on or at work), text on it |
| `warn`, `warn-soft`, `bad`, `info`, `plan`, `add`, `del` | Warnings, errors, renamed files, keywords, added and removed lines |
| `code-<kind>` | Code: `text`, `comment`, `meta`, `keyword`, `control`, `definition`, `modifier`, `string`, `regexp`, `literal`, `null`, `name`, `attribute`, `function`, `call`, `type`, `namespace`, `tag`, `operator`, `punctuation`, `heading`, `emphasis`, `link`, `inserted`, `deleted`, `gutter`, `gutter-active`, `active-line`, `cursor`, `match`, `match-line`; `code-meta-style` and `code-attribute-style` are `italic` or `normal` |
| `term-0` … `term-15`, `term-bg`, `term-fg`, `term-cursor`, `term-select` | The terminal's sixteen colors, background, text, cursor and selection |

An agent's custom color (set from its Settings page, Avatar in the side bar, or by telling the main
agent "make scout blue") applies only to its avatar across all themes. In the same spot,
**Initials** lets you put one or two characters (`initials`) on the avatar instead of the first
letter of its name, without changing the name itself.

## Environments: another local home or another machine

The app can switch between multiple pine daemons on this computer (each with its own `--home`
folder) as well as a pine running on any machine you reach over SSH. Each window picks its own
pine, shown at the bottom of the side bar as the version number on your primary home (`0.23.0`),
the home folder's name on another local home (`work`), or the machine's name remotely (`server`).
Hover it for the full label (`pine 0.23.0 · started here`, `pine 0.23.0 · work`,
`pine 0.23.0 · server`). `pine --ssh <host>` works the same way for the terminal UI
([tui.md](tui.md#the-pine-of-another-machine)), and on Windows this is also how you reach pine in
WSL ([operations.md](operations.md), "On Windows").

Other pine daemons already running on this computer with different `--home` folders (the same ones
`pine list` shows) appear automatically under **Running on this Mac** / **Running on this computer**
in the side bar switcher, Settings > Environments, and the command palette. You can switch straight
to one, open it in a new window, or **Save** it to keep it in your list even when it isn't running.
All local tools (terminal, Run buttons, folder picker, Show in Finder) stay available on another
local home.

| What | How |
|---|---|
| Switch to a running local pine | Pick it under **Running on this Mac** / **Running on this computer** in the side bar's foot, Settings > Environments, or the palette — no setup needed |
| Save a local home folder | Click **Save** beside a running local pine, or choose a folder under **Local home folder** in Settings > Environments. Each home must use its own `http.port` in `pine.json` to run side by side |
| Add a machine | In Settings > Environments, the host as typed after `ssh` (`server`, `user@server`, a name from `~/.ssh/config`), then Add. Options, spaces and `;` are refused |
| Use another pine | Pick it in the side bar's foot, Use in Settings > Environments, or "Use the pine on …" / "Use the pine in …" in the palette. Only that window switches; **Open in new window** (or `⌘`-click) opens it in its own |
| Switch back | The pine you left keeps working; its approvals and notices wait until a window uses it |
| Connecting, or not reached | Paired reloads and machine switches from an open workspace open into the workspace shell with skeleton placeholders and a live "connecting to `<host>`" indicator until agents and tabs load. If unreachable, the gate shows ssh's reason with Try again and Use this Mac (and Disconnect where offered). Switching from the gate stays on the gate's connecting screen until the machine is reached |
| Agents that do not load | "Could not load the agents on <host>", the reason, Try again and the machine list |
| Forget a machine | Forget on its line; if it is open in another window, **Close the window and forget** |
| Disconnect | Web client only: logs out of the machine in use but keeps it and its host key, unlike Forget. In the machine menu, Settings > Environments and the first screen |
| Quitting | Ends every connection. A pine the app started remotely stops; one already running there goes on |

A single SSH connection starts `pine service` remotely and forwards a local port to that daemon.
The control API stays closed to the network, its token never leaves the app, and dropped
connections reconnect automatically.

| Needs | |
|---|---|
| A key, not a password | The app cannot type a password: use a key in `ssh-agent` (`ssh-add`), or an SSH that signs you in itself (Tailscale SSH) |
| A machine ssh knows | Connect once from a terminal (`ssh user@server`) and accept its key |
| A pine with `pine service` | `pine update` there if it is older |
| A pine home there | `pine init` on that machine first |

When you're connected to another machine's pine, conversation folders are typed as remote paths
(folder drops and Show in Finder aren't available). The terminal and Run aren't offered either,
since they're local shells, and the browser runs remotely so `localhost:3000` points to that
machine. Settings > General still applies to this app and this computer's pine. Opening a folder
from Finder (`Pine <folder>`), opening a `pine://pair` link, or clicking **Add a Device…** in the
Dock always targets the last local window or opens a new one.

**A machine you added is missing.** The app stores your machines, windows, tabs, and layout in
`prefs.json` (on macOS, `~/Library/Application Support/Pine`). If the file can't be read, Pine
moves it to `prefs.json.unreadable` rather than overwriting it. `prefs.log` next to it says when
and why a machine was dropped (forgotten, or missing an SSH host).

## Browser access: a browser with no SSH to set up

Browser access lets a phone, tablet, or another computer use this computer's pine from a browser or
the mobile Pine app without setting up SSH. Scan a QR code on this computer, click Allow, and
you're straight into your conversations; after that it reconnects on its own. Both sides talk peer
to peer, and the service in between only introduces them. The app labels this computer "This Mac"
on macOS and "This computer" elsewhere. For the browser side, see
[web.md](web.md#a-computer-paired-by-qr-code-a-browser-with-no-ssh-to-set-up).

### From a phone without SSH

Both the mobile Pine app and a phone browser pair using the same QR code. On an iPhone, Safari
offers to hand off to the app; on Android, scanning opens the browser to pair directly, or you can
paste the link into the app ([mobile.md](mobile.md#pairing-with-a-computer-that-runs-the-pine-app)).
On the same Wi-Fi, you don't even need a code: while **Visible on this network** is on, the phone
app lists this computer under "On this network" so a single tap sends a pairing request, and the
phone shows up here by name ("Pine on Pixel 9").

### Pairing a device

You'll find these controls in Settings > Browser access under This Mac (or This computer elsewhere)
whenever the window is connected locally. Until you turn it on, the app doesn't contact any
service, broadcast on your network, or accept incoming connections.

| What | How |
|---|---|
| `Browser access` | The switch. On: the app waits at the service for paired devices while Pine is open. Off: no service, nobody in, devices kept. The badge says waiting, off, or service unreachable (it retries) |
| `Open Pine at login` | Offered when you first switch on, so this computer is reachable after a restart (awake, Pine open) |
| `Service address` | Where browsers open the web client and find this computer. Default `https://pine-main.drcmda.workers.dev`, or your own deployment ([web.md](web.md#deploying-it)). Changing it means pairing again |
| `Add a device` | Here, **Add a Device…** in the Pine menu (File elsewhere), `⇧⌘D`, the Dock, or `device` in the palette. A QR code (Copy link for a computer without a camera) that works once, for two minutes, until the dialog closes; New code makes another, five wrong codes close it |
| `Allow` and `Refuse` | The asking device is named ("Chrome on Android") with four digits it shows too: Allow only if they match. The question is a toast in the window, and a notification while it is behind. Refuse, two minutes without an answer, or a leaving device keep nothing. A notification names each device added |
| `Devices` | Each device, when paired and last connected, and "connected now" with how (same network, direct, or relayed) |
| `Remove` | Removes a paired phone, tablet or computer so it can no longer reach this Mac or PC: its connection is cut at once and its key refused. Add it again to use it |

### Without scanning a code

A phone app on the same network finds this computer and asks; a browser on this computer opens Pine
by a link. Either way you compare four digits and press Allow.

| What | How |
|---|---|
| `Visible on this network` | On by default. While browser access is on, the app announces this computer on the local network (Bonjour) so a phone app on the same Wi-Fi can ask without a code. The announcement carries the start of the key fingerprint, never the computer's name. Off: nothing announced, such requests refused; Add a device still works |
| `Requests without a code` | Only from the same network, one at a time. A request that ends without your yes blocks others for 30 seconds; three in ten minutes pause visibility for an hour ("Visibility paused after 3 refusals", **Turn on now**). Refused requests are never shown |
| `pine://pair` | What "Open Pine on this computer" in the web client opens. With browser access on, the app opens a pairing in your default browser and shows its code in the Add a device dialog; off, nothing happens. Nothing is kept without Allow. It names the web client's address; the app pairs through it only with `Test services` on, for a preview, and through `Service address` otherwise |

### For contributors

Set apart and marked sensitive at the bottom of Settings > Browser access: options you'll only need
when testing pine itself.

| What | How |
|---|---|
| `Test services` | Off by default, at the end of Settings > Browser access, marked sensitive. On: a preview of pine's web client (a pull request's `https://pine-pr-<number>.drcmda.workers.dev`, `https://pine-next.drcmda.workers.dev`, or `http://localhost:<port>` and `http://127.0.0.1:<port>`) can ask this computer to pair through its own service. Pine waits there for that one pairing, then goes back to `Service address`, which never changes. The Add a device dialog and the device's request name the test service as a warning, and instead of comparing digits you type the four the device shows before Allow. Anyone who can open a pull request on pine's repository can publish such a preview: turn it on only to test pine itself, and off after |

### What a paired browser can do

| | |
|---|---|
| This computer's pine | Its conversations, tabs, settings and theme, even while the window uses another machine. Work started from the phone goes on when the phone locks |
| Nothing else | The app's own SSH server (not the system's) accepts only keys you allowed, never a password: no shell, file transfer, other port or machine |
| This computer's identity | The QR code carries this computer's key fingerprint and the device refuses any other key. The keychain keeps the key encrypted; without a usable keychain the switch stays off and says why |

The app stores these settings and paired devices itself, never inside pine's home.

### A relay server of your own, for a phone that cannot connect from mobile data

Some networks (especially mobile data) block direct peer-to-peer connections. You can configure
your own TURN relay server to bridge them; the project doesn't run one, so leave this blank if you
don't have one.

| What | How |
|---|---|
| `Relay server (TURN)` | Below the service address: `turn:host:port` over UDP (TCP and TLS, `turns:` or `?transport=tcp`, are refused), a user name and a password. A direct path still comes first, and devices need nothing. Devices using it are listed as relayed |
| The line under it | On save, the relay is tested at once: works, or why not (no answer, wrong user name or password, name not found). A failing one is still kept |
| What is kept | The password, encrypted and never shown again. Saving empty fields removes the relay; devices stay paired |

### When a paired device does not connect

| It says | What to do |
|---|---|
| "<name> does not answer" | This computer is asleep or off, Pine is closed, or browser access is off. The phone keeps trying |
| "no direct connection could be made from this network" | Try another Wi-Fi or mobile data, or set a `Relay server (TURN)` |
| "This browser is no longer known to <name>" ("This phone" in the mobile app) | It was removed here, or the browser's data was cleared. Add it again |
| The section says the service cannot be reached | The app is offline or the service address is wrong. The rest works |
| macOS asks whether a browser, or Pine, may find devices on the local network | Allow it, for direct connections and to be found on the same Wi-Fi; else pair with the code |
| Nothing finds this computer on the same Wi-Fi | Browser access and Visible on this network must be on and Pine open. Guest or office Wi-Fi that isolates devices shows nothing. Three refusals pause visibility for an hour |

## What the app is careful about

An answer can repeat what a web page told the agent, so the window treats agents' text as content,
never as a page of its own.

| | |
|---|---|
| The page has no token | The daemon's token stays in the app's main process, which makes every call; the page cannot reach files or programs |
| An answer is content | Drawn from markdown, cleaned of anything that acts or restyles: scripts, styles, forms, frames, svg, media tags, `javascript:` links. Small inline pictures (`data:` png, jpeg, gif, webp) show |
| A link says where it leads | The address shows beside a link whose words differ; only `http` and `https` open. A web address opens in the conversation's browser, a local one in your own browser. `⌘`-click or `⌥`-click opens any link in your own browser; the right click offers both and Copy Address |
| Nothing is fetched because an answer contains it | The window loads nothing from the web. A picture or sound at a web address is a line to click (`Load picture · https://…`), then fetched by the daemon through its guard against local addresses |
| What the page may ask the system for | Writing to the clipboard only: no camera, microphone, location, or reading the clipboard |
| Notifications | Shown only while no Pine window is focused. Text is stripped of control and directionality characters and markdown; approval buttons are attached only to pending plain approvals (never inputs, sign-in flows or "Always here" on critical/outside-content requests) |
| What the app asks the web | GitHub, for releases and updates. While browser access is on, its service, which introduces devices; conversations never pass through it |

The app doesn't read any of pine's files, configuration, or tokens directly; everything it knows
comes from the daemon.
