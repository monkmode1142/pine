import assert from "node:assert/strict";
import { test } from "node:test";
import { harness, mockMsg, notesOf, textOf, until } from "./support/harness.ts";
import { applySetting, checkSetting } from "../src/admin.ts";

// Sub-agents an agent does not wait for (`subagent` with "wait": false, or the setting `never`): the
// conversation goes on, and when all of them have ended their answers come back as one message.

const owner = { trust: "owner" as const };
const users = (req: any) => req.body.messages.filter((m: any) => m.role === "user").map((m: any) => textOf(m.content));
const call = (name: string, args: any = {}) => ({ name, args });
const declared = (req: any) => JSON.stringify((req.body.tools ?? []).map((t: any) => t.function ?? t).find((t: any) => t.name === "subagent"));

test("sub-agents started without waiting answer later as one message in the same conversation", async () => {
	const h = await harness({ agents: { main: {} } });
	let released = false;
	h.mock.state.scripts.a = [{ until: () => released, text: "A-ANSWER" }];
	h.mock.state.scripts.b = [{ until: () => released, text: "B-ANSWER" }];
	const r = await h.pine.agents.run({ agent: "main", session: "s", prompt: mockMsg([{ tools: [call("subagent", { tasks: ["@@REF:a@@", "@@REF:b@@"], wait: false })] }, { text: "WENT-ON" }]), ...owner } as any);
	assert.equal(r.text, "WENT-ON", "the turn ends while the sub-agents work");
	assert.match(h.toolResult(/^Started/) ?? "", /^Started 2 sub-agents \(tasks #\d+, #\d+\)\. Their answers will arrive together/);

	// While they work, every turn of the conversation is told so.
	await h.pine.agents.run({ agent: "main", session: "s", prompt: "meanwhile", ...owner });
	assert.match(notesOf(h.mock.state.requests.at(-1)).join("\n"), /2 sub-agents you started without waiting are still at work/);

	released = true;
	await until(() => h.pine.tasks.list({ agent: "main", session: "s" }).some((t) => t.kind === "notify" && t.status === "done"), 5000, "the sub-agents' answer");
	const notes = h.pine.tasks.list({ agent: "main", session: "s" }).filter((t) => t.kind === "notify");
	assert.equal(notes.length, 1, "one message for both");
	assert.match(notes[0].prompt, /## Sub-task 1: done\nA-ANSWER\n\n## Sub-task 2: done\nB-ANSWER/);
	assert.equal(notes[0].meta.tainted, undefined, "owner conversations do not taint");
	assert.equal(notes[0].meta.label, "2 sub-agents answered");
	assert.ok(!String(notes[0].meta.body).includes("[answer of the sub-agents"), "a UI shows the answers, not pine's words to the agent");
	const last = users(h.mock.state.requests.at(-1));
	assert.ok(last.at(-1).includes("B-ANSWER") && last.includes("meanwhile"), "it arrived in the conversation that started them");
	assert.doesNotMatch(notesOf(h.mock.state.requests.at(-1)).at(-1) ?? "", /still at work/, "and the note about them is gone");
	await h.close();
});

test("the owner's setting decides whether an agent waits, and a change holds in a conversation that is already open", async () => {
	const h = await harness({ pine: { defaults: { subagentWait: "always" } }, agents: { main: {} } });
	h.mock.state.scripts.one = [{ text: "ONE-ANSWER" }];
	const set = (value: string) => applySetting(h.pine.cfg, checkSetting(h.pine.cfg, "defaults.subagentWait", value, []));

	// always: "wait": false is not followed, and the answer says why.
	await h.pine.agents.run({ agent: "main", session: "s", prompt: mockMsg([{ tools: [call("subagent", { tasks: ["@@REF:one@@"], wait: false })] }, { text: "ok" }]), ...owner });
	assert.match(h.toolResult(/Sub-task 1/) ?? "", /^Your owner set that you always wait for sub-agents: here are their answers\.\n\n## Sub-task 1: done\nONE-ANSWER/);
	const before = declared(h.mock.state.requests.find((q: any) => declared(q)));

	// never, set while the conversation is open: its next call goes on without being asked to.
	set("never");
	await h.pine.agents.run({ agent: "main", session: "s", prompt: mockMsg([{ tools: [call("subagent", { tasks: ["@@REF:one@@"] })] }, { text: "ok" }]), ...owner });
	assert.match(h.toolResult(/^Started/) ?? "", /\(Your owner set that you never wait for sub-agents\.\)$/);
	await until(() => h.pine.tasks.list({ agent: "main", session: "s" }).some((t) => t.kind === "notify" && t.status === "done"), 5000, "the answer");
	assert.equal(declared(h.mock.state.requests.at(-1)), before, "the setting changes no declaration: the model server's cache holds");

	// An agent's own setting comes before pine's.
	h.pine.cfg.agents.main.subagents.wait = "always";
	await h.pine.agents.run({ agent: "main", session: "s", prompt: mockMsg([{ tools: [call("subagent", { tasks: ["@@REF:one@@"] })] }, { text: "ok" }]), ...owner });
	assert.match(h.toolResults().find((x) => x.includes("Sub-task 1")) ?? "", /## Sub-task 1: done\nONE-ANSWER/);
	await h.close();
});

test("a run that outside content started is not offered to go on without its sub-agents", async () => {
	const h = await harness({ pine: { defaults: { subagentWait: "never" } }, agents: { main: { agent: { untrusted: { tools: ["read"], subagents: true } } } } });
	h.mock.state.scripts.one = [{ text: "ONE-ANSWER" }];
	await h.pine.agents.run({ agent: "main", prompt: mockMsg([{ tools: [call("subagent", { tasks: ["@@REF:one@@"] })] }]), trust: "untrusted" });
	const outside = h.mock.state.requests.find((q: any) => declared(q));
	assert.ok(!declared(outside).includes('"wait"'));
	assert.match(h.toolResult(/Sub-task 1/) ?? "", /^## Sub-task 1: done\nONE-ANSWER/, "with never set, it still waits");
	assert.ok(!h.pine.tasks.list({ agent: "main" }).some((t) => t.kind === "notify"));
	await h.close();
});

test("resetting the conversation or taking back the message stops sub-agents it did not wait for, and nothing comes back", async () => {
	const h = await harness({ agents: { main: {} } });
	let released = false;
	h.mock.state.scripts.slow = [{ until: () => released, text: "TOO-LATE" }];
	const start = async (session: string) => {
		const before = h.mock.state.requests.length;
		await h.pine.agents.run({ agent: "main", session, prompt: `GO ${mockMsg([{ tools: [call("subagent", { tasks: ["@@REF:slow@@"], wait: false })] }, { text: "ok" }])}`, ...owner });
		const child = h.pine.tasks.list({ agent: "main", limit: 100 }).find((t) => t.kind === "subagent" && t.status !== "cancelled")!;
		await until(() => h.pine.tasks.get(child.id)?.status === "running" && h.mock.state.requests.length > before + 2, 5000, "the sub-agent at work");
		return child.id;
	};

	const reset = await start("r");
	await h.pine.agents.resetSession("main", "r");
	await until(() => h.pine.tasks.get(reset)?.status === "cancelled", 5000, "the sub-agent stopped by the reset");

	const undone = await start("u");
	await h.pine.agents.undo("main", "u");
	// (Taken back with the message: its task is gone from the list, as the answers to it are.)
	await until(() => h.pine.tasks.get(undone)?.status !== "running", 5000, "the sub-agent stopped by the undo");

	// (The answer would be submitted in the same step that ended the last of them: it is there by now, or never.)
	released = true;
	assert.ok(!h.pine.tasks.list({ agent: "main", limit: 100 }).some((t) => t.kind === "notify"), "no answer comes back to either");
	await h.close();
});

test("sub-agents that were at work when pine stopped are answered for once after the start", async () => {
	const h = await harness({ agents: { main: {} } });
	let released = false;
	h.mock.state.scripts.slow = [{ until: () => released, text: "NEVER" }];
	await h.pine.agents.run({ agent: "main", session: "s", prompt: mockMsg([{ tools: [call("subagent", { tasks: ["@@REF:slow@@"], wait: false })] }, { text: "ok" }]), ...owner });
	const child = h.pine.tasks.list({ agent: "main", limit: 100 }).find((t) => t.kind === "subagent")!;
	await until(() => h.pine.tasks.get(child.id)?.status === "running", 5000, "the sub-agent at work");

	await h.restart();
	released = true;
	const notes = () => h.pine.tasks.list({ agent: "main", session: "s", limit: 100 }).filter((t) => t.kind === "notify");
	await until(() => notes().some((t) => t.status === "done"), 5000, "the answer after the start");
	assert.match(notes()[0].prompt, /## Sub-task 1: failed\ninterrupted by a daemon restart/, "what stopped it is said");
	await h.restart();
	assert.equal(notes().length, 1, "a second start says nothing again");
	await h.close();
});
