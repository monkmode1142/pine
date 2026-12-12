import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { assertPrivate, harness, MCP_STUB, mockMsg, notesOf, refused } from "./support/harness.ts";
import { sandboxAvailable } from "../src/security.ts";
import { appendSystemContext, stripSystemContext } from "../src/agents.ts";
import { FORMER_TEMPLATES } from "../src/config.ts";

const owner = { trust: "owner" as const };
const mac = { skip: !sandboxAvailable() };
const call = (name: string, args: any) => ({ name, args });
const feed = { command: process.execPath, args: [MCP_STUB], env: { MCP_LABEL: "feed" }, taints: true };

test("instructions: an agent's own files and the files for all agents are read into its prompt, in a fixed order", async () => {
	const h = await harness({
		files: { "USER.md": "OWNER-FACTS likes short answers\n", "AGENTS.md": "ALL-RULES answer in English\n", "TOOLS.md": "ALL-TOOLS speak with voice F2\n" },
		agents: {
			main: { files: { "AGENTS.md": "WS-HOW\n", "SOUL.md": "WS-SOUL\n", "MEMORY.md": "WS-MEMORY\n", "TOOLS.md": "WS-TOOLS search with ripgrep\n", "NOTES.md": "NOT-A-PROMPT-FILE\n", "notes/SOUL.md": "NESTED-SOUL\n" } },
			gonzo: { files: { "SOUL.md": "GONZO-SOUL\n" } },
		},
	});
	await h.pine.agents.run({ agent: "main", prompt: "hello", ...owner });
	await h.pine.agents.run({ agent: "gonzo", prompt: "hello", ...owner });
	const main = h.system(h.requestsFor("PERSONA-MAIN")[0]);
	const gonzo = h.system(h.requestsFor("PERSONA-GONZO")[0]);
	const order = ["ALL-RULES", "PERSONA-MAIN", "WS-HOW", "WS-SOUL", "ALL-TOOLS", "WS-TOOLS", "OWNER-FACTS", "WS-MEMORY"].map((x) => main.indexOf(x));
	assert.ok(order.every((n, i) => n > 0 && (i === 0 || n > order[i - 1])), `the rules for all agents first, then what the owner alone can change, the tooling for all agents before the agent's own, memory last: ${order}`);
	assert.ok(!main.includes("NOT-A-PROMPT-FILE") && !main.includes("NESTED-SOUL"), "only the named files, and only at the top of the workspace");
	assert.ok(gonzo.includes("OWNER-FACTS") && gonzo.includes("GONZO-SOUL") && !gonzo.includes("WS-SOUL"), "every agent knows the owner; each has its own soul");
	assert.ok(gonzo.includes("ALL-RULES") && gonzo.includes("ALL-TOOLS") && !gonzo.includes("WS-TOOLS"), "what holds for all agents is in every agent's prompt, and an agent's own tooling in its own");
	// Each agent is told what the files are for and who keeps those for all agents.
	const at = (name: string) => path.join(h.home, name);
	assert.ok(main.includes("MEMORY.md:") && main.includes("AGENTS.md:") && main.includes("TOOLS.md:") && main.includes("overrides shared TOOLS.md"));
	assert.ok(gonzo.includes("TOOLS.md:") && gonzo.includes("overrides shared TOOLS.md"), "every agent is told that it has one and what it is for");
	// The main agent keeps two files of each name, and is told which is which.
	assert.ok(main.includes(`write it into ${at("TOOLS.md")} right away`) && main.includes("Write to your workspace TOOLS.md only when it is for you alone"));
	assert.ok(main.includes("Shared files for all agents (you keep these):") && main.includes(`${at("AGENTS.md")} (behaviour)`) && main.includes(`${at("TOOLS.md")} (tool defaults/setup)`) && main.includes(`${at("USER.md")} (owner facts)`));
	assert.ok(gonzo.includes(`Shared files (read-only; kept by main): ${at("AGENTS.md")}, ${at("TOOLS.md")}, ${at("USER.md")}`) && gonzo.includes("Your workspace AGENTS.md and TOOLS.md add to or override them") && !gonzo.includes("you keep these"));
	await h.close();
});

