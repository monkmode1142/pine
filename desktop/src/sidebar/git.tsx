import { GitBranchIcon } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { cn } from "cn";
import type { GitBrief, GitPrBrief } from "../api.ts";
import { count, plural } from "../text.ts";

/**
 * Deterministic `@container/row` shedding order shared by folder chips and worktree rows:
 *   1. diff (`+added −removed`) & folder branch+sync w/ PR shed below 340px row (~356px sidebar)
 *   2. folder sync (without PR) sheds below 280px row (~296px sidebar) so branch stays readable
 *   3. folder branch (without PR) sheds below 240px row (~256px sidebar), preventing 1-char truncation
 *   4. worktree diff (plain) & stack (`index/size`) shed below 232px row (~248px sidebar)
 *   5. PR (`#number` + CI dot)  sheds below 212px row (~228px sidebar)
 *   6. worktree sync (`↑↓`)     sheds below 200px row (~216px sidebar)
 *   7. row-git                  sheds below 190px row (~206px sidebar; SIDE_MIN is 180px)
 */
const SHOW_DIFF_LATE = "hidden @[340px]/row:inline-flex";
const SHOW_DIFF = "hidden @[232px]/row:inline-flex";
const SHOW_BRANCH_LATE = "hidden @[340px]/row:inline";
const SHOW_SYNC_LATE = "hidden @[340px]/row:inline-flex";
const SHOW_FOLDER_SYNC = "hidden @[280px]/row:inline-flex";
const SHOW_STACK = "hidden @[232px]/row:inline";
const SHOW_PR = "hidden @[212px]/row:inline-flex";
const SHOW_SYNC = "hidden @[200px]/row:inline-flex";
const SHOW_BRANCH = "hidden @[240px]/row:inline";
const SHOW_ROW_GIT = "hidden @[190px]/row:inline-flex";

/** Semantic text color token for a pull request's state. */
export function prTone(state: GitPrBrief["state"]): string {
	if (state === "open") return "text-add";
	if (state === "merged") return "text-merged";
	if (state === "closed") return "text-del";
	return "text-faint";
}

/** Semantic background color token for a 6px CI status dot. */
export function ciDotTone(ci: GitPrBrief["ci"]): string | undefined {
	if (ci === "pass") return "bg-add";
	if (ci === "fail") return "bg-del";
	if (ci === "pending") return "bg-warn";
	return undefined;
}

/** Semantic text color token for a CI status label. */
export function ciTextTone(ci: GitPrBrief["ci"]): string | undefined {
	if (ci === "pass") return "text-add";
	if (ci === "fail") return "text-del";
	if (ci === "pending") return "text-warn";
	return undefined;
}

/** Plain-language label for a CI check status. */
export function ciLabel(ci: NonNullable<GitPrBrief["ci"]>): string {
	if (ci === "pass") return "CI passing";
	if (ci === "fail") return "CI failing";
	return "CI pending";
}

/** Whether a worktree row has inline git status worth showing beside its title. */
export function hasGitCounts(git: GitBrief | undefined): boolean {
	return Boolean(git && !git.gone && (git.merged || git.ahead > 0 || git.behind > 0 || git.dirty > 0 || (git.added ?? 0) > 0 || (git.removed ?? 0) > 0 || git.pr || git.stack));
}

/** Plain-language summary of git state for a folder's or worktree's tooltip (never truncated). */
export function gitTitle(git: GitBrief, kind: "folder" | "worktree"): string {
	if (git.gone) return "worktree folder missing";
	const parts: string[] = [];
	if (kind === "folder" && git.branch) parts.push(`branch ${git.branch}`);
	if (kind === "worktree" && git.merged && !git.dirty) {
		parts.push(git.base ? `merged into ${git.base}` : "merged");
	} else {
		const cmp = git.base ? (kind === "worktree" ? ` vs ${git.base}` : ` of ${git.base}`) : "";
		if (git.ahead > 0 && git.behind > 0) parts.push(`${git.ahead} ahead, ${git.behind} behind${cmp}`);
		else if (git.ahead > 0) parts.push(`${git.ahead} ahead${cmp}`);
		else if (git.behind > 0) parts.push(`${git.behind} behind${cmp}`);
		const diff = [git.added ? `+${git.added}` : "", git.removed ? `−${git.removed}` : ""].filter(Boolean).join(" ");
		if (kind === "worktree" && git.ahead > 0) {
			if (diff) parts.push(diff);
			if (git.dirty > 0) parts.push(plural(git.dirty, "uncommitted change"));
		} else if (git.dirty > 0) {
			parts.push(diff ? `${plural(git.dirty, "uncommitted change")} (${diff})` : plural(git.dirty, "uncommitted change"));
		} else if (diff) {
			parts.push(diff);
		}
	}
	if (git.pr) {
		const ci = git.pr.ci ? `, ${ciLabel(git.pr.ci)}` : "";
		const prSummary = `PR #${git.pr.number} (${git.pr.state}${ci})`;
		parts.push(git.pr.title ? `${prSummary}: ${git.pr.title}` : prSummary);
	}
	if (git.stack) {
		const edge = git.branch ? `${git.stack.parent} ← ${git.branch}` : `on ${git.stack.parent}`;
		parts.push(`stack ${git.stack.index}/${git.stack.size} (${edge})`);
	}
	return parts.join(" · ");
}

