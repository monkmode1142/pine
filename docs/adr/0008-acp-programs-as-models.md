# 0008: ACP programs as models

Status: accepted.

## Context

Some plans can be used outside the vendor's own apps only through the vendor's own program: Google
allows its AI Pro and Ultra plans through Antigravity or Gemini CLI, run unchanged, over the Agent
Client Protocol (ACP) or headless, and not as the model of another program's loop through a token
taken out of it. Anthropic has not said where a Claude plan may be used. Several of these programs
speak ACP (Antigravity, Gemini CLI, Claude Code through its adapter, Codex through its adapter), and
the ACP Registry lists where each is downloaded.

## Decision

**A provider, not a second agent loop.** An ACP program is registered as a provider of pi's model
runtime. A conversation on it keeps everything a conversation has (its session file, the gate, the
sandbox, events, boards, sub-agents, swarms, undo, every UI), and nothing of pine asks which kind
of model it runs on. The program's loop and pi's are lined up step by step: a call of one of pine's
tools, which the program reaches over an MCP server of pine's, ends pi's step, pi runs it through
the gate, and its result answers the call.

**The program's own tools are off.** pine offers it no file system and no terminal and refuses every
permission it asks for, so what it does in the world is a call of pine's tools, which the owner's
modes and approvals hold. Turning them on inside the conversation's sandbox is possible later.

**A sandbox in every mode.** The program is another vendor's code with network access. It runs
behind pine's sandbox with roots of its own: its folder, its home, nothing of pine's or the owner's.
Where pine has no sandbox, it is not run.

**The owner's hand only.** Installing, signing in and removing are `pine acp` and the control API;
no agent has a tool for them. A download is checked against the registry's sha256 before it is
unpacked. A local binary (`--local <path>`, outside pine's home and agent workspaces) is copied into
pine's home, hashed (with its macOS code signature verified when signed), and keeps the program's
existing sign-in with no registry checksum.

## Consequences

- One process per program for all conversations, stopped when idle; a few hundred MB while it runs.
- A step is slower than a direct model call: the program adds its own work.
- After a restart or an undo, the program hears the conversation again as text (what was said and
  which tools were called), not its own earlier context.
- Whether a plan may be used this way is the vendor's call. The manual and the install dialog say so.
