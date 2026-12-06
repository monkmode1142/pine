// Reconnect catch-up through the real page store and daemon: missed replies, running-turn
// reconciliation with preserved todo steps, approvals asked while disconnected, and multi-tab sync.
import assert from "node:assert/strict";
import { test } from "node:test";
import { mockMsg } from "../../../test/support/harness.ts";
import { openPage } from "../support/page.ts";

test("reconnect catch-up appends missed replies without duplicating cancelled turns or replacing earlier items", async (t) => {
	const p = await openPage({ agents: { main: {} } });
	t.after(() => p.close());
	const tab = p.tab();
	await p.until(() => tab.loaded, "the conversation to load");

	// Create a cancelled turn first so reconnect exercises the Stopped-note path too.
	let releaseCancelled = false;
	t.after(() => void (releaseCancelled = true));
	p.h.mock.state.scripts.cancel = [{ until: () => releaseCancelled, text: "NEVER" }];
	const beforeCancel = p.h.mock.state.requests.length;
	await p.store.submit(tab, "@@REF:cancel@@ stop this one");
	await p.until(() => tab.busy && p.h.mock.state.requests.length > beforeCancel, "cancelled turn with the model");
	await p.store.stop(tab);
	releaseCancelled = true;
	await p.until(() => !tab.busy && tab.items.some((i) => i.t === "note" && i.text === "Stopped"), "turn stopped");

	await p.store.submit(tab, "before sleep");
	await p.until(() => !tab.busy && p.answers(tab).includes("ECHO[before sleep]"), "first reply rendered");
	const beforeRefs = [...tab.items];

	// Drop the event stream and complete another turn directly on the daemon while disconnected.
	p.dropStream();
	await p.until(() => !p.store.connected, "stream disconnected");
	await p.call("POST", "/agents/main/prompt", { session: tab.session, prompt: "reply while asleep", wait: true });
	assert.equal(p.answers(tab).includes("ECHO[reply while asleep]"), false, "dropped client has not seen the reply yet");

	// Reconnect: fast append-only catch-up pulls the missed turn and keeps earlier item references intact.
	p.resumeStream();
	await p.until(() => p.store.connected && p.answers(tab).includes("ECHO[reply while asleep]"), "missed reply caught up");
	assert.deepEqual(p.answers(tab), ["ECHO[before sleep]", "ECHO[reply while asleep]"]);
	assert.equal(
		tab.items.filter((i) => i.t === "note" && i.text === "Stopped").length,
		1,
		"cancelled turn note is not duplicated on reconnect",
	);
	for (let i = 0; i < beforeRefs.length; i++) {
		assert.equal(tab.items[i], beforeRefs[i], `earlier item ${i} preserved in place`);
	}
});

