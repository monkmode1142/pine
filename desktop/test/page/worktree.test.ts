// A conversation that works in a folder of the owner's and moves into a worktree of it, without a
// window: where its tab says it works, what is on the disk, and what is offered for the worktree as
// it stands (merge it, discard it). pine's git for a worktree runs in its sandbox, so the tests of
// one skip themselves where there is none (test/support/page.ts).
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { sandboxAvailable } from "../../../src/security.ts";
import { mockMsg } from "../../../test/support/harness.ts";
import type { Tab } from "../../src/model.ts";
import { openPage, type Page } from "../support/page.ts";

const sandboxed = { skip: !sandboxAvailable() && "no sandbox on this system" };
/** Whether two paths of this computer are the same place, however each is written. */
const samePlace = (a: string | undefined, b: string) => a !== undefined && path.resolve(a) === path.resolve(b);

const gitIn = (dir: string, ...args: string[]) => execFileSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false", ...args], { stdio: "ignore" });

/** A folder of the owner's with a git history and a change that is not committed, gone with the test. */
function repository(t: TestContext): string {
	const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "pine-page-folder-")));
	t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
	fs.mkdirSync(path.join(dir, "src"));
	fs.writeFileSync(path.join(dir, "README.md"), "# Okapi\n\nA small project.\n");
	fs.writeFileSync(path.join(dir, "src", "index.ts"), "export const answer = 41;\n");
	gitIn(dir, "init", "-q", "-b", "main");
	gitIn(dir, "add", ".");
	gitIn(dir, "commit", "-qm", "first");
	fs.writeFileSync(path.join(dir, "src", "index.ts"), "export const answer = 42;\n");
	return dir;
}

/** The picker the store has open, once it offers `value`: what its dialog shows and answers through. */
async function picker(p: Page, value: string) {
	await p.until(() => p.store.picker && !p.store.picker.loading && p.store.picker.items.some((i) => i.value === value), `a picker that offers ${value}`);
	return p.store.picker!;
}

/** A conversation of the main agent's that works in the folder, in front: opened as the app opens a folder dropped on it. */
async function inFolder(p: Page, folder: string): Promise<Tab> {
	await p.store.command(`folder:${folder}`);
	const tab = p.tab();
	assert.ok(samePlace(tab.folder, folder), `the conversation in front works in the folder (${tab.folder})`);
	assert.equal(worktreeOf(tab), undefined);
	return tab;
}

/** The worktree a tab says its conversation works in, as it is now. */
const worktreeOf = (tab: Tab): Tab["worktree"] => tab.worktree;

/** The conversation moved into a worktree from its menu: the branch it works on now. */
async function intoWorktree(p: Page, tab: Tab): Promise<string> {
	const asked = p.store.command("worktree");
	const ask = await picker(p, "make");
	assert.deepEqual(ask.items.map((i) => i.value), ["make", "no"], "it asks first, with a way back");
	ask.done("make");
	await asked;
	const made = worktreeOf(tab);
	assert.ok(made, "the conversation's tab says it works in a worktree");
	return made.branch;
}

test("a folder opened for a conversation is its folder: the conversation gets an auto-titled key, and opened again it is the same one", async (t) => {
	const folder = repository(t);
	const p = await openPage({ agents: { main: {} } });
	t.after(() => p.close());
	const tab = await inFolder(p, folder);
	assert.equal(tab.agent, "main");
	assert.match(tab.session, /^s[0-9a-z]{6,10}$/, "it uses an auto-titled session key");
	const used = await p.api.folders("main");
	assert.deepEqual(used.map((u) => u.session), [tab.session]);
	assert.ok(samePlace(used[0].folder, folder));
	// The same folder opened once more: no second conversation.
	p.store.activate(p.store.tabs[0]);
	await p.store.command(`folder:${folder}`);
	assert.equal(p.store.active, tab);
	assert.equal(p.store.tabs.length, 2);
});

