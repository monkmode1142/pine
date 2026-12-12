import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { checkAgentChange } from "../src/admin.ts";
import { loadConfig } from "../src/config.ts";
import { sandboxAvailable } from "../src/security.ts";
import { harness, mockMsg, until } from "./support/harness.ts";
import { httpMcp } from "./support/http-mcp.ts";

const owner = { trust: "owner" as const, kind: "prompt" as const, priority: 10 };

test("permissions rules persist across fresh sessions and daemon restarts for matching publish_event targets only", async (t) => {
	const h = await harness({
		agents: {
			main: {
				agent: {
					publish: ["ops/#", "billing/#"],
					permissions: [
						{ action: "publish_event", target: "*", effect: "ask" },
						{ action: "publish_event", target: "ops/*", effect: "allow" },
					],
				},
			},
		},
	});
	t.after(() => h.close());

	const asked: Array<{ tool: string; summary: string }> = [];
	const published: string[] = [];
	h.pine.bus.subscribe("ops/#", (e) => void published.push(e.topic));
	h.pine.bus.subscribe("billing/#", (e) => void published.push(e.topic));
	h.pine.bus.subscribe("approval/requested", (e) => {
		const req = e.payload as { id: string; tool: string; summary: string };
		asked.push({ tool: req.tool, summary: req.summary });
		h.pine.approvals.decide(req.id, false, "test-deny");
	});

	// Fresh ephemeral session ("new" -> _t<id>): ops/alert runs without approval, billing/invoice asks and is denied.
	const r1 = await h.pine.agents.run({
		agent: "main",
		session: "new",
		prompt: mockMsg([
			{
				tools: [
					{ name: "publish_event", args: { topic: "ops/alert", payload: { ok: true } } },
					{ name: "publish_event", args: { topic: "billing/invoice", payload: { ok: false } } },
				],
			},
		]),
		...owner,
	});
	assert.equal(r1.status, "done");
	assert.deepEqual(published, ["ops/alert"]);
	assert.deepEqual(asked.map((x) => x.tool), ["publish_event"]);
	assert.ok(asked[0].summary.includes("billing/invoice"));

	// Restart daemon on the same home directory -> permissions rules survive restart without re-granting.
	const pine2 = await h.restart();
	const published2: string[] = [];
	const asked2: string[] = [];
	pine2.bus.subscribe("ops/#", (e) => void published2.push(e.topic));
	pine2.bus.subscribe("approval/requested", (e) => {
		const req = e.payload as { id: string; tool: string };
		asked2.push(req.tool);
		pine2.approvals.decide(req.id, false, "test-deny");
	});
	const r2 = await pine2.agents.run({
		agent: "main",
		session: "new",
		prompt: mockMsg([{ tools: [{ name: "publish_event", args: { topic: "ops/recovered", payload: { ok: true } } }] }]),
		...owner,
	});
	assert.equal(r2.status, "done");
	assert.deepEqual(published2, ["ops/recovered"]);
	assert.deepEqual(asked2, []);
});

test("mcp permissions rules permit listed tools while gating unlisted tools and respecting approve: always", async (t) => {
	const stub = await httpMcp({ speak: "clip.wav" });
	t.after(() => stub.close());

	const h = await harness({
		agents: {
			main: {
				agent: {
					mcp: {
						ops: { url: stub.url, approve: "never" },
						strict: { url: stub.url, approve: "always", allowTools: ["lookup"] },
					},
					permissions: [
						{ action: "mcp:ops", target: "*", effect: "ask" },
						{ action: "mcp:ops", target: "lookup", effect: "allow" },
					],
				},
			},
		},
	});
	t.after(() => h.close());

	const asked: string[] = [];
	h.pine.bus.subscribe("approval/requested", (e) => {
		const req = e.payload as { id: string; tool: string };
		asked.push(req.tool);
		h.pine.approvals.decide(req.id, false, "test-deny");
	});

	const r = await h.pine.agents.run({
		agent: "main",
		prompt: mockMsg([
			{
				tools: [
					{ name: "mcp__ops__lookup", args: { q: "allowed-item" } },
					{ name: "mcp__ops__speak", args: { text: "blocked-item" } },
					{ name: "mcp__strict__lookup", args: { q: "always-asks" } },
				],
			},
		]),
		...owner,
	});
	assert.equal(r.status, "done");
	assert.ok(r.text.includes("looked up: allowed-item"), "listed tool ran without approval");
	assert.deepEqual(asked, ["mcp__ops__speak", "mcp__strict__lookup"], "unlisted tool and approve: always still prompt");
});

test("legacy allowWhenTainted never bypasses critical commands or agent.approve, and rejects wildcard '*'", async (t) => {
	const h = await harness({
		agents: {
			main: {
				agent: {
					mode: "safe",
					delegates: ["worker"],
					publish: ["ops/#"],
					approve: ["publish_event:ops/locked"],
					allowWhenTainted: ["bash:*", "publish_event:ops/*"],
				},
			},
			worker: { agent: {} },
		},
	});
	t.after(() => h.close());

	// Wildcard "*" in allowWhenTainted is still rejected at admin validation time.
	assert.throws(() => checkAgentChange(h.pine.cfg, h.pine.cfg.agents.main, { allowWhenTainted: ["*"] }, []));

	const asked: string[] = [];
	h.pine.bus.subscribe("approval/requested", (e) => {
		const req = e.payload as { id: string; tool: string };
		asked.push(req.tool);
		h.pine.approvals.decide(req.id, false, "test-deny");
	});

	const r = await h.pine.agents.run({
		agent: "main",
		prompt: mockMsg([
			{
				tools: [
					{ name: "bash", args: { command: "git push --force origin main" } },
					{ name: "publish_event", args: { topic: "ops/locked", payload: {} } },
				],
			},
		]),
		...owner,
	});
	assert.equal(r.status, "done");
	const expected = sandboxAvailable() ? ["bash", "publish_event"] : ["publish_event"];
	for (const tool of expected) {
		assert.ok(asked.includes(tool), `${tool} must still require approval`);
	}
});

