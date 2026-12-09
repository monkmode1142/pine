// What an agent asks its owner, without a window: an approval and its dialog, one put off and
// answered from the conversation, several at once, a value only the owner has, and a question,
// which is no approval and opens no dialog (test/support/page.ts). The dialog's own buttons call
// `decide`, `decideAll` and `closeAsking`; which request it shows is `asking`, and what it lists
// `together()`.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { sandboxAvailable } from "../../../src/security.ts";
import { mockMsg, textOf } from "../../../test/support/harness.ts";
import type { Tab } from "../../src/model.ts";
import { openPage, type Page } from "../support/page.ts";

const call = (name: string, args: Record<string, unknown>) => ({ name, args });
/** The owner listed bash under "approve": it asks in every mode, on every system. */
const ASKS = { agents: { main: { agent: { approve: ["bash"] } } } };
/** The requests of a tab that are open, in the order they came. */
const open = (tab: Tab) => [...tab.approvals.values()];
/** The tool calls of a conversation's work, each with how it ended. */
const calls = (tab: Tab) => tab.items.flatMap((i) => (i.t === "work" ? i.parts.flatMap((x) => (x.p === "tool" ? [[x.tool, x.status]] : [])) : []));
/** Whether the model was given a message of the owner's that says `words`, as the start of a turn. */
const heard = (p: Page, words: string) => p.h.mock.state.requests.some((r: any) => r.body.messages.at(-1)?.role === "user" && textOf(r.body.messages.at(-1).content).includes(words));

test("an approval denied from its dialog is closed as denied, the call fails, and the agent goes on", async (t) => {
	const p = await openPage(ASKS);
	t.after(() => p.close());
	const tab = p.tab();
	await p.until(() => tab.loaded, "the conversation to be read");
	await p.store.submit(tab, mockMsg([{ tools: [call("bash", { command: "echo never-ran" })] }, { text: "not run then" }], "run it "));
	await p.until(() => p.store.asking !== undefined, "the approval to be asked");
	const asked = tab.approvals.get(p.store.asking!)!;
	assert.deepEqual(p.store.together().map((r) => r.id), [asked.req.id], "the dialog is for this one request");
	assert.equal(p.store.waits(tab), true);
	await p.store.decide(asked.req.id, false);
	await p.until(() => p.answers().length === 1 && !tab.busy, "the answer after the no");
	assert.deepEqual(p.answers(), ["not run then"]);
	assert.equal(asked.state, "denied");
	assert.equal(p.store.asking, undefined);
	assert.equal(p.store.waits(tab), false);
	// The request stays in the conversation where it was asked, between the work before it and the work after.
	assert.ok(tab.items.includes(asked));
	assert.deepEqual(calls(tab), [["bash", "fail"]]);
});

test("an approval put off stays open in the conversation, is not asked again by itself, and is answered from there", async (t) => {
	const p = await openPage(ASKS);
	t.after(() => p.close());
	const tab = p.tab();
	await p.until(() => tab.loaded, "the conversation to be read");
	await p.store.submit(tab, mockMsg([{ tools: [call("bash", { command: "echo put-off-and-allowed" })] }, { text: "allowed from the line" }], "ask in line "));
	await p.until(() => p.store.asking !== undefined, "the approval to be asked");
	const asked = tab.approvals.get(p.store.asking!)!;
	// "Later": the dialog goes, the request stays, with what it is for.
	p.store.closeAsking();
	assert.equal(p.store.asking, undefined);
	assert.equal(asked.state, "open");
	assert.deepEqual(open(tab), [asked]);
	assert.equal(asked.req.tool, "bash");
	assert.ok(asked.req.summary.includes("echo put-off-and-allowed"), "it still says what would run");
	assert.equal(p.store.waits(tab), true, "the conversation still waits for its owner");
	assert.equal(tab.busy, true, "and the work waits with it");
	// Nothing opens its dialog again by itself.
	p.store.askNext();
	assert.equal(p.store.asking, undefined);
	// The owner can: the line in the conversation brings the dialog back.
	p.store.ask(asked.req.id);
	assert.equal(p.store.asking, asked.req.id);
	p.store.closeAsking();
	// Allowed by the buttons in the conversation.
	await p.store.decide(asked.req.id, true);
	await p.until(() => p.answers().length === 1 && !tab.busy, "the answer after the yes");
	assert.deepEqual(p.answers(), ["allowed from the line"]);
	assert.equal(asked.state, "allowed");
	assert.equal(asked.req.tool, "bash", "allowed, it still says for which tool");
	assert.deepEqual(open(tab), []);
	// The call the approval was for ended after the request closed the group of work it stood in: it is
	// known as ended there, and no work of the conversation is still open.
	await p.until(() => tab.items.every((i) => i.t !== "work" || i.done), "the turn's work to be closed");
	assert.deepEqual(calls(tab), [["bash", "ok"]]);
});

