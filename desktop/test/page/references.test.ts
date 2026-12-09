// Conversation references in the desktop store (desktop/src/model.ts) without a window:
// composer chips, paste of pine://conversation/... URLs, @ completion candidates, drag/drop
// handoff, stash & draft persistence, sending with text or references-only, reload persistence,
// hover preview caching, and restore on withdraw & undo.
import assert from "node:assert/strict";
import { test } from "node:test";
import { MAX_REFERENCES, referenceUrl } from "../../../src/references.ts";
import { sandboxAvailable } from "../../../src/security.ts";
import { mockMsg, rawTextOf } from "../../../test/support/harness.ts";
import type { Tab } from "../../src/model.ts";
import { openPage, type Page } from "../support/page.ts";

const undo = { skip: !sandboxAvailable() && "taking a message back needs pine's sandbox, and this computer has none" };

/** Raw user message text (including pine notes) delivered to the model containing `needle`. */
function rawGiven(p: Page, needle: string): string | undefined {
	for (const r of [...p.h.mock.state.requests].reverse()) {
		const hit = r.body.messages
			.filter((m: any) => m.role === "user")
			.map((m: any) => rawTextOf(m.content))
			.find((text: string) => text.includes(needle));
		if (hit !== undefined) return hit;
	}
	return undefined;
}

/** Seed a conversation on `agent` so it exists in the daemon and sidebar list. */
async function seed(p: Page, agent: string, session: string, answer: string, opts?: { group?: string; trust?: "owner" | "untrusted" }): Promise<void> {
	await p.h.pine.agents.run({
		agent,
		session,
		prompt: mockMsg([{ text: answer }], `topic-${session} `),
		trust: opts?.trust ?? "owner",
	});
	if (opts?.group) await p.call("POST", `/agents/${agent}/group`, { session, group: opts.group });
}

test("references: adding, deduplicating, capping at 10, filtering self/~u, removing, and pasting URLs", async (t) => {
	const p = await openPage({ agents: { main: {}, beta: {} } });
	t.after(() => p.close());

	await seed(p, "beta", "plan", "Plan details", { group: "Roadmap" });
	await seed(p, "beta", "incog", "Untrusted content", { trust: "untrusted" });
	await p.store.refreshConversations();

	const tab = p.tab();
	await p.until(() => tab.loaded, "active tab loaded");

	// Reference Here adds enriched chip and asks composer to focus.
	assert.equal(p.store.referenceHere([{ agent: "beta", session: "plan" }]), 1);
	assert.equal(tab.references.length, 1);
	assert.equal(tab.references[0].agent, "beta");
	assert.equal(tab.references[0].session, "plan");
	assert.equal(tab.references[0].group, "Roadmap");
	assert.equal(p.store.lastSignal, "focus-input");

	// Duplicate, self, and ~u are ignored.
	assert.equal(p.store.addReference(tab, { agent: "beta", session: "plan" }), false);
	assert.equal(p.store.addReference(tab, { agent: tab.agent, session: tab.session }), false);
	assert.equal(p.store.addReference(tab, { agent: "beta", session: "incog~u" }), false);
	assert.equal(tab.references.length, 1);

	// Removing chip clears it.
	tab.removeReference("beta", "plan");
	assert.equal(tab.references.length, 0);

	// Pasting plain prose leaves text paste untouched (returns false).
	assert.equal(p.store.pasteReferences(tab, "check out pine://conversation/beta/plan"), false);
	assert.equal(tab.references.length, 0);

	// Pasting valid URL(s) adds chips and consumes paste (returns true).
	await seed(p, "beta", "notes", "Beta notes");
	await p.store.refreshConversations();
	const pasted = `${referenceUrl({ agent: "beta", session: "plan" })}\n${referenceUrl({ agent: "beta", session: "notes" })}`;
	assert.equal(p.store.pasteReferences(tab, pasted), true);
	assert.deepEqual(
		tab.references.map((r) => `${r.agent}:${r.session}`),
		["beta:plan", "beta:notes"],
	);

	// Pasting ~u or self URL consumes paste without adding chips and notifies user.
	assert.equal(p.store.pasteReferences(tab, referenceUrl({ agent: "beta", session: "incog~u" })), true);
	assert.equal(tab.references.length, 2);
	assert.equal(p.store.pasteReferences(tab, referenceUrl({ agent: tab.agent, session: tab.session })), true);
	assert.equal(tab.references.length, 2);

	// Cap at MAX_REFERENCES (10).
	for (let i = 0; i < MAX_REFERENCES + 3; i++) {
		p.store.addReference(tab, { agent: "beta", session: `extra-${i}` });
	}
	assert.equal(tab.references.length, MAX_REFERENCES);
});

