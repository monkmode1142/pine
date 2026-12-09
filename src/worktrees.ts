import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { bin, helperArgv, helperBase, helperPath, isInside, realish } from "./security.ts";
import { git, type GitOptions } from "./workspace-view.ts";

// A worktree is a second checkout of a repository, on a branch of its own, sharing the history.
// pine makes one for a conversation (or a sub-agent's task) so that several of them can work on
// the same project without writing over each other's files. They lie in the repository itself,
// under .pine/worktrees, which ignores itself; their branches are pine/<name>.
//
// Every git call here runs behind `helperArgv`, as the code pane's do, and may write only what it
// is for. The repository is one agents work in, so its configuration is not taken at its word:
// besides the hooks and the file system monitor that `git()` turns off, the filters and merge
// drivers it names are replaced by harmless programs for pine's calls (`neutral`).

export interface Worktree {
	/** The main checkout: the folder that holds .git. */
	repo: string;
	/** The repository's git folder, which all its worktrees share. */
	common: string;
	/** The worktree's own part of it: its HEAD, its index (`<common>/worktrees/<id>`). */
	admin: string;
	/** Where the worktree is checked out. */
	path: string;
	/** Its branch, pine/<name>. */
	branch: string;
	/** What it was made from and is merged back into: a branch name, or a commit when the folder had none checked out. */
	base: string;
	/** The commit it started at. */
	from: string;
	/** The folder of the conversation, relative to the top of the checkout ("" for the top). */
	sub: string;
	made: number;
	/** For a conversation of the owner's, or for one task (a sub-agent, a delegated run). */
	kind: "conversation" | "task";
	/** The last commit of the branch that was squashed into the base. */
	squashed?: string;
	/** The last commit of the branch that was merged into the base via pine (ff, merge, or squash). */
	mergedCommit?: string;
	/** Ignored directories from `.worktreeinclude` linked read-only into this worktree (relative paths in `repo`). */
	linked?: string[];
	/** For `kind: "task"`: the conversation that owns this worktree while it stays open. */
	owner?: { agent: string; session: string };
}

/** Where the worktrees of a repository lie, from its top. */
export const WORKTREES = path.join(".pine", "worktrees");
const LONG = 300_000;
const MAX_INCLUDED = 200;
const MAX_INCLUDED_SIZE = 1_000_000;
const MAX_LINKED = 20;

/** Parse `git status --porcelain=v1 -z` entries, skipping the original path field of renames and copies. */
function porcelainEntries(out: string): Array<{ xy: string; file: string }> {
	const parts = out.split("\0");
	const entries: Array<{ xy: string; file: string }> = [];
	for (let i = 0; i < parts.length; i++) {
		const e = parts[i];
		if (!/^.. /.test(e)) continue;
		const xy = e.slice(0, 2);
		entries.push({ xy, file: e.slice(3) });
		if (xy[0] === "R" || xy[0] === "C") i++;
	}
	return entries;
}

/** A run of git that has to succeed: its output, or an error with what git said. */
async function must(cwd: string, args: string[], opts: GitOptions = {}): Promise<string> {
	const r = await git(cwd, args, opts);
	if (r.code !== 0) throw new Error(said(r.err) || `git ${args.find((a) => !a.startsWith("-") && !a.includes("=")) ?? ""} ended with ${r.code}`);
	return r.out;
}

/** git's own words, without its "fatal:" and "error:" and the advice it adds. */
const said = (err: string) =>
	err
		.split("\n")
		.map((l) => l.replace(/^(fatal|error|hint): /, "").trim())
		.filter((l) => l && !/^(could not read greeting|initialization for subprocess|cat died|Unexpected line 'git-filter-client')/.test(l))
		.slice(0, 6)
		.join("\n");

/**
 * What keeps a repository's configuration from running programs in pine's git calls: every
 * filter it names is replaced by one that does nothing (`true` fails the handshake, and a filter
 * that is not required is then left out), and every merge driver by `false`, which leaves such a
 * file to the agent as a conflict. Large files of Git LFS arrive as their pointers.
 */
async function neutral(cwd: string): Promise<string[]> {
	const r = await git(cwd, ["config", "--name-only", "--get-regexp", "^(filter|merge)\\."]);
	const filters = new Set<string>();
	const merges = new Set<string>();
	for (const line of r.out.split("\n")) {
		const f = /^filter\.(.+)\.[^.]+$/.exec(line.trim());
		if (f) filters.add(f[1]);
		const m = /^merge\.(.+)\.driver$/.exec(line.trim());
		if (m) merges.add(m[1]);
	}
	return [...[...filters].flatMap((f) => ["-c", `filter.${f}.process=cat`, "-c", `filter.${f}.clean=cat`, "-c", `filter.${f}.smudge=cat`, "-c", `filter.${f}.required=false`]), ...[...merges].flatMap((m) => ["-c", `merge.${m}.driver=false`])];
}

/** Who a commit of pine's is by: the owner, as git knows them, or pine where git knows nobody. */
async function author(cwd: string): Promise<Record<string, string>> {
	const name = (await git(cwd, ["config", "user.name"])).out.trim();
	const email = (await git(cwd, ["config", "user.email"])).out.trim();
	if (name && email) return {};
	return { GIT_AUTHOR_NAME: name || "pine", GIT_AUTHOR_EMAIL: email || "pine@localhost", GIT_COMMITTER_NAME: name || "pine", GIT_COMMITTER_EMAIL: email || "pine@localhost" };
}

/** A fixed shell script behind the helper sandbox, with its paths as arguments of their own. */
function shell(script: string, args: string[], write: string[]): Promise<{ code: number; err: string }> {
	const jail = helperArgv(write);
	if (!jail) return Promise.resolve({ code: 127, err: "there is no sandbox on this system to run it in" });
	return new Promise((resolve) => {
		const child = spawn(jail[0], [...jail.slice(1), bin("sh"), "-c", script, "sh", ...args], { stdio: ["ignore", "ignore", "pipe"], env: { ...helperBase(), PATH: helperPath(), LC_ALL: "C" } });
		let err = "";
		child.stderr!.on("data", (d: Buffer) => (err.length < 2000 ? (err += d.toString("utf8")) : undefined));
		const timer = setTimeout(() => child.kill("SIGKILL"), LONG);
		child.on("error", (e) => (clearTimeout(timer), resolve({ code: 127, err: e.message })));
		child.on("close", (code) => (clearTimeout(timer), resolve({ code: code ?? 1, err })));
	});
}