test("several approvals waiting at once are one list, answered one at a time or together", async (t) => {
	const p = await openPage({ agents: { main: {} } });
	t.after(() => p.close());
	// Skills for the whole agent, said in a side conversation, are asked about.
	await p.store.newConversation("main");
	const tab = p.tab();
	assert.notEqual(tab.session, "main");
	const skill = (name: string) => call("add_skill", { name, description: `How ${name} works.`, instructions: "1. Read.", scope: "agent" });
	await p.store.submit(tab, mockMsg([{ tools: [skill("first-skill"), skill("second-skill"), skill("third-skill")] }, { text: "all three answered" }], "add the skills "));
	await p.until(() => open(tab).length === 3, "the three approvals");
	// One dialog, for the first of them, which lists all three.
	assert.equal(p.store.asking, open(tab)[0].req.id);
	assert.deepEqual(p.store.together().map((r) => r.tool), ["add_skill", "add_skill", "add_skill"]);
	assert.deepEqual(p.store.together().map((r) => r.id), open(tab).map((a) => a.req.id));
	// One refused by itself: the list stays, with the others.
	const second = open(tab).find((a) => a.req.summary.includes("second-skill"))!;
	await p.store.decide(second.req.id, false);
	await p.until(() => second.state === "denied", "the second to be refused");
	assert.equal(p.store.together().length, 2);
	assert.ok(p.store.asking !== undefined && p.store.asking !== second.req.id, "the dialog is still open, for the others");
	// The rest with one press.
	await p.store.decideAll(p.store.together(), true);
	await p.until(() => p.answers().length === 1 && !tab.busy, "the answer once all three were answered");
	assert.equal(p.store.asking, undefined);
	assert.deepEqual(open(tab), []);
	assert.deepEqual(tab.items.flatMap((i) => (i.t === "approval" ? [i.state] : [])).sort(), ["allowed", "allowed", "denied"]);
	const added = (name: string) => fs.existsSync(path.join(p.h.home, "agents", "main", "skills", name, "SKILL.md"));
	assert.deepEqual(["first-skill", "second-skill", "third-skill"].map(added), [true, false, true]);
});

test("the dialog of an approval that was answered goes on with the next one that waits", async (t) => {
	const p = await openPage({ agents: { main: {} } });
	t.after(() => p.close());
	await p.store.newConversation("main");
	const tab = p.tab();
	const skill = (name: string) => call("add_skill", { name, description: `How ${name} works.`, instructions: "1. Read.", scope: "agent" });
	await p.store.submit(tab, mockMsg([{ tools: [skill("one-skill"), skill("two-skill")] }, { text: "both answered" }], "add the skills "));
	await p.until(() => open(tab).length === 2, "the two approvals");
	const [first, second] = open(tab);
	assert.equal(p.store.asking, first.req.id);
	await p.store.decide(first.req.id, true);
	await p.until(() => first.state === "allowed", "the first to be allowed");
	assert.equal(p.store.asking, second.req.id);
	await p.store.decide(second.req.id, true);
	await p.until(() => p.answers().length === 1 && !tab.busy, "the answer");
	assert.equal(p.store.asking, undefined);
});