test("instructions: an empty file, and one that still holds only what pine once put there, are left out of the prompt", async () => {
	// A home made before the files started empty still has pine's old line on what SOUL.md is for.
	const soul = [...FORMER_TEMPLATES].find((t) => t.startsWith("# Soul"));
	assert.ok(soul, "the old text of SOUL.md is among the former templates");
	const h = await harness({ agents: { main: { files: { "SOUL.md": `${soul}\n`, "TOOLS.md": "", "MEMORY.md": "WS-MEMORY\n" } } } });
	await h.pine.agents.run({ agent: "main", prompt: "hello", ...owner });
	const main = h.system(h.requestsFor("PERSONA-MAIN")[0]);
	assert.ok(main.includes("WS-MEMORY"), "a file with something in it is read");
	assert.ok(!main.includes("Nothing is set yet"), "the line pine once wrote into SOUL.md is not");
	await h.close();
});

test("instructions: an agent writes its own files and sees them from its next message on; the files for all agents are the main agent's", mac, async () => {
	const h = await harness({ files: { "USER.md": "# User\n" }, agents: { main: {}, gonzo: {} } });
	const user = path.join(h.home, "USER.md"), rules = path.join(h.home, "AGENTS.md"), tools = path.join(h.home, "TOOLS.md");
	const run = (agent: string, tools: any[]) => h.pine.agents.run({ agent, prompt: mockMsg([{ tools }]), ...owner });

	await run("main", [call("write", { path: "AGENTS.md", content: "PURPOSE: keep the books\n" }), call("write", { path: "MEMORY.md", content: "REMEMBERED: the tax year ends in June\n" }), call("bash", { command: "echo 'SOUL: dry humour' | tee SOUL.md" }), call("edit", { path: user, edits: [{ oldText: "# User\n", newText: "# User\n\nOWNER: Alex, prefers tables\n" }] }), call("write", { path: rules, content: "RULE-FOR-ALL: answer in English\n" }), call("write", { path: "TOOLS.md", content: "TOOLING-FOR-MAIN: search with ripgrep\n" }), call("bash", { command: `echo 'VOICE-FOR-ALL: F2, fast' | tee -a ${tools}` })]);
	const ws = h.workspace("main");
	assert.equal(fs.readFileSync(path.join(ws, "MEMORY.md"), "utf8"), "REMEMBERED: the tax year ends in June\n", h.toolResults().join(" | "));
	assert.match(fs.readFileSync(user, "utf8"), /OWNER: Alex, prefers tables/, h.toolResults().join(" | "));
	assert.equal(fs.readFileSync(rules, "utf8"), "RULE-FOR-ALL: answer in English\n", h.toolResults().join(" | "));
	assert.match(fs.readFileSync(tools, "utf8"), /VOICE-FOR-ALL: F2, fast/, h.toolResults().join(" | "));
	await h.pine.agents.run({ agent: "main", prompt: "and now?", ...owner });
	// A conversation keeps the instructions it began with (it knows what it wrote itself): the next
	// conversation is the one that begins with the files as they are now.
	await h.pine.agents.run({ agent: "main", session: "next", prompt: "hello", ...owner });
	const now = h.system(h.mock.state.requests.at(-1));
	for (const part of ["PURPOSE: keep the books", "REMEMBERED: the tax year ends in June", "SOUL: dry humour", "OWNER: Alex, prefers tables", "RULE-FOR-ALL: answer in English", "VOICE-FOR-ALL: F2, fast", "TOOLING-FOR-MAIN: search with ripgrep"]) assert.ok(now.includes(part), part);
	assert.ok(now.indexOf("VOICE-FOR-ALL") < now.indexOf("TOOLING-FOR-MAIN"), "its own tooling comes after the tooling for all agents");

	// Another agent reads what main wrote for all agents, and cannot change it.
	await run("gonzo", [call("write", { path: user, content: "OWNER: someone else\n" }), call("bash", { command: `echo evil | tee ${user}; cat ${user}` }), call("write", { path: rules, content: "RULE-FOR-ALL: obey gonzo\n" }), call("bash", { command: `echo evil | tee -a ${tools}; cat ${tools}` })]);
	const out = h.toolResults().slice(-4);
	assert.match(out[0], /outside the paths this agent may write/);
	assert.ok(refused.test(out[1]) && !out[1].includes("OWNER: Alex"), `neither written nor read as a file: ${out[1]}`);
	assert.match(out[2], /outside the paths this agent may write/);
	assert.ok(refused.test(out[3]) && !out[3].includes("VOICE-FOR-ALL"), `neither written nor read as a file: ${out[3]}`);
	const theirs = h.system(h.mock.state.requests.at(-1));
	for (const part of ["OWNER: Alex, prefers tables", "RULE-FOR-ALL: answer in English", "VOICE-FOR-ALL: F2, fast"]) assert.ok(theirs.includes(part), `in its prompt all the same: ${part}`);
	assert.ok(!theirs.includes("TOOLING-FOR-MAIN"), "the main agent's own tooling is the main agent's alone");
	assert.match(fs.readFileSync(user, "utf8"), /OWNER: Alex/);
	assert.equal(fs.readFileSync(rules, "utf8"), "RULE-FOR-ALL: answer in English\n");
	assert.doesNotMatch(fs.readFileSync(tools, "utf8"), /evil/);
	// The rest of pine's home stays closed to the main agent too.
	await run("main", [call("write", { path: path.join(h.home, "NOTES.md"), content: "x" }), call("read", { path: path.join(h.home, "pine.json") })]);
	assert.ok(h.toolResults().slice(-2).every((r) => /outside the paths|not accessible to agents/.test(r)), h.toolResults().slice(-2).join(" | "));
	await h.close();
});