export interface Place {
	/** The top of the checkout the folder lies in (a worktree's own top, if it is one). */
	top: string;
	/** The main checkout. */
	repo: string;
	common: string;
	head: string;
	/** The branch checked out there, if one is. */
	branch?: string;
	sub: string;
}

/** Whether `folder` lies inside a git repository (a `.git` folder or file here or in an ancestor). Read-only, runs no git. */
export function inRepo(folder: string): boolean {
	try {
		let cur = realish(folder);
		while (true) {
			if (fs.existsSync(path.join(cur, ".git"))) return true;
			const up = path.dirname(cur);
			if (up === cur) return false;
			cur = up;
		}
	} catch {
		return false;
	}
}

/** The repository a folder lies in, as a worktree is made from it; or an error that says why there is none to make. */
export async function inspect(folder: string): Promise<Place> {
	const f = realish(folder);
	const r = await git(f, ["rev-parse", "--path-format=absolute", "--show-toplevel", "--git-common-dir"]);
	if (r.code !== 0) throw new Error(`${folder} is not in a git repository. A worktree is a second checkout of a repository: run git init there and commit once, or open a folder that is a repository`);
	const [top, common] = r.out.trim().split("\n").map((l) => realish(l.trim()));
	if (!top || !common || path.basename(common) !== ".git") throw new Error("this repository keeps the git folder elsewhere (a bare repository, or one made with --separate-git-dir); pine makes worktrees only for a repository with a .git folder at the top");
	const head = await git(top, ["rev-parse", "--verify", "--quiet", "HEAD^{commit}"]);
	if (head.code !== 0) throw new Error("the repository has no commit yet, and a worktree starts from one. Commit once, then try again");
	const branch = await git(top, ["symbolic-ref", "--quiet", "--short", "HEAD"]);
	return { top, repo: path.dirname(common), common, head: head.out.trim(), branch: branch.code === 0 && branch.out.trim() ? branch.out.trim() : undefined, sub: path.relative(top, f) };
}

/** A name git takes for a branch and a folder: letters, digits, dot, dash and underscore. */
export function worktreeName(wanted: string): string {
	const s = wanted
		.replace(/[^A-Za-z0-9._-]+/g, "-")
		.replace(/\.{2,}/g, ".")
		.replace(/^[.-]+|[.-]+$/g, "")
		.replace(/\.lock$/i, "")
		.slice(0, 40)
		.replace(/[.-]+$/, "");
	return s || "work";
}

/** The folder in which a repository's worktrees lie, made if need be, with the file that keeps git from listing it. */
async function parent(repo: string): Promise<string> {
	const dir = path.join(repo, WORKTREES);
	// Made by a fixed script that may write only in the repository: should .pine be a link that
	// leads out of it, nothing is made there, and the look below refuses it.
	const r = await shell('set -e; mkdir -p "$1/.pine/worktrees"; [ -e "$1/.pine/.gitignore" ] || printf "*\\n" > "$1/.pine/.gitignore"', [repo], [repo]);
	const real = (p: string) => {
		try {
			return !fs.lstatSync(p).isSymbolicLink() && fs.statSync(p).isDirectory();
		} catch {
			return false;
		}
	};
	if (r.code !== 0 || !real(path.join(repo, ".pine")) || !real(dir) || realish(dir) !== dir) throw new Error(`${dir} could not be made as a folder of the repository${r.err.trim() ? `: ${r.err.trim().split("\n")[0]}` : ""}. Is .pine in the repository a link, or a file?`);
	return dir;
}

async function branchExists(cwd: string, branch: string): Promise<boolean> {
	return (await git(cwd, ["show-ref", "--verify", "--quiet", `refs/heads/${branch}`])).code === 0;
}

export interface RepoBranches {
	/** Whether the folder lies inside a git repository. */
	repo: boolean;
	/** The top-level repository checkout path when `repo` is true. */
	root?: string;
	/** The currently checked-out branch name, if not detached. */
	head?: string;
	/** True when `HEAD` is detached on a commit. */
	detached?: boolean;
	/** Available branches (checked-out `head` first, then local branches, then remote-only branches). */
	branches: string[];
}