test("a request that needs a value only the owner has names it, has a dialog of its own, and refused adds nothing", { skip: !sandboxAvailable() && "a local MCP server needs pine's sandbox, and this computer has none" }, async (t) => {
	const p = await openPage({ agents: { main: {} } });
	t.after(() => p.close());
	const tab = p.tab();
	await p.until(() => tab.loaded, "the conversation to be read");
	await p.store.submit(tab, mockMsg([{ tools: [call("add_mcp_server", { name: "keyed", command: "npx -y example-mcp", secrets: ["EXAMPLE_KEY"] })] }, { text: "not added then" }], "add a server with a key "));
	await p.until(() => p.store.asking !== undefined, "the approval to be asked");
	const asked = tab.approvals.get(p.store.asking!)!;
	assert.equal(asked.req.tool, "add_mcp_server");
	assert.deepEqual(asked.req.inputs?.map((f) => f.name), ["EXAMPLE_KEY"]);
	assert.deepEqual(p.store.together().map((r) => r.id), [asked.req.id]);
	await p.store.decide(asked.req.id, false);
	await p.until(() => p.answers().length === 1 && !tab.busy, "the answer after the no");
	assert.equal(asked.state, "denied");
	// Nothing was allowed: pine's configuration has no such server, and no key was kept.
	const read = (...file: string[]) => JSON.parse(fs.readFileSync(path.join(p.h.home, ...file), "utf8"));
	assert.equal(read("pine.json").mcp?.keyed, undefined);
	assert.equal(read("agents", "main", "agent.json").mcp?.keyed, undefined);
});

test("a question of the agent's opens no dialog: it is a card above the composer, and its answer is the owner's next message", async (t) => {
	const p = await openPage({ agents: { main: {} } });
	t.after(() => p.close());
	const tab = p.tab();
	await p.until(() => tab.loaded, "the conversation to be read");
	const options = [{ label: "the old one", description: "Nothing to move" }, { label: "the new one", description: "Faster, after a migration" }];
	await p.store.submit(tab, mockMsg([{ tools: [call("question", { question: "Which database?", header: "Database", options })] }, { text: "done" }], "ask me "));
	// The question returns at once: the turn goes on and ends, and the question stays open.
	await p.until(() => p.answers().length === 1 && !tab.busy, "the turn to end without the answer");
	assert.equal(p.store.asking, undefined, "no dialog opens for a question");
	assert.equal(tab.approvals.size, 0, "a question is no approval");
	assert.equal(p.store.cardAbove(tab), "questions");
	assert.equal(p.store.waits(tab), true);
	// The card holds all the agent wrote: the question, its header, each option with what it means.
	const card = p.store.shownQuestions(tab)!;
	assert.equal(card.asked.length, 1);
	assert.equal(card.asked[0].question, "Which database?");
	assert.equal(card.asked[0].header, "Database");
	assert.deepEqual(card.asked[0].options, options);
	// The card sends the pick as a message of the owner's, which starts a turn of its own.
	await p.store.answerQuestions(tab, "the new one");
	await p.until(() => p.answers().length === 2 && !tab.busy, "the answer to the pick");
	assert.equal(tab.items.filter((i) => i.t === "user").at(-1)!.text, "the new one");
	assert.ok(heard(p, "the new one"), "the answer starts a turn of its own");
	assert.equal(p.store.cardAbove(tab), undefined);
	assert.equal(p.store.waits(tab), false);
});