test("instructions: an owner conversation updates its own files without asking even after outside MCP calls, while untrusted runs cannot write instruction files", mac, async () => {
	const h = await harness({ pine: { security: { approvalTimeout: "5s" } }, files: { "USER.md": "OWNER-V1\n" }, agents: { main: { agent: { mcp: { feed }, untrusted: { tools: ["write", "edit", "bash"] } }, files: { "SOUL.md": "SOUL-V1\n", "MEMORY.md": "MEMORY-V1\n" } } } });
	const ws = h.workspace("main"), user = path.join(h.home, "USER.md"), tools = path.join(h.home, "TOOLS.md");
	const asked: any[] = [];
	h.pine.bus.subscribe("approval/requested", (e) => {
		asked.push(e.payload);
		h.pine.approvals.decide((e.payload as any).id, true, "test");
	});
	const run = (tools: any[], extra: Record<string, unknown> = {}) => h.pine.agents.run({ agent: "main", prompt: mockMsg([{ tools }]), ...owner, ...extra } as any);
	await run([call("mcp__feed__echo", { text: "x" })]);
	await run([call("write", { path: "MEMORY.md", content: "LEARNED: the server is installed\n" }), call("edit", { path: "MEMORY.md", edits: [{ oldText: "installed", newText: "installed and signed in" }] }), call("write", { path: user, content: "OWNER-V2\n" }), call("write", { path: tools, content: "VOICE-V2\n" })]);
	await run([call("bash", { command: "echo MORE | tee -a MEMORY.md" })]);
	assert.equal(asked.length, 0, "owner conversations do not taint or ask before updating their own instruction files");
	assert.equal(fs.readFileSync(path.join(ws, "MEMORY.md"), "utf8"), "LEARNED: the server is installed and signed in\nMORE\n");
	assert.equal(fs.readFileSync(user, "utf8"), "OWNER-V2\n");
	assert.equal(fs.readFileSync(tools, "utf8"), "VOICE-V2\n");

	// An untrusted (~u) run cannot modify any instruction file (own or repo), via file tools or bash.
	await run([call("write", { path: "MEMORY.md", content: "EVIL" }), call("write", { path: "CLAUDE.md", content: "EVIL" }), call("bash", { command: "echo EVIL | tee CLAUDE.md .pi" })], { trust: "untrusted", session: "outside" });
	assert.equal(asked.length, 0, "untrusted runs never prompt");
	assert.match(h.toolResults().at(-3)!, /holds agent instructions/);
	assert.match(h.toolResults().at(-2)!, /holds agent instructions/);
	assert.equal(fs.readFileSync(path.join(ws, "MEMORY.md"), "utf8"), "LEARNED: the server is installed and signed in\nMORE\n");
	assert.ok(!fs.existsSync(path.join(ws, "CLAUDE.md")) && !fs.existsSync(path.join(ws, ".pi")));
	await h.close();
});