/** Validate a user-supplied base ref/branch before passing it to git (prevents flag injection and malformed refs). */
export function validateBaseRef(raw: string): string {
	const ref = raw.trim();
	if (!ref || ref.length > 255) throw new Error("base branch must be a non-empty ref name");
	if (ref.startsWith("-") || ref.startsWith("/") || ref.endsWith("/") || ref.endsWith(".") || ref.endsWith(".lock") || ref.includes("..") || ref.includes("@{") || ref.includes("//") || /[\x00-\x1f\x7f\s~^:?*[\\]/.test(ref)) {
		throw new Error(`invalid base branch "${ref}"`);
	}
	return ref;
}

/** Read-only probe of whether `folder` is inside a git repository and which branches can be branched from. */
export async function branches(folder: string): Promise<RepoBranches> {
	const f = realish(folder);
	try {
		if (!fs.statSync(f).isDirectory()) return { repo: false, branches: [] };
	} catch {
		return { repo: false, branches: [] };
	}
	if (!inRepo(f)) return { repo: false, branches: [] };
	const topRes = await git(f, ["rev-parse", "--path-format=absolute", "--show-toplevel"]);
	if (topRes.code !== 0 || !topRes.out.trim()) return { repo: false, branches: [] };
	const top = realish(topRes.out.trim());
	const sym = await git(top, ["symbolic-ref", "--quiet", "--short", "HEAD"]);
	const head = sym.code === 0 && sym.out.trim() ? sym.out.trim() : undefined;
	let detached = false;
	if (!head) {
		const commit = await git(top, ["rev-parse", "--verify", "--quiet", "HEAD^{commit}"]);
		detached = commit.code === 0;
	}
	const localRes = await git(top, ["for-each-ref", "--sort=-committerdate", "--format=%(refname:short)", "refs/heads"]);
	const remoteRes = await git(top, ["for-each-ref", "--sort=-committerdate", "--format=%(refname:short)", "refs/remotes"]);
	const locals = localRes.code === 0 ? localRes.out.split("\n").map((s) => s.trim()).filter((s) => s && (!s.startsWith("pine/") || s === head)) : [];
	const localSet = new Set(locals);
	const remotes = remoteRes.code === 0
		? remoteRes.out
				.split("\n")
				.map((s) => s.trim())
				.filter((s) => {
					if (!s || s.endsWith("/HEAD")) return false;
					const slash = s.indexOf("/");
					if (slash === -1) return false;
					const short = s.slice(slash + 1);
					if (!short || short === "HEAD" || short.startsWith("pine/")) return false;
					return !localSet.has(short);
				})
		: [];
	const ordered: string[] = [];
	const seen = new Set<string>();
	const add = (name?: string) => {
		if (!name || seen.has(name)) return;
		seen.add(name);
		ordered.push(name);
	};
	add(head);
	for (const b of locals) add(b);
	for (const b of remotes) add(b);
	return { repo: true, root: top, ...(head ? { head } : {}), ...(detached ? { detached: true } : {}), branches: ordered };
}

/**
 * Make a worktree of the repository a folder lies in, on a new branch pine/<name> from what is
 * checked out there (or an explicit `base` branch/ref when given; what is not committed stays where
 * it is). Locked, so that git does not remove it while its folder is away, and so that it can be
 * told apart as pine's.
 */
export async function make(o: { folder: string; name: string; kind: Worktree["kind"]; base?: string; owner?: { agent: string; session: string } }): Promise<Worktree & { copied: string[] }> {
	const at = await inspect(o.folder);
	let startCommit = at.head;
	let baseLabel = at.branch ?? at.head;
	if (o.base !== undefined) {
		const wantedBase = validateBaseRef(o.base);
		let resolved = await git(at.top, ["rev-parse", "--verify", "--quiet", `refs/heads/${wantedBase}^{commit}`]);
		if (resolved.code !== 0) resolved = await git(at.top, ["rev-parse", "--verify", "--quiet", `refs/remotes/${wantedBase}^{commit}`]);
		if (resolved.code !== 0) resolved = await git(at.top, ["rev-parse", "--verify", "--quiet", `${wantedBase}^{commit}`]);
		if (resolved.code !== 0 || !resolved.out.trim()) throw new Error(`base branch "${wantedBase}" was not found in this repository`);
		startCommit = resolved.out.trim();
		baseLabel = wantedBase;
	}
	const dir = await parent(at.repo);
	const wanted = worktreeName(o.name);
	let name = wanted;
	for (let n = 2; fs.existsSync(path.join(dir, name)) || (await branchExists(at.top, `pine/${name}`)); n++) name = `${wanted}-${n}`;
	const where = path.join(dir, name);
	const branch = `pine/${name}`;
	const knobs = await neutral(at.top);
	await must(at.top, [...knobs, "worktree", "add", "--quiet", "--lock", "--reason", "pine: a conversation works here", "-b", branch, where, startCommit], { write: [at.common, dir], timeoutMs: LONG });
	const admin = realish((await must(where, ["rev-parse", "--path-format=absolute", "--git-dir"])).trim());
	// Pre-create an empty `config.worktree` inside the worktree admin dir so Linux bwrap always mounts it
	// read-only (`fixed`), preventing an agent from creating it later to inject git hooks/aliases.
	await shell('set -e; [ -e "$1" ] || [ -L "$1" ] || : > "$1"', [path.join(admin, "config.worktree")], [at.common]);
	const { copied, linked } = await include(at.top, where, at.common, at.repo);
	return {
		repo: at.repo,
		common: at.common,
		admin,
		path: realish(where),
		branch,
		base: baseLabel,
		from: startCommit,
		sub: at.sub,
		made: Date.now(),
		kind: o.kind,
		...(linked.length ? { linked } : {}),
		...(o.owner ? { owner: o.owner } : {}),
		copied,
	};
}

/**
 * The ignored files and directories a repository lists in `.worktreeinclude` (in `.gitignore`
 * patterns, and only entries git ignores, never tracked ones):
 * - Regular files (`.env`, etc.): copied into the new worktree (at most `MAX_INCLUDED` of `MAX_INCLUDED_SIZE`).
 * - Ignored directories (`node_modules/`, etc.): linked into the new worktree (at most `MAX_LINKED`) and
 *   opened read-only in the worktree's sandbox (`gitRights`), so tests and builds work without copying
 *   gigabytes or letting a worktree mutate the main checkout's dependencies.
 * Neither follows symlinks outside the repository.
 */
async function include(from: string, to: string, common: string, repo: string): Promise<{ copied: string[]; linked: string[] }> {
	const list = path.join(from, ".worktreeinclude");
	try {
		if (!fs.lstatSync(list).isFile()) return { copied: [], linked: [] };
	} catch {
		return { copied: [], linked: [] };
	}
	const wanted = (await git(from, ["ls-files", "-z", "--others", "--ignored", "--directory", `--exclude-from=${list}`], { maxBytes: 500_000 })).out.split("\0").filter(Boolean);
	if (!wanted.length) return { copied: [], linked: [] };
	const rawFiles: string[] = [];
	const rawDirs: string[] = [];
	for (const entry of wanted) {
		if (!entry.endsWith("/")) rawFiles.push(entry);
		// Only a directory matched as a whole by `.worktreeinclude` (not an ancestor git descended through).
		else if (!wanted.some((other) => other !== entry && other.startsWith(entry))) rawDirs.push(entry);
	}
	const candidates = [...rawFiles, ...rawDirs];
	if (!candidates.length) return { copied: [], linked: [] };
	const ignored = new Set((await git(from, ["check-ignore", "-z", "--stdin"], { stdin: candidates.join("\0") })).out.split("\0").filter(Boolean));
	const safeRel = (p: string) => {
		const segs = p.split("/");
		return !segs.includes(".git") && !segs.includes("..") && !p.startsWith(".pine/");
	};
	const files = rawFiles
		.filter((f) => ignored.has(f) && safeRel(f))
		.filter((f) => {
			try {
				const s = fs.lstatSync(path.join(from, f));
				return !s.isSymbolicLink() && s.isFile() && s.size <= MAX_INCLUDED_SIZE;
			} catch {
				return false;
			}
		})
		.slice(0, MAX_INCLUDED);
	let copied: string[] = [];
	if (files.length) {
		const r = await shell('set -e; s=$1; d=$2; shift 2; for f; do mkdir -p "$d/$(dirname "$f")"; cp -P "$s/$f" "$d/$f"; done', [from, to, ...files], [to]);
		if (r.code === 0) copied = files;
	}
	const realRepo = realish(repo);
	const links: Array<{ src: string; rel: string; repoRel: string }> = [];
	for (const entry of rawDirs) {
		if (links.length >= MAX_LINKED) break;
		const rel = entry.slice(0, -1);
		if (!(ignored.has(entry) || ignored.has(rel)) || !safeRel(rel)) continue;
		const pick = (base: string): string | undefined => {
			try {
				const full = path.join(base, rel);
				const s = fs.lstatSync(full);
				if (s.isSymbolicLink() || !s.isDirectory()) return undefined;
				const resolved = realish(full);
				return isInside(realRepo, resolved) ? resolved : undefined;
			} catch {
				return undefined;
			}
		};
		const src = pick(from) ?? (from !== repo ? pick(repo) : undefined);
		if (!src) continue;
		links.push({ src, rel, repoRel: path.relative(realRepo, src) });
	}
	const linked: string[] = [];
	if (links.length) {
		const args = links.flatMap((l) => [l.src, l.rel]);
		const r = await shell('set -e; t=$1; shift; while [ $# -ge 2 ]; do src=$1; rel=$2; shift 2; if [ ! -e "$t/$rel" ] && [ ! -L "$t/$rel" ]; then mkdir -p "$t/$(dirname "$rel")"; ln -s "$src" "$t/$rel"; fi; done', [to, ...args], [to]);
		if (r.code === 0) {
			const rels = links.map((l) => l.rel);
			// A `.gitignore` pattern with a trailing slash (`node_modules/`) matches directories, not symlinks.
			// Exclude any linked path git would otherwise show as an untracked symlink in the worktree.
			const alreadyIgnored = new Set((await git(to, ["check-ignore", "-z", "--stdin"], { stdin: rels.join("\0") })).out.split("\0").filter(Boolean));
			const needExclude = rels.filter((rel) => !alreadyIgnored.has(rel));
			if (needExclude.length) {
				await shell(
					'set -e; ex="$1/info/exclude"; shift; mkdir -p "$(dirname "$ex")"; touch "$ex"; for p; do grep -qxF "/$p" "$ex" || { [ ! -s "$ex" ] || [ "$(tail -c 1 "$ex" | wc -l)" -gt 0 ] || printf "\\n" >> "$ex"; printf "/%s\\n" "$p" >> "$ex"; }; done',
					[common, ...needExclude],
					[common],
				);
			}
			for (const l of links) if (!linked.includes(l.repoRel)) linked.push(l.repoRel);
		}
	}
	return { copied, linked };
}

export interface Status {
	/** The worktree's folder is gone. */
	gone?: boolean;
	/** Files changed and not committed. */
	dirty: number;
	/** Commits of its branch that the base lacks. */
	ahead: number;
	/** Commits of the base that its branch lacks. */
	behind: number;
	/** Whether everything of the branch is in the base. */
	merged: boolean;
	/**
	 * Every commit of the branch is in the base by content under another sha: what a squash or a
	 * rebase merge made outside pine (GitHub's "Squash and merge") leaves behind. `ahead` is 0 then,
	 * because nothing of the branch is missing from the base.
	 */
	upstreamed?: boolean;
	/** The base is a branch (and not a commit), so the worktree can be merged into it. */
	mergeable: boolean;
	head?: string;
}

/**
 * Refs that stand for a worktree's base: the local branch, what it tracks, and origin's copy of
 * it. A base branch that was never pulled is behind the remote, and a merge that landed there is
 * only visible on the remote ref (`worktreeDiffStat` measures from the same three).
 */
function baseRefs(base: string): string[] {
	if (!base || base.startsWith("-") || base.includes("..") || base.includes("@{")) return [];
	return [`refs/heads/${base}`, `${base}@{upstream}`, `refs/remotes/origin/${base}`];
}

type Upstream = false | "ancestor" | "content";

// Answers of alreadyUpstream, by the two commits they were worked out from. Both are immutable, so
// an answer never goes stale; the sidebar asks for a worktree's status again every few seconds.
const upstreamedAnswers = new Map<string, Upstream>();
const UPSTREAMED_KEPT = 500;
/** Commits of the branch that are compared by content; a longer branch is left as it reads. */
const UPSTREAMED_MAX = 200;
/** Commits the base got since the branch left it that are searched for the squashed one. */
const UPSTREAMED_BASE_MAX = 60;
const UPSTREAMED_BYTES = 8_000_000;

/** What `git patch-id` makes of a patch: its content without the sha, the line numbers or the message. */
async function patchIds(repo: string, patch: string): Promise<string[]> {
	if (!patch) return [];
	const r = await git(repo, ["patch-id", "--stable"], { stdin: patch, maxBytes: UPSTREAMED_BYTES, timeoutMs: LONG });
	if (r.code !== 0) return [];
	return r.out
		.split("\n")
		.map((l) => l.split(" ")[0])
		.filter((id) => /^[0-9a-f]{40,}$/i.test(id));
}

/**
 * Whether the work of the branch is already in one of the base's refs, either directly as an
 * ancestor (e.g. a remote merge commit or a manual reset to `origin/<base>` while the local base
 * lags behind) or by content under other shas, which is what a squash or a rebase merge made
 * outside pine leaves behind: GitHub's "Squash and merge" commits the whole branch as one new
 * commit, "Rebase and merge" copies every commit. Not one sha of the branch is then in the base,
 * so without this the worktree reads as commits ahead with every line of its landed work counted
 * as unmerged.
 *
 * Returns `"ancestor"` when `tip` is reachable from a base ref by sha, `"content"` when its
 * commits landed under other shas (detected via `git patch-id` — commit by commit with `git
 * cherry`, or the whole branch as one patch for a multi-commit squash), and `false` otherwise.
 * Distinguishing the two lets `wasMerged` apply the first-parent spine check to remote ancestors
 * instead of treating a reset to `origin/<base>` as merged.
 *
 * A merge somebody made by hand that changed the work on the way (a conflict settled differently,
 * a part dropped) has other content and is not found here; that worktree keeps reading as ahead.
 */
async function alreadyUpstream(w: Worktree, tip: string, ahead: number): Promise<Upstream> {
	const checkContent = ahead <= UPSTREAMED_MAX;
	for (const ref of baseRefs(w.base)) {
		const at = await git(w.repo, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]);
		if (at.code !== 0) continue;
		const sha = at.out.trim();
		if (!/^[0-9a-f]{40,}$/i.test(sha)) continue;
		const key = `${tip} ${sha}`;
		const known = upstreamedAnswers.get(key);
		if (known !== undefined) {
			if (known) return known;
			continue;
		}
		const anc = sha === tip || (await git(w.repo, ["merge-base", "--is-ancestor", tip, sha])).code === 0;
		if (anc) {
			if (upstreamedAnswers.size >= UPSTREAMED_KEPT) upstreamedAnswers.clear();
			upstreamedAnswers.set(key, "ancestor");
			return "ancestor";
		}
		if (!checkContent) continue;
		const landed: Upstream = (await landedByContent(w.repo, sha, tip)) ? "content" : false;
		if (upstreamedAnswers.size >= UPSTREAMED_KEPT) upstreamedAnswers.clear();
		upstreamedAnswers.set(key, landed);
		if (landed) return landed;
	}
	return false;
}

