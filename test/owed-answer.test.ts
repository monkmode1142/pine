import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import { owesAnswer } from "../src/agents.ts";
import { harness, until } from "./support/harness.ts";

const STANDIN = path.resolve(import.meta.dirname, "support", "acp-agent.mjs");
const acp = (steps: unknown[]) => `<<ACP ${JSON.stringify({ steps }).replaceAll(">", "\\u003e")}>>`;
const skip = process.platform === "win32" && "ACP harness tests use unix paths";

test("owesAnswer: scopes to zero-tool prompt, delegate, subagent, thread, reply, and notify tasks", () => {
	assert.equal(owesAnswer({ kind: "prompt", meta: {} }, 0), true);
	assert.equal(owesAnswer({ kind: "prompt", meta: {} }, 1), false);
	assert.equal(owesAnswer({ kind: "delegate", meta: {} }, 2), true);
	assert.equal(owesAnswer({ kind: "subagent", meta: {} }, 2), true);
	assert.equal(owesAnswer({ kind: "thread", meta: {} }, 2), true);
	assert.equal(owesAnswer({ kind: "event", reply: { topic: "t" }, meta: {} }, 2), true);
	assert.equal(owesAnswer({ kind: "notify", meta: { notify: { agent: "main", session: "main" } } }, 2), true);
	assert.equal(owesAnswer({ kind: "event", meta: {} }, 0), false);
	assert.equal(owesAnswer({ kind: "notify", meta: {} }, 0), false);
});