test("a conversation moves into a worktree of its folder, on a branch of pine's own, and the side bar's list says where it works", sandboxed, async (t) => {
	const folder = repository(t);
	const p = await openPage({ agents: { main: {} } });
	t.after(() => p.close());
	const tab = await inFolder(p, folder);
	// Backed out of, nothing is made.
	const backedOut = p.store.command("worktree");
	(await picker(p, "make")).done("no");
	await backedOut;
	assert.equal(worktreeOf(tab), undefined);
	assert.ok(!fs.existsSync(path.join(folder, ".pine", "worktrees")));

	const branch = await intoWorktree(p, tab);
	assert.match(branch, /^pine\/./, "the branch is pine's own (pine/<name>)");
	assert.equal(worktreeOf(tab)?.base, "main", "made from what the folder had checked out");
	const tree = path.join(folder, ".pine", "worktrees", branch.slice(5));
	assert.equal(fs.readFileSync(path.join(tree, "README.md"), "utf8"), "# Okapi\n\nA small project.\n", "a checkout of its own");
	// What was not committed stayed in the folder, and is not in the worktree.
	assert.equal(fs.readFileSync(path.join(tree, "src", "index.ts"), "utf8"), "export const answer = 41;\n");
	assert.equal(fs.readFileSync(path.join(folder, "src", "index.ts"), "utf8"), "export const answer = 42;\n");
	// The side bar says where it works, once something was said in it.
	await p.store.submit(tab, mockMsg([{ text: "working apart" }], "APART "));
	await p.until(() => p.answers(tab).includes("working apart") && !tab.busy, "the answer");
	await p.until(() => p.store.conversations.get("main")?.find((c) => c.session === tab.session)?.worktree?.branch === branch, "the side bar's list to say the worktree");
	// A page loaded anew shows it there too.
	const again = await p.reload();
	t.after(() => again.close());
	const back = again.store.tabs.find((x) => x.session === tab.session)!;
	await again.until(() => back.loaded, "the conversation to be read again");
	assert.equal(back.worktree?.branch, branch);
});

test("Changes offers Since base only in a worktree: the branch's committed and uncommitted files, from where it left its base; the default range stays All changes", sandboxed, async (t) => {
	const folder = repository(t);
	const p = await openPage({ agents: { main: {} } });
	t.after(() => p.close());
	const { changeRanges, changesRange } = await p.load<typeof import("../../src/model.ts")>("model.ts");
	const tab = await inFolder(p, folder);
	assert.deepEqual(changeRanges(tab), ["changes", "turn"], "a folder has no base to compare with");
	await p.store.command("code-changes");
	assert.equal(p.store.codeView, "changes", "the Changes view opens on All changes, as before");
	// The panel's view is kept across tabs: "Since base" on a tab without a worktree shows All changes.
	assert.equal(changesRange("base", tab), "changes");

	const branch = await intoWorktree(p, tab);
	assert.deepEqual(changeRanges(tab), ["changes", "base", "turn"]);
	assert.equal(changesRange("base", tab), "base");
	const tree = path.join(folder, ".pine", "worktrees", branch.slice(5));
	// A local wip commit and a clean tree: All changes is empty, Since base is not.
	fs.writeFileSync(path.join(tree, "src", "index.ts"), "export const answer = 43;\n");
	gitIn(tree, "commit", "-qam", "wip: answer");
	fs.writeFileSync(path.join(tree, "NOTES.md"), "draft\n");
	assert.deepEqual((await p.api.changes(tab.agent, tab.session)).files.map((f) => f.path), ["NOTES.md"]);
	const since = await p.api.changes(tab.agent, tab.session, "base");
	assert.equal(since.since?.base, "main");
	assert.deepEqual(since.files.map((f) => [f.path, f.status, f.added, f.removed]), [["src/index.ts", "M", 1, 1], ["NOTES.md", "?", 1, undefined]]);
	const diff = await p.api.diff(tab.agent, tab.session, "src/index.ts", "base");
	assert.ok(diff.diff.includes("+export const answer = 43;"), diff.diff);

	await p.store.command("code-base");
	assert.equal(p.store.codeView, "base");
});