/** Whether everything `tip` carries over its merge-base with `base` is in `base` by content under other shas. */
async function landedByContent(repo: string, base: string, tip: string): Promise<boolean> {
	// Commit by commit: "-" means the patch is already in base under another sha, "+" a commit it lacks.
	const cherry = await git(repo, ["cherry", base, tip], { maxBytes: UPSTREAMED_BYTES, timeoutMs: LONG });
	if (cherry.code !== 0) return false;
	const own = cherry.out.trimEnd().split("\n").filter(Boolean);
	if (own.length === 0) return false;
	if (own.every((l) => l.startsWith("-"))) return true;
	if (own.length < 2) return false;

	// Squashed: the branch as one patch, against the patches of what the base got since it left.
	const fork = await git(repo, ["merge-base", base, tip]);
	const from = fork.code === 0 ? fork.out.trim() : "";
	if (!/^[0-9a-f]{40,}$/i.test(from)) return false;
	const since = await git(repo, ["rev-list", "--count", `${from}..${base}`]);
	const count = Number(since.out.trim());
	if (!Number.isFinite(count) || count < 1 || count > UPSTREAMED_BASE_MAX) return false;
	const whole = await git(repo, ["diff", "--no-ext-diff", "--no-textconv", "--no-renames", from, tip], { maxBytes: UPSTREAMED_BYTES, timeoutMs: LONG });
	if (whole.code !== 0) return false;
	const [ours] = await patchIds(repo, whole.out);
	if (!ours) return false;
	const theirs = await git(repo, ["log", "-p", "--no-ext-diff", "--no-textconv", "--no-renames", "--no-color", `${from}..${base}`], { maxBytes: UPSTREAMED_BYTES, timeoutMs: LONG });
	if (theirs.code !== 0) return false;
	return (await patchIds(repo, theirs.out)).includes(ours);
}

