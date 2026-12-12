import assert from "node:assert/strict";
import { test } from "node:test";
// @ts-ignore: a plain script, without types
import { ahead, bumpOf, nextVersion, previewOf } from "../scripts/version.mjs";
// @ts-ignore: a plain script, without types
import { changesOf } from "../scripts/changes.mjs";
import {
	extractMedia,
	fetchPrsMedia,
	formatChangelogEntry,
	formatGallery,
	formatReleaseNotesPrefix,
	pickGalleryMedia,
	prNumbersOf,
	upsertChangelog,
} from "../scripts/changelog.mjs";

test("release: the next version follows from the commits since the last one", () => {
	// What the commit messages call for.
	assert.equal(bumpOf("Update README\n--\nFix the tab bar\n--"), "patch");
	assert.equal(bumpOf("fix: the tab bar\n--\nfeat: sources of your own\n--"), "minor");
	assert.equal(bumpOf("feat(tui): a conversation list\n--"), "minor");
	assert.equal(bumpOf("feat!: sources take options\n--"), "major");
	assert.equal(bumpOf("Rework the config\n\nBREAKING CHANGE: the old keys are gone\n--"), "major");
	assert.equal(bumpOf("a feature: nothing special\n--\ndefeat: no\n--"), "patch", "only a subject that starts with feat counts");

	// The first release takes the version in package.json.
	assert.deepEqual(nextVersion(undefined, "0.1.0", "patch").version, "0.1.0");
	// Afterwards every push raises it, by what the commits say.
	assert.equal(nextVersion("0.1.0", "0.1.0", "patch").version, "0.1.1");
	assert.equal(nextVersion("0.1.9", "0.1.0", "patch").version, "0.1.10");
	assert.equal(nextVersion("0.1.4", "0.1.0", "minor").version, "0.2.0");
	assert.equal(nextVersion("0.4.2", "0.1.0", "major").version, "0.5.0", "below 1.0.0 a breaking change raises the minor number");
	assert.equal(nextVersion("1.4.2", "0.1.0", "minor").version, "1.5.0");
	assert.equal(nextVersion("1.4.2", "0.1.0", "major").version, "2.0.0");
	// A version set by hand in package.json wins while it is ahead, and no longer once it is reached.
	assert.equal(nextVersion("0.3.7", "1.0.0", "patch").version, "1.0.0");
	assert.equal(nextVersion("1.0.0", "1.0.0", "patch").version, "1.0.1");
	assert.equal(ahead("0.10.0", "0.9.9"), true);
	assert.equal(ahead("1.0.0", "1.0.0"), false);
});

test("release: a push to next is a preview of the release it leads up to, with a number of its own", () => {
	// The first one for a release, then one more with every push.
	assert.equal(previewOf("0.4.0", ["0.3.0", "0.3.1"]), "0.4.0-next.1");
	assert.equal(previewOf("0.4.0", ["0.3.1", "0.4.0-next.1", "0.4.0-next.2"]), "0.4.0-next.3");
	assert.equal(previewOf("0.4.0", ["0.4.0-next.9", "0.4.0-next.10", "0.4.0-next.2"]), "0.4.0-next.11", "by number, not by how it sorts as text");
	// Previews of another release, or of another channel, do not count; nor does anything that is not a number.
	assert.equal(previewOf("0.4.1", ["0.4.0-next.7", "0.4.0", "0.4.10-next.3", "0.4.1-beta.5", "0.4.1-next.x", "0.4.1-next.2.1"]), "0.4.1-next.1");
	// What the release would be called is worked out as for main: from the last release and the commits since.
	assert.equal(previewOf(nextVersion("0.3.1", "0.1.0", bumpOf("feat: a list\n--")).version, ["0.3.1"]), "0.4.0-next.1");
});

test("release: the package says what each version changed, from the commits between its tags", () => {
	// What `git log --first-parent --format=%D%x09%s` prints: a release is tagged at the commit it was made from.
	const log = [
		"HEAD -> main\tfix: the tab bar keeps its place",
		"\tfeat: sources of your own",
		"tag: v0.3.0, origin/main\tfeat: a conversation list",
		"feat/list, tag: v0.2.1\tfix: a link is shown with its target",
		"\tUpdate README",
		"tag: v0.2.0\tfeat!: sources take options",
		"tag: nightly\tthe first commit",
		"",
	].join("\n");
	assert.deepEqual(changesOf(log, "0.4.0"), [
		{ version: "0.4.0", changes: ["fix: the tab bar keeps its place", "feat: sources of your own"] },
		{ version: "0.3.0", changes: ["feat: a conversation list"] },
		{ version: "0.2.1", changes: ["fix: a link is shown with its target", "Update README"] },
		{ version: "0.2.0", changes: ["feat!: sources take options", "the first commit"] },
	]);
	// A build of the commit that is already released adds no empty version, and only the newest ones travel.
	assert.deepEqual(changesOf("tag: v0.3.0\tfeat: a conversation list\n", "0.3.1"), [{ version: "0.3.0", changes: ["feat: a conversation list"] }]);
	assert.deepEqual(changesOf(log, "0.4.0", 2).map((x: any) => x.version), ["0.4.0", "0.3.0"]);
	assert.deepEqual(changesOf("", "0.4.0"), []);
});