test("unattended background runs fail fast with approval/blocked by default and prompt when configured to ask", async (t) => {
	const h = await harness({
		agents: {
			main: {
				agent: {
					publish: ["alerts/#"],
					permissions: [{ action: "publish_event", target: "alerts/*", effect: "ask" }],
				},
			},
		},
	});
	t.after(() => h.close());

	const requested: Array<{ id: string; tool: string }> = [];
	const blocked: Array<{ agent: string; tool: string; task: number }> = [];
	const published: string[] = [];
	h.pine.bus.subscribe("alerts/#", (e) => void published.push(e.topic));
	h.pine.bus.subscribe("approval/requested", (e) => {
		const req = e.payload as { id: string; tool: string };
		requested.push(req);
		h.pine.approvals.decide(req.id, true, "test-allow");
	});
	h.pine.bus.subscribe("approval/blocked", (e) => void blocked.push(e.payload as any));

	// Default security.unattendedApproval = "deny": background event run fails fast without any approval/requested modal.
	const bgDeny = h.pine.agents.submit({
		agent: "main",
		session: "bg",
		kind: "event",
		label: "monitor: ping",
		trust: "owner",
		prompt: mockMsg([{ tools: [{ name: "publish_event", args: { topic: "alerts/deny", payload: {} } }] }]),
	});
	await until(() => h.pine.tasks.get(bgDeny.id)?.status === "done", 5000, "deny bg run done");
	assert.equal(requested.length, 0, "no blocking approval modal opened");
	assert.equal(blocked.length, 1, "approval/blocked emitted");
	assert.equal(blocked[0].tool, "publish_event");
	assert.equal(blocked[0].task, bgDeny.id);
	assert.deepEqual(published, []);

	// Switch agent override to "ask" -> background event run opens approval/requested and runs once approved.
	await h.pine.agents.updateAgent("main", { unattendedApproval: "ask" });
	const bgAsk = h.pine.agents.submit({
		agent: "main",
		session: "bg",
		kind: "event",
		label: "monitor: ping2",
		trust: "owner",
		prompt: mockMsg([{ tools: [{ name: "publish_event", args: { topic: "alerts/ask", payload: {} } }] }]),
	});
	await until(() => h.pine.tasks.get(bgAsk.id)?.status === "done", 5000, "ask bg run done");
	assert.equal(requested.length, 1);
	assert.equal(requested[0].tool, "publish_event");
	assert.deepEqual(published, ["alerts/ask"]);
});

test("POST /sources/trust updates source trust live and persists without daemon restart", async (t) => {
	const h = await harness({
		pine: {
			http: { port: 0 },
			sources: { hook: { type: "webhook", open: true, start: "always" } },
		},
		agents: {
			main: {
				agent: {
					subscribe: [{ source: "hook", session: "new", throttle: "0s" }],
				},
			},
		},
	});
	t.after(() => h.close());

	const base = `http://127.0.0.1:${h.pine.http!.port}`;
	const auth = { authorization: `Bearer ${h.pine.token}`, "content-type": "application/json" };

	// Initially untrusted -> webhook delivery marks the spawned task as tainted.
	const d1 = await fetch(`${base}/hook/hook`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ n: 1 }) });
	assert.equal(d1.status, 202);
	await until(() => h.pine.tasks.list({ agent: "main", limit: 10 }).some((x) => x.kind === "event" && x.status === "done"), 5000, "first hook task done");
	const t1 = h.pine.tasks.list({ agent: "main", limit: 10 }).find((x) => x.kind === "event")!;
	assert.ok(t1.meta.tainted, "untrusted source taints subscribed turn");

	// Promote source to trust: "owner" live via Owner API.
	const promote = await fetch(`${base}/sources/trust`, { method: "POST", headers: auth, body: JSON.stringify({ name: "hook", trust: "owner" }) });
	assert.equal(promote.status, 200);
	assert.equal(((await promote.json()) as any).trust, "owner");

	// Persisted to pine.json.
	assert.equal(loadConfig(h.home).sources.hook.trust, "owner");

	// Next delivery runs WITHOUT taint immediately (no daemon restart).
	const d2 = await fetch(`${base}/hook/hook`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ n: 2 }) });
	assert.equal(d2.status, 202);
	await until(() => h.pine.tasks.list({ agent: "main", limit: 10 }).filter((x) => x.kind === "event" && x.status === "done").length >= 2, 5000, "second hook task done");
	const t2 = h.pine.tasks.list({ agent: "main", limit: 10 }).filter((x) => x.kind === "event").sort((a, b) => b.id - a.id)[0]!;
	assert.equal(t2.meta.tainted, undefined, "promoted owner source does not taint subscribed turn");

	// Demote back to untrusted live -> persists cleanly.
	const demote = await fetch(`${base}/sources/trust`, { method: "POST", headers: auth, body: JSON.stringify({ name: "hook", trust: "untrusted" }) });
	assert.equal(demote.status, 200);
	assert.equal(loadConfig(h.home).sources.hook.trust, "untrusted");
});