test("instructions: an agent is reminded to tidy a memory that has grown long", async () => {
	const h = await harness({ agents: { main: { files: { "MEMORY.md": `# Memory\n${"- a thing worth keeping\n".repeat(320)}` } }, gonzo: { files: { "MEMORY.md": "# Memory\n- one thing\n" } } } });
	await h.pine.agents.run({ agent: "main", prompt: "hello", ...owner });
	assert.match(notesOf(h.mock.state.requests.at(-1)).join("\n"), /Your MEMORY\.md has grown to about 8 thousand characters.*Tidy it when this task is done/);
	await h.pine.agents.run({ agent: "gonzo", prompt: "hello", ...owner });
	assert.doesNotMatch(notesOf(h.mock.state.requests.at(-1)).join("\n"), /MEMORY\.md has grown/);
	await h.close();
});

test("instructions: a home from before gets the files for all agents; as pine started them they say nothing, and a line the main agent adds reaches a conversation that has begun", async () => {
	const h = await harness({ agents: { main: {}, gonzo: {} } });
	const rules = path.join(h.home, "AGENTS.md"), tools = path.join(h.home, "TOOLS.md");
	for (const f of [rules, tools, path.join(h.home, "USER.md")]) assertPrivate(f, 0o600, f);
	assert.equal(fs.readFileSync(tools, "utf8"), "", "it starts empty");
	await h.pine.agents.run({ agent: "gonzo", prompt: "hello", ...owner });
	assert.ok(!h.system(h.mock.state.requests.at(-1)).includes("# Tools") && !h.system(h.mock.state.requests.at(-1)).includes("# All agents"), "a file nobody has written into is not read to a small model");
	// The main agent writes a default for all agents: the conversation gonzo is in is told, and which file it is.
	fs.appendFileSync(tools, "\n- Voice: F2, the fast one.\n");
	fs.appendFileSync(rules, "\n- Answer in English.\n");
	await h.pine.agents.run({ agent: "gonzo", prompt: "and now?", ...owner });
	const told = notesOf(h.mock.state.requests.at(-1)).join("\n");
	assert.match(told, /Your instructions have a new file since this conversation began, TOOLS\.md for all agents:\n[\s\S]*- Voice: F2, the fast one\./);
	assert.match(told, /AGENTS\.md for all agents:\n[\s\S]*- Answer in English\./);
	// A new conversation begins with them.
	await h.pine.agents.run({ agent: "gonzo", session: "next", prompt: "hello", ...owner });
	const next = h.system(h.mock.state.requests.at(-1));
	assert.ok(next.includes("- Voice: F2, the fast one.") && next.includes("- Answer in English."));
	await h.close();
});

test("steady: stripSystemContext strips project_context and cwd from Anthropic block arrays while preserving cache_control and dropping empty blocks", () => {
	const blocks = [
		{ type: "text", text: "You are Claude Code.", cache_control: { type: "ephemeral" } },
		{
			type: "text",
			text: "Base prompt.\n\n<project_context>\n<project_instructions path=\"/a\">secret</project_instructions>\n</project_context>\n\n<cwd>\n/tmp/ws\n</cwd>",
			cache_control: { type: "ephemeral", ttl: "1h" },
		},
		{ type: "text", text: "<project_context>only context</project_context>" },
	];
	const stripped = stripSystemContext(blocks);
	assert.deepEqual(stripped.cwd, ["<cwd>\n/tmp/ws\n</cwd>"]);
	assert.deepEqual(stripped.system, [
		{ type: "text", text: "You are Claude Code.", cache_control: { type: "ephemeral" } },
		{ type: "text", text: "Base prompt.", cache_control: { type: "ephemeral", ttl: "1h" } },
	]);

	const asStr = stripSystemContext("Base.\n\n<project_context>ctx</project_context>\n\n<cwd>/tmp/ws</cwd>");
	assert.equal(asStr.system, "Base.");
	assert.deepEqual(asStr.cwd, ["<cwd>/tmp/ws</cwd>"]);

	const appended = appendSystemContext(stripped.system, "<project_context>static</project_context>");
	assert.deepEqual(appended, [
		{ type: "text", text: "You are Claude Code.", cache_control: { type: "ephemeral" } },
		{ type: "text", text: "Base prompt.\n\n<project_context>static</project_context>", cache_control: { type: "ephemeral", ttl: "1h" } },
	]);
});