test("reconnect catch-up reconciles a running turn that finished while disconnected, clears busy, and keeps todo steps", async (t) => {
	const p = await openPage({ agents: { main: {} } });
	t.after(() => p.close());
	const tab = p.tab();
	await p.until(() => tab.loaded, "the conversation to load");

	// Produce an earlier cancelled turn so the refill path also proves no Stopped duplication.
	let releaseCancelled = false;
	t.after(() => void (releaseCancelled = true));
	p.h.mock.state.scripts.cancel = [{ until: () => releaseCancelled, text: "NEVER" }];
	const beforeCancel = p.h.mock.state.requests.length;
	await p.store.submit(tab, "@@REF:cancel@@ stop this one");
	await p.until(() => tab.busy && p.h.mock.state.requests.length > beforeCancel, "cancelled turn with the model");
	await p.store.stop(tab);
	releaseCancelled = true;
	await p.until(() => !tab.busy && tab.items.some((i) => i.t === "note" && i.text === "Stopped"), "turn stopped");

	// Start a turn that writes a todo checklist and then pauses on the final response.
	let releaseWork = false;
	t.after(() => void (releaseWork = true));
	p.h.mock.state.scripts.work = [
		{
			tools: [
				{
					name: "todo",
					args: {
						items: [
							{ text: "Inspect logs", status: "done" },
							{ text: "Write summary", status: "in_progress" },
						],
					},
				},
			],
		},
		{ until: () => releaseWork, text: "FINISHED-WHILE-ASLEEP" },
	];
	const beforeWork = p.h.mock.state.requests.length;
	await p.store.submit(tab, "@@REF:work@@ run checklist");
	await p.until(
		() => tab.busy && p.store.busy.has("main:main") && tab.steps?.items.length === 2 && p.h.mock.state.requests.length >= beforeWork + 2,
		"running turn rendered todo steps and reached final model step",
	);

	// Disconnect while the turn is running, then let the daemon finish the turn.
	p.dropStream();
	await p.until(() => !p.store.connected, "stream disconnected");
	releaseWork = true;
	await p.until(
		async () => ((await p.call("GET", "/tasks?agent=main&session=main&limit=10")) as Array<{ status: string }>).every((task) => task.status !== "running"),
		"daemon finished running turn while disconnected",
	);
	assert.equal(tab.busy, true, "disconnected UI still believes the turn is running");
	assert.equal(p.store.busy.has("main:main"), true);

	// Reconnect: refill reconciles the finished turn, clears sidebar busy state, and retains the todo steps card.
	p.resumeStream();
	await p.until(() => p.store.connected && !tab.busy && p.answers(tab).includes("FINISHED-WHILE-ASLEEP"), "running turn reconciled after reconnect");
	assert.deepEqual(p.answers(tab), ["FINISHED-WHILE-ASLEEP"]);
	assert.equal(p.store.busy.has("main:main"), false, "sidebar busy state cleared after reconnect");
	assert.equal(
		tab.items.filter((i) => i.t === "note" && i.text === "Stopped").length,
		1,
		"cancelled turn note is not duplicated on refill",
	);
	assert.equal(tab.steps?.items.length, 2, "active todo steps card preserved across refill");
	assert.equal(tab.items.includes(tab.steps!), true);
});

test("reconnect catch-up syncs multiple loaded chat tabs and surfaces approvals asked while disconnected", async (t) => {
	const p = await openPage({ agents: { main: { agent: { approve: ["bash"] } }, ops: {} } });
	t.after(() => p.close());
	const mainTab = p.tab();
	await p.until(() => mainTab.loaded, "main tab loaded");
	await p.store.openTab("ops", "main");
	const opsTab = p.store.tabs.find((x) => x.key === "ops:main")!;
	await p.until(() => opsTab.loaded, "ops tab loaded");

	p.dropStream();
	await p.until(() => !p.store.connected, "stream disconnected");

	// Complete a turn on ops:main and request a bash approval on main:main while disconnected.
	await p.call("POST", "/agents/ops/prompt", { session: "main", prompt: "ops report", wait: true });
	await p.call("POST", "/agents/main/prompt", {
		session: "main",
		prompt: mockMsg([{ tools: [{ name: "bash", args: { command: "echo wake-check" } }] }, { text: "after denial" }], "ask while asleep "),
		wait: false,
	});
	await p.until(async () => ((await p.call("GET", "/approvals")) as unknown[]).length === 1, "daemon queued approval while disconnected");

	// Reconnect: both tabs catch up and the open approval surfaces so the user can answer it immediately.
	p.resumeStream();
	await p.until(
		() => p.store.connected && mainTab.approvals.size === 1 && p.answers(opsTab).includes("ECHO[ops report]"),
		"both tabs caught up and approval surfaced",
	);
	assert.deepEqual(p.answers(opsTab), ["ECHO[ops report]"]);
	const [asked] = [...mainTab.approvals.values()];
	assert.equal(asked.req.tool, "bash");
	assert.equal(asked.state, "open");

	// Answering the surfaced approval finishes the turn live.
	await p.store.decide(asked.req.id, false);
	await p.until(() => !mainTab.busy && p.answers(mainTab).includes("after denial"), "surfaced approval answered live");
	assert.equal(asked.state, "denied");
});