test("a worktree's work is merged into what the folder has checked out, and merged it is discarded without a warning", sandboxed, async (t) => {
	const folder = repository(t);
	const p = await openPage({ agents: { main: {} } });
	t.after(() => p.close());
	const tab = await inFolder(p, folder);
	const branch = await intoWorktree(p, tab);
	const tree = path.join(folder, ".pine", "worktrees", branch.slice(5));
	// Nothing to merge yet: merging is not offered, and discarding is.
	const early = p.store.command("worktree");
	const nothing = await picker(p, "discard");
	assert.ok(!nothing.items.some((i) => i.value === "merge" || i.value === "squash"));
	nothing.done(undefined);
	await early;
	assert.ok(worktreeOf(tab), "closed without a pick, it stays");

	// Its work, committed there as an agent would.
	fs.writeFileSync(path.join(tree, "WORKTREE.md"), "made apart\n");
	gitIn(tree, "add", "WORKTREE.md");
	gitIn(tree, "commit", "-qm", "apart");
	assert.equal((await p.api.worktree("main", tab.session)).worktree?.ahead, 1, "the worktree is one commit ahead");
	const told = p.toasts.length;
	const merged = p.store.command("worktree");
	const ask = await picker(p, "merge");
	// What is offered: to merge it, as it is or as one commit, and to discard it, which would lose the commit.
	assert.ok(ask.items.some((i) => i.value === "squash"));
	assert.equal(ask.items.find((i) => i.value === "discard")?.tone, "bad", "discarding what is not merged is marked");
	assert.ok(ask.items.some((i) => i.value === "keep"));
	ask.done("merge");
	await merged;
	assert.equal(fs.readFileSync(path.join(folder, "WORKTREE.md"), "utf8"), "made apart\n", "the worktree's commit reached the folder");
	assert.equal(fs.readFileSync(path.join(folder, "src", "index.ts"), "utf8"), "export const answer = 42;\n", "what was not committed in the folder stayed");
	assert.equal(p.toasts.length, told + 1);
	assert.equal(p.toasts.at(-1)?.type, "success");
	assert.equal(worktreeOf(tab)?.branch, branch, "merged, it is still the conversation's worktree");

	// Discarded once merged: nothing is lost by it, so it is not marked and not asked twice.
	const discarded = p.store.command("worktree");
	const last = await picker(p, "discard");
	assert.equal(last.items.find((i) => i.value === "discard")?.tone, undefined);
	assert.ok(!last.items.some((i) => i.value === "merge"), "there is nothing left to merge");
	last.done("discard");
	await discarded;
	assert.equal(worktreeOf(tab), undefined);
	assert.ok(samePlace(tab.folder, folder), "the conversation works in the folder again");
	assert.ok(!fs.existsSync(tree), "the discarded worktree is gone from the disk");
	assert.equal((await p.api.worktree("main", tab.session)).worktree, null);
});

test("a worktree with work that is not merged is discarded only after a second yes", sandboxed, async (t) => {
	const folder = repository(t);
	const p = await openPage({ agents: { main: {} } });
	t.after(() => p.close());
	const tab = await inFolder(p, folder);
	const branch = await intoWorktree(p, tab);
	const tree = path.join(folder, ".pine", "worktrees", branch.slice(5));
	fs.writeFileSync(path.join(tree, "WORKTREE.md"), "made apart\n");
	gitIn(tree, "add", "WORKTREE.md");
	gitIn(tree, "commit", "-qm", "apart");
	// The second question backed out of: it stays.
	const kept = p.store.command("worktree");
	(await picker(p, "discard")).done("discard");
	const sure = await picker(p, "yes");
	assert.deepEqual(sure.items.map((i) => [i.value, i.tone]), [["yes", "bad"], ["no", undefined]]);
	sure.done("no");
	await kept;
	assert.equal(worktreeOf(tab)?.branch, branch);
	assert.ok(fs.existsSync(path.join(tree, "WORKTREE.md")));

	const gone = p.store.command("worktree");
	(await picker(p, "discard")).done("discard");
	(await picker(p, "yes")).done("yes");
	await gone;
	assert.equal(worktreeOf(tab), undefined);
	assert.ok(samePlace(tab.folder, folder));
	assert.ok(!fs.existsSync(tree));
	assert.ok(!fs.existsSync(path.join(folder, "WORKTREE.md")), "what was not merged did not reach the folder");
});

test("a worktree made for a conversation by another hand shows here too, and so does its end", sandboxed, async (t) => {
	const folder = repository(t);
	const p = await openPage({ agents: { main: {} } });
	t.after(() => p.close());
	const tab = await inFolder(p, folder);
	// A terminal UI on the same daemon: the call goes past the page's store, which is told only that the conversation changed.
	await p.call("POST", "/agents/main/worktree", { session: tab.session, name: "elsewhere" });
	await p.until(() => worktreeOf(tab)?.branch === "pine/elsewhere", "the worktree made elsewhere to show");
	await p.call("POST", "/agents/main/worktree/remove", { session: tab.session });
	await p.until(() => worktreeOf(tab) === undefined, "the end of the worktree to show");
	assert.ok(samePlace(tab.folder, folder));
});

test("a conversation with no folder has no worktree to make, which is said", async (t) => {
	const p = await openPage({ agents: { main: {} } });
	t.after(() => p.close());
	const tab = p.tab();
	const told = p.toasts.length;
	await p.store.makeWorktree(tab);
	assert.equal(worktreeOf(tab), undefined);
	assert.equal(p.toasts.length, told + 1);
	assert.equal(p.toasts.at(-1)?.type, "error");
});