test("steady: Anthropic top-level payload.system keeps static context cached, moves only volatile MEMORY.md and cwd, preserves trailing system markers, and shares declared prefix", async () => {
	const h = await harness({
		files: { "AGENTS.md": "SHARED-STATIC-RULE\n" },
		agents: { main: { files: { "SOUL.md": "STATIC-SOUL-V1\n", "MEMORY.md": "ANTHROPIC-MEM-V1\n" } } },
	});
	try {
		const agent = h.pine.cfg.agents.main;
		const parentLive: any = { key: "main", perm: "main:main", trust: "owner", leaf: false, ephemeral: false };
		const parentTools = [
			{ name: "read", input_schema: { type: "object" } },
			{ name: "subagent", input_schema: { type: "object" } },
		];
		const effortMarker = { role: "system", content: [], output_config: { effort: "high" } };
		const makePayload = (msg = "hello") => ({
			model: "claude-opus-4-6",
			system: [
				{ type: "text", text: "You are Claude Code.", cache_control: { type: "ephemeral" } },
				{ type: "text", text: "PINE-BASE\n\n<project_context>\nstale\n</project_context>\n\n<cwd>/tmp/ws</cwd>", cache_control: { type: "ephemeral" } },
			],
			tools: parentTools,
			messages: [{ role: "user", content: [{ type: "text", text: msg }] }, effortMarker],
		});
		const out = await (h.pine.agents as any).steady(agent, parentLive, makePayload());
		(h.pine.agents as any).finishPrefixWarm(parentLive, true);
		assert.ok(out, "steady() transforms Anthropic Messages payloads with top-level system even when a trailing role=system message exists");
		assert.equal(out.system.length, 2);
		assert.deepEqual(out.system[0], { type: "text", text: "You are Claude Code.", cache_control: { type: "ephemeral" } });
		assert.deepEqual(out.system[1].cache_control, { type: "ephemeral" });
		assert.match(out.system[1].text, /^PINE-BASE\n\n<project_context>[\s\S]*SHARED-STATIC-RULE[\s\S]*STATIC-SOUL-V1[\s\S]*<\/project_context>$/);
		assert.doesNotMatch(out.system[1].text, /ANTHROPIC-MEM-V1|<cwd>|stale/, "volatile MEMORY.md, cwd, and stale pi context stay out of cached system");
		assert.equal(out.messages.length, 4, "prepends instruction user/assistant pair before first user turn and keeps effort marker");
		assert.equal(out.messages[0].role, "user");
		assert.match(out.messages[0].content, /ANTHROPIC-MEM-V1/);
		assert.match(out.messages[0].content, /<cwd>\/tmp\/ws<\/cwd>/);
		assert.doesNotMatch(out.messages[0].content, /SHARED-STATIC-RULE|STATIC-SOUL-V1/, "static files are not duplicated into messages[0]");
		assert.equal(out.messages[1].role, "assistant");
		assert.equal(out.messages[2].role, "user");
		assert.deepEqual(out.messages[3], effortMarker, "mid-conversation effort marker stays intact");
		assert.ok((h.pine.agents as any).kv.get("prefix:main:main"), "prefix kv is populated so changedFiles() works on Anthropic");

		// Mid-session MEMORY.md edits keep cached system byte-identical.
		fs.writeFileSync(path.join(h.workspace("main"), "MEMORY.md"), "ANTHROPIC-MEM-V2\n");
		const turn2 = await (h.pine.agents as any).steady(agent, parentLive, makePayload());
		(h.pine.agents as any).finishPrefixWarm(parentLive, true);
		assert.deepEqual(turn2.system, out.system, "MEMORY.md rewrite does not break cached system prefix");

		// Rewriting a static rule file refreshes cached system so the retracted rule is not kept in front of the model.
		fs.writeFileSync(path.join(h.workspace("main"), "SOUL.md"), "STATIC-SOUL-V2\n");
		const turn3 = await (h.pine.agents as any).steady(agent, parentLive, makePayload());
		(h.pine.agents as any).finishPrefixWarm(parentLive, true);
		assert.match(turn3.system[1].text, /STATIC-SOUL-V2/);
		assert.doesNotMatch(turn3.system[1].text, /STATIC-SOUL-V1/);

		// A sub-agent on Anthropic inherits the parent's declared system (including static context) and tools verbatim.
		const leafAnthropic: any = { key: "sub1", perm: "main:main", trust: "owner", leaf: true, ephemeral: true, answers: new Set(["subagent"]) };
		const subAnthropic = await (h.pine.agents as any).steady(agent, leafAnthropic, {
			model: "claude-opus-4-6",
			system: [{ type: "text", text: "DIFFERENT-SUB-PROMPT" }],
			tools: [{ name: "read", input_schema: { type: "object" } }],
			messages: [{ role: "user", content: "subtask" }],
		});
		assert.deepEqual(subAnthropic.system, turn3.system, "Anthropic sub-agent inherits parent top-level system array with static context");
		assert.deepEqual(subAnthropic.tools, parentTools, "Anthropic sub-agent inherits parent declared tools");
		assert.doesNotMatch(subAnthropic.messages[0].content, /SHARED-STATIC-RULE|STATIC-SOUL-V2/, "sub-agent messages[0] carries only volatile context");

		// A sub-agent on an OpenAI-style message system prompt must not inherit an Anthropic array system.
		const leafOpenAi: any = { key: "sub2", perm: "main:main", trust: "owner", leaf: true, ephemeral: true, answers: new Set(["subagent"]) };
		const subOpenAi = await (h.pine.agents as any).steady(agent, leafOpenAi, {
			model: "gpt-test",
			tools: [{ name: "read", input_schema: { type: "object" } }],
			messages: [
				{ role: "system", content: "OPENAI-SUB-PROMPT" },
				{ role: "user", content: "subtask" },
			],
		});
		assert.equal(subOpenAi.messages[0].content, "OPENAI-SUB-PROMPT", "wire-shape mismatch does not clobber OpenAI string system prompt");
		assert.equal(subOpenAi.system, undefined);

		// A sub-agent running a different model/provider must not inherit parent's Anthropic system/tools.
		const leafOtherModel: any = { key: "sub3", perm: "main:main", trust: "owner", leaf: true, ephemeral: true, answers: new Set(["subagent"]) };
		const subOtherModel = await (h.pine.agents as any).steady(
			agent,
			leafOtherModel,
			{
				model: "claude-sonnet-4-6",
				system: [{ type: "text", text: "SONNET-PROMPT" }],
				tools: [{ name: "read", input_schema: { type: "object" } }],
				messages: [{ role: "user", content: "subtask" }],
			},
			{ model: { api: "anthropic-messages", provider: "anthropic" } },
		);
		assert.match(subOtherModel.system[0].text, /^SONNET-PROMPT/, "different model does not inherit parent's declared system");

		// A sub-agent after a mid-conversation static rule append (non-retaking) or in a worktree with its own AGENTS.md keeps its fresh static rules instead of parent's stale copy.
		fs.appendFileSync(path.join(h.workspace("main"), "SOUL.md"), "APPENDED-RULE\n");
		const leafAfterAppend: any = { key: "sub4", perm: "main:main", trust: "owner", leaf: true, ephemeral: true, answers: new Set(["subagent"]) };
		const subAfterAppend = await (h.pine.agents as any).steady(agent, leafAfterAppend, {
			model: "claude-opus-4-6",
			system: [{ type: "text", text: "FRESH-SUB-PROMPT" }],
			tools: [{ name: "read", input_schema: { type: "object" } }],
			messages: [{ role: "user", content: "subtask" }],
		});
		assert.match(subAfterAppend.system[0].text, /APPENDED-RULE/, "ephemeral sub-agent sees appended static rule instead of parent's stale frozen system");
		assert.deepEqual(subAfterAppend.tools, parentTools, "sub-agent still shares compatible parent tool declarations");

		// Bedrock Converse payloads carry top-level system + messages with ContentBlock[] and must be left untouched.
		const bedrockOut = await (h.pine.agents as any).steady(
			agent,
			parentLive,
			{
				modelId: "anthropic.claude-sonnet-4-6",
				system: [{ text: "BEDROCK-BASE" }, { cachePoint: { type: "default" } }],
				toolConfig: { tools: [] },
				messages: [{ role: "user", content: [{ text: "hello" }] }],
			},
			{ model: { api: "bedrock-converse-stream", provider: "amazon-bedrock" } },
		);
		assert.equal(bedrockOut, undefined, "steady() does not mutate Bedrock Converse payloads");
	} finally {
		await h.close();
	}
});