test("owed answer: waited delegate, async delegate, ask_conversation, and reply fail loudly on empty output while NO_REPLY stays silent", async () => {
	const h = await harness({
		agents: {
			main: { agent: { delegates: ["worker"] } },
			worker: { agent: {} },
		},
	});
	h.mock.state.scripts.empty = [{ text: "" }];
	h.mock.state.scripts.norep = [{ text: "NO_REPLY" }];
	h.mock.state.scripts.ready = [{ text: "ready" }];

	// 1. Waited delegate returning empty text fails loudly instead of returning "(empty answer)".
	h.mock.state.scripts.delwait = [{ tools: [{ name: "delegate", args: { agent: "worker", task: "@@REF:empty@@" } }] }];
	const waited = await h.pine.agents.run({ agent: "main", session: "s1", trust: "owner", prompt: "@@REF:delwait@@" });
	assert.equal(waited.status, "done", waited.error ?? "");
	assert.match(waited.text, /gave no answer/);
	assert.doesNotMatch(waited.text, /\(empty answer\)/);

	// 2. Async delegate returning empty text fails with "gave no answer" and notifies caller of failure.
	h.mock.state.scripts.delasync = [{ tools: [{ name: "delegate", args: { agent: "worker", task: "@@REF:empty@@", wait: false } }] }];
	const asyncRes = await h.pine.agents.run({ agent: "main", session: "s2", trust: "owner", prompt: "@@REF:delasync@@" });
	assert.equal(asyncRes.status, "done", asyncRes.error ?? "");
	await until(() => h.pine.tasks.list({ agent: "worker", limit: 20 }).some((t) => t.kind === "delegate" && t.status === "failed"), 5_000);
	const failedWorker = h.pine.tasks.list({ agent: "worker", limit: 20 }).find((t) => t.kind === "delegate" && t.status === "failed")!;
	assert.equal(failedWorker.error, "gave no answer");
	await until(() => h.pine.tasks.list({ agent: "main", limit: 20 }).some((t) => t.kind === "notify" && t.prompt.includes("gave no answer")), 5_000);

	// 3. Waited ask_conversation returning empty text fails loudly instead of returning "(empty answer)".
	await h.pine.agents.run({ agent: "worker", session: "chat", trust: "owner", prompt: "@@REF:ready@@" });
	h.mock.state.scripts.askconv = [{ tools: [{ name: "ask_conversation", args: { name: "chat", agent: "worker", message: "@@REF:empty@@" } }] }];
	const asked = await h.pine.agents.run({ agent: "main", session: "s3", trust: "owner", prompt: "@@REF:askconv@@" });
	assert.equal(asked.status, "done", asked.error ?? "");
	assert.match(asked.text, /gave no answer/);
	assert.doesNotMatch(asked.text, /\(empty answer\)/);

	// 4. task.reply fails loudly on empty text, while NO_REPLY remains silent (not failed).
	const replies: any[] = [];
	const unsub = h.pine.bus.subscribe("test/reply", (ev) => { replies.push(ev.payload); });
	const emptyReply = await h.pine.agents.run({
		agent: "worker",
		session: "r1",
		trust: "owner",
		kind: "event",
		reply: { topic: "test/reply" },
		prompt: "@@REF:empty@@",
	});
	assert.equal(emptyReply.status, "failed");
	assert.equal(emptyReply.error, "gave no answer");
	assert.equal(replies.length, 1);
	assert.equal(replies[0].failed, true);
	assert.match(replies[0].text, /gave no answer/);

	const noReply = await h.pine.agents.run({
		agent: "worker",
		session: "r2",
		trust: "owner",
		kind: "event",
		reply: { topic: "test/reply" },
		prompt: "@@REF:norep@@",
	});
	assert.equal(noReply.status, "done", noReply.error ?? "");
	assert.equal(replies.length, 1, "NO_REPLY stays silent and publishes no reply");
	// 5. Direct owner prompt returning empty text fails loudly instead of completing as done.
	const emptyPrompt = await h.pine.agents.run({ agent: "worker", session: "p1", trust: "owner", prompt: "@@REF:empty@@" });
	assert.equal(emptyPrompt.status, "failed");
	assert.equal(emptyPrompt.error, "gave no answer");

	// 6. Direct owner prompt that asks a question and ends with no text stays done (question card is the turn's output).
	h.mock.state.scripts.askq = [{ tools: [{ name: "question", args: { question: "Which env?", options: [{ label: "prod" }, { label: "staging" }] } }] }, { text: "" }];
	const askedQ = await h.pine.agents.run({ agent: "worker", session: "p2", trust: "owner", prompt: "@@REF:askq@@" });
	assert.equal(askedQ.status, "done", askedQ.error ?? "");

	// 7. Direct owner prompt that runs a side-effect tool and stops with empty text stays done (does not trip failure routes).
	const failedEvents: any[] = [];
	const unsubFail = h.pine.bus.subscribe("agent/worker/failed", (ev) => { failedEvents.push(ev.payload); });
	h.mock.state.scripts.sidefx = [{ tools: [{ name: "write", args: { path: "done.txt", content: "ok" } }] }, { text: "" }];
	const toolOnly = await h.pine.agents.run({ agent: "worker", session: "p3", trust: "owner", prompt: "@@REF:sidefx@@" });
	assert.equal(toolOnly.status, "done", toolOnly.error ?? "");
	assert.equal(failedEvents.length, 0);
	unsubFail();

	// 8. Async wait:false handoffs (delegate, subagent, ask_conversation) stay done even on a reply-owed turn with empty text.
	h.mock.state.scripts.ok = [{ text: "ok" }];
	h.mock.state.scripts.handoffDel = [{ tools: [{ name: "delegate", args: { agent: "worker", task: "@@REF:ok@@", wait: false } }] }, { text: "" }];
	h.mock.state.scripts.handoffSub = [{ tools: [{ name: "subagent", args: { tasks: ["@@REF:ok@@"], wait: false } }] }, { text: "" }];
	h.mock.state.scripts.handoffConv = [{ tools: [{ name: "ask_conversation", args: { name: "chat", agent: "worker", message: "@@REF:ok@@", wait: false } }] }, { text: "" }];
	for (const [session, script] of [["h1", "@@REF:handoffDel@@"], ["h2", "@@REF:handoffSub@@"], ["h3", "@@REF:handoffConv@@"]] as const) {
		const res = await h.pine.agents.run({
			agent: "main",
			session,
			trust: "owner",
			kind: "event",
			reply: { topic: "test/reply" },
			prompt: script,
		});
		assert.equal(res.status, "done", `${session}: ${res.error ?? ""}`);
	}

	unsub();
	await h.close();
});