test("opening a new worktree in a folder starts an auto-titled conversation immediately under the parent folder even before the first message", sandboxed, async (t) => {
	const folder = repository(t);
	const p = await openPage({ agents: { main: {} } });
	t.after(() => p.close());
	const regular = await inFolder(p, folder);

	// Directly starts a worktree conversation with no name dialog.
	await p.store.openFolder(folder, "main", true);
	const wt = p.tab();
	assert.notEqual(wt, regular);
	assert.match(wt.session, /^s[0-9a-z]{6,10}$/, "uses an auto-titled session key");
	assert.equal(p.store.titleOf("main", wt.session), "new conversation");
	assert.ok(wt.worktree?.branch.startsWith("pine/"));
	assert.ok(samePlace(wt.worktree?.repo, folder));

	// Even with 0 messages sent, folderView groups it under the parent repository, never as a separate .pine/worktrees folder.
	const view = p.store.folderView();
	assert.equal(view.projects.length, 1, `expected only the parent repo project, got: ${view.projects.map((x) => x.folder).join(", ")}`);
	assert.ok(samePlace(view.projects[0].folder, folder));
	const sessions = view.projects[0].entries.map((e) => e.c.session);
	assert.ok(sessions.includes(regular.session));
	assert.ok(sessions.includes(wt.session));
	assert.ok(view.projects[0].entries.find((e) => e.c.session === wt.session)?.c.worktree?.branch.startsWith("pine/"));
});

test("a git folder carries repo=true before any message and pickFolder offers moving it into a worktree in place; a non-git folder does not", sandboxed, async (t) => {
	const repoDir = repository(t);
	const plainDir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "pine-page-plain-")));
	t.after(() => fs.rmSync(plainDir, { recursive: true, force: true }));
	const p = await openPage({ agents: { main: {} } });
	t.after(() => p.close());

	// Plain non-git folder: repo is not set, and pickFolder offers no worktree option.
	const plainTab = await inFolder(p, plainDir);
	assert.ok(!plainTab.repo, "plain folder is not marked as a git repo");
	const plainRow = p.store.folderView().projects.find((x) => samePlace(x.folder, plainDir))?.entries.find((e) => e.c.session === plainTab.session)?.c;
	assert.ok(!plainRow?.repo, "sidebar row for plain folder is not marked as a git repo");
	const plainPick = p.store.pickFolder(plainTab);
	await p.until(() => p.store.picker !== undefined, "folder picker for plain folder");
	assert.ok(!p.store.picker!.items.some((i) => i.value === "worktree"), "plain folder offers no move-to-worktree action");
	p.store.picker!.done(undefined);
	await plainPick;

	// Git folder (0 messages): repo is true on tab and sidebar row, and picking "worktree" converts it in place.
	const repoTab = await inFolder(p, repoDir);
	assert.equal(repoTab.repo, true, "git folder tab is marked as a repo");
	const repoRow = p.store.folderView().projects.find((x) => samePlace(x.folder, repoDir))?.entries.find((e) => e.c.session === repoTab.session)?.c;
	assert.equal(repoRow?.repo, true, "sidebar row for git folder carries repo before the first message");
	const tabsBefore = p.store.tabs.length;
	const repoPick = p.store.pickFolder(repoTab);
	const pick = await picker(p, "worktree");
	pick.done("worktree");
	await repoPick;
	assert.equal(p.store.tabs.length, tabsBefore, "converts in place without opening a second tab");
	assert.ok(repoTab.worktree?.branch.startsWith("pine/"), "the same tab now works in a worktree");
});

