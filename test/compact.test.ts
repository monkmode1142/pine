import assert from "node:assert/strict";
import { test } from "node:test";
import type { PineEvent } from "../src/types.ts";
import { harness, mockMsg, until } from "./support/harness.ts";

const owner = { trust: "owner" as const };
const big = (tag: string) => `${tag} ${"word ".repeat(12_000)}`;

test("compact stores the summary on the task, emits it on done, publishes agent/<id>/compacted, and serves it via transcript (including older tasks)", async (t) => {
	const h = await harness({ agents: { main: {} } });
	t.after(() => h.close());

	// Seed enough conversation history to cross pi's keepRecentTokens threshold (~20k tokens).
	await h.pine.agents.run({ agent: "main", session: "work", prompt: mockMsg([{ text: big("first-reply") }], big("first-turn")), ...owner });
	await h.pine.agents.run({ agent: "main", session: "work", prompt: mockMsg([{ text: big("second-reply") }], big("second-turn")), ...owner });

	const events: any[] = [];
	const compacted: PineEvent[] = [];
	h.pine.bus.subscribe("agent/main/done", (e) => void events.push(e.payload));
	h.pine.bus.subscribe("agent/main/compacted", (e) => void compacted.push(e));

	const task = h.pine.agents.compact("main", "work");
	await until(() => h.pine.tasks.get(task.id)?.status === "done", 5000, "compaction task finishes");
	await h.pine.bus.drain();

	const stored = h.pine.tasks.get(task.id)!;
	assert.equal(stored.meta.compact, true);
	assert.ok(stored.meta.compaction?.summary.includes("SUMMARY-OK"), "summary stored on task.meta.compaction");
	assert.ok((stored.meta.compaction?.tokensBefore ?? 0) > 0, "tokensBefore recorded");

	const doneEv = events.find((e) => e.task === task.id);
	assert.ok(doneEv, "done event published");
	assert.equal(doneEv.compact, true);
	assert.equal(doneEv.compaction?.summary, stored.meta.compaction?.summary);

	// Persisted bus event carries the daemon compaction fact.
	const compactEv = compacted.find((e) => (e.payload as any)?.task === task.id);
	assert.ok(compactEv, "agent/main/compacted event published");
	assert.ok(compactEv.id > 0, "compacted event is persisted");
	assert.equal(compactEv.trust, "untrusted");
	assert.equal((compactEv.payload as any).agent, "main");
	assert.equal((compactEv.payload as any).session, "work");
	assert.equal((compactEv.payload as any).depth, 0);
	assert.equal((compactEv.payload as any).reason, "manual");
	assert.ok(((compactEv.payload as any).tokensBefore ?? 0) > 0);
	assert.ok(String((compactEv.payload as any).summary).includes("SUMMARY-OK"));

	const tr = h.pine.agents.transcript(task.id);
	assert.ok(tr, "transcript exists for compact task");
	assert.deepEqual(tr.entries, [{ kind: "text", text: stored.meta.compaction?.summary }]);

	// Simulate an older compaction saved before `meta.compaction` existed: transcript falls back to the session JSONL.
	const { compaction: _dropped, ...oldMeta } = stored.meta;
	h.pine.tasks.update(task.id, { meta: oldMeta });
	const fallback = h.pine.agents.transcript(task.id);
	assert.ok(fallback?.entries[0]?.text?.includes("SUMMARY-OK"), "older compaction recovers summary from session file");

	// Compacting a tiny session produces no summary, no compacted event, and does not accidentally return another session's entry.
	const small = h.pine.agents.compact("main", "tiny");
	await until(() => h.pine.tasks.get(small.id)?.status === "done", 5000, "tiny compaction finishes");
	await h.pine.bus.drain();
	const smallTask = h.pine.tasks.get(small.id)!;
	assert.equal(smallTask.meta.compaction, undefined);
	assert.deepEqual(h.pine.agents.transcript(small.id)?.entries, []);
	assert.equal(compacted.filter((e) => (e.payload as any)?.session === "tiny").length, 0);
});

test("automatic compaction publishes agent/<id>/compacted", async (t) => {
	const h = await harness({
		agents: { main: {} },
		model: { contextWindow: 40_000 },
	});
	t.after(() => h.close());

	const compacted: PineEvent[] = [];
	h.pine.bus.subscribe("agent/main/compacted", (e) => void compacted.push(e));

	// Two large turns overflow the context window so pi auto-compacts without /compact.
	await h.pine.agents.run({ agent: "main", session: "auto", prompt: mockMsg([{ text: big("turn-one") }], big("prompt-one")), ...owner });
	const second = await h.pine.agents.run({ agent: "main", session: "auto", prompt: mockMsg([{ text: big("turn-two") }], big("prompt-two")), ...owner });
	await h.pine.bus.drain();

	const autoEv = compacted.find((e) => (e.payload as any)?.session === "auto");
	assert.ok(autoEv, "automatic compaction publishes agent/main/compacted");
	assert.ok(autoEv.id > 0, "automatic compaction event is persisted");
	assert.equal((autoEv.payload as any).reason, "overflow");
	assert.equal((autoEv.payload as any).task, second.id);
	assert.ok(((autoEv.payload as any).tokensBefore ?? 0) > 0);
	assert.ok(String((autoEv.payload as any).summary).includes("SUMMARY-OK"));
});
