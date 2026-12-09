import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { sandboxAvailable } from "../src/security.ts";
import { detectTargetAt, extractBashWritePaths, mergeCandidate } from "../src/worktree-nudge.ts";
import { harness, mockMsg } from "./support/harness.ts";

const boxed = { skip: !sandboxAvailable() };

function git(dir: string, ...args: string[]): string {
	return execFileSync(
		"git",
		["-C", dir, "-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args],
		{ stdio: "pipe", env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null" } },
	).toString();
}

function makeRepo(t: TestContext): { dir: string; addWorktree: (name: string, branch: string) => string } {
	const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.homedir(), ".pine-test-nudge-")));
	t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
	fs.mkdirSync(path.join(dir, "src"));
	fs.writeFileSync(path.join(dir, "src", "app.ts"), "export const v = 1;\n");
	git(dir, "init", "-q", "-b", "main");
	git(dir, "add", ".");
	git(dir, "commit", "-q", "-m", "initial");
	const addWorktree = (name: string, branch: string) => {
		const wt = path.join(dir, ".worktrees", name);
		fs.mkdirSync(path.dirname(wt), { recursive: true });
		git(dir, "worktree", "add", "-q", "-b", branch, wt);
		return fs.realpathSync(wt);
	};
	return { dir, addWorktree };
}

const call = (name: string, args: Record<string, unknown>) => ({ name, args });

test("worktree-nudge: extractBashWritePaths ignores read-only commands and normal shell work", () => {
	const cwd = os.tmpdir();
	for (const cmd of [
		"ls -la",
		"cat README.md",
		"git status",
		"git log -n 10 --oneline",
		"git diff HEAD~1",
		"git branch -a",
		"git worktree list",
		"gh pr list",
		"gh pr view 42",
		"gh pr checks 42",
		"npm test",
	]) {
		assert.deepEqual(extractBashWritePaths(cmd, cwd), [], `read-only command must not trigger: ${cmd}`);
	}
});

test("worktree-nudge: extractBashWritePaths extracts worktree add, commit, and gh pr create targets", (t) => {
	const { dir, addWorktree } = makeRepo(t);
	const wt = addWorktree("fix-a", "feat/fix-a");

	const addPaths = extractBashWritePaths(`git -C "${dir}" worktree add "${wt}" -b feat/fix-a`, os.tmpdir());
	assert.ok(addPaths.includes(wt), `expected worktree path in ${JSON.stringify(addPaths)}`);

	const commitPaths = extractBashWritePaths(`cd "${wt}" && git commit -am "update"`, os.tmpdir());
	assert.ok(commitPaths.includes(wt), `expected cd target in ${JSON.stringify(commitPaths)}`);

	const prPaths = extractBashWritePaths(`cd "${wt}" && gh pr create --fill`, os.tmpdir());
	assert.ok(prPaths.includes(wt), `expected gh pr create target in ${JSON.stringify(prPaths)}`);
});

test("worktree-nudge: detectTargetAt distinguishes main repo, linked worktree, plain dirs, and skipRoots", (t) => {
	const { dir, addWorktree } = makeRepo(t);
	const wt = addWorktree("manual", "feat/manual");
	const plain = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "pine-plain-nudge-")));
	t.after(() => fs.rmSync(plain, { recursive: true, force: true }));

	assert.equal(detectTargetAt(plain, []), undefined, "plain non-git folder is ignored");
	assert.equal(detectTargetAt(path.join(dir, "src", "app.ts"), [dir]), undefined, "skipRoots are ignored");

	const repoHit = detectTargetAt(path.join(dir, "src", "app.ts"), [], 100);
	assert.equal(repoHit?.kind, "repo");
	assert.equal(repoHit?.path, dir);
	assert.equal(repoHit?.repo, dir);

	const wtHit = detectTargetAt(path.join(wt, "src", "app.ts"), [], 200);
	assert.equal(wtHit?.kind, "worktree");
	assert.equal(wtHit?.path, wt);
	assert.equal(wtHit?.repo, dir);
	assert.equal(wtHit?.branch, "feat/manual");

	// A linked worktree candidate supersedes a plain repo candidate for the same repository.
	const merged = mergeCandidate([repoHit!], wtHit!);
	assert.equal(merged.length, 1);
	assert.equal(merged[0].kind, "worktree");
	assert.equal(merged[0].path, wt);
});

