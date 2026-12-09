import assert from "node:assert/strict";
import { test } from "node:test";
// @ts-ignore: a plain script, without types
import { ahead, bumpOf, nextVersion, previewOf } from "../scripts/version.mjs";
// @ts-ignore: a plain script, without types
import { changesOf } from "../scripts/changes.mjs";
import {
	extractMedia,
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

	const pr = { number: 292, title: "feat(skills): standard skills", url: "https://github.com/pmndre/pine/pull/292" };
	const body = [
		`<img width="420" alt="Before: old app's menu" src="https://gist.githubusercontent.com/u/1/raw/before.png" />`,
		`<img width="420" alt="Settings > Skills & toggles" src="https://gist.githubusercontent.com/u/1/raw/after-skills.png" />`,
		`![Dialog view](https://gist.githubusercontent.com/u/1/raw/dialog.png "dialog")`,
		`![Ignored](https://gist.githubusercontent.com/u/1/raw/debug.png) <!-- changelog-ignore -->`,
		`![Badge](https://img.shields.io/badge/tests-passing-green)`,
		`![Local](file:///tmp/secret.png)`,
		`![Duplicate](https://gist.githubusercontent.com/u/1/raw/dialog.png)`,
	].join("\n");

	const media = extractMedia(body, pr);
	assert.equal(media.length, 3);
	assert.deepEqual(
		media.map((m: any) => [m.role, m.alt]),
		[
			["before", "Before: old app's menu"],
			["after", "Settings > Skills & toggles"],
			["capture", "Dialog view"],
		],
	);
	assert.deepEqual(extractMedia(`<!-- changelog-ignore-pr -->\n![x](https://example.com/a.png)`, pr), []);

	// Gallery strip prefers "after" / regular captures over "before" and renders without <table>.
	const picked = pickGalleryMedia([{ ...pr, media }], { maxPerPr: 2 });
	assert.deepEqual(picked.map((m: any) => m.role), ["after", "capture"]);

	// Round-robin fairness: every visual PR gets one thumbnail before any gets a second, while keeping each PR's picks adjacent.
	const manyPrs = [1, 2, 3].map((n) => ({
		number: n,
		title: `feat: pr ${n}`,
		url: `https://github.com/pmndre/pine/pull/${n}`,
		media: [1, 2].map((k) => ({
			url: `https://example.com/${n}-${k}.png`,
			alt: `PR ${n} shot ${k}`,
			kind: "image" as const,
			role: "capture" as const,
			prNumber: n,
			prUrl: `https://github.com/pmndre/pine/pull/${n}`,
			prTitle: `feat: pr ${n}`,
		})),
	}));
	assert.deepEqual(
		pickGalleryMedia(manyPrs, { maxPerPr: 2, maxTotal: 4 }).map((m: any) => `${m.prNumber}:${m.alt}`),
		["1:PR 1 shot 1", "1:PR 1 shot 2", "2:PR 2 shot 1", "3:PR 3 shot 1"],
	);

	const gallery = formatGallery([{ ...pr, media }]);
	assert.match(gallery, /^<p>\n/);
	assert.doesNotMatch(gallery, /<table/i);
	assert.match(gallery, /width="210"/);
	assert.match(gallery, /Settings &gt; Skills &amp; toggles \(#292\)/);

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
});

test("changelog: formats a full CHANGELOG.md entry and upserts versions idempotently", () => {
	const visualPr = {
		number: 292,
		title: "feat(skills): load standard ~/.agents/skills by default",
		url: "https://github.com/pmndre/pine/pull/292",
		media: [{ url: "https://example.com/skills.png", alt: "Skills", kind: "image" as const, role: "capture" as const, prNumber: 292, prUrl: "https://github.com/pmndre/pine/pull/292", prTitle: "feat(skills): load standard ~/.agents/skills by default" }],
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
		commits: ["feat(skills): load standard ~/.agents/skills by default (#292)", "chore: extra local commit"],
		visibleLimit: 2,
	});
	assert.match(entry, /^## v0\.79\.0 — 2026-12-09/);
	assert.match(entry, /### Visual highlights/);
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