test("reconnect catch-up recovers a message submitted while the event stream was down without duplicating the user bubble", async (t) => {
	const p = await openPage({ agents: { main: {} } });
	t.after(() => p.close());
	const tab = p.tab();
	await p.until(() => tab.loaded, "the conversation to load");

	await p.store.submit(tab, "first");
	await p.until(() => !tab.busy && p.answers(tab).includes("ECHO[first]"), "first reply rendered");

	// Drop the stream, then submit through the store: submit() records the task id in tab.roots,
	// while the started/done events are missed because the stream is down.
	p.dropStream();
	await p.until(() => !p.store.connected, "stream disconnected");
	await p.store.submit(tab, "sent while down");
	await p.until(
		async () => ((await p.call("GET", "/tasks?agent=main&session=main&limit=10")) as Array<{ status: string }>).length >= 2 && ((await p.call("GET", "/tasks?agent=main&session=main&limit=10")) as Array<{ status: string }>).every((task) => task.status !== "running"),
		"daemon finished submitted turn while disconnected",
	);
	assert.deepEqual(p.answers(tab), ["ECHO[first]"], "reply not visible while stream is down");

	// Reconnect: because the submitted message is still in tab.awaiting, catch-up reconciles it cleanly.
	p.resumeStream();
	await p.until(() => p.store.connected && p.answers(tab).includes("ECHO[sent while down]"), "reply for message sent while down caught up");
	assert.deepEqual(p.answers(tab), ["ECHO[first]", "ECHO[sent while down]"]);
	assert.deepEqual(
		tab.items.filter((i) => i.t === "user" || i.t === "answer").map((i) => i.t),
		["user", "answer", "user", "answer"],
		"no duplicate user bubble after reconnect catch-up",
	);
});

test("reconnect catch-up preserves a user message submitted while catch-up history is still in flight", async (t) => {
	const p = await openPage({ agents: { main: {} } });
	t.after(() => p.close());
	const tab = p.tab();
	await p.until(() => tab.loaded, "the conversation to load");

	await p.store.submit(tab, "first");
	await p.until(() => !tab.busy && p.answers(tab).includes("ECHO[first]"), "first reply rendered");

	// Hold the reconnect catch-up's history fetch after it reads pre-submit history, then submit mid-flight.
	const realHistory = p.api.history.bind(p.api);
	let historyHeld = false;
	let releaseHistory!: () => void;
	const historyGate = new Promise<void>((r) => (releaseHistory = r));
	let interceptNext = false;
	p.api.history = async (...args) => {
		const res = await realHistory(...args);
		if (interceptNext) {
			interceptNext = false;
			historyHeld = true;
			await historyGate;
		}
		return res;
	};
	t.after(() => {
		releaseHistory();
		p.api.history = realHistory;
	});

	p.dropStream();
	await p.until(() => !p.store.connected, "stream disconnected");
	interceptNext = true;
	p.resumeStream();
	await p.until(() => historyHeld, "catch-up history fetch held in flight");

	// Submit while catch-up is mid-flight; prompt() sets item.task before the older history response returns.
	await p.store.submit(tab, "during catchup");
	await p.until(
		async () => {
			const tasks = (await p.call("GET", "/tasks?agent=main&session=main&limit=10")) as Array<{ status: string }>;
			return tasks.length >= 2 && tasks.every((task) => task.status !== "running");
		},
		"daemon finished turn submitted during catch-up",
	);
	releaseHistory();

	await p.until(() => p.answers(tab).includes("ECHO[during catchup]") && !tab.busy, "mid-catchup turn rendered");
	assert.deepEqual(p.answers(tab), ["ECHO[first]", "ECHO[during catchup]"]);
	assert.deepEqual(
		tab.items.filter((i) => i.t === "user" || i.t === "answer").map((i) => (i.t === "user" ? `user:${i.text}` : "answer")),
		["user:first", "answer", "user:during catchup", "answer"],
		"user bubble submitted during catch-up is preserved above its reply",
	);
});