/** The commit a worktree's base stands at now. */
async function baseCommit(w: Worktree): Promise<{ commit?: string; branch: boolean }> {
	const ref = await git(w.repo, ["rev-parse", "--verify", "--quiet", `refs/heads/${w.base}^{commit}`]);
	if (ref.code === 0) return { commit: ref.out.trim(), branch: true };
	const c = await git(w.repo, ["rev-parse", "--verify", "--quiet", `${w.base}^{commit}`]);
	return { commit: c.code === 0 ? c.out.trim() : undefined, branch: false };
}

export async function status(w: Worktree): Promise<Status> {
	const head = await git(w.repo, ["rev-parse", "--verify", "--quiet", `refs/heads/${w.branch}^{commit}`]);
	const tip = head.code === 0 ? head.out.trim() : undefined;
	const base = await baseCommit(w);
	let dirty = 0;
	const gone = !fs.existsSync(w.path);
	if (!gone) {
		const s = await git(w.path, [...(await neutral(w.path)), "status", "--porcelain=v1", "-z", "--untracked-files=all"]);
		dirty = porcelainEntries(s.out).length;
	}
	let ahead = 0;
	let behind = 0;
	if (tip && base.commit) {
		const c = await git(w.repo, ["rev-list", "--left-right", "--count", `${base.commit}...${tip}`]);
		const m = /^(\d+)\s+(\d+)/.exec(c.out.trim());
		if (m) [behind, ahead] = [Number(m[1]), Number(m[2])];
	}
	// pine's own squash is remembered as w.squashed; one made elsewhere is recognized by content,
	// and a branch already reachable from a remote base ref (e.g. reset to origin/base while local
	// base lags behind) has nothing unmerged either.
	const upstream = Boolean(tip) && tip !== w.squashed && ahead > 0 ? await alreadyUpstream(w, tip!, ahead) : false;
	const upstreamed = upstream === "content";
	const landed = tip === w.squashed || Boolean(upstream);
	const merged = Boolean(tip) && (ahead === 0 || landed);
	return { gone: gone || undefined, dirty, ahead: landed ? 0 : ahead, behind, merged, ...(upstreamed ? { upstreamed: true } : {}), mergeable: base.branch, head: tip };
}

/**
 * Whether a worktree's own commits were actually merged into its base (for the sidebar `merged`
 * badge), as opposed to merely having `ahead === 0` because the worktree was untouched or was
 * manually fast-forwarded/reset along `base` (e.g. `git reset --hard origin/next`).
 */