test("changelog: extracts PR numbers, filters PR media safely, and formats mobile-safe galleries", () => {
	assert.deepEqual(
		prNumbersOf([
			"feat(skills): load ~/.agents/skills (#292)",
			"Merge pull request #290 from pmndre/glow",
			"fix: duplicate reference (#292)",
			"docs: local commit without pr",
			"chore: mentions #42 in the middle",
		].join("\n")),
		[292, 290],
	);

	const pr = { number: 300, title: "feat: passive worktree nudges", url: "https://github.com/pmndre/pine/pull/300" };
	const body = [
		// Unmarked static screenshots and arbitrary linked images stay out of release galleries.
		`<img width="420" alt="Before: old app's menu" src="https://gist.githubusercontent.com/u/1/raw/before.png" />`,
		`![Plain screenshot](https://gist.githubusercontent.com/u/1/raw/plain.png)`,
		`[![Unmarked linked video](https://gist.githubusercontent.com/u/1/raw/unmarked.gif)](https://gist.githubusercontent.com/u/1/raw/unmarked.mp4)`,
		// Explicit block: <!-- pr-reel --> ... <!-- /pr-reel -->
		`<!-- pr-reel -->`,
		`https://gist.githubusercontent.com/u/1/raw/reel-1.mp4`,
		`[![Worktree > Attach & toggle](https://gist.githubusercontent.com/u/1/raw/preview-1.gif "reel")](https://gist.githubusercontent.com/u/1/raw/reel-1.mp4)`,
		`![Plain image inside block is skipped](https://gist.githubusercontent.com/u/1/raw/still.png)`,
		`<!-- /pr-reel -->`,
		// HTML linked reel with inline marker (must not leave later unmarked lines armed)
		`<a href="https://gist.githubusercontent.com/u/1/raw/reel-2.mp4"><img src="https://gist.githubusercontent.com/u/1/raw/preview-2.gif" alt="Settings toggle" /></a> <!-- pr-reel -->`,
		`[![Trailing unmarked](https://gist.githubusercontent.com/u/1/raw/trailing.gif)](https://gist.githubusercontent.com/u/1/raw/trailing.mp4)`,
		// Opt-out, badge, non-https, and duplicate are skipped
		`[![Ignored](https://gist.githubusercontent.com/u/1/raw/ignored.gif)](https://gist.githubusercontent.com/u/1/raw/ignored.mp4) <!-- pr-reel --> <!-- changelog-ignore -->`,
		`[![Badge](https://img.shields.io/badge/tests-passing-green)](https://gist.githubusercontent.com/u/1/raw/b.mp4) <!-- pr-reel -->`,
		`[![Local](file:///tmp/secret.gif)](https://gist.githubusercontent.com/u/1/raw/s.mp4) <!-- pr-reel -->`,
		`[![Duplicate](https://gist.githubusercontent.com/u/1/raw/preview-1.gif)](https://gist.githubusercontent.com/u/1/raw/reel-1.mp4) <!-- pr-reel -->`,
	].join("\n");

	const media = extractMedia(body, pr);
	assert.equal(media.length, 2);
	assert.deepEqual(
		media.map((m: any) => [m.role, m.alt, m.videoUrl]),
		[
			["reel", "Worktree > Attach & toggle", "https://gist.githubusercontent.com/u/1/raw/reel-1.mp4"],
			["reel", "Settings toggle", "https://gist.githubusercontent.com/u/1/raw/reel-2.mp4"],
		],
	);
	// Standalone preceding-line <!-- pr-reel --> arms only the next non-blank line.
	const singleMarker = extractMedia(
		[
			`<!-- pr-reel -->`,
			`[![Single](https://example.com/p.gif)](https://example.com/v.mp4)`,
			`[![Not armed](https://example.com/other.gif)](https://example.com/other.mp4)`,
		].join("\n"),
		pr,
	);
	assert.equal(singleMarker.length, 1);
	assert.equal(singleMarker[0].alt, "Single");

	assert.deepEqual(
		extractMedia(`<!-- changelog-ignore-pr -->\n<!-- pr-reel -->\n[![x](https://example.com/a.gif)](https://example.com/a.mp4)`, pr),
		[],
	);

	// Round-robin fairness: every reel PR gets one thumbnail before any gets a second, while keeping each PR's picks adjacent.
	const manyPrs = [1, 2, 3].map((n) => ({
		number: n,
		title: `feat: pr ${n}`,
		url: `https://github.com/pmndre/pine/pull/${n}`,
		media: [1, 2].map((k) => ({
			url: `https://example.com/${n}-${k}.gif`,
			videoUrl: `https://example.com/${n}-${k}.mp4`,
			alt: `PR ${n} reel ${k}`,
			kind: "image" as const,
			role: "reel" as const,
			prNumber: n,
			prUrl: `https://github.com/pmndre/pine/pull/${n}`,
			prTitle: `feat: pr ${n}`,
		})),
	}));
	assert.deepEqual(
		pickGalleryMedia(manyPrs, { maxPerPr: 2, maxTotal: 4 }).map((m: any) => `${m.prNumber}:${m.alt}`),
		["1:PR 1 reel 1", "1:PR 1 reel 2", "2:PR 2 reel 1", "3:PR 3 reel 1"],
	);

	const gallery = formatGallery([{ ...pr, media }]);
	assert.match(gallery, /^<p>\n/);
	assert.doesNotMatch(gallery, /<table/i);
	assert.match(gallery, /width="210"/);
	assert.match(gallery, /Worktree &gt; Attach &amp; toggle \(#300\)/);

	// Release notes prefix combines TestFlight link, reel, and gallery; returns empty when none apply.
	assert.equal(formatReleaseNotesPrefix({ version: "v0.79.0", prs: [] }), "");
	const prefix = formatReleaseNotesPrefix({
		version: "v0.79.0",
		testflightLink: "https://testflight.apple.com/join/ABC123",
		reel: { poster: "https://example.com/reel.webp", video: "https://example.com/reel.mp4" },
		prs: [{ ...pr, media }],
	});
	assert.match(prefix, /On iPhone and iPad, install Pine with TestFlight: https:\/\/testflight\.apple\.com\/join\/ABC123/);
	assert.match(prefix, /\[!\[v0\.79\.0 release reel\]\(https:\/\/example\.com\/reel\.webp\)\]\(https:\/\/example\.com\/reel\.mp4\)/);
	assert.match(prefix, /### Visual highlights\n\n<p>/);
	assert.match(prefix, /Browse \[all PR reels\]\(https:\/\/gist\.github\.com\/abernier\/eb6861675c84d555e8e55c18b2bd77dc\)\./);
	assert.doesNotMatch(
		formatReleaseNotesPrefix({ version: "v0.79.0", prs: [{ ...pr, media }], galleryUrl: "" }),
		/Browse \[all PR reels\]/,
	);
});

test("changelog: formats a full CHANGELOG.md entry and upserts versions idempotently", () => {
	const visualPr = {
		number: 300,
		title: "feat: passive worktree attachment nudges and Settings toggle",
		url: "https://github.com/pmndre/pine/pull/300",
		media: [{ url: "https://example.com/preview.gif", videoUrl: "https://example.com/reel.mp4", alt: "Worktree nudge", kind: "image" as const, role: "reel" as const, prNumber: 300, prUrl: "https://github.com/pmndre/pine/pull/300", prTitle: "feat: passive worktree attachment nudges and Settings toggle" }],
	};
	const textPrs = Array.from({ length: 4 }, (_, i) => ({
		number: 280 + i,
		title: `fix: item ${i + 1}`,
		url: `https://github.com/pmndre/pine/pull/${280 + i}`,
		media: [],
	}));
	const entry = formatChangelogEntry({
		version: "v0.79.0",
		date: "2026-12-09",
		prs: [visualPr, ...textPrs],
		commits: ["feat: passive worktree attachment nudges and Settings toggle (#300)", "chore: extra local commit"],
		visibleLimit: 2,
	});
	assert.match(entry, /^## v0\.79\.0 — 2026-12-09/);
	assert.match(entry, /### Visual highlights/);
	assert.match(entry, /— 1 reel/);
	assert.match(entry, /### Also in this release/);
	assert.match(entry, /<details><summary>3 more changes<\/summary>/);

	const initial = upsertChangelog("", "v0.78.0", "## v0.78.0 — 2026-11-28\n\n- Old release\n");
	const withNew = upsertChangelog(initial, "v0.79.0", entry);
	assert.ok(withNew.indexOf("## v0.79.0") < withNew.indexOf("## v0.78.0"));
	// Re-running upsert for v0.79.0 replaces in place without duplicating.
	const updated = upsertChangelog(withNew, "v0.79.0", "## v0.79.0 — 2026-12-09\n\n- Replaced\n");
	assert.equal(updated.match(/^## v0\.79\.0/gm)?.length, 1);
	assert.match(updated, /- Replaced/);
	assert.match(updated, /## v0\.78\.0/);
});

test("changelog: fetchPrsMedia retries transient failures and skips permanently failing PRs", () => {
	const tries = new Map<number, number>();
	const prs = fetchPrsMedia("pmndre/pine", [300, 999], {
		attempts: 3,
		fetchOne: (num) => {
			const count = (tries.get(num) ?? 0) + 1;
			tries.set(num, count);
			if (num === 300 && count < 2) throw new Error("connection reset by peer");
			if (num === 999) throw new Error("404");
			return JSON.stringify({
				number: num,
				title: "feat: worktree nudge",
				html_url: `https://github.com/pmndre/pine/pull/${num}`,
				body: "<!-- pr-reel -->\n[![Preview](https://example.com/preview.gif)](https://example.com/reel.mp4)\n<!-- /pr-reel -->",
			});
		},
	});
	assert.equal(tries.get(300), 2);
	assert.equal(tries.get(999), 3);
	assert.equal(prs.length, 1);
	assert.equal(prs[0].number, 300);
	assert.equal(prs[0].media?.[0]?.url, "https://example.com/preview.gif");
});