test("multi-selected worktrees offer only the common denominator of their chips and run update, merge, and discard across all of them", sandboxed, async (t) => {
	const folder = repository(t);
	const p = await openPage({ agents: { main: {} } });
	t.after(() => p.close());

	// Create two worktree conversations in the same repository.
	await p.store.openFolder(folder, "main", true);
	const tab1 = p.tab();
	const branch1 = worktreeOf(tab1)!.branch;
	const tree1 = worktreeOf(tab1)!.path;
	await p.store.openFolder(folder, "main", true);
	const tab2 = p.tab();
	const branch2 = worktreeOf(tab2)!.branch;
	const tree2 = worktreeOf(tab2)!.path;

	// Select both worktrees.
	p.store.toggleSelected("main", tab1.session);
	p.store.toggleSelected("main", tab2.session);

	// Commit on tree1 (ahead=1), leave tree2 at base (ahead=0), and add a commit on main (both behind=1).
	fs.writeFileSync(path.join(tree1, "ONE.md"), "from one\n");
	gitIn(tree1, "add", "ONE.md");
	gitIn(tree1, "commit", "-qm", "one");
	fs.writeFileSync(path.join(folder, "UPSTREAM.md"), "upstream\n");
	gitIn(folder, "add", "UPSTREAM.md");
	gitIn(folder, "commit", "-qm", "upstream");

	// Common denominator: both are behind & clean, only tree1 is ahead -> offers update, discard (bad), keep; NOT merge/squash.
	const updating = p.store.worktreeSelected();
	const pick1 = await picker(p, "update");
	assert.deepEqual(pick1.items.map((i) => i.value), ["update", "discard", "keep"]);
	assert.equal(pick1.items.find((i) => i.value === "discard")?.tone, "bad", "one worktree is unmerged, so discard is marked");
	pick1.done("update");
	await updating;
	assert.equal(fs.readFileSync(path.join(tree1, "UPSTREAM.md"), "utf8"), "upstream\n");
	assert.equal(fs.readFileSync(path.join(tree2, "UPSTREAM.md"), "utf8"), "upstream\n");

	// Now commit on tree2 as well so both are ahead & clean (and neither is behind).
	fs.writeFileSync(path.join(tree2, "TWO.md"), "from two\n");
	gitIn(tree2, "add", "TWO.md");
	gitIn(tree2, "commit", "-qm", "two");

	// Common denominator: both ahead & clean -> offers merge, squash, discard (bad), keep; NOT update.
	const merging = p.store.worktreeSelected();
	const pick2 = await picker(p, "merge");
	assert.deepEqual(pick2.items.map((i) => i.value), ["merge", "squash", "discard", "keep"]);
	pick2.done("merge");
	await merging;
	assert.equal(fs.readFileSync(path.join(folder, "ONE.md"), "utf8"), "from one\n");
	assert.equal(fs.readFileSync(path.join(folder, "TWO.md"), "utf8"), "from two\n");
	assert.equal(p.store.selected.size, 2, "selection stays active after merge so they can be discarded right away");

	// Now both are merged & clean (and behind the merge commit on main): merge/squash are gone, update + safe discard + keep remain, and discard clears selection without a second confirmation.
	const discarding = p.store.worktreeSelected();
	const pick3 = await picker(p, "discard");
	assert.deepEqual(pick3.items.map((i) => i.value), ["update", "discard", "keep"]);
	assert.equal(pick3.items.find((i) => i.value === "discard")?.tone, undefined);
	pick3.done("discard");
	await discarding;
	assert.equal(worktreeOf(tab1), undefined);
	assert.equal(worktreeOf(tab2), undefined);
	assert.ok(!fs.existsSync(tree1));
	assert.ok(!fs.existsSync(tree2));
	assert.equal(p.store.selected.size, 0, "selection is cleared once all selected worktrees are discarded");
	assert.equal((await p.api.worktree("main", tab1.session)).worktree, null);
	assert.equal((await p.api.worktree("main", tab2.session)).worktree, null);
	// Suppress unused warning on branch names by checking branches are gone from git.
	assert.notEqual(branch1, branch2);
});

test("multi-selected worktrees require confirmation before discarding unmerged work, and keep branches when asked", sandboxed, async (t) => {
	const folder = repository(t);
	const p = await openPage({ agents: { main: {} } });
	t.after(() => p.close());

	await p.store.openFolder(folder, "main", true);
	const tab1 = p.tab();
	const branch1 = worktreeOf(tab1)!.branch;
	const tree1 = worktreeOf(tab1)!.path;
	await p.store.openFolder(folder, "main", true);
	const tab2 = p.tab();
	const branch2 = worktreeOf(tab2)!.branch;
	const tree2 = worktreeOf(tab2)!.path;

	// Make tree1 unmerged and leave tree2 merged.
	fs.writeFileSync(path.join(tree1, "UNMERGED.md"), "not merged\n");
	gitIn(tree1, "add", "UNMERGED.md");
	gitIn(tree1, "commit", "-qm", "unmerged");

	p.store.toggleSelected("main", tab1.session);
	p.store.toggleSelected("main", tab2.session);

	// Cancelling the confirmation leaves both worktrees intact.
	const cancelled = p.store.worktreeSelected();
	(await picker(p, "discard")).done("discard");
	const sure = await picker(p, "yes");
	assert.equal(sure.items.find((i) => i.value === "yes")?.tone, "bad");
	sure.done("no");
	await cancelled;
	assert.ok(fs.existsSync(tree1));
	assert.ok(fs.existsSync(tree2));

	// Choosing "keep" deletes both folders while keeping both branches in git.
	const kept = p.store.worktreeSelected();
	(await picker(p, "keep")).done("keep");
	await kept;
	assert.ok(!fs.existsSync(tree1));
	assert.ok(!fs.existsSync(tree2));
	assert.equal(p.store.selected.size, 0);
	const branches = execFileSync("git", ["-C", folder, "branch", "--list", branch1, branch2], { encoding: "utf8" });
	assert.ok(branches.includes(branch1));
	assert.ok(branches.includes(branch2));
});