test("references: @ completion candidates, drag handoff, stash, and draft persistence", async (t) => {
	const p = await openPage({ agents: { main: {}, beta: {} } });
	t.after(() => p.close());

	await seed(p, "beta", "older", "Older answer", { group: "Backend" });
	await seed(p, "beta", "newer", "Newer answer", { group: "Frontend" });
	await seed(p, "beta", "secret", "Incognito answer", { trust: "untrusted" });
	await p.store.refreshConversations();

	const tab = p.tab();
	await p.until(() => tab.loaded, "active tab loaded");

	// Candidates exclude self, sort recent-first, mark ~u untrusted, and filter by query.
	const all = p.store.referenceCandidates(tab, "");
	assert.ok(!all.some((c) => c.agent === tab.agent && c.session === tab.session), "self excluded");
	const newerIdx = all.findIndex((c) => c.agent === "beta" && c.session === "newer");
	const olderIdx = all.findIndex((c) => c.agent === "beta" && c.session === "older");
	assert.ok(newerIdx >= 0 && olderIdx >= 0 && newerIdx < olderIdx, "recent-first ordering");
	const incog = all.find((c) => c.agent === "beta" && c.session === "secret~u");
	assert.equal(incog?.untrusted, true);

	assert.deepEqual(
		p.store.referenceCandidates(tab, "backend").map((c) => c.session),
		["older"],
	);
	assert.deepEqual(
		p.store.referenceCandidates(tab, "frontend").map((c) => c.session),
		["newer"],
	);

	// Tab drag handoff via markDrop clears dragging state and attaches chip.
	p.store.dragging = "beta:newer";
	p.store.markDrop();
	assert.equal(p.store.dragging, undefined);
	p.store.addReferences(tab, [{ agent: "beta", session: "newer" }]);
	assert.equal(tab.references.length, 1);

	// Stash & unstash preserve references alongside draft text.
	tab.draft = "draft before stash";
	tab.stash();
	assert.equal(tab.draft, "");
	assert.equal(tab.references.length, 0);
	assert.equal(tab.stashes.length, 1);
	assert.deepEqual(
		tab.stashes[0].references.map((r) => `${r.agent}:${r.session}`),
		["beta:newer"],
	);

	tab.unstash(tab.stashes[0].id);
	assert.equal(tab.draft, "draft before stash");
	assert.deepEqual(
		tab.references.map((r) => `${r.agent}:${r.session}`),
		["beta:newer"],
	);

	// Closing and reopening a tab restores drafted references.
	await p.store.openTab("main", "work");
	const work = p.tab();
	await p.until(() => work.loaded, "work tab loaded");
	p.store.addReference(work, { agent: "beta", session: "older" });
	work.draft = "keep me";
	p.store.closeTab(work);
	await p.store.openTab("main", "work");
	const reopened = p.tab();
	assert.equal(reopened.draft, "keep me");
	assert.deepEqual(
		reopened.references.map((r) => `${r.agent}:${r.session}`),
		["beta:older"],
	);
});

