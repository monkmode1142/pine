// Desktop client contracts for Saved permissions, Settings index, mode labels, and approval persist.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { harness, mockMsg, until } from "../../test/support/harness.ts";
import { callDaemon } from "../electron/daemon.ts";
import { PLACES } from "../src/settings-index.ts";
import { MODES } from "../src/text.ts";

const call = (name: string, args: Record<string, unknown>) => ({ name, args });

test("settings-index registers Saved permissions under Safety & Limits and omits removed taint keys", () => {
	const entry = PLACES.find((x) => x.id === "safety-permissions");
	assert.ok(entry, "safety-permissions is indexed in settings-index.ts");
	assert.equal(entry.section, "safety");
	assert.equal(entry.title, "Saved permissions");
	assert.ok(entry.words?.includes("permissions"));
	assert.ok(entry.words?.includes("persist"));

	assert.equal(PLACES.some((x) => x.id.includes("taint")), false, "no taint setting remains in PLACES");
});

test("MODES lists Auto first and covers all five modes without taint wording", () => {
	assert.deepEqual(
		MODES.map((m) => m.value),
		["auto", "safe", "plan", "manual", "bypass"],
	);
	for (const mode of MODES) {
		assert.ok(!/\btaint/i.test(mode.about), `mode ${mode.value} description should not mention taint`);
	}
});

test("desktop daemon bridge handles GET/POST /permissions, omits removed taint settings, and persists Always allow", async (t) => {
	const h = await harness({
		pine: { http: { port: 0 } },
		agents: {
			main: {
				agent: {
					mode: "auto",
					permissions: [{ action: "bash", target: "echo *", effect: "ask" }],
				},
			},
			scout: { agent: { mode: "auto" } },
		},
	});
	t.after(() => h.close());
	const daemon = { base: `http://127.0.0.1:${h.pine.http!.port}`, token: h.pine.token };

	// Settings list omits removed taint keys.
	const settingsRes = await callDaemon(daemon, "GET", "/settings");
	assert.equal(settingsRes.ok, true);
	const keys = (settingsRes.data as Array<{ key: string }>).map((s) => s.key);
	assert.ok(!keys.includes("security.taint"), "security.taint is removed from /settings");
	assert.ok(!keys.includes("security.bypassWhenTainted"), "security.bypassWhenTainted is removed from /settings");

	// GET /permissions lists global + per-agent rules.
	const initial = await callDaemon(daemon, "GET", "/permissions");
	assert.equal(initial.ok, true);
	assert.deepEqual(initial.data, {
		global: [],
		agents: {
			main: [{ action: "bash", target: "echo *", effect: "ask" }],
			scout: [],
		},
	});

	// POST /permissions adds and removes global rules and rejects invalid payloads.
	const added = await callDaemon(daemon, "POST", "/permissions", {
		scope: "global",
		add: { action: "bash", target: "git status*", effect: "allow" },
	});
	assert.equal(added.ok, true);
	assert.deepEqual((added.data as { global: unknown[] }).global, [{ action: "bash", target: "git status*", effect: "allow" }]);

	const invalid = await callDaemon(daemon, "POST", "/permissions", {
		scope: "global",
		add: { action: "bash", target: "*", effect: "maybe" },
	});
	assert.equal(invalid.ok, false);
	assert.equal(invalid.status, 400);

	const removed = await callDaemon(daemon, "POST", "/permissions", { scope: "global", remove: 0 });
	assert.equal(removed.ok, true);
	assert.deepEqual((removed.data as { global: unknown[] }).global, []);

	// Approval prompt carries persist offer; answering with persist: true writes to agent.json and bypasses future prompts.
	const first = h.pine.agents.submit({
		agent: "main",
		session: "first",
		prompt: mockMsg([{ tools: [call("bash", { command: "echo hello world" })] }, { text: "first done" }], "run echo "),
		trust: "owner",
	});
	await until(async () => {
		const res = await callDaemon(daemon, "GET", "/approvals");
		return res.ok && Array.isArray(res.data) && res.data.length === 1;
	}, 5000, "approval prompt to appear");

	const pending = (await callDaemon(daemon, "GET", "/approvals")).data as Array<{ id: string; tool?: string; persist?: { action: string; target: string; label: string } }>;
	assert.equal(pending[0].tool, "bash");
	assert.deepEqual(pending[0].persist, { action: "bash", target: "echo hello *", label: "echo hello *" });

	const decided = await callDaemon(daemon, "POST", `/approvals/${pending[0].id}`, { allow: true, persist: true });
	assert.equal(decided.ok, true);
	const firstRes = await h.pine.agents.wait(first.id);
	assert.equal(firstRes.text, "first done");

	const afterPersist = await callDaemon(daemon, "GET", "/permissions");
	assert.equal(afterPersist.ok, true);
	assert.deepEqual((afterPersist.data as { agents: Record<string, unknown[]> }).agents.main, [
		{ action: "bash", target: "echo *", effect: "ask" },
		{ action: "bash", target: "echo hello *", effect: "allow" },
	]);
	const disk = JSON.parse(fs.readFileSync(path.join(h.home, "agents", "main", "agent.json"), "utf8"));
	assert.deepEqual(disk.permissions, (afterPersist.data as { agents: Record<string, unknown[]> }).agents.main);

	// Matching command in a fresh conversation runs without prompting.
	const second = h.pine.agents.submit({
		agent: "main",
		session: "second",
		prompt: mockMsg([{ tools: [call("bash", { command: "echo hello again" })] }, { text: "second done" }], "run echo again "),
		trust: "owner",
	});
	const secondRes = await h.pine.agents.wait(second.id);
	assert.equal(secondRes.text, "second done");
});