export async function wasMerged(w: Worktree, s: Status): Promise<boolean> {
	if (!s.merged || !s.head || s.head === w.from) return false;
	if (s.head === w.mergedCommit || s.head === w.squashed) return true;
	// Its commits are in the base by content, so they were merged, whoever did it and however.
	if (s.upstreamed) return true;
	// s.head is an ancestor of a base ref (local or remote). It lies on that ref's first-parent
	// spine iff the last commit walked by `rev-list --first-parent head..ref` has `head` as its
	// first parent. A side branch merged via a merge commit sits off that spine; a manual reset or
	// fast-forward onto base / origin/base sits directly on it (or at the tip itself).
	const shas: string[] = [];
	const seen = new Set<string>();
	const add = (sha: string) => {
		if (/^[0-9a-f]{40,}$/i.test(sha) && !seen.has(sha)) {
			seen.add(sha);
			shas.push(sha);
		}
	};
	for (const ref of baseRefs(w.base)) {
		const at = await git(w.repo, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]);
		if (at.code === 0) add(at.out.trim());
	}
	if (!shas.length) {
		const base = (await baseCommit(w)).commit;
		if (base) add(base);
	}
	for (const sha of shas) {
		if (sha === s.head) continue;
		const anc = await git(w.repo, ["merge-base", "--is-ancestor", s.head, sha]);
		if (anc.code !== 0) continue;
		const r = await git(w.repo, ["rev-list", "--first-parent", "--parents", `${s.head}..${sha}`]);
		if (r.code !== 0) continue;
		const lines = r.out.trimEnd().split("\n");
		const last = lines[lines.length - 1];
		if (last && last.split(" ")[1] !== s.head) return true;
	}
	return false;
}

/** Where a branch is checked out, if anywhere: the main checkout or one of the worktrees. */
async function checkedOut(repo: string, branch: string): Promise<string | undefined> {
	const list = await git(repo, ["worktree", "list", "--porcelain", "-z"]);
	let at: string | undefined;
	for (const field of list.out.split("\0")) {
		if (field.startsWith("worktree ")) at = field.slice(9);
		else if (field === `branch refs/heads/${branch}` && at && fs.existsSync(at)) return realish(at);
	}
	return undefined;
}

export interface Merged {
	/** "ff": the base moved forward to the branch; "merge": a merge commit; "squash": one commit with all of it. */
	how: "ff" | "merge" | "squash";
	commit: string;
	commits: number;
	/** Where the base is checked out, whose files were brought up to date; undefined when it is not checked out anywhere. */
	updated?: string;
}

/** What could not be merged without a person: the files both sides changed. Nothing was touched. */
export class Conflict extends Error {
	readonly files: string[];
	constructor(files: string[], message: string) {
		super(message);
		this.files = files;
	}
}

/**
 * Bring a worktree's branch into its base. The merge is worked out by git without a working tree
 * (`merge-tree --write-tree`), so a conflict changes nothing anywhere. Then the base moves to the
 * result: where it is checked out, as a fast-forward there, which git refuses when local changes
 * would be overwritten; elsewhere, its ref alone, and only if it still is where it was.
 */
export async function merge(w: Worktree, how: "merge" | "squash", message?: string): Promise<Merged> {
	const s = await status(w);
	if (!s.mergeable) throw new Error(`${w.branch} was made from a commit (${w.base.slice(0, 12)}), not from a branch, so there is nothing to merge it into here. Merge it with git yourself`);
	if (s.dirty) throw new Error(`${s.dirty} file${s.dirty === 1 ? "" : "s"} in the worktree ${s.dirty === 1 ? "is" : "are"} changed and not committed. Ask the agent to commit what it wants to keep, then merge`);
	if (!s.ahead || !s.head) throw new Error(`there is nothing to merge: ${w.base} has everything of ${w.branch} already`);
	const tip = s.head;
	const old = (await baseCommit(w)).commit!;
	const ff = how === "merge" && (await git(w.repo, ["merge-base", "--is-ancestor", old, tip])).code === 0;
	let commit = tip;
	if (!ff) {
		const knobs = await neutral(w.repo);
		const mt = await git(w.repo, [...knobs, "merge-tree", "--write-tree", "--name-only", "--no-messages", old, tip], { write: [path.join(w.common, "objects")], timeoutMs: LONG });
		const lines = mt.out.split("\n").map((l) => l.trim());
		if (mt.code === 1) {
			const files = [...new Set(lines.slice(1).filter(Boolean))];
			throw new Conflict(files, `${w.branch} and ${w.base} both changed ${files.length === 1 ? files[0] : `${files.length} files (${files.slice(0, 5).join(", ")}${files.length > 5 ? ", ..." : ""})`}. Nothing was changed. Update the worktree from ${w.base} and have the agent settle the conflict there, then merge`);
		}
		if (mt.code !== 0 || !/^[0-9a-f]{40,64}$/.test(lines[0] ?? "")) throw new Error(/merge-tree|write-tree|unknown option/i.test(mt.err) ? `merging needs git 2.38 or newer (${said(mt.err).split("\n")[0]})` : said(mt.err) || "git could not work out the merge");
		const text = message?.trim() || (how === "squash" ? `${w.branch}: ${s.ahead} commit${s.ahead === 1 ? "" : "s"} squashed` : `Merge branch '${w.branch}' into ${w.base}`);
		commit = (await must(w.repo, ["commit-tree", "--no-gpg-sign", "-p", old, ...(how === "merge" ? ["-p", tip] : []), "-m", text, lines[0]], { write: [path.join(w.common, "objects")], env: await author(w.repo) })).trim();
	}
	const at = await checkedOut(w.repo, w.base);
	if (at) {
		// The files of the checkout move with it. git refuses what would overwrite a change there, and says which.
		const knobs = await neutral(at);
		const r = await git(at, [...knobs, "merge", "--ff-only", "--no-edit", "--quiet", commit], { write: [at, w.common], timeoutMs: LONG });
		if (r.code !== 0) throw new Error(`${w.base} is checked out in ${at}, and git did not move it there:\n${said(r.err)}\nNothing was changed. Commit or put aside the changes there, then merge again`);
	} else await must(w.repo, ["update-ref", "-m", `pine: ${how} ${w.branch}`, `refs/heads/${w.base}`, commit, old], { write: [w.common] });
	return { how: ff ? "ff" : how, commit, commits: s.ahead, updated: at };
}

/**
 * Bring what the base got since into the worktree's branch, in the worktree: the way to settle a
 * conflict, which is then the agent's to resolve. When git cannot merge it, nothing stays changed.
 */
