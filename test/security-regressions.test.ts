// Lowest-layer regression tests for security and parser invariants fixed across Tracks 01–08.
import assert from "node:assert/strict";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { reaches } from "../src/access.ts";
import { criticalCommand, readOnlyCommand } from "../src/actions.ts";
import { instrumentHtml } from "../src/design.ts";
import { fileName } from "../src/mime.ts";
import { parseFeed } from "../src/sources/feed.ts";
import { notifications } from "../src/sources/onvif.ts";
import { parseCron } from "../src/timers.ts";
import { matchWhen, unfolded, validateWhen } from "../src/util.ts";
import { ask } from "../src/watching.ts";

test("readOnlyCommand rejects quoted/flag/arg bypasses and criticalCommand catches git global flags", () => {
	for (const cmd of [
		'git "-c" core.pager=id log',
		"git --git-dir=/tmp/.git status",
		"git --work-tree=/tmp status",
		"git --exec-path=/tmp status",
		"git branch new-branch",
		"git tag v1",
		"fd -x id",
		"rg --pre id pattern",
		"uniq input.txt output.txt",
		"env id",
		"sort -o out.txt in.txt",
	]) {
		assert.equal(readOnlyCommand(cmd), false, cmd);
	}
	assert.equal(readOnlyCommand("git status 2>/dev/null && git diff --stat 2>&1"), true);
	assert.equal(readOnlyCommand("uniq -c input.txt"), true);

	assert.ok(criticalCommand("git -C repo push --force origin main"));
	assert.ok(criticalCommand("git --git-dir=.git push -f origin main"));
	assert.ok(criticalCommand("git -c core.hooksPath=/tmp push origin +main"));
	assert.equal(criticalCommand("git push --force-with-lease origin main"), undefined);
	assert.equal(criticalCommand("git --git-dir=.git reset --hard"), undefined);
	assert.equal(criticalCommand("git -c core.hooksPath=/tmp clean -fd"), undefined);
});

test("reaches extracts command substitutions inside double quotes", () => {
	const base = path.resolve(os.tmpdir());
	const target = path.join(base, "secret.txt");
	const shellTarget = target.replace(/\\/g, "/");
	const hits = reaches(`echo "$(cat '${shellTarget}')"`, { cwd: base, shellHome: base, ownerHome: base });
	assert.ok(hits.some((h) => h.path === target), JSON.stringify(hits));
});

test("instrumentHtml stripScripts removes entity-encoded javascript: URLs, srcdoc, meta refresh, object and embed", () => {
	const html = [
		'<meta http-equiv="refresh" content="0;url=https://evil.example">',
		'<a href="&#x6a;avascript:alert(1)">click</a>',
		'<a href="java&#x09;script:alert(2)">click2</a>',
		'<iframe srcdoc="<script>alert(3)</script>"></iframe>',
		'<object data="https://evil.example/x.swf"></object>',
		'<embed src="https://evil.example/x.swf">',
	].join("\n");
	const out = instrumentHtml(html, { stripScripts: true }).html;
	assert.doesNotMatch(out, /http-equiv/i);
	assert.doesNotMatch(out, /javascript:/i);
	assert.doesNotMatch(out, /&#x6a;/i);
	assert.doesNotMatch(out, /\bsrcdoc\b/i);
	assert.doesNotMatch(out, /<object\b/i);
	assert.doesNotMatch(out, /<embed\b/i);
});

test("matchWhen rejects non-comparable relational comparisons and validateWhen rejects catastrophic regexes", () => {
	assert.equal(matchWhen({ "payload.n": { lt: 5 } }, { payload: { n: null } }), false);
	assert.equal(matchWhen({ "payload.n": { lte: 0 } }, { payload: {} }), false);
	assert.equal(matchWhen({ "payload.n": { gt: 1 } }, { payload: { n: "abc" } }), false);
	assert.equal(matchWhen({ "payload.n": { lt: 5 } }, { payload: { n: 3 } }), true);

	assert.throws(() => validateWhen({ "payload.x": { regex: "(a+)+$" } }), /nested quantifiers/i);
	assert.throws(() => validateWhen({ "payload.x": { regex: "[unclosed" } }), /not a valid regular expression/i);
});

test("unfolded caps recursion depth on deeply nested <details> blocks", () => {
	const deep = "<details><summary>x</summary>".repeat(80) + "leaf" + "</details>".repeat(80);
	const out = unfolded(deep);
	assert.ok(out.includes("leaf"));
});

test("parseCron handles */1 and rejects *-N and impossible month/day combinations", () => {
	const every = parseCron("*/1 * * * *");
	assert.equal(every(new Date("2026-01-01T00:00:00Z")), true);
	assert.throws(() => parseCron("*-2 * * * *"));
	assert.throws(() => parseCron("0 0 31 2 *"));
	assert.throws(() => parseCron("0 0 31 4 *"));
});

test("fileName strips leading dots after slicing to 120 chars", () => {
	const name = fileName(`${"a".repeat(120)}.bashrc`, "fallback");
	assert.ok(!name.startsWith("."), `expected non-dotfile, got ${name}`);
});

test("onvif notifications and feed parseFeed handle thousands of unclosed tags in linear time", () => {
	const t0 = performance.now();
	const onvifGot = notifications("<NotificationMessage><Topic>a/b</Topic>" + "<Message>".repeat(4000));
	assert.deepEqual(onvifGot, []);
	assert.ok(performance.now() - t0 < 500, "onvif XML parsing should be linear-time");

	const t1 = performance.now();
	const feedGot = parseFeed("<feed>" + "<entry><title>".repeat(3000) + "</feed>", "https://example.com/");
	assert.equal(Array.isArray(feedGot.entries), true);
	assert.ok(performance.now() - t1 < 500, "feed XML parsing should be linear-time");
});

test("watching ask() does not mark exact maxBody responses as truncated", async (t) => {
	const payload = "0123456789";
	const server = http.createServer((_req, res) => {
		res.writeHead(200, { "content-type": "text/plain" }).end(payload);
	});
	await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
	t.after(() => server.close());
	const port = (server.address() as { port: number }).port;
	const exact = await ask(new URL(`http://127.0.0.1:${port}/`), {}, undefined, AbortSignal.timeout(5_000), undefined, payload.length);
	assert.equal(exact.body, payload);
	assert.equal(Boolean(exact.truncated), false);
	const over = await ask(new URL(`http://127.0.0.1:${port}/`), {}, undefined, AbortSignal.timeout(5_000), undefined, payload.length - 1);
	assert.equal(over.truncated, true);
});