test("worktree-nudge: normal chat and read-only tools never trigger a nudge; writing in orphan worktree or repo does", boxed, async (t) => {
	const { dir, addWorktree } = makeRepo(t);
	const wt = addWorktree("manual-pr", "feat/manual-pr");
	const h = await harness({ agents: { main: { agent: { mode: "auto" } } } });
	t.after(() => h.close());
	const run = (session: string, steps: any[]) => h.pine.agents.run({ agent: "main", prompt: mockMsg(steps), session, trust: "owner" });

	// 1. Plain chat + read-only tools (read + git status) in the worktree produce NO nudge.
	await run("chat-only", [{ text: "Just brainstorming ideas." }]);
	assert.equal(h.pine.agents.worktreeNudgeOf("main", "chat-only"), null);

	await run("read-only", [
		{
			tools: [
				call("read", { path: path.join(wt, "src", "app.ts") }),
				call("bash", { command: `git -C "${wt}" status` }),
			],
		},
		{ text: "Checked it." },
	]);
	assert.equal(h.pine.agents.worktreeNudgeOf("main", "read-only"), null, "reads and git status never nudge");

	// 2. Writing a file inside the main repository checkout produces a repo-only nudge.
	await run("edit-repo", [
		{ tools: [call("write", { path: path.join(dir, "src", "app.ts"), content: "export const v = 2;\n" })] },
		{ text: "Edited repo." },
	]);
	const repoNudge = h.pine.agents.worktreeNudgeOf("main", "edit-repo");
	assert.equal(repoNudge?.candidates.length, 1);
	assert.equal(repoNudge?.candidates[0].kind, "repo");
	assert.equal(repoNudge?.candidates[0].path, dir);

	// 3. Dismissing hides it and suppresses re-nudging for the same path.
	h.pine.agents.dismissWorktreeNudge("main", "edit-repo", [dir]);
	assert.equal(h.pine.agents.worktreeNudgeOf("main", "edit-repo"), null);
	await run("edit-repo", [
		{ tools: [call("write", { path: path.join(dir, "src", "app.ts"), content: "export const v = 3;\n" })] },
		{ text: "Edited again." },
	]);
	assert.equal(h.pine.agents.worktreeNudgeOf("main", "edit-repo"), null, "dismissed path stays quiet");

	// 4. Writing inside an orphan linked worktree produces a worktree nudge; adoptWorktree links it & clears nudge.
	await run("edit-wt", [
		{ tools: [call("write", { path: path.join(wt, "src", "app.ts"), content: "export const v = 99;\n" })] },
		{ text: "Updated worktree." },
	]);
	const wtNudge = h.pine.agents.worktreeNudgeOf("main", "edit-wt");
	assert.equal(wtNudge?.candidates.length, 1);
	assert.equal(wtNudge?.candidates[0].kind, "worktree");
	assert.equal(wtNudge?.candidates[0].branch, "feat/manual-pr");
	assert.equal(wtNudge?.candidates[0].path, wt);

	const adopted = await h.pine.agents.adoptWorktree("main", "edit-wt", wt);
	assert.equal(adopted.branch, "feat/manual-pr");
	assert.equal(adopted.path, wt);
	assert.equal(h.pine.agents.folderOf("main", "edit-wt"), wt);
	assert.equal(h.pine.agents.worktreeOf("main", "edit-wt")?.branch, "feat/manual-pr");
	assert.equal(h.pine.agents.worktreeNudgeOf("main", "edit-wt"), null, "nudge clears once adopted");

	// 5. Another unattached conversation writing to that already-attached worktree stays quiet (no duplicate noise).
	await run("other-conv", [
		{ tools: [call("write", { path: path.join(wt, "src", "app.ts"), content: "export const v = 100;\n" })] },
		{ text: "Touched owned wt." },
	]);
	assert.equal(h.pine.agents.worktreeNudgeOf("main", "other-conv"), null, "already-attached worktree does not nudge another conversation");
});

test("worktree-nudge: setFolder auto-adopts linked worktrees and N:1 discardWorktree refcounts safely", boxed, async (t) => {
	const { addWorktree } = makeRepo(t);
	const wt = addWorktree("shared-wt", "feat/shared-wt");
	const h = await harness({ agents: { main: { agent: { mode: "auto" } } } });
	t.after(() => h.close());

	// Pointing setFolder directly at a linked worktree auto-adopts it.
	const set1 = await h.pine.agents.setFolder("main", "s1", wt);
	assert.equal(set1.folder, wt);
	assert.equal(h.pine.agents.worktreeOf("main", "s1")?.branch, "feat/shared-wt");

	// A second conversation can also attach the same worktree (N:1 supported without hard lock).
	const set2 = await h.pine.agents.adoptWorktree("main", "s2", wt);
	assert.equal(set2.branch, "feat/shared-wt");
	assert.equal(h.pine.agents.worktreeOf("main", "s2")?.path, wt);

	// Discarding the first conversation detaches it WITHOUT removing the worktree on disk (s2 still uses it).
	await h.pine.agents.discardWorktree("main", "s1");
	assert.equal(h.pine.agents.worktreeOf("main", "s1"), undefined);
	assert.ok(fs.existsSync(wt), "worktree stays on disk while another conversation is still attached");
	assert.equal(h.pine.agents.worktreeOf("main", "s2")?.path, wt);

	// Discarding the last conversation removes the worktree on disk.
	await h.pine.agents.discardWorktree("main", "s2");
	assert.equal(h.pine.agents.worktreeOf("main", "s2"), undefined);
	assert.ok(!fs.existsSync(wt), "worktree is removed once the last conversation detaches");
});
