import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { classify } from "../src/actions.ts";
import { harness, mockMsg } from "./support/harness.ts";

test("open_file tool validates paths, emits pine/file with normalized POSIX path, and is look-only", async (t) => {
	const h = await harness({ agents: { main: {} } });
	t.after(() => h.close());

	const ws = h.workspace("main");
	fs.mkdirSync(path.join(ws, "docs"), { recursive: true });
	fs.writeFileSync(path.join(ws, "PLAN.md"), "# Plan\n\nDetails here.\n");
	fs.writeFileSync(path.join(ws, "docs", "spec.md"), "# Spec\n");

	// External file outside workspace (and symlink pointing to it) must be rejected.
	const extDir = fs.mkdtempSync(path.join(os.tmpdir(), "pine-open-file-ext-"));
	t.after(() => fs.rmSync(extDir, { recursive: true, force: true }));
	const outside = path.join(extDir, "outside.md");
	fs.writeFileSync(outside, "secret");
	if (process.platform !== "win32") {
		fs.symlinkSync(outside, path.join(ws, "escape.md"));
	}

	// Action class is read-only "look" (allowed in plan mode too).
	const dummyCtx = {
		cwd: ws,
		roots: { workspace: ws, sandboxHome: ws, ownedWrite: [ws], others: [] },
		shellReaches: false,
		reachable: () => false,
		tainted: false,
	} as any;
	assert.equal(classify("open_file", { path: "PLAN.md" }, dummyCtx).cls, "look");

	const events: Array<{ agent: string; session: string; file: string }> = [];
	const off = h.pine.bus.subscribe("pine/file", (e) => {
		events.push(e.payload as any);
	});
	t.after(off);

	const absSpec = path.join(ws, "docs", "spec.md");
	await h.pine.agents.run({
		agent: "main",
		session: "main",
		prompt: mockMsg([
			{
				tools: [
					{ name: "open_file", args: { path: "PLAN.md" } },
					{ name: "open_file", args: { path: absSpec } },
					{ name: "open_file", args: { path: outside } },
					{ name: "open_file", args: { path: "../outside.md" } },
					{ name: "open_file", args: { path: "docs" } },
					{ name: "open_file", args: { path: "missing.md" } },
					...(process.platform !== "win32" ? [{ name: "open_file", args: { path: "escape.md" } }] : []),
				],
			},
			{ text: "DONE" },
		]),
		trust: "owner",
	});

	assert.deepEqual(events, [
		{ agent: "main", session: "main", file: "PLAN.md" },
		{ agent: "main", session: "main", file: "docs/spec.md" },
	]);

	const results = h.toolResults();
	assert.match(results[0], /Opened PLAN\.md in the file viewer/);
	assert.match(results[1], /Opened docs\/spec\.md in the file viewer/);
	assert.match(results[2], /path must be inside/i);
	assert.match(results[3], /path must be inside/i);
	assert.match(results[4], /not a file/i);
	assert.match(results[5], /file not found/i);
	if (process.platform !== "win32") {
		assert.match(results[6], /path must be inside/i);
	}
});

test("open_file works against an opened conversation folder and is absent in untrusted runs", async (t) => {
	const h = await harness({
		pine: { main: "main", routes: [{ on: "hook/in", agent: "main" }] },
		agents: { main: {} },
	});
	t.after(() => h.close());

	const folder = fs.mkdtempSync(path.join(os.tmpdir(), "pine-open-file-proj-"));
	t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
	fs.writeFileSync(path.join(folder, "DESIGN.md"), "# Design\n");
	h.pine.agents.setFolder("main", "feat", folder);

	const got = h.pine.bus.waitFor("pine/file");
	await h.pine.agents.run({
		agent: "main",
		session: "feat",
		prompt: mockMsg([{ tools: [{ name: "open_file", args: { path: "DESIGN.md" } }] }, { text: "OK" }]),
		trust: "owner",
	});
	const ev = await got;
	assert.deepEqual(ev.payload, { agent: "main", session: "feat", file: "DESIGN.md" });

	// Untrusted run never gets open_file.
	const done = h.pine.bus.waitFor("agent/main/done");
	h.pine.bus.publish("hook/in", { text: "open DESIGN.md" }, { source: "http" });
	await done;
	const untrustedReq = h.mock.state.requests.at(-1)!;
	assert.equal(h.toolsOffered(untrustedReq).includes("open_file"), false, "untrusted run must not have open_file");
});