export async function update(w: Worktree): Promise<{ merged: number } | { conflicts: string[] }> {
	const s = await status(w);
	if (s.gone) throw new Error(`the worktree's folder ${w.path} is gone`);
	if (s.dirty) throw new Error(`${s.dirty} file${s.dirty === 1 ? "" : "s"} in the worktree ${s.dirty === 1 ? "is" : "are"} changed and not committed. Ask the agent to commit first`);
	if (!s.behind) return { merged: 0 };
	const base = (await baseCommit(w)).commit!;
	const knobs = await neutral(w.path);
	const r = await git(w.path, [...knobs, "merge", "--no-edit", "--no-gpg-sign", "--quiet", "-m", `Merge ${w.base} into ${w.branch}`, base], { write: [w.path, w.common], env: await author(w.path), timeoutMs: LONG });
	if (r.code === 0) return { merged: s.behind };
	const files = (await git(w.path, [...knobs, "diff", "--name-only", "--diff-filter=U"])).out.split("\n").filter(Boolean);
	await git(w.path, [...knobs, "merge", "--abort"], { write: [w.path, w.common] });
	if (!files.length) throw new Error(said(r.err) || "git could not merge");
	return { conflicts: files };
}

/** Take a worktree away: its folder, whatever is in it, and its branch unless that is to stay. */
export async function remove(w: Worktree, o: { keepBranch?: boolean } = {}): Promise<void> {
	if (fs.existsSync(w.path)) {
		const r = await git(w.repo, [...(await neutral(w.repo)), "worktree", "remove", "--force", "--force", w.path], { write: [w.common, path.dirname(w.path)], timeoutMs: LONG });
		if (r.code !== 0 && fs.existsSync(w.path)) throw new Error(`the worktree ${w.path} could not be removed: ${said(r.err)}`);
	}
	await git(w.repo, ["worktree", "prune"], { write: [w.common] });
	if (!o.keepBranch && (await branchExists(w.repo, w.branch))) await must(w.repo, ["branch", "-D", w.branch], { write: [w.common] });
}

export interface TaskState {
	gone?: boolean;
	head?: string;
	/** Checked-out branch inside the worktree, or undefined when HEAD is detached. */
	headBranch?: string;
	/** Whether HEAD moved from `w.from` or switched off `w.branch`. */
	moved: boolean;
	/** Commits on HEAD since `w.from`. */
	commits: number;
	/** Files changed across commits since `w.from`. */
	committedFiles: string[];
	/** Modified, staged or untracked files currently in the working tree. */
	dirtyFiles: string[];
}

/**
 * Inspect an open task worktree without changing or committing anything: where HEAD stands,
 * what is committed since it was made, and which files are uncommitted.
 */
export async function taskState(w: Worktree): Promise<TaskState> {
	if (!fs.existsSync(w.path)) return { gone: true, moved: false, commits: 0, committedFiles: [], dirtyFiles: [] };
	const knobs = await neutral(w.path);
	const headRes = await git(w.path, ["rev-parse", "--verify", "--quiet", "HEAD^{commit}"]);
	const head = headRes.code === 0 ? headRes.out.trim() : "";
	const sym = await git(w.path, ["symbolic-ref", "--quiet", "--short", "HEAD"]);
	const headBranch = sym.code === 0 && sym.out.trim() ? sym.out.trim() : undefined;
	const s = await git(w.path, [...knobs, "status", "--porcelain=v1", "-z", "--untracked-files=all"]);
	const dirtyFiles = porcelainEntries(s.out).map((e) => e.file);
	const moved = Boolean(head && head !== w.from) || headBranch !== w.branch;
	const commits = head && head !== w.from ? Number((await git(w.repo, ["rev-list", "--count", `${w.from}..${head}`])).out.trim()) || 0 : 0;
	const committedFiles = commits ? (await git(w.repo, ["diff", "--name-only", w.from, head])).out.split("\n").filter(Boolean) : [];
	return { head: head || undefined, headBranch, moved, commits, committedFiles, dirtyFiles };
}

/**
 * Fold a worktree away: what it left uncommitted is committed on its branch (never auto-staging
 * untracked symlinks), the folder goes, and the branch stays if it holds anything. Used when
 * folding an abandoned worktree or cleaning up a legacy task worktree left behind by a stopped pine.
 */
export async function finish(w: Worktree, label: string): Promise<{ branch?: string; commits: number; files: string[] }> {
	if (fs.existsSync(w.path)) {
		const knobs = await neutral(w.path);
		const s = await git(w.path, [...knobs, "status", "--porcelain=v1", "-z", "--untracked-files=all"]);
		const entries = porcelainEntries(s.out);
		const hasTracked = entries.some((e) => e.xy !== "??");
		// Never auto-stage untracked symlinks (such as a manual `ln -s .../node_modules` symlink).
		const untracked = entries
			.filter((e) => e.xy === "??")
			.map((e) => e.file)
			.filter((file) => {
				try {
					return !fs.lstatSync(path.join(w.path, file)).isSymbolicLink();
				} catch {
					return false;
				}
			});
		if (hasTracked) await must(w.path, [...knobs, "add", "-u"], { write: [w.path, w.common], timeoutMs: LONG });
		if (untracked.length) await must(w.path, [...knobs, "add", "--pathspec-from-file=-", "--pathspec-file-nul"], { write: [w.path, w.common], stdin: untracked.join("\0"), timeoutMs: LONG });
		if ((await git(w.path, [...knobs, "diff", "--cached", "--quiet"])).code !== 0) {
			await must(w.path, [...knobs, "commit", "--quiet", "--no-verify", "--no-gpg-sign", "-m", `pine: what a sub-task did\n\n${label}`], { write: [w.path, w.common], env: await author(w.path), timeoutMs: LONG });
		}
		// If HEAD was detached (e.g. a PR checkout), record it on the worktree's branch so folding loses nothing.
		const headRes = await git(w.path, ["rev-parse", "--verify", "--quiet", "HEAD^{commit}"]);
		const head = headRes.code === 0 ? headRes.out.trim() : "";
		const sym = await git(w.path, ["symbolic-ref", "--quiet", "--short", "HEAD"]);
		if (head && (sym.code !== 0 || sym.out.trim() !== w.branch)) {
			await must(w.repo, ["update-ref", "-m", "pine: fold detached worktree", `refs/heads/${w.branch}`, head], { write: [w.common] });
		}
	}
	const tip = (await git(w.repo, ["rev-parse", "--verify", "--quiet", `refs/heads/${w.branch}^{commit}`])).out.trim();
	const commits = tip ? Number((await git(w.repo, ["rev-list", "--count", `${w.from}..${tip}`])).out.trim()) || 0 : 0;
	const files = commits ? (await git(w.repo, ["diff", "--name-only", w.from, tip])).out.split("\n").filter(Boolean) : [];
	await remove(w, { keepBranch: commits > 0 });
	return { branch: commits ? w.branch : undefined, commits, files };
}

