# Cleanup and storage

pine removes by itself what nobody needs any more, after a time you set. What an agent keeps in
its workspace is different: only the agent knows what it relies on. So the agent says which files
it no longer needs, the main agent agrees, and pine takes those once nothing has used them for a
while. Nobody has to be there for it.

## What goes by itself

pine tidies in the background on its own. `pine storage tidy` does it now.

| What | When it goes | Set by |
|---|---|---|
| A conversation nobody wrote in | After some days. Never: an agent's `main`, one that is pinned, in a group, open in a tab, subscribed to a source, scheduled, named as a route's session, or running a goal or swarm ([agents.md](agents.md#sessions)) | `cleanup.conversationDays` |
| What a sub-agent, or an agent handed a task, did step by step | Some days after it ended, or with the conversation that started it. Its answer stays in the conversation | `cleanup.runDays` |
| Files in an agent's temp folder (`$TMPDIR`) | Some days after they were last written. The output of a command that still runs in the background stays | `cleanup.scratchDays` |
| Caches in an agent's private home (npm, pnpm, pip, Go, a browser an agent installed, OS cache folders) | When they hold more than a number of megabytes: the ones written longest ago go first | `cleanup.cacheMb` |
| Files in workspace folders you named for an agent | Some days after they were last written | `cleanup.folders` |
| Saved design workspaces (`agents/<agent>/designs`) | Some days after their files were last modified. Workspaces open in a conversation are never removed | `cleanup.designDays` |
| Other files in a workspace | When the agent released them, the main agent agreed and nothing used them for a while ("Tidying a workspace") | `cleanup.tidy`, `cleanup.idleDays`, `cleanup.reviewDays` |
| What was tidied out of a workspace (`~/.pine/trash/<agent>`) | Some days after it was put there | `cleanup.trashDays` |
| Files an event source received (mail attachments, Telegram pictures, FTP uploads) | After some days, even when the source is stopped. Removing a source deletes its received files at once | `cleanup.receivedDays` |
| Events, pictures tools returned, copies of reset conversations, standalone one-off task records, answered questions | When they are older than the event log reaches back | `cleanup.eventDays` |
| pine's log (`data/pine.log`) | Its older half, when the file holds more than a number of megabytes | `cleanup.logMb` |
| A worktree no conversation works in | When its work is merged. One with work that is not merged is folded after some days | `cleanup.worktreeDays` |
| Folder states kept for `/undo` | When no message refers to them any more | Nothing to set |
| Which session of an ACP program a conversation had (`acp/<id>/sessions.json`) | Beyond the 200 most recent. The program keeps its own records in its home (`acp/<id>/home`) and removes them by its own rules ([acp.md](acp.md)) | Nothing to set |

An agent that is working is left alone: its temp files and caches are looked at the next time.

## Settings

Each number is a whole number of days or megabytes. `0` means never (for the trash: deleted at
once; for `idleDays`: no waiting). `cleanup.folders` takes whole days from `1` to `3650`.

| Setting | Default | What it says |
|---|---|---|
| `cleanup.conversationDays` | `7` | Days without a message after which a conversation is removed. |
| `cleanup.runDays` | `7` | Days the record of what a sub-agent did is kept after it ended. |
| `cleanup.scratchDays` | `7` | Days a temp file is kept after it was last written. |
| `cleanup.cacheMb` | `1024` | Most megabytes an agent's caches may hold. |
| `cleanup.tidy` | `auto` | How an agent's workspace is tidied: `auto` (without a question, what the agent released and nothing used for a while), `ask` (you confirm each list), `off` (never). |
| `cleanup.idleDays` | `14` | With `auto`: a file goes only when nothing wrote or used it for this many days. |
| `cleanup.trashDays` | `7` | Days a tidied file waits in pine's trash (`~/.pine/trash/<agent>`). `0`: deleted at once. |
| `cleanup.receivedDays` | `7` | Days a file an event source received is kept. A source's own `keepDays`, where it has one, comes first. |
| `cleanup.designDays` | `30` | Days an untouched design workspace in `agents/<id>/designs` is kept before automatic removal. `0`: keep forever. |
| `cleanup.folders` | none | For one agent only: folders of its workspace and after how many days a file there is deleted, e.g. `{ "audio": 2 }`. |
| `cleanup.protect` | none | For one agent only: files and folders of its workspace that nothing ever removes, e.g. `["projects", "contacts.csv"]`. |
| `cleanup.reviewDays` | `7` | For all agents only: every so many days pine has the main agent tidy the workspaces. `0`: never by itself. |
| `cleanup.worktreeDays` | `7` | For all agents only: days after which a worktree nobody works in is folded. `0`: it stays until you fold or discard it. |
| `cleanup.eventDays` | `30` | For all agents only: days the event log reaches back. |
| `cleanup.logMb` | `10` | For all agents only: most megabytes of the log file. |

The first nine hold for every agent, and an agent can have its own.

| Where | For all agents | For one agent |
|---|---|---|
| Telling the agent | Ask the main agent | Tell the agent itself ("keep your sound files 3 days, never touch projects"); it uses `cleanup` |
| The main agent | `set_setting` (`cleanup.cacheMb`) | `cleanup` with `agent` |
| The Pine app | Settings > General > Cleanup | Settings > Agents > the agent > Cleanup |
| A file | `"cleanup"` in `pine.json` | `"cleanup"` in `agents/<id>/agent.json` |
| A terminal | Edit the file | `pine agent update <id> --cleanup '{"conversationDays": 3}'` |

```json
{ "cleanup": { "conversationDays": 3, "tidy": "off", "folders": { "audio": 2, "exports": 14 } } }
```

That is an agent whose conversations go after three days, whose sound files and exports are
deleted by age, and whose other files nobody tidies away. Use `cleanup.folders` for what an agent
makes again and again and nobody needs for long: a voice agent's sound files, a reporting agent's
exports. Every file in such a folder is deleted for good once it is that old, whatever it is. A
folder that holds the agent's skills cannot be named, nor the whole workspace.

`limits.conversationDays` and `limits.eventRetentionDays` are the old names of
`cleanup.conversationDays` and `cleanup.eventDays`. They are still read.

## An agent's own cleanup

Every agent has the `cleanup` tool for itself. Tell it in your own words; it turns that into a call.

| What you say | What the agent does |
|---|---|
| "What do you clean up, and when?" | `cleanup` with nothing: what holds for it, and which values are its own |
| "Keep your conversations for a month" | `conversationDays: 30` |
| "Delete your sound files after 3 days" | `sweep: "audio: 3"` |
| "Never touch the projects folder" | `protect: ["projects"]` |
| "Clean up now" | `now: true`: what is due by its settings goes now |
| "Delete the old drafts" | `remove: ["drafts"]`: into pine's trash, now |

| Argument | What it does |
|---|---|
| `conversationDays`, `runDays`, `scratchDays`, `cacheMb`, `idleDays`, `trashDays`, `receivedDays`, `designDays` | A whole number, or `default` for your setting for all agents |
| `tidy` | `auto`, `ask`, `off` or `default` |
| `sweep` | Folders cleared by age, added or changed: `"audio: 3, exports: 14"` (whole days, `1`–`3650`) |
| `unsweep` | Folders to stop emptying by age |
| `protect` | Files and folders never removed, added |
| `unprotect` | Paths to protect no longer |
| `now` | Clean up now: old temp files, caches over the cap, folders cleared by age, old trash, conversations, sub-agent records and received files of the agent's sources that are due |
| `remove` | Files and folders of its own workspace, into pine's trash now |
| `agent` | Main agent only: do it for another agent |
| `review` | Main agent only: go through all workspaces now, in this conversation ("Tidying on request") |
| `dry` | With `review`: only show what would go and what would stay. Nothing is removed |
| `days` | With `review`: "unused for at least" for this time only, such as "files older than 2 days". Nothing is saved |

Calling `cleanup` with nothing only reads what holds, so it works in `plan` mode too. What keeps
things longer or protects them holds at once. What lets pine delete sooner (fewer days, a folder
cleared by age, tidying switched to `auto`, a path no longer protected, or `"default"` where the
default deletes sooner) is put to you: it reaches what the agent cannot delete itself, such as your
conversations and the files its sources received. `now` and `remove` also ask you in `manual` mode
or after the conversation has read outside content, and `remove` asks whenever `trashDays` is `0`
(since deletion is then permanent). In the review pine runs by itself, nobody is there, so any
change or action that needs your yes is refused.

A protected path stays whatever happens: no tidying takes it, a folder cleared by age keeps it,
and the agent cannot release or remove it. A folder can be cleared by age while a folder inside
it is protected (`sweep: "audio: 3"`, `protect: ["audio/intro"]`), but not be both itself.

`remove` is for the agent's own workspace, when you ask it to clean up: no waiting for files to
be unused, and it overrides what the agent said it keeps. Its own files and protected paths stay.
For another agent's files the main agent uses `clean_workspace` ("Tidying a workspace").

## Storage: what takes how much

| Where | What you get |
|---|---|
| `pine storage` | What pine's home holds: for each agent its conversations, sub-agent records, workspace, designs, trash, temp files and caches, with what goes by itself for it; pine's database and log; worktrees nobody works in |
| `pine storage tidy` | Runs the same full pass pine runs every six hours (conversations, runs, temp files, caches, swept folders, designs, trash, received files, worktrees, event log, tool pictures and log rotation) |
| `pine storage review` | Has the main agent go through the agents' workspaces with them now |
| `pine storage clear <agent> caches\|temp\|trash\|designs` | Empties one of an agent's places that hold nothing it relies on (or clears saved design workspaces) |
| `pine storage fold <folder>`, `pine storage discard <folder>` | A worktree nobody works in: keep its work on its branch and remove the folder, or drop both |
| Settings > Storage in the Pine app | The same, with Tidy now, Review workspaces, a Clear button per agent, and a Trash viewer (inspect files, Put back, Delete, Delete all) |
| `storage` (the main agent's tool) | The same list, for the agent to read when you ask about disk space |

## Tidying a workspace

A file in a workspace is taken away when four things hold. Nobody has to be asked, so it works
with nobody there.

1. **The agent itself said it can go.** It says so with `release_files`: `remove` for what it no
   longer needs, `keep` for what it relies on. pine notes that under the agent's name and deletes
   nothing. A name that is not in the workspace is told back and not noted.
2. **Every conversation that used it said it can go.** Only a conversation that worked with a file
   knows whether it still depends on it, pinned or not. A conversation of yours (not one an outside event started) that named the
   file in a tool call or an answer holds it until it says, itself or when pine asks it, that the
   file can go. If it uses the file again after that, it holds it again. A `keep` from any
   conversation keeps the file.
3. **The main agent agrees.** It looks at the workspace by name (`workspace_files`), with what pine
   knows about each file, and names what is to go (`clean_workspace`).
4. **Nothing has used the file for `cleanup.idleDays`.** pine looks at when it was last written,
   when a program last read it, and when the agent last named it in a tool call or an answer of a
   conversation that is kept. The agent's memory, instructions and schedules must not name it.
   What the agent does with a file in the run in which it releases it (looking at it to decide) is
   the review, not a use; anything before that run is a use, however shortly before.

How pine asks a conversation: `workspace_files` with `ask` has each conversation that used one of
the listed files — or a file inside a listed folder — answer in a copy of itself. The copy holds
everything said there, answers with `release_files` about the files that conversation used, and is
then gone. Nothing is added to the conversation, and its tab shows nothing new. A conversation
that is working then is asked next time, and at most 12 are asked at once, the most recently used
first. A copy of a conversation that read outside content counts as having read it too, so what it
releases goes only with your yes, unless the agent released the file elsewhere as well. `workspace_files`
with `ask` starts delegated runs, so it is blocked in `plan` mode.

A released folder means its old files. Each file in it is checked by itself: the old ones go, a
recent one stays, and so do protected paths, files marked `keep`, and files the agent's memory
names. So a voice agent can release `audio/` while keeping `audio/intro.mp3` and writing new sound
files there, even when its instructions name that folder.

What passes moves out of the workspace into pine's trash (`~/.pine/trash/<agent>/<path>`), where
it waits for `cleanup.trashDays` before permanent deletion. What fails stays, and the main agent is
told why.

### From workspace file to permanent deletion

Under `cleanup.tidy: "auto"` (the default), a workspace file is never deleted in one jump. Every
step below must take place in order before the bytes are permanently gone:

1. **Protected & built-in check** — The file must not be one of the agent's own files (`AGENTS.md`,
   `SOUL.md`, `TOOLS.md`, `MEMORY.md`), a skill folder, matched by `cleanup.protect`, or marked
   `keep` by the agent. The agent's `cleanup.tidy` must not be `off`, and the agent must not be
   actively running.
2. **The agent releases it (`release_files`)** — During a workspace review (weekly every
   `cleanup.reviewDays`, or started on demand), pine asks the agent to review its workspace and call
   `release_files` with `remove`. The release must come from a clean conversation — if it only
   came from a conversation tainted by outside content, automatic tidying refuses to remove it
   without your confirmation.
3. **Every kept conversation agrees** — Any kept conversation of yours that mentioned the file in a
   tool call or answer is asked in an ephemeral copy of itself. If any conversation still relies on
   the file, marks it `keep`, or uses it again afterwards, the file stays.
4. **The main agent selects it (`clean_workspace`)** — The main agent inspects the workspace by name
   (`workspace_files`) and proposes the exact path in `clean_workspace`. If `cleanup.tidy` is `ask`,
   pine stops here and presents the full list with sizes for your explicit yes or no.
5. **Idle & unreferenced gate (`cleanup.idleDays`)** — Under `auto`, pine checks that the file has
   not been written, read (ignoring bulk scans such as backups or search indexes), or named by the
   agent in any kept conversation for at least `cleanup.idleDays` (default 14 days), and that
   neither `MEMORY.md`, instructions, nor any schedule refers to it.
6. **Waiting in pine's trash (`~/.pine/trash/<agent>/...`)** — Only when all five gates pass does
   pine move the file out of the workspace into `~/.pine/trash/<agent>/<relative-path>` (for
   example `~/.pine/trash/coder/nonsense.png` or `~/.pine/trash/scout/document.pdf`). If a file with
   the same name is already in trash, pine numbers the new copy (`nonsense 2.png`). Metadata
   (when it was trashed and its original path) is kept in `data/trash.json`, leaving `~/.pine/trash`
   clean. Until `cleanup.trashDays` (default 7 days) expire, you can inspect or restore it in
   **Settings > Storage > Trash**. (Setting `cleanup.trashDays` to `0` skips trash and deletes at
   this step instead.)
7. **Permanent deletion** — Once an item has waited `cleanup.trashDays` in pine's trash, the next
   periodic tidy pass (at startup and every six hours, or when you run **Tidy now** / `pine storage tidy`)
   permanently deletes it from disk. You can also permanently delete one item or empty all trash
   early in **Settings > Storage > Trash** or with `pine storage clear <agent> trash`.

Two explicit paths skip the idle wait (steps 2–5) when you ask for them directly:

- **`cleanup.folders`** — folders you explicitly configure to sweep by age delete files older than
  the configured days directly during the periodic tidy pass (still respecting `cleanup.protect` and
  skill folders).
- **Direct removal (`cleanup` with `remove`, or `clean_workspace` with `ask: true`)** — when you ask
  an agent to delete specific files right now, they still move to `~/.pine/trash/<agent>/...` for
  `cleanup.trashDays` (unless `trashDays` is `0`, in which case pine asks your confirmation first).

### Pine's trash (`~/.pine/trash`)

Trashed workspace files from every agent live together under `~/.pine/trash/<agent>/...` instead of
inside each workspace, so workspaces stay clean while trashed files remain easy to browse or recover.

In the Pine app, **Settings > Storage > Trash** works like macOS Trash:

- **Inspect** any trashed file or folder in the built-in read-only viewer (text, code, images,
  video, audio; files holding secrets remain masked), or open `~/.pine/trash` in your file manager.
- **Put back** moves the item back to its original path in the agent's workspace (refusing to
  overwrite if a new file already exists there) and marks it `keep` so the next automatic review
  will not immediately trash it again.
- **Delete…** permanently deletes the selected item after confirmation.
- **Delete all…** permanently empties pine's trash (or the selected agent's trash when filtered)
  after confirmation.