test("references: submit with text or references-only persists across reload and loads hover preview", async (t) => {
	let p = await openPage({ agents: { main: {}, beta: {} } });
	t.after(() => p.close());

	await seed(p, "beta", "spec", "The migration plan has three steps.");
	await p.store.refreshConversations();

	const tab = p.tab();
	await p.until(() => tab.loaded, "active tab loaded");

	// Lazy hover preview loads last message snippet and caches it.
	const preview = await p.store.loadReferencePreview("beta", "spec");
	assert.ok(preview.text?.includes("three steps"), String(preview.text));
	assert.equal(p.store.referencePreview("beta", "spec")?.text, preview.text);

	// Submit text + reference: sends pointer to model, keeps clean text + references on sent item, clears composer.
	p.store.addReference(tab, { agent: "beta", session: "spec" });
	await p.store.submit(tab, mockMsg([{ text: "REF-ANSWER-1" }], "compare with this "));
	await p.until(() => p.answers().includes("REF-ANSWER-1") && !tab.busy, "first reference reply");
	assert.deepEqual(tab.references, []);
	assert.ok(rawGiven(p, "compare with this")?.includes("your owner references another conversation"));

	const lastUser = (of: Tab) => of.items.filter((i) => i.t === "user").at(-1)!;
	assert.ok(lastUser(tab).text.startsWith("compare with this"), lastUser(tab).text);
	assert.ok(!lastUser(tab).text.includes("your owner references"), "sent item text stays clean");
	assert.deepEqual(
		lastUser(tab).references?.map((r) => `${r.agent}:${r.session}`),
		["beta:spec"],
	);

	// Submit references-only (empty text): succeeds with empty text and reference chip.
	p.store.addReference(tab, { agent: "beta", session: "spec" });
	await p.store.submit(tab, "");
	await p.until(() => p.answers().length === 2 && !tab.busy, "references-only reply");
	assert.equal(lastUser(tab).text, "");
	assert.deepEqual(
		lastUser(tab).references?.map((r) => `${r.agent}:${r.session}`),
		["beta:spec"],
	);

	// Reloading the page from daemon history preserves both messages and their references cleanly.
	p = await p.reload();
	await p.until(() => p.tab().loaded, "reloaded tab");
	const users = p.tab().items.filter((i) => i.t === "user");
	assert.equal(users.length, 2);
	assert.ok(users[0].text.startsWith("compare with this"), users[0].text);
	assert.deepEqual(
		users[0].references?.map((r) => `${r.agent}:${r.session}`),
		["beta:spec"],
	);
	assert.equal(users[1].text, "");
	assert.deepEqual(
		users[1].references?.map((r) => `${r.agent}:${r.session}`),
		["beta:spec"],
	);

	// Clicking a chip opens the referenced conversation.
	await p.store.openTab("beta", "spec");
	assert.equal(p.tab().agent, "beta");
	assert.equal(p.tab().session, "spec");
});

test("references: undo restores chips and clean draft without pine note", undo, async (t) => {
	const p = await openPage({ agents: { main: {}, beta: {} } });
	t.after(() => p.close());

	await seed(p, "beta", "spec", "Spec summary");
	await p.store.refreshConversations();

	const tab = p.tab();
	await p.until(() => tab.loaded, "active tab loaded");
	await p.store.submit(tab, mockMsg([{ text: "FIRST" }], "opening "));
	await p.until(() => p.answers().includes("FIRST") && !tab.busy, "first turn done");

	p.store.addReference(tab, { agent: "beta", session: "spec" });
	await p.store.submit(tab, mockMsg([{ text: "SECOND" }], "review spec "));
	await p.until(() => p.answers().includes("SECOND") && !tab.busy, "second turn done");

	await p.store.undo(tab, false);
	assert.deepEqual(p.answers(), ["FIRST"]);
	assert.ok(tab.draft.startsWith("review spec"), tab.draft);
	assert.ok(!tab.draft.includes("your owner references"), "undo draft has no pine note");
	assert.deepEqual(
		tab.references.map((r) => `${r.agent}:${r.session}`),
		["beta:spec"],
	);
});