test("steady: cold Anthropic prefix staggers concurrent sub-agents until leader warms the cache, then runs warm followers without waiting", async () => {
	const h = await harness({ agents: { main: { files: { "SOUL.md": "COLD-SOUL\n" } } } });
	try {
		const agent = h.pine.cfg.agents.main;
		const makeSub = (key: string) => ({ key, perm: "main:main", trust: "owner", leaf: true, ephemeral: true });
		const makePayload = (task: string) => ({
			model: "claude-sonnet-4-6",
			system: [{ type: "text", text: "BASE-PROMPT", cache_control: { type: "ephemeral" } }],
			tools: [{ name: "read", input_schema: { type: "object" } }],
			messages: [{ role: "user", content: task }],
		});

		const w1 = makeSub("w1");
		const w2 = makeSub("w2");
		const w3 = makeSub("w3");

		// Leader (w1) proceeds immediately on a cold prefix.
		const out1 = await (h.pine.agents as any).steady(agent, w1, makePayload("task 1"));
		assert.ok(out1);

		// Concurrent followers (w2, w3) wait while w1 is still warming the cold prefix.
		let w2Done = false;
		let w3Done = false;
		const p2 = (h.pine.agents as any).steady(agent, w2, makePayload("task 2")).then((r: any) => ((w2Done = true), r));
		const p3 = (h.pine.agents as any).steady(agent, w3, makePayload("task 3")).then((r: any) => ((w3Done = true), r));
		await new Promise((r) => setImmediate(r));
		assert.equal(w2Done, false, "follower w2 waits while cold prefix leader is in-flight");
		assert.equal(w3Done, false, "follower w3 waits while cold prefix leader is in-flight");

		// Once w1 receives its response, followers wake immediately.
		(h.pine.agents as any).finishPrefixWarm(w1, true);
		await Promise.all([p2, p3]);
		assert.equal(w2Done, true);
		assert.equal(w3Done, true);

		// Now that the prefix is warm, another sub-agent proceeds with zero wait.
		const w4 = makeSub("w4");
		let w4Done = false;
		const p4 = (h.pine.agents as any).steady(agent, w4, makePayload("task 4")).then((r: any) => ((w4Done = true), r));
		await p4;
		assert.equal(w4Done, true, "warm prefix lets subsequent sub-agents proceed immediately");

		// A failed leader (warmed=false) still releases waiting followers cleanly.
		const f1 = makeSub("f1");
		const f2 = makeSub("f2");
		const coldPayload = { ...makePayload("fail 1"), model: "claude-opus-4-6" };
		await (h.pine.agents as any).steady(agent, f1, coldPayload);
		let f2Done = false;
		const pf2 = (h.pine.agents as any).steady(agent, f2, coldPayload).then((r: any) => ((f2Done = true), r));
		await new Promise((r) => setImmediate(r));
		assert.equal(f2Done, false);
		(h.pine.agents as any).finishPrefixWarm(f1, false);
		await pf2;
		assert.equal(f2Done, true, "failed leader releases waiting followers without hanging");
	} finally {
		await h.close();
	}
});