Renaming an agent moves its folder under `~/.pine/trash/` along with it; removing an agent deletes
its trash folder as well (unless `keep_files` is set).

| Tool | Whose | What it does |
|---|---|---|
| `release_files` [`remove`] [`keep`] | Every agent | The agent says which files of its own workspace it no longer needs and which it relies on. It deletes nothing |
| `workspace_files` [`agent`] [`folder`] [`ask`] | The main agent | Lists a workspace by name with what pine knows of each entry. With `ask`, pine first has the agent go through its own files, and each of its conversations that used one of them answer in a copy of itself, with `release_files`. It reads no file. Its result counts as outside content, since a name can come from a web page or a mail |
| `clean_workspace` [`agent`] `remove` [`why`] [`ask`] [`dry`] [`days`] | The main agent | Takes the named files and folders out of a workspace. A name that is not there is refused, and nothing is removed. `dry` only shows what would go and what would stay. `days` replaces `idleDays` this time only; fewer days than the setting are put to you |
| `storage` | The main agent | What pine's home holds and what goes by itself |

What happens at `clean_workspace` is the agent's `cleanup.tidy`:

| `cleanup.tidy` | What happens |
|---|---|
| `auto` | Nobody is asked. Only what passes the four checks goes; the rest is left |
| `ask` | You see every name with its size and say yes or no. With nobody there the question runs out, and nothing is removed |
| `off` | Nothing is taken out of that workspace, by anyone |