/**
 * Git indicator for a folder header (`ProjectLine`):
 * - With a PR: secondary `<Badge>` pill (`[⎇ #312 ●]`, matching worktree PR chips) so pills stay reserved for PRs and worktrees.
 * - Without a PR: calm bare metadata (`⎇ next`, `⎇ main ↓71 ●`) in `text-faint` without a pill background,
 *   hiding completely below `@[240px]/row` when the folder is clean with no sync so no orphan branch icon remains.
 * Right-aligned on the exact same vertical rail as worktree `GitCounts`.
 */
export function FolderGitChip({ git, className }: { git: GitBrief; className?: string }) {
	if (!git.branch) return null;
	const hasPr = Boolean(git.pr);
	const prActive = git.pr?.state === "open" || git.pr?.state === "draft";
	const hasSync = hasPr ? prActive && git.behind > 0 : git.ahead > 0 || git.behind > 0;
	const ciTone = ciDotTone(git.pr?.ci);
	const collapsedSyncTone = !git.dirty && !ciTone && hasSync ? (git.behind > 0 ? "bg-warn" : "bg-add") : undefined;
	if (hasPr && git.pr) {
		return (
			<Badge
				variant="secondary"
				data-slot="project-branch"
				className={cn(
					"shrink-0 justify-start @[340px]/row:min-w-0 @[340px]/row:max-w-[65%] @[340px]/row:shrink",
					className,
				)}
			>
				<GitBranchIcon data-icon="inline-start" className="shrink-0 @[212px]/row:hidden @[264px]/row:block" />
				<span data-slot="git-branch" className={cn(SHOW_BRANCH_LATE, "min-w-0 truncate font-mono")}>{git.branch}</span>
				<span data-slot="git-pr" className={cn(SHOW_PR, "shrink-0 items-center gap-0.5 font-mono tabular-nums")}>
					<span className={prTone(git.pr.state)}>#{git.pr.number}</span>
					{ciTone ? <span data-slot="git-ci" className={cn("size-1.5 shrink-0 rounded-full", ciTone)} aria-label={ciLabel(git.pr.ci!)} /> : null}
				</span>
				{hasSync ? (
					<span data-slot="git-sync" className={cn(SHOW_SYNC_LATE, "shrink-0 items-center gap-1 font-mono tabular-nums")}>
						{git.behind > 0 ? <span className="text-warn">↓{count(git.behind)}</span> : null}
					</span>
				) : null}
				{ciTone ? (
					<span data-slot="git-ci-dot" className={cn("size-1.5 shrink-0 rounded-full @[212px]/row:hidden", ciTone)} aria-label={ciLabel(git.pr.ci!)} />
				) : null}
				{git.dirty > 0 ? (
					<span data-slot="git-dirty" className="size-1.5 shrink-0 rounded-full bg-warn" aria-label={plural(git.dirty, "uncommitted change")} />
				) : collapsedSyncTone ? (
					<span data-slot="git-sync-dot" className={cn("size-1.5 shrink-0 rounded-full @[340px]/row:hidden", collapsedSyncTone)} />
				) : null}
			</Badge>
		);
	}
	const hasSignal = git.dirty > 0 || hasSync;
	return (
		<span
			data-slot="project-branch"
			className={cn(
				hasSignal ? "inline-flex" : "hidden @[240px]/row:inline-flex",
				"shrink-0 items-center justify-start gap-1 overflow-hidden text-xs font-medium whitespace-nowrap text-faint @[240px]/row:min-w-0 @[240px]/row:max-w-[65%] @[240px]/row:shrink [&>svg]:size-3",
				className,
			)}
		>
			<GitBranchIcon className="shrink-0" />
			<span data-slot="git-branch" className={cn(SHOW_BRANCH, "min-w-0 truncate font-mono")}>{git.branch}</span>
			{hasSync ? (
				<span data-slot="git-sync" className={cn(SHOW_FOLDER_SYNC, "shrink-0 items-center gap-1 font-mono tabular-nums")}>
					{git.ahead > 0 ? <span className="text-add">↑{count(git.ahead)}</span> : null}
					{git.behind > 0 ? <span className="text-warn">↓{count(git.behind)}</span> : null}
				</span>
			) : null}
			{git.dirty > 0 ? (
				<span data-slot="git-dirty" className="size-1.5 shrink-0 rounded-full bg-warn" aria-label={plural(git.dirty, "uncommitted change")} />
			) : collapsedSyncTone ? (
				<span data-slot="git-sync-dot" className={cn("size-1.5 shrink-0 rounded-full @[280px]/row:hidden", collapsedSyncTone)} />
			) : null}
		</span>
	);
}