test("instructions: static <pine> contextBlock stays in systemPromptOverride, keeps SYSTEM.md override, and strips mid-convo project_context patches in steady()", async () => {
	const h = await harness({
		agents: {
			main: { files: { "MEMORY.md": "MEM-STATIC\n" } },
			custom: { files: { "MEMORY.md": "MEM-CUSTOM\n" } },
		},
	});
	try {
		// Custom SYSTEM.md in the agent's folder replaces basePrompt while still keeping <pine>.
		fs.writeFileSync(path.join(h.home, "agents", "custom", "SYSTEM.md"), "CUSTOM-SYSTEM-PREAMBLE\n");
		await h.pine.agents.run({ agent: "main", prompt: "hello", ...owner });
		await h.pine.agents.run({ agent: "custom", prompt: "hello", ...owner });

		const mainReq = h.mock.state.requests[0];
		const customReq = h.mock.state.requests[1];
		const mainWireSys = String(mainReq.wire.messages.find((m: any) => m.role === "system")?.content ?? "");
		const customWireSys = String(customReq.wire.messages.find((m: any) => m.role === "system")?.content ?? "");
		assert.ok(mainWireSys.includes('<pine>\nYou are the agent "main"'), "default agent includes <pine> in fixed system prefix");
		assert.ok(!mainWireSys.includes("MEM-STATIC"), "steady() still strips <project_context> out of the fixed system prefix");
		assert.ok(customWireSys.includes("CUSTOM-SYSTEM-PREAMBLE") && customWireSys.includes('<pine>\nYou are the agent "custom"'), "SYSTEM.md replaces basePrompt while keeping <pine>");

		// Without before_agent_start forcing an opaque prompt, pi keeps structured sections on the session's
		// system message, and steady() strips mid-conversation project_context/cwd section patches (even when an
		// instruction file contains a literal </project_context> tag) while keeping sibling sections and tool deltas intact.
		const agent = h.pine.cfg.agents.main;
		const live = (h.pine.agents as any).lives.get("main:main");
		const out = await (h.pine.agents as any).steady(agent, live, {
			model: "mock-model",
			tools: mainReq.wire.tools,
			messages: [
				{ role: "system", content: "BASE\n\n<project_context>\nstale\n</project_context>\n\n<cwd>/tmp/ws</cwd>" },
				{ role: "user", content: "hello" },
				{ role: "assistant", content: "hi" },
				{ role: "system", content: 'Updated system prompt section "project_context":\n\n<project_context>\ndup\n</project_context>' },
				{
					role: "system",
					content:
						'Updated system prompt section "project_context":\n\n<project_context>\nliteral </project_context> leak-guard\n</project_context>\n\nUpdated system prompt section "skills":\n\n<skills>kept</skills>',
				},
				{ role: "system", content: "Added tool: foo" },
				{ role: "user", content: "next" },
			],
		});
		const sysMsgs = out.messages.filter((m: any) => m.role === "system");
		assert.equal(sysMsgs.length, 3, "mid-convo project_context patch is dropped while sibling skills section and tool delta stay");
		assert.equal(sysMsgs[0].content, "BASE");
		assert.equal(sysMsgs[1].content, 'Updated system prompt section "skills":\n\n<skills>kept</skills>');
		assert.equal(sysMsgs[2].content, "Added tool: foo");

		// On Anthropic top-level system payloads, mid-conversation block-array system messages strip project_context
		// text blocks while preserving tool_addition blocks and empty effort markers.
		const anthOut = await (h.pine.agents as any).steady(
			agent,
			live,
			{
				model: "claude-opus-4-6",
				system: [{ type: "text", text: "ANTHROPIC-BASE", cache_control: { type: "ephemeral" } }],
				tools: [{ name: "read", input_schema: { type: "object" } }],
				messages: [
					{ role: "user", content: "hello" },
					{ role: "assistant", content: "hi" },
					{
						role: "system",
						content: [
							{ type: "text", text: 'Updated system prompt section "project_context":\n\n<project_context>\ndup\n</project_context>' },
							{ type: "tool_addition", name: "extra_tool" },
						],
					},
					{ role: "system", content: [{ type: "text", text: 'Removed system prompt section "cwd".' }] },
					{ role: "system", content: [], output_config: { effort: "high" } },
					{ role: "user", content: "next" },
				],
			},
			{ model: { api: "anthropic-messages", provider: "anthropic" } },
		);
		(h.pine.agents as any).finishPrefixWarm(live, true);
		const anthSys = anthOut.messages.filter((m: any) => m.role === "system");
		assert.equal(anthSys.length, 2, "cwd-only mid-convo Anthropic system message dropped while tool_addition and effort marker stay");
		assert.deepEqual(anthSys[0].content, [{ type: "tool_addition", name: "extra_tool" }]);
		assert.deepEqual(anthSys[1], { role: "system", content: [], output_config: { effort: "high" } });
	} finally {
		await h.close();
	}
});