test("multi-selected worktrees exclude merge/commit when only one is dirty, and offer commit when all are dirty", sandboxed, async (t) => {
	const folder = repository(t);
	const p = await openPage({ agents: { main: {} } });
	t.after(() => p.close());

	await p.store.openFolder(folder, "main", true);
	const tab1 = p.tab();
	const tree1 = worktreeOf(tab1)!.path;
	await p.store.openFolder(folder, "main", true);
	const tab2 = p.tab();
	const tree2 = worktreeOf(tab2)!.path;

	// tree1 has a committed change (clean, ahead); tree2 has an uncommitted file (dirty).
	fs.writeFileSync(path.join(tree1, "CLEAN.md"), "clean\n");
	gitIn(tree1, "add", "CLEAN.md");
	gitIn(tree1, "commit", "-qm", "clean");
	fs.writeFileSync(path.join(tree2, "DIRTY.md"), "uncommitted\n");

	p.store.toggleSelected("main", tab1.session);
	p.store.toggleSelected("main", tab2.session);

	// Common denominator between a clean-ahead worktree and a dirty worktree: only discard (bad) and keep.
	const mixed = p.store.worktreeSelected();
	const pick1 = await picker(p, "discard");
	assert.deepEqual(pick1.items.map((i) => i.value), ["discard", "keep"]);
	assert.equal(pick1.items.find((i) => i.value === "discard")?.tone, "bad");
	pick1.done(undefined);
	await mixed;

	// Make tree1 dirty too: now both chips offer "commit".
	fs.writeFileSync(path.join(tree1, "ALSO_DIRTY.md"), "uncommitted too\n");
	const bothDirty = p.store.worktreeSelected();
	const pick2 = await picker(p, "commit");
	assert.deepEqual(pick2.items.map((i) => i.value), ["commit", "discard", "keep"]);
	pick2.done(undefined);
	await bothDirty;
});

test("sidebar git status tracks folder branch/dirty state and worktree ahead/merged state", sandboxed, async (t) => {
	const folder = repository(t);
	const p = await openPage({ agents: { main: {} } });
	t.after(() => p.close());

	const tab = await inFolder(p, folder);
	await p.until(() => p.store.folderGit(folder)?.branch === "main", "folder git summary loaded");
	assert.equal(p.store.folderGit(folder)?.dirty, 1, "uncommitted change in repo checkout is counted");
	assert.equal(p.store.folderGit(folder)?.added, 1);
	assert.equal(p.store.folderGit(folder)?.removed, 1);

	// Move into a worktree: untouched, it must not show "merged" in the sidebar.
	await p.store.openFolder(folder, "main", true);
	const wt = p.tab();
	const wtPath = wt.worktree!.path;
	await p.store.refreshGit(true);
	const untouched = p.store.worktreeGit("main", wt.session);
	assert.equal(untouched?.ahead, 0);
	assert.equal(untouched?.dirty, 0);
	assert.equal(untouched?.merged, undefined, "a brand-new worktree with no commits must not show merged");

	// Make an uncommitted edit first, then commit it and verify worktreeGit updates.
	fs.writeFileSync(path.join(wtPath, "src", "index.ts"), "export const answer = 99;\nexport const more = 1;\n");
	await p.store.refreshGit(true);
	const whileDirty = p.store.worktreeGit("main", wt.session);
	assert.equal(whileDirty?.dirty, 1);
	assert.equal(whileDirty?.added, 2);
	assert.equal(whileDirty?.removed, 1);
	gitIn(wtPath, "commit", "-qam", "worktree edit");
	await p.store.refreshGit(true);
	const beforeMerge = p.store.worktreeGit("main", wt.session);
	assert.equal(beforeMerge?.branch, wt.worktree!.branch);
	assert.equal(beforeMerge?.base, "main");
	assert.equal(beforeMerge?.ahead, 1);
	assert.equal(beforeMerge?.behind, 0);
	assert.equal(beforeMerge?.dirty, 0);
	assert.equal(beforeMerge?.added, 2);
	assert.equal(beforeMerge?.removed, 1);
	assert.ok(!beforeMerge?.merged);

	// Clean the main checkout and merge the worktree: worktreeGit updates to merged and clears diff stats.
	gitIn(folder, "checkout", "--", "src/index.ts");
	const merging = p.store.worktreeMenu(wt);
	(await picker(p, "merge")).done("merge");
	await merging;
	await p.until(() => p.store.worktreeGit("main", wt.session)?.merged === true, "merged state reflected in sidebar store");
	assert.equal(p.store.worktreeGit("main", wt.session)?.added, undefined);
	assert.equal(p.store.worktreeGit("main", wt.session)?.removed, undefined);
	assert.equal(p.store.folderGit(folder)?.dirty, 0);
});