With `ask: true` on `clean_workspace` the main agent puts a list to you also where tidying is
automatic, for a file the agent has not released. That is for when you are there and ask for it.
When a file the agent released stays only because it is too new, `clean_workspace` says so, and
with you there the main agent can put just those files to you (`ask`). In the weekly review, which
runs with nobody there, nothing waits for an answer: `ask`, `days`, and an agent whose
`cleanup.tidy` is `ask`, are refused at once and left for when you ask.

What always stays: the agent's own files (`AGENTS.md`, `SOUL.md`, `TOOLS.md`, `MEMORY.md`), its
skill folders, and what it said it relies on. An agent that is working is not tidied. What an agent
released in a conversation that had read outside content goes only with your yes.

### How pine knows a file is unused

It does not know. It has three signs, and a file counts as used at the latest of them.

| Sign | How far to trust it |
|---|---|
| Last written | Always there |
| Last read, as the system notes it | Linux notes a read about once a day. macOS notes only the first read after a file was written. A disk may be set up to note none. So it can show that a file was used, never that it was not. A program that reads most of a workspace within a few minutes (a backup, a copy, a search, the system's index) is not counted as a use |
| Last named by the agent in a tool call or an answer | Only for conversations that are kept (reading the newest 64 MB of very large transcripts). Generic nested filenames such as `index.html` or `output.json` match by their relative path rather than bare name. A sub-agent's reading, and what a removed conversation did, leave no trace |

That is why the agent has to release a file itself, and why the trash keeps it for a while.

### The weekly review

Every `cleanup.reviewDays` (7) pine has the main agent tidy the workspaces: it asks each agent
through `workspace_files` with `ask`, then calls `clean_workspace`. pine looks whether the review
is due when it starts and every hour, so a pine that was off for a week does it at the next start.
It counts from when it last ran, not from a fixed weekday.

Only agents with `cleanup.tidy` `auto` are gone through, and only if their workspace holds
something older than `idleDays` outside its own files, protected paths and folders already cleared
by age (`cleanup.folders`). With none, nothing runs and no model is called. What the review
did is a task of the main agent (`pine tasks`), and every removal is a line in the log.
`pine storage review` and Review workspaces in the app start one now in the same way, with you
there: an agent whose `cleanup.tidy` is `ask` is gone through too, and its list is put to you.
The next one by itself is `reviewDays` from then. `0` turns it off.

### Tidying on request

Ask the main agent ("clean up all the agents' files") and it goes through the workspaces in your
conversation (`cleanup` with `review`). Each agent's look at its own files is a delegated task
there, which you can open to read what it said. The main agent's answer names every agent it
left out and why: tidying off, an empty workspace, or nothing in it as old as `idleDays`. An
agent with nothing that old is not asked, since nothing of it could go.

You can also say:

| You say | What happens |
|---|---|
| "Show me what would go, don't delete" | `dry`: the agents go through their files, and the main agent lists what would go and what would stay. Nothing is removed. Say "go ahead" afterwards and it does it |
| "Clean up files older than 2 days" | `days: 2`: for this time only, a file nothing used for 2 days can go. It still has to be one the agent released. Fewer days than the setting are put to you as a list first. The setting stays as it was |
| "Remove those too" (after it said some are too new) | `clean_workspace` with `ask`: you see those files and say yes |

## Abandoned worktrees

When you remove a conversation that worked in a worktree (or held open sub-task worktrees), any
worktree whose work is merged and clean goes with it. Any worktree that holds unmerged commits or
uncommitted changes stays in your repository, and pine tells you once. From then on:

- When its work is merged and nothing is open in it, pine removes it at the next tidying.
- After `cleanup.worktreeDays` (7) pine folds it: what is open is committed on its branch
  (`pine/<name>`, never auto-staging untracked symlinks), the folder is removed, the branch stays.
  Its work is never dropped.
- You fold or discard one yourself in Settings > Storage, or with `pine storage fold` and
  `pine storage discard`.

Open sub-task worktrees (`worktree` on `subagent` or `delegate`) belong to their conversation while
it lives and stay on disk without auto-committing so the conversation can inspect, re-enter or
remove them (`remove_worktree`). Once a sub-task worktree's commits are merged into its base and
its working tree is clean, pine removes it at the next tidying. If the conversation is removed
first, any unmerged sub-task worktree becomes abandoned and follows the rules above.

A worktree under `.pine/worktrees` that this pine did not leave itself (another pine's that works
in the same repository, or one from an older version) is listed, and no rule removes it: only you
fold or discard it.

An unowned sub-agent worktree left behind by an older pine is folded at the next start: its work is
committed on its branch (skipping untracked symlinks) and the folder removed. A detached sub-agent
branch (`pine/<name>-sub`) is deleted once your repository has merged it.

## What pine does not remove

- A protected path (`cleanup.protect`).
- A file in a workspace that its agent has not released, or that something still uses.
- Anything in a folder you opened for a conversation.
- The work in a worktree: folding keeps it on its branch.
- The system's temp folder (`/tmp`), which an agent may write when `sandbox.sharedTmp` is on.

## Problems

| What you see | What to do |
|---|---|
| A conversation is gone | It was unused for `cleanup.conversationDays`. Pin or group what you keep, or give the agent a larger number |
| An agent downloads the same packages again and again | Its caches go over `cleanup.cacheMb`. Raise it for that agent |
| A file an agent needs was tidied away | Open **Settings > Storage > Trash** and click **Put back** (or move it back from `~/.pine/trash/<agent>/`). **Put back** automatically marks the file `keep` so automatic tidying will not re-trash it; if you moved it back manually, have the agent call `release_files` with `keep` or note it in `MEMORY.md` |
| Nothing is ever tidied out of a workspace | The agent has released nothing, or its `cleanup.tidy` is `ask` or `off`. Ask the main agent to tidy that workspace and read why it left each file |
| The agent released files but they stayed | They are newer than `idleDays`. Ask the main agent to remove them anyway (it asks you with the list), or to clean up with a number of days ("older than 2 days") |
| A cleanup skipped some agents | Nothing in their workspace was as old as `idleDays`, so nothing could go. The main agent's answer names each one and why |
| I do not want an agent's files touched | Set its `cleanup.tidy` to `off`, or tell it to protect what matters (`protect`) |
| `clean_workspace` refuses a name | It is not in the workspace as written. The main agent has to name files exactly as `workspace_files` lists them |
| A sub-agent's steps cannot be opened any more | Its record is older than `cleanup.runDays`. Its answer is still in the conversation |