test("parallel mixed approvals (inputs + plain) report the full waiting queue and advance cleanly", async (t) => {
	// Auto mode lets add_mcp_server run on every OS without requiring a sandbox while still asking for secret inputs.
	const p = await openPage({ agents: { main: { agent: { mode: "auto" } } } });
	t.after(() => p.close());
	await p.store.newConversation("main");
	const tab = p.tab();
	const skill = (name: string) => call("add_skill", { name, description: `How ${name} works.`, instructions: "1. Read.", scope: "agent" });
	const keyed = call("add_mcp_server", { name: "keyed", command: "npx -y example-mcp", secrets: ["EXAMPLE_KEY"] });
	await p.store.submit(tab, mockMsg([{ tools: [keyed, skill("first-skill"), skill("second-skill")] }, { text: "mixed approvals done" }], "mixed approvals "));
	await p.until(() => open(tab).length === 3, "all three mixed approvals");

	const inputReq = open(tab).find((a) => a.req.tool === "add_mcp_server")!;
	const plainReqs = open(tab).filter((a) => a.req.tool === "add_skill");
	assert.equal(plainReqs.length, 2);

	// Focusing the non-plain (inputs) request shows only itself in together(), while waitingQueue() exposes all 3 siblings.
	p.store.ask(inputReq.req.id);
	assert.deepEqual(p.store.together().map((r) => r.id), [inputReq.req.id]);
	assert.equal(p.store.waitingQueue().length, 3);
	assert.ok(p.store.waitingQueue().some((r) => r.id === inputReq.req.id));

	// Answering the inputs request advances cleanly straight to the remaining plain siblings as one list.
	await p.store.decide(inputReq.req.id, false);
	await p.until(() => inputReq.state === "denied", "the inputs approval to be denied");
	assert.ok(p.store.asking !== undefined && p.store.asking !== inputReq.req.id, "dialog advances to the queued siblings");
	assert.deepEqual(p.store.together().map((r) => r.id).sort(), plainReqs.map((a) => a.req.id).sort());
	assert.equal(p.store.waitingQueue().length, 2);

	// Answering the remaining plain list completes the turn with nothing left in the queue.
	await p.store.decideAll(p.store.together(), true);
	await p.until(() => p.answers().length === 1 && !tab.busy, "the answer once all mixed approvals are settled");
	assert.equal(p.store.asking, undefined);
	assert.deepEqual(p.store.waitingQueue(), []);
	assert.deepEqual(open(tab), []);
});

test("answering a list of plain approvals advances cleanly to a queued inputs approval behind it", async (t) => {
	const p = await openPage({ agents: { main: { agent: { mode: "auto" } } } });
	t.after(() => p.close());
	await p.store.newConversation("main");
	const tab = p.tab();
	const skill = (name: string) => call("add_skill", { name, description: `How ${name} works.`, instructions: "1. Read.", scope: "agent" });
	const keyed = call("add_mcp_server", { name: "keyed-after", command: "npx -y example-mcp", secrets: ["EXAMPLE_KEY"] });
	await p.store.submit(tab, mockMsg([{ tools: [skill("alpha-skill"), skill("beta-skill"), keyed] }, { text: "all settled" }], "plain then inputs "));
	await p.until(() => open(tab).length === 3, "all three approvals");

	const inputReq = open(tab).find((a) => a.req.tool === "add_mcp_server")!;
	const plainReqs = open(tab).filter((a) => a.req.tool === "add_skill");
	// Focus a plain approval first: together() lists both plain ones, while waitingQueue() still sees the inputs approval behind them.
	p.store.ask(plainReqs[0].req.id);
	assert.equal(p.store.together().length, 2);
	assert.equal(p.store.waitingQueue().length, 3);

	// Answering both plain approvals advances directly to the queued inputs request.
	await p.store.decideAll(p.store.together(), false);
	await p.until(() => plainReqs.every((a) => a.state === "denied"), "both plain approvals to be denied");
	assert.equal(p.store.asking, inputReq.req.id);
	assert.deepEqual(p.store.together().map((r) => r.id), [inputReq.req.id]);
	assert.deepEqual(p.store.waitingQueue().map((r) => r.id), [inputReq.req.id]);

	await p.store.decide(inputReq.req.id, false);
	await p.until(() => p.answers().length === 1 && !tab.busy, "the answer after the inputs request");
	assert.equal(p.store.asking, undefined);
	assert.deepEqual(p.store.waitingQueue(), []);
});
