// End-to-end page store tests for rich desktop notifications: content previews, actionable approvals,
// suppression while focused, NO_REPLY silence, and clicking an approval notification to open its dialog.
import assert from "node:assert/strict";
import { test } from "node:test";
import { mockMsg } from "../../../test/support/harness.ts";
import type { NotifyOptions } from "../../electron/notifications.ts";
import { openPage } from "../support/page.ts";

test("notifications include text and approval actions only while the window is unfocused", async (t) => {
	const p = await openPage({ agents: { main: { agent: { approve: ["bash"] } } } });
	t.after(() => p.close());
	const tab = p.tab();

	// Focused: an approval and a finished turn emit no OS notifications.
	p.store.focused = true;
	await p.store.submit(tab, mockMsg([{ tools: [{ name: "bash", args: { command: "echo quiet" } }] }, { text: "Quietly done." }], "first task"));
	await p.until(() => p.store.asking !== undefined, "approval while focused");
	await p.store.decide(p.store.asking!, true);
	await p.until(() => !tab.busy && p.answers().length === 1, "focused turn to finish");
	assert.equal(p.outside.filter((o) => o.what === "notify").length, 0, "no notification while focused");

	// Unfocused: approval carries command summary + Allow/Deny actions, and finished turn carries answer text.
	p.store.focused = false;
	await p.store.submit(tab, mockMsg([{ tools: [{ name: "bash", args: { command: "echo hello-notify" } }] }, { text: "Finished **updating** the build." }], "second task"));
	await p.until(() => p.store.asking !== undefined, "approval while unfocused");
	const approvalId = p.store.asking!;

	const approvalNote = p.outside.filter((o) => o.what === "notify").at(-1);
	assert.ok(approvalNote, "approval notification should be sent");
	const [apTitle, apBody, apTab, apOpts] = approvalNote.args as [string, string, string, NotifyOptions];
	assert.ok(apTitle.includes("main"));
	assert.ok(apBody.includes("echo hello-notify"), `expected command in body, got: ${apBody}`);
	assert.equal(apTab, tab.key);
	assert.equal(apOpts.approvalId, approvalId);
	assert.ok(apOpts.actions?.some((a) => a.allow === true) && apOpts.actions?.some((a) => a.allow === false), "approval notification should offer Allow and Deny actions");

	// Clicking an approval notification after putting the dialog off reopens that exact approval.
	p.store.closeAsking();
	assert.equal(p.store.asking, undefined);
	await p.store.command(`approval:${approvalId}`);
	assert.equal(p.store.asking, approvalId);

	await p.store.decide(approvalId, true);
	await p.until(() => !tab.busy && p.answers().length === 2, "unfocused turn to finish");

	const doneNote = p.outside.filter((o) => o.what === "notify").at(-1);
	assert.ok(doneNote, "done notification should be sent");
	const [doneTitle, doneBody, doneTab] = doneNote.args as [string, string, string, NotifyOptions];
	assert.ok(doneTitle.includes("main"));
	assert.ok(doneBody.includes("Finished updating the build."), `expected plain-text answer snippet, got: ${doneBody}`);
	assert.ok(!doneBody.includes("**"), "markdown formatting should be stripped");
	assert.equal(doneTab, tab.key);
});

test("question notifications carry the question text and NO_REPLY turns stay silent", async (t) => {
	const p = await openPage({ agents: { main: {} } });
	t.after(() => p.close());
	const tab = p.tab();
	p.store.focused = false;

	await p.store.submit(
		tab,
		mockMsg(
			[
				{ tools: [{ name: "question", args: { header: "Deploy", question: "Ship to **production** now?", options: [{ label: "Yes" }, { label: "No" }] } }] },
				{ text: "NO_REPLY" },
			],
			"check deploy ",
		),
	);
	await p.until(() => p.store.openQuestions(tab) !== undefined && !tab.busy, "question turn to finish");

	const notes = p.outside.filter((o) => o.what === "notify");
	assert.equal(notes.length, 1, `expected only the question notification (NO_REPLY must not notify), got ${JSON.stringify(notes)}`);
	const [qTitle, qBody, qTab] = notes[0].args as [string, string, string];
	assert.ok(qTitle.includes("Deploy"));
	assert.ok(qBody.includes("Ship to production now?"), `expected question text, got: ${qBody}`);
	assert.equal(qTab, tab.key);
});

test("per-agent notify suppresses notifications for muted agents while other agents still notify", async (t) => {
	const p = await openPage({
		agents: {
			main: {},
			autonomous: { agent: { notify: false, approve: ["bash"] } },
		},
	});
	t.after(() => p.close());
	p.store.focused = false;

	// Defaults: main has notify true, autonomous has notify false.
	assert.equal(p.store.agent("main")?.notify, true);
	assert.equal(p.store.agent("autonomous")?.notify, false);

	// Approval, question, and done turn for a muted agent stay silent.
	await p.store.openTab("autonomous", "main");
	const autoTab = p.tab();
	await p.store.submit(
		autoTab,
		mockMsg(
			[
				{ tools: [{ name: "bash", args: { command: "echo bg-check" } }] },
				{ tools: [{ name: "question", args: { header: "Check", question: "Need anything?" } }] },
				{ text: "Autonomous run finished." },
			],
			"auto work ",
		),
	);
	await p.until(() => p.store.asking !== undefined, "autonomous approval");
	await p.store.decide(p.store.asking!, true);
	await p.until(() => !autoTab.busy && p.answers(autoTab).length === 1, "autonomous turn to finish");
	assert.equal(p.outside.filter((o) => o.what === "notify").length, 0, "muted agent must not emit approval, question, or done notifications");

	// Meanwhile, main (notify: true) still sends notifications while unfocused.
	const mainTab = p.store.tabs.find((x) => x.kind === "chat" && x.agent === "main")!;
	await p.store.submit(mainTab, mockMsg([{ text: "Main finished." }], "main work "));
	await p.until(() => !mainTab.busy && p.answers(mainTab).length === 1, "main turn to finish");
	assert.equal(p.outside.filter((o) => o.what === "notify").length, 1, "unmuted agent should still notify");

	// Toggling via store.notifyAgent updates immediately and persists to agent.json.
	await p.store.notifyAgent("autonomous", true);
	assert.equal(p.store.agent("autonomous")?.notify, true);
	await p.store.submit(autoTab, mockMsg([{ text: "Now loud." }], "loud work "));
	await p.until(() => !autoTab.busy && p.answers(autoTab).length === 2, "unmuted autonomous turn to finish");
	assert.equal(p.outside.filter((o) => o.what === "notify").length, 2, "turning notifications back on should resume notifications");

	await p.store.notifyAgent("main", false);
	assert.equal(p.store.agent("main")?.notify, false);
	await p.store.submit(mainTab, mockMsg([{ text: "Now muted." }], "muted main "));
	await p.until(() => !mainTab.busy && p.answers(mainTab).length === 2, "muted main turn to finish");
	assert.equal(p.outside.filter((o) => o.what === "notify").length, 2, "muting main should suppress subsequent notifications");
});

