// Security boundary tests for GitHub release notes parsing and media URL allowlisting (src/releases.ts).
import assert from "node:assert/strict";
import { test } from "node:test";
import { isAllowedReleaseMediaUrl, isValidReleaseTag, parseRelease, parseReleases } from "../src/releases.ts";

test("isAllowedReleaseMediaUrl allows only clean https URLs on GitHub media hosts", () => {
	assert.equal(isAllowedReleaseMediaUrl("https://gist.githubusercontent.com/abernier/abc/raw/preview.gif"), true);
	assert.equal(isAllowedReleaseMediaUrl("https://raw.githubusercontent.com/pmndre/pine/main/img.png"), true);
	assert.equal(isAllowedReleaseMediaUrl("https://user-images.githubusercontent.com/1/2.gif"), true);
	assert.equal(isAllowedReleaseMediaUrl("https://objects.githubusercontent.com/asset/foo.png"), true);
	assert.equal(isAllowedReleaseMediaUrl("https://github.com/user-attachments/assets/123"), true);

	for (const bad of [
		"",
		"http://gist.githubusercontent.com/a/b/raw/preview.gif",
		"https://evil.example/preview.gif",
		"https://gist.githubusercontent.com.evil.example/preview.gif",
		"https://user:pass@gist.githubusercontent.com/a/b/raw/preview.gif",
		"https://gist.githubusercontent.com:8443/a/b/raw/preview.gif",
		"file:///etc/passwd",
		"javascript:alert(1)",
		"data:image/png;base64,AAAA",
	]) {
		assert.equal(isAllowedReleaseMediaUrl(bad), false, `must reject ${bad}`);
	}
});

test("parseRelease builds fixed GitHub links, rejects foreign media hosts, and parses highlights and changes", () => {
	assert.equal(parseRelease({ tag_name: "v0.87.0-next.1" }), undefined);
	assert.equal(parseRelease({ tag_name: "not-a-tag" }), undefined);

	const parsed = parseRelease({
		tag_name: "v0.87.0",
		name: "v0.87.0",
		published_at: "2026-12-10T10:00:00Z",
		html_url: "https://evil.example/phish",
		body: [
			"### Visual highlights",
			"<p>",
			'  <a href="https://github.com/pmndre/pine/pull/346" title="#346 Unified hovercards across tabs and sidebar rows — click to watch HD MP4"><img src="https://gist.githubusercontent.com/abernier/id1/raw/preview.gif" alt="Unified hovercards (#346)" /></a>',
			'  <a href="https://evil.example/pull/999" title="Spoofed"><img src="https://evil.example/tracker.gif" alt="Spoofed" /></a>',
			'  <a href="https://evil.example/redirect" title="#334 Inline /skill: autocomplete"><img src="https://gist.githubusercontent.com/abernier/id2/raw/preview.gif" alt="Inline /skill: autocomplete (#334)" /></a>',
			"</p>",
			"",
			"## What's Changed",
			"* feat(desktop): unified hovercards across tabs and sidebar rows by @abernier in https://github.com/pmndre/pine/pull/346",
			"* fix(security): persist always-here approvals across restarts by @drcmda in https://github.com/pmndre/pine/pull/325",
		].join("\n"),
	});

	assert.ok(parsed);
	assert.equal(parsed.version, "0.87.0");
	assert.equal(parsed.url, "https://github.com/pmndre/pine/releases/tag/v0.87.0", "release url must be built from tag, never html_url");
	assert.equal(parsed.highlights.length, 2, "foreign image host highlight must be dropped");
	assert.equal(parsed.highlights[0].prNumber, 346);
	assert.equal(parsed.highlights[0].prUrl, "https://github.com/pmndre/pine/pull/346");
	assert.equal(parsed.highlights[1].prNumber, 334);
	assert.equal(parsed.highlights[1].prUrl, "https://github.com/pmndre/pine/pull/334", "spoofed href must be replaced by fixed PR template");
	assert.equal(parsed.changes.length, 2);
	assert.equal(parsed.changes[1].kind, "fix");
	assert.equal(parsed.changes[1].prNumber, 325);
});

test("parseReleases and isValidReleaseTag accept only clean stable non-empty releases", () => {
	assert.equal(isValidReleaseTag("v0.88.1"), true);
	for (const bad of ["", "v0.89.0-next.1", "0.88.1", "../v0.88.1", "v0.88.1?foo=1"]) {
		assert.equal(isValidReleaseTag(bad), false, `must reject tag ${bad}`);
	}

	const list = parseReleases([
		{ tag_name: "v0.89.0-next.1", prerelease: true, body: "* feat: preview" },
		{ tag_name: "v0.88.2", draft: true, body: "* fix: draft" },
		{ tag_name: "v0.88.1", prerelease: false, draft: false, body: "* fix: patch (#359)" },
		{ tag_name: "v0.88.1", prerelease: false, draft: false, body: "* fix: duplicate" },
		{ tag_name: "v0.88.0", prerelease: false, draft: false, body: "" },
		{ tag_name: "v0.87.0", prerelease: false, draft: false, body: "* feat: highlights (#346)" },
	]);
	assert.deepEqual(list.map((r) => r.tag), ["v0.88.1", "v0.87.0"]);
});