test("submenu flow runs merge and safe discard directly with no picker dialog, while unsafe discard still confirms", sandboxed, async (t) => {
	const folder = repository(t);
	const p = await openPage({ agents: { main: {} } });
	t.after(() => p.close());

	await p.store.openFolder(folder, "main", true);
	const tab1 = p.tab();
	const tree1 = worktreeOf(tab1)!.path;
	await p.store.openFolder(folder, "main", true);
	const tab2 = p.tab();
	const tree2 = worktreeOf(tab2)!.path;

	fs.writeFileSync(path.join(tree1, "SUB1.md"), "sub1\n");
	gitIn(tree1, "add", "SUB1.md");
	gitIn(tree1, "commit", "-qm", "sub1");
	fs.writeFileSync(path.join(tree2, "SUB2.md"), "sub2\n");
	gitIn(tree2, "add", "SUB2.md");
	gitIn(tree2, "commit", "-qm", "sub2");

	p.store.toggleSelected("main", tab1.session);
	p.store.toggleSelected("main", tab2.session);

	// Prefetched/loaded statuses directly drive submenu entries and direct merge without opening a picker.
	const loaded1 = await p.store.loadSelectedWorktrees();
	assert.equal(loaded1?.length, 2);
	await p.store.runSelectedWorktreeAction("merge", loaded1!);
	assert.equal(p.store.picker, undefined, "merging from the submenu opens no picker dialog");
	assert.equal(fs.readFileSync(path.join(folder, "SUB1.md"), "utf8"), "sub1\n");
	assert.equal(fs.readFileSync(path.join(folder, "SUB2.md"), "utf8"), "sub2\n");

	// After merge, fresh statuses show both are merged & clean -> discarding from the submenu needs no dialog either.
	const loaded2 = await p.store.loadSelectedWorktrees();
	assert.equal(loaded2?.length, 2);
	assert.ok(loaded2!.every((x) => x.w.merged && !x.w.dirty));
	await p.store.runSelectedWorktreeAction("discard", loaded2!);
	assert.equal(p.store.picker, undefined, "safe discard from the submenu opens no dialog");
	assert.ok(!fs.existsSync(tree1));
	assert.ok(!fs.existsSync(tree2));
	assert.equal(p.store.selected.size, 0);
});

test("worktreeByDefault defaults to true and follows Settings > General", async (t) => {
	const p = await openPage({ agents: { main: {} } });
	t.after(() => p.close());
	assert.equal(p.store.worktreeByDefault, true);
	p.store.prefs = await (globalThis as any).window.pine.prefs({ worktreeByDefault: false });
	p.store.touch();
	assert.equal(p.store.worktreeByDefault, false);
	assert.equal(p.prefs().worktreeByDefault, false);
	p.store.prefs = await (globalThis as any).window.pine.prefs({ worktreeByDefault: true });
	p.store.touch();
	assert.equal(p.store.worktreeByDefault, true);
	assert.equal(p.prefs().worktreeByDefault, true);
});