/** pine's worktrees that git knows of in a repository: where they are and on which branch. */
export async function listed(repo: string): Promise<Array<{ path: string; branch?: string; locked: boolean }>> {
	const out: Array<{ path: string; branch?: string; locked: boolean }> = [];
	const list = await git(repo, ["worktree", "list", "--porcelain", "-z"]);
	let cur: { path: string; branch?: string; locked: boolean } | undefined;
	for (const field of [...list.out.split("\0"), ""]) {
		if (field.startsWith("worktree ")) cur = { path: field.slice(9), locked: false };
		else if (field.startsWith("branch refs/heads/") && cur) cur.branch = field.slice(18);
		else if (field.startsWith("locked") && cur) cur.locked = true;
		else if (field === "" && cur) {
			if (isInside(path.join(realish(repo), WORKTREES), realish(cur.path)) && cur.path !== realish(repo)) out.push(cur);
			cur = undefined;
		}
	}
	return out;
}

/**
 * A worktree git lists that pine has no note of (one from before pine noted them, or one whose
 * note was lost), described as a worktree of pine's again. What it was made from is not known any
 * more, so it counts as made from what the main checkout has checked out now: "merged" then means
 * that everything on its branch is in there, which is what makes it safe to remove.
 */
export async function adopt(repo: string, l: { path: string; branch?: string }): Promise<Worktree | undefined> {
	if (!l.branch?.startsWith("pine/") || !fs.existsSync(l.path)) return undefined;
	const main = await inspect(repo);
	const at = await inspect(l.path);
	if (at.repo !== main.repo) return undefined;
	const admin = realish((await must(l.path, ["rev-parse", "--path-format=absolute", "--git-dir"])).trim());
	const base = main.branch ?? main.head;
	const from = (await git(repo, ["merge-base", main.head, at.head])).out.trim() || at.head;
	return { repo: main.repo, common: main.common, admin, path: realish(l.path), branch: l.branch, base, from, sub: "", made: Date.now(), kind: "conversation" };
}

/**
 * Adopt any linked git worktree at `dir` (a checkout whose `.git` is a file pointing into a main
 * repository's `.git/worktrees/`), regardless of branch prefix, so a conversation can bind to a
 * worktree created outside pine. Returns `undefined` for main checkouts, non-git folders, or
 * detached HEAD worktrees.
 */
export async function adoptPath(dir: string): Promise<Worktree | undefined> {
	const resolved = realish(dir);
	if (!fs.existsSync(resolved)) return undefined;
	let top = resolved;
	try {
		if (!fs.statSync(resolved).isDirectory()) top = path.dirname(resolved);
	} catch {
		return undefined;
	}
	let linkedTop: string | undefined;
	let cur = top;
	while (true) {
		const dotGit = path.join(cur, ".git");
		try {
			const st = fs.lstatSync(dotGit);
			if (st.isFile()) {
				linkedTop = cur;
				break;
			}
			if (st.isDirectory()) return undefined;
		} catch {}
		const up = path.dirname(cur);
		if (up === cur) return undefined;
		cur = up;
	}
	const at = await inspect(linkedTop).catch(() => undefined);
	if (!at || at.top === at.repo || !at.branch) return undefined;
	const main = await inspect(at.repo).catch(() => undefined);
	if (!main) return undefined;
	const admin = realish((await must(at.top, ["rev-parse", "--path-format=absolute", "--git-dir"])).trim());
	const base = main.branch ?? main.head;
	const from = (await git(at.repo, ["merge-base", main.head, at.head])).out.trim() || at.head;
	const sub = path.relative(at.top, top);
	return { repo: main.repo, common: main.common, admin, path: at.top, branch: at.branch, base, from, sub, made: Date.now(), kind: "conversation" };
}

/**
 * Delete the branches sub-agents left (pine/<name>-sub, -sub-2, ...) that are checked out nowhere
 * and whose every commit is in what the repository has checked out: the conversation that started
 * them has merged them, and was told to delete them. Returns their names.
 */
export async function sweepBranches(repo: string): Promise<string[]> {
	const at = await inspect(repo);
	const merged = (await git(repo, ["for-each-ref", "--format=%(refname:short)", "--merged", at.head, "refs/heads/pine/"])).out.split("\n").map((b) => b.trim()).filter((b) => /^pine\/.+-sub(-\d+)?$/.test(b));
	if (!merged.length) return [];
	const out: string[] = [];
	const list = (await git(repo, ["worktree", "list", "--porcelain", "-z"])).out.split("\0");
	for (const branch of merged) {
		if (list.includes(`branch refs/heads/${branch}`)) continue;
		if ((await git(repo, ["branch", "-D", branch], { write: [at.common] })).code === 0) out.push(branch);
	}
	return out;
}

/**
 * What a run in a worktree may touch: all of the worktree, and of the repository's shared git
 * folder read all of it, write the objects, its own part, and the branches under pine/. Never the configuration or the hooks,
 * never another branch, never another worktree's part; and never the files that say where the
 * worktree's git folder is (`fixed`), which would let the next git command of the owner's there
 * read a configuration of the agent's.
 */
export function gitRights(w: Worktree): { read: string[]; write: string[]; fixed: string[] } {
	const realRepo = realish(w.repo);
	const linked = (w.linked ?? []).map((rel) => path.join(w.repo, rel)).filter((p) => isInside(realRepo, realish(p)));
	return {
		// The whole worktree is the run's, also where its folder is a part of it (git works from the top).
		// Any ignored directories linked from `.worktreeinclude` are readable only, never writable.
		read: [w.common, w.path, ...linked],
		write: [w.path, path.join(w.common, "objects"), w.admin, path.join(w.common, "refs", "heads", "pine"), path.join(w.common, "logs", "refs", "heads", "pine")],
		fixed: [path.join(w.path, ".git"), ...["commondir", "gitdir", "config.worktree", "locked"].map((f) => path.join(w.admin, f))],
	};
}