test("owed answer: board subagent and swarm checker stay done after board_done with empty text, while unsettled empty board subagent fails", async () => {
	const h = await harness({
		pine: { limits: { maxConcurrentRuns: 4 } },
		agents: {
			main: { agent: { subagents: { maxParallel: 2 } } },
		},
	});
	// Swarm lead gives a final answer; checker settles its board item with board_done (PASS) and stops with empty text.
	let checkerCalls = 0;
	Object.defineProperty(h.mock.state.scripts, "swlead", {
		get: () => {
			const messages = h.mock.state.requests.at(-1)?.body.messages ?? [];
			const user = [...messages].reverse().find((m: any) => m.role === "user");
			const text = typeof user?.content === "string" ? user.content : JSON.stringify(user?.content ?? "");
			if (/Check the answer below before the one who asked for it relies on it/.test(text)) {
				checkerCalls++;
				const idMatch = text.match(/task #(\d+)/);
				assert.ok(idMatch, `expected board task id in checker prompt: ${text}`);
				return [
					{ tools: [{ name: "board_done", args: { id: Number(idMatch[1]), outcome: "done", result: "Looks good.\nPASS" } }] },
					{ text: "" },
				];
			}
			return [{ text: "Final answer." }];
		},
	});
	h.pine.agents.swarms.set("main", "sw1", "Summarize X @@REF:swlead@@");
	await until(() => {
		const s = h.pine.agents.swarms.get("main", "sw1");
		return s?.status !== "active" && !h.pine.tasks.list({ limit: 100 }).some((t) => t.status === "pending" || t.status === "running");
	}, 10_000);
	assert.equal(h.pine.agents.swarms.get("main", "sw1")?.status, "done");
	assert.equal(h.pine.agents.swarms.get("main", "sw1")?.checks, 1);
	assert.ok(checkerCalls >= 1);

	// Unsettled board subagent returning empty text (without calling board_done) still fails loudly.
	h.mock.state.scripts.empty = [{ text: "" }];
	const board = h.pine.agents.boards.ensure("local", "main", "b1", "");
	const item = h.pine.agents.boards.post(board, { kind: "task", text: "@@REF:empty@@", by: "main", trust: "owner" });
	const lead = await h.pine.agents.run({ agent: "main", session: "b1", trust: "owner", prompt: "@@REF:empty@@" });
	assert.equal(lead.status, "failed");
	const sub = h.pine.agents.startBoardTask(h.pine.tasks.get(lead.id)!, item, "@@REF:empty@@", "empty board task");
	await until(() => {
		const t = h.pine.tasks.get(sub.id);
		return t?.status === "done" || t?.status === "failed";
	}, 5_000);
	const settledTask = h.pine.tasks.get(sub.id)!;
	assert.equal(settledTask.status, "failed");
	assert.equal(settledTask.error, "gave no answer");
	assert.equal(h.pine.agents.boards.item(item.id)?.state, "failed");

	await h.close();
});

test("owed answer: ACP notice-only and post-refusal empty turns fail via stopText while preserving the [pine: ...] notice in transcript", { skip }, async () => {
	const h = await harness({
		files: {
			"acp/acp.json": JSON.stringify({
				harnesses: {
					standin: {
						name: "Stand-in",
						dir: path.dirname(STANDIN),
						command: process.execPath,
						args: [STANDIN],
					},
				},
			}),
		},
		agents: {
			main: { agent: { delegates: ["worker"] } },
			worker: { agent: { model: "acp-standin/default" } },
		},
	});

	// 1. Notice-only ACP turn (native tool used, zero model text) fails loudly when delegated.
	const usedOnly = acp([{ native: { title: "Read file", kind: "read" } }]);
	h.mock.state.scripts.delacp = [{ tools: [{ name: "delegate", args: { agent: "worker", task: usedOnly } }] }];
	const del = await h.pine.agents.run({ agent: "main", session: "d1", trust: "owner", prompt: "@@REF:delacp@@" });
	assert.equal(del.status, "done", del.error ?? "");
	assert.match(del.text, /Stand-in stopped: it gave no answer\./);

	// 2. Direct owner prompt with notice-only turn fails via stopText AND keeps the [pine: ...] notice in transcript.
	const direct = await h.pine.agents.run({ agent: "worker", session: "o1", trust: "owner", prompt: usedOnly });
	assert.equal(direct.status, "failed");
	assert.match(direct.error ?? "", /Stand-in stopped: it gave no answer\./);
	const directTranscript = h.pine.agents.transcript(direct.id);
	assert.ok(
		directTranscript?.entries.some((e) => e.kind === "text" && /used a tool of its own, "Read file"/.test(e.text ?? "")),
		`expected [pine: ...] notice in transcript: ${JSON.stringify(directTranscript?.entries)}`,
	);

	// 3. Refused own-tool turn with zero prior model text fails loudly via stopText
	// while keeping the refusal notice in transcript and failing task.reply cleanly.
	const replies: any[] = [];
	const unsub = h.pine.bus.subscribe("test/acp-reply", (e) => {
		replies.push(e.payload);
	});
	const refusedStop = acp([{ ask: { title: "Run rm -rf", kind: "execute" } }]);
	const refRes = await h.pine.agents.run({
		agent: "worker",
		session: "o2",
		trust: "owner",
		kind: "event",
		reply: { topic: "test/acp-reply" },
		prompt: refusedStop,
	});
	assert.equal(refRes.status, "failed");
	assert.match(refRes.error ?? "", /Stand-in stopped: it gave no answer after its own tool call was refused\./);
	const refTranscript = h.pine.agents.transcript(refRes.id);
	assert.ok(
		refTranscript?.entries.some((e) => e.kind === "text" && /asked to use a tool of its own, "Run rm -rf", and was refused/.test(e.text ?? "")),
		`expected refusal notice in transcript: ${JSON.stringify(refTranscript?.entries)}`,
	);
	assert.equal(replies.length, 1);
	assert.equal(replies[0].failed, true);
	assert.match(replies[0].text, /after its own tool call was refused/);
	unsub();

	// 4. Refused own-tool turn AFTER real prior model text succeeds (does not falsely claim "gave no answer").
	const refusedAfterText = acp([{ say: "Here is the answer." }, { ask: { title: "Run rm -rf", kind: "execute" } }]);
	const afterTextRes = await h.pine.agents.run({ agent: "worker", session: "o3", trust: "owner", prompt: refusedAfterText });
	assert.equal(afterTextRes.status, "done", afterTextRes.error ?? "");
	assert.match(afterTextRes.text, /Here is the answer\./);
	assert.match(afterTextRes.text, /asked to use a tool of its own, "Run rm -rf", and was refused/);

	// 5. Model-authored text that literally starts with "[pine:" is real model text and succeeds when delegated.
	h.mock.state.scripts.dellit = [{ tools: [{ name: "delegate", args: { agent: "worker", task: acp([{ say: "[pine: literal model text]" }]) } }] }];
	const lit = await h.pine.agents.run({ agent: "main", session: "d2", trust: "owner", prompt: "@@REF:dellit@@" });
	assert.equal(lit.status, "done", lit.error ?? "");
	assert.match(lit.text, /\[pine: literal model text\]/);

	// 6. Non-owed ACP event turn (no reply/notify) that only logs an own-tool notice stays done (matching non-ACP models).
	const quietEvent = await h.pine.agents.run({ agent: "worker", session: "e1", trust: "owner", kind: "event", prompt: usedOnly });
	assert.equal(quietEvent.status, "done", quietEvent.error ?? "");

	// 7. Multi-step ACP prompt that already ran a pine tool in step 1 and only logs an own-tool notice in step 2 stays done.
	const toolThenNotice = acp([{ call: "write", args: { path: "note.txt", content: "ok" } }, { native: { title: "Read file", kind: "read" } }]);
	const multiStep = await h.pine.agents.run({ agent: "worker", session: "o4", trust: "owner", prompt: toolThenNotice });
	assert.equal(multiStep.status, "done", multiStep.error ?? "");
	await h.close();
});
