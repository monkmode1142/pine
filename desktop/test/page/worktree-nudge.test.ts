import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { sandboxAvailable } from "../../../src/security.ts";
import { mockMsg } from "../../../test/support/harness.ts";
import type { Tab } from "../../src/model.ts";
import { openPage } from "../support/page.ts";

const nudgeOf = (t: Tab): Tab["nudge"] => t.nudge;
const worktreeOf = (t: Tab): Tab["worktree"] => t.worktree;

const sandboxed = { skip: !sandboxAvailable() && "no sandbox on this system" };

const gitIn = (dir: string, ...args: string[]) =>
	execFileSync(
		"git",
		["-C", dir, "-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false", ...args],
		{ stdio: "ignore", env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null" } },
	);

function repoWithWorktree(t: TestContext): { repo: string; wt: string } {
	const repo = fs.realpathSync(fs.mkdtempSync(path.join(os.homedir(), ".pine-page-nudge-")));
	t.after(() => fs.rmSync(repo, { recursive: true, force: true }));
	fs.mkdirSync(path.join(repo, "src"));
	fs.writeFileSync(path.join(repo, "src", "index.ts"), "export const x = 1;\n");
	gitIn(repo, "init", "-q", "-b", "main");
	gitIn(repo, "add", ".");
	gitIn(repo, "commit", "-qm", "initial");
	const wt = path.join(repo, ".worktrees", "manual-branch");
	fs.mkdirSync(path.dirname(wt), { recursive: true });
	gitIn(repo, "worktree", "add", "-q", "-b", "feat/manual-branch", wt);
	return { repo, wt: fs.realpathSync(wt) };
}

test("worktreeNudges preference defaults to true and can be toggled off via prefs", async (t) => {
	const p = await openPage({ agents: { main: {} } });
	t.after(() => p.close());

	assert.equal(p.store.worktreeNudges, true);
	p.store.prefs = await (globalThis as any).window.pine.prefs({ worktreeNudges: false });
	p.store.touch();
	assert.equal(p.store.worktreeNudges, false);
	assert.equal(p.prefs().worktreeNudges, false);
	p.store.prefs = await (globalThis as any).window.pine.prefs({ worktreeNudges: true });
	p.store.touch();
	assert.equal(p.store.worktreeNudges, true);
	assert.equal(p.prefs().worktreeNudges, true);

	const pOff = await openPage({ agents: { main: {} }, prefs: { worktreeNudges: false } });
	t.after(() => pOff.close());
	assert.equal(pOff.store.worktreeNudges, false);
});

test("unattached Agent workspace tab receives live worktree nudge, adopts it, or dismisses it", sandboxed, async (t) => {
	const { repo, wt } = repoWithWorktree(t);
	const p = await openPage({ agents: { main: { agent: { mode: "auto" } } } });
	t.after(() => p.close());

	// 1. Trigger a write inside the orphan linked worktree from an Agent workspace tab.
	const tab = p.tab();
	assert.equal(tab.folder, undefined);
	assert.equal(tab.worktree, undefined);
	assert.equal(tab.nudge, undefined);

	await p.store.submit(
		tab,
		mockMsg([
			{ tools: [{ name: "write", args: { path: path.join(wt, "src", "index.ts"), content: "export const x = 2;\n" } }] },
			{ text: "Updated the manual worktree." },
		]),
	);

	await p.until(() => !tab.busy && nudgeOf(tab)?.candidates.some((c) => c.kind === "worktree" && c.path === wt), "tab finishes turn and receives worktree nudge");
	assert.equal(nudgeOf(tab)?.candidates[0].branch, "feat/manual-branch");

	// 2. Adopting attaches the worktree and clears the nudge.
	await p.store.adoptWorktree(tab, wt);
	assert.equal(nudgeOf(tab), undefined);
	assert.equal(worktreeOf(tab)?.branch, "feat/manual-branch");
	assert.equal(path.resolve(tab.folder ?? ""), path.resolve(wt));

	// 3. A second unattached conversation editing the main repo gets a repo nudge and can dismiss it persistently.
	await p.store.newConversation("main");
	const tab2 = p.tab();
	await p.store.submit(
		tab2,
		mockMsg([
			{ tools: [{ name: "write", args: { path: path.join(repo, "src", "index.ts"), content: "export const x = 3;\n" } }] },
			{ text: "Updated the main repo." },
		]),
	);

	await p.until(() => !tab2.busy && tab2.nudge?.candidates.some((c) => c.kind === "repo" && c.path === repo), "tab2 finishes turn and receives repo nudge");
	await p.store.dismissNudge(tab2, [repo]);
	assert.equal(tab2.nudge, undefined);
	const after = await p.api.nudge("main", tab2.session);
	assert.equal(after.nudge, null);
});