/**
 * Unified secondary-badge git chip for a worktree conversation row, matching `FolderGitChip`:
 * - With PR: `[#42 ● 2/3]` (plus `↓N` if open/draft and behind base; `+added −removed` deferred to `@[340px]/row`, tooltip & CodePanel)
 * - Without PR: `[+184 −42]` (plus `•` if dirty; `↑↓` stays in tooltip & CodePanel and takes over when diff sheds below 232px) or `[↑3]` when no diff, or `[merged]`
 * Sheds progressively via `@container/row` and never renders an empty pill at any width.
 */
export function GitCounts({ git, className }: { git: GitBrief; className?: string }) {
	if (git.gone) return null;
	// A merged PR (`#number` in text-merged) replaces the standalone merged badge so both never show together.
	if (git.merged && !git.dirty && !git.pr && !git.stack) {
		return (
			<Badge variant="secondary" data-slot="row-git" className={cn(SHOW_ROW_GIT, "font-mono tabular-nums", className)}>
				<span className="text-merged">merged</span>
			</Badge>
		);
	}
	const added = git.added ?? 0;
	const removed = git.removed ?? 0;
	const hasPr = Boolean(git.pr);
	const prActive = git.pr?.state === "open" || git.pr?.state === "draft";
	const hasDiff = (added > 0 || removed > 0) && (!hasPr || prActive);
	const hasSync = hasPr ? prActive && git.behind > 0 : git.ahead > 0 || git.behind > 0;
	const hasRemote = Boolean(git.pr || git.stack);
	const showMerged = Boolean(git.merged && !git.dirty && git.pr?.state !== "merged");
	if (!hasSync && !git.dirty && !hasDiff && !hasRemote && !showMerged) return null;
	const ciTone = ciDotTone(git.pr?.ci);
	const showDirty = git.dirty > 0 && (!hasPr || !ciTone);
	const rowShow =
		showMerged || showDirty || ciTone
			? SHOW_ROW_GIT
			: hasSync
				? SHOW_SYNC
				: hasPr
					? SHOW_PR
					: git.stack || hasDiff
						? SHOW_DIFF
						: SHOW_ROW_GIT;
	// Without a PR, keep the pill compact: show `+added −removed` at >=232px and fall back to `↑↓` only when diff sheds.
	const syncShow = !hasPr && hasDiff ? `${SHOW_SYNC} @[232px]/row:hidden` : SHOW_SYNC;
	return (
		<Badge variant="secondary" data-slot="row-git" className={cn(rowShow, "shrink-0 justify-start font-mono tabular-nums", className)}>
			{showMerged ? <span className="text-merged">merged</span> : null}
			{hasSync ? (
				<span data-slot="git-sync" className={cn(syncShow, "items-center gap-1")}>
					{!hasPr && git.ahead > 0 ? <span className="text-add">↑{count(git.ahead)}</span> : null}
					{git.behind > 0 ? <span className="text-warn">↓{count(git.behind)}</span> : null}
				</span>
			) : null}
			{hasDiff ? (
				<span data-slot="git-diff" className={cn(hasRemote ? SHOW_DIFF_LATE : SHOW_DIFF, "items-center gap-1")}>
					{added > 0 ? <span className="text-add">+{count(added)}</span> : null}
					{removed > 0 ? <span className="text-del">−{count(removed)}</span> : null}
				</span>
			) : null}
			{git.pr ? (
				<span data-slot="git-pr" className={cn(SHOW_PR, "items-center gap-0.5")}>
					<span className={prTone(git.pr.state)}>#{git.pr.number}</span>
					{ciTone ? <span data-slot="git-ci" className={cn("size-1.5 shrink-0 rounded-full", ciTone)} aria-label={ciLabel(git.pr.ci!)} /> : null}
				</span>
			) : null}
			{ciTone ? (
				<span data-slot="git-ci-dot" className={cn("size-1.5 shrink-0 rounded-full @[212px]/row:hidden", ciTone)} aria-label={ciLabel(git.pr!.ci!)} />
			) : null}
			{git.stack ? (
				<span data-slot="git-stack" className={cn(SHOW_STACK, "font-mono tabular-nums text-faint")}>
					{git.stack.index}/{git.stack.size}
				</span>
			) : null}
			{showDirty ? (
				!hasDiff && !hasSync && !hasRemote ? (
					<span data-slot="git-dirty" className="inline-flex items-center gap-1 text-warn" aria-label={plural(git.dirty, "uncommitted change")}>
						<span className="size-1.5 rounded-full bg-warn" />
						<span>{git.dirty}</span>
					</span>
				) : (
					<span
						data-slot="git-dirty"
						className={cn("size-1.5 shrink-0 rounded-full bg-warn", !hasSync && !hasRemote && "@[232px]/row:hidden")}
						aria-label={plural(git.dirty, "uncommitted change")}
					/>
				)
			) : null}
		</Badge>
	);
}