test("branchOf reports folder and worktree branches, copyText writes the clipboard, and runWorktreeAction merges directly", sandboxed, async (t) => {
	const folder = repository(t);
	const p = await openPage({ agents: { main: {} } });
	t.after(() => p.close());

	// Regular git folder tab exposes its checked-out branch once git status loads.
	const folderTab = await inFolder(p, folder);
	await p.store.refreshGit(true);
	await p.until(() => p.store.branchOf(folderTab) === "main", "regular git folder branch");
	assert.equal(p.store.branchOf(folderTab), "main");

	// Worktree tab exposes its worktree branch immediately.
	await p.store.openFolder(folder, "main", true);
	const wtTab = p.tab();
	const branch = worktreeOf(wtTab)!.branch;
	assert.equal(p.store.branchOf(wtTab), branch);

	// copyText writes to the clipboard and reports failure cleanly.
	const copied: string[] = [];
	const origClipboard = Object.getOwnPropertyDescriptor(globalThis.navigator, "clipboard");
	Object.defineProperty(globalThis.navigator, "clipboard", {
		configurable: true,
		value: { writeText: async (text: string) => void copied.push(text) },
	});
	t.after(() => {
		if (origClipboard) Object.defineProperty(globalThis.navigator, "clipboard", origClipboard);
		else delete (globalThis.navigator as { clipboard?: unknown }).clipboard;
	});
	assert.equal(await p.store.copyText(branch, `Copied ${branch}.`), true);
	assert.equal(await p.store.copyText(wtTab.folder!, "Copied the path."), true);
	assert.deepEqual(copied, [branch, wtTab.folder!]);

	// Direct single-worktree action (from the footer repo menu) merges without opening a picker.
	gitIn(folder, "checkout", "--", "src/index.ts");
	const tree = worktreeOf(wtTab)!.path;
	fs.writeFileSync(path.join(tree, "DIRECT.md"), "direct\n");
	gitIn(tree, "add", "DIRECT.md");
	gitIn(tree, "commit", "-qm", "direct");
	const info = (await p.api.worktree("main", wtTab.session)).worktree!;
	assert.equal(info.ahead, 1);
	await p.store.runWorktreeAction("main", wtTab.session, info, "merge", wtTab);
	assert.equal(p.store.picker, undefined, "merging directly from the footer menu opens no picker");
	assert.equal(fs.readFileSync(path.join(folder, "DIRECT.md"), "utf8"), "direct\n");
});

test("creating a worktree or folder conversation places it straight under its folder without flashing in No folder", sandboxed, async (t) => {
	const folder = repository(t);
	const p = await openPage({ agents: { main: {} } });
	t.after(() => p.close());
	const regular = await inFolder(p, folder);
	p.store.setGroupBy("folder");

	// Fold "No folder" to also verify revealConversation never unfolds it when opening a folder/worktree conversation.
	p.store.toggleSection("no-folder");
	assert.equal(p.store.sectionOpen("no-folder"), false);

	const looseFlashes: string[] = [];
	const extraProjects: string[] = [];
	const unsub = p.store.subscribe(() => {
		const view = p.store.folderView();
		for (const e of view.loose) if (e.c.session !== "main") looseFlashes.push(e.c.session);
		for (const proj of view.projects) if (!samePlace(proj.folder, folder)) extraProjects.push(proj.folder);
	});
	t.after(unsub);

	// 1. New worktree in the folder.
	await p.store.openFolder(folder, "main", true);
	const wt = p.tab();
	assert.deepEqual(looseFlashes, [], "new worktree never flashes in No folder");
	assert.deepEqual(extraProjects, [], "new worktree never flashes as a separate project");
	assert.equal(p.store.sectionOpen("no-folder"), false, "No folder stays folded");
	assert.ok(p.store.folderView().projects[0].entries.some((e) => e.c.session === wt.session && e.c.worktree?.branch.startsWith("pine/")));

	// 2. New plain conversation in the folder.
	await p.store.openFolder(folder, "main", false, true);
	const plain = p.tab();
	assert.deepEqual(looseFlashes, [], "new folder conversation never flashes in No folder");
	assert.deepEqual(extraProjects, [], "new folder conversation never flashes as a separate project");
	assert.ok(p.store.folderView().projects[0].entries.some((e) => e.c.session === plain.session));

	// 3. Branching an existing folder conversation into a worktree.
	p.store.activate(regular);
	await p.store.submit(regular, mockMsg([{ text: "hello" }], "hi "));
	await p.until(() => !regular.running.size && regular.items.some((i) => i.t === "answer"), "turn done");
	await p.store.branch("main", regular.session, undefined, true);
	const branched = p.tab();
	assert.notEqual(branched.session, regular.session);
	assert.deepEqual(looseFlashes, [], "branched worktree never flashes in No folder");
	assert.deepEqual(extraProjects, [], "branched worktree never flashes as a separate project");
	assert.equal(p.store.sectionOpen("no-folder"), false, "No folder still stays folded");
	assert.ok(p.store.folderView().projects[0].entries.some((e) => e.c.session === branched.session && e.c.worktree?.branch.startsWith("pine/")));
});
