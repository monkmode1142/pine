// Visual changelog builder for GitHub Releases and CHANGELOG.md.
//
// Reads merged PR numbers from git commit subjects, fetches each PR's media from its body, and
// formats a mobile-safe inline thumbnail strip (no <table>, so GitHub wraps images cleanly at
// narrow widths). Shared by scripts/release.mjs (for GitHub Release notes) and runnable directly
// via "npm run changelog" to preview or update CHANGELOG.md.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const IGNORE_URL = /(?:^|\/)(?:img\.shields\.io|shields\.io|codecov\.io|coveralls\.io|badge\.svg|avatars\.githubusercontent\.com|gravatar\.com)/i;
const VIDEO_EXT = /\.(?:mp4|mov|webm)(?:\?|$)/i;
const TESTFLIGHT_RE = /^https:\/\/testflight\.apple\.com\/join\/[A-Za-z0-9]+$/;

function escapeAttr(value) {
	return String(value)
		.replace(/&/g, "&amp;")
		.replace(/"/g, "&quot;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;");
}

function classifyTitle(title) {
	const match = /^([a-z]+)(?:\([^)]+\))?!?:/i.exec(title.trim());
	return match ? match[1].toLowerCase() : "change";
}

function cleanTitle(title) {
	return title
		.trim()
		.replace(/^[a-z]+(?:\([^)]+\))?!?:\s*/i, "")
		.replace(/\s*\(#\d+\)\s*$/, "")
		.replace(/^./, (ch) => ch.toUpperCase());
}

/**
 * @typedef {{ url: string; alt: string; kind: "image" | "video"; role: "before" | "after" | "capture"; prNumber: number; prUrl: string; prTitle: string }} MediaItem
 * @typedef {{ number: number; title: string; url: string; author?: string; mergedAt?: string; media?: MediaItem[] }} PrEntry
 * @typedef {{ poster: string; video: string }} ReelSpec
 */

/**
 * Extracts unique PR numbers from git commit subjects (newest first), matching GitHub squash
 * merges (`feat: ... (#292)`) and standard merge commits (`Merge pull request #292 from ...`).
 * @param {string} subjects
 * @returns {number[]}
 */
export function prNumbersOf(subjects) {
	const seen = new Set();
	const out = [];
	for (const line of subjects.split("\n")) {
		const trimmed = line.trim();
		if (!trimmed) continue;
		const match = /\(#(\d+)\)\s*$/.exec(trimmed) ?? /^Merge pull request #(\d+)\b/i.exec(trimmed);
		if (!match) continue;
		const num = Number(match[1]);
		if (num > 0 && !seen.has(num)) {
			seen.add(num);
			out.push(num);
		}
	}
	return out;
}

/**
 * Extracts safe https:// image/video embeds from a PR body (HTML `<img>` and Markdown `![]()`).
 * Skips badges, avatars, and lines or bodies marked with `<!-- changelog-ignore -->`.
 * @param {string | null | undefined} body
 * @param {{ number: number; title: string; url: string }} pr
 * @returns {MediaItem[]}
 */
export function extractMedia(body, pr) {
	const text = body ?? "";
	if (/<!--\s*changelog-ignore-pr\s*-->/i.test(text)) return [];
	// Remove lines explicitly opted out so debug captures stay out of release galleries.
	const filtered = text
		.split("\n")
		.filter((line) => !/<!--\s*changelog-ignore\s*-->/i.test(line))
		.join("\n");

	const seen = new Set();
	const items = [];
	const push = (rawUrl, rawAlt) => {
		const url = rawUrl.trim();
		if (!/^https:\/\//i.test(url) || seen.has(url) || IGNORE_URL.test(url)) return;
		seen.add(url);
		const alt = (rawAlt ?? "").trim() || pr.title;
		const label = `${alt} ${url.split("/").pop() ?? ""}`;
		const role = /\bbefore\b/i.test(label) ? "before" : /\bafter\b/i.test(label) ? "after" : "capture";
		items.push({
			url,
			alt,
			kind: VIDEO_EXT.test(url) ? "video" : "image",
			role,
			prNumber: pr.number,
			prUrl: pr.url,
			prTitle: pr.title,
		});
	};

	// HTML <img ...>: handle '>' and apostrophes inside quoted attributes (e.g. alt="Settings > Skills").
	for (const match of filtered.matchAll(/<img\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi)) {
		const tag = match[0];
		const srcMatch = /\bsrc=(?:"([^"]+)"|'([^']+)')/i.exec(tag);
		const altMatch = /\balt=(?:"([^"]*)"|'([^']*)')/i.exec(tag);
		const src = srcMatch?.[1] ?? srcMatch?.[2];
		const alt = altMatch?.[1] ?? altMatch?.[2] ?? "";
		if (src) push(src, alt);
	}

	// Markdown ![alt](url "optional title")
	for (const match of filtered.matchAll(/!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)) {
		push(match[2], match[1]);
	}

	return items;
}

/**
 * Selects gallery thumbnails across visual PRs: prefers "after" / regular captures over "before"
 * screenshots so the release strip shows the new UI rather than the old one. Picks round-robin
 * across PRs (one per PR first, then a second up to `maxTotal`) so every visual PR is represented
 * before any PR takes a second slot, then keeps each PR's thumbnails adjacent.
 * @param {PrEntry[]} prs
 * @param {{ maxPerPr?: number; maxTotal?: number }} [opts]
 * @returns {MediaItem[]}
 */
export function pickGalleryMedia(prs, { maxPerPr = 2, maxTotal = 12 } = {}) {
	if (maxPerPr <= 0 || maxTotal <= 0) return [];
	const buckets = [];
	for (const pr of prs) {
		const media = (pr.media ?? []).filter((m) => m.kind === "image");
		if (media.length === 0) continue;
		const preferred = media.filter((m) => m.role !== "before");
		buckets.push({
			candidates: (preferred.length > 0 ? preferred : media).slice(0, maxPerPr),
			picked: /** @type {MediaItem[]} */ ([]),
		});
	}
	let total = 0;
	for (let round = 0; round < maxPerPr && total < maxTotal; round++) {
		for (const bucket of buckets) {
			if (total >= maxTotal) break;
			if (round < bucket.candidates.length) {
				bucket.picked.push(bucket.candidates[round]);
				total++;
			}
		}
	}
	return buckets.flatMap((b) => b.picked);
}

/**
 * Formats a mobile-safe inline image gallery using wrapped `<a href><img width="210" /></a>`
 * inside a `<p>` (no `<table>`, which forces horizontal scrolling or crushed columns on mobile).
 * @param {PrEntry[]} prs
 * @param {{ width?: number; maxPerPr?: number; maxTotal?: number }} [opts]
 * @returns {string}
 */
export function formatGallery(prs, { width = 210, maxPerPr = 2, maxTotal = 12 } = {}) {
	const items = pickGalleryMedia(prs, { maxPerPr, maxTotal });
	if (items.length === 0) return "";
	const tags = items.map((item) => {
		const title = escapeAttr(`#${item.prNumber} ${item.alt}`);
		const alt = escapeAttr(`${item.alt} (#${item.prNumber})`);
		const href = escapeAttr(item.prUrl);
		const src = escapeAttr(item.url);
		return `  <a href="${href}" title="${title}"><img src="${src}" width="${width}" alt="${alt}" /></a>`;
	});
	return `<p>\n${tags.join("\n")}\n</p>`;
}

/**
 * Formats the release-reel hero block when both poster and video URLs are supplied.
 * @param {ReelSpec | undefined} reel
 * @param {string | undefined} [version]
 * @returns {string}
 */
export function formatReel(reel, version) {
	if (!reel?.poster || !reel?.video) return "";
	if (!/^https:\/\//i.test(reel.poster) || !/^https:\/\//i.test(reel.video)) return "";
	const label = version ? `${version} release reel` : "Release reel";
	return `[![${label}](${reel.poster})](${reel.video})`;
}

/**
 * Builds the `--notes` prefix passed to `gh release create ... --generate-notes` in release.mjs.
 * Returns an empty string when there is no TestFlight link, no reel, and no PR media.
 * @param {{ version?: string; testflightLink?: string; reel?: ReelSpec; prs?: PrEntry[] }} [opts]
 * @returns {string}
 */
export function formatReleaseNotesPrefix({ version, testflightLink, reel, prs = [] } = {}) {
	const blocks = [];
	const link = testflightLink?.trim();
	if (link && TESTFLIGHT_RE.test(link)) {
		blocks.push(`On iPhone and iPad, install Pine with TestFlight: ${link}`);
	}
	const reelMd = formatReel(reel, version);
	if (reelMd) blocks.push(reelMd);
	const gallery = formatGallery(prs);
	if (gallery) blocks.push(`### Visual highlights\n\n${gallery}`);
	return blocks.length > 0 ? `${blocks.join("\n\n")}\n` : "";
}

/**
 * Formats a full `CHANGELOG.md` release entry combining optional reel, inline gallery, visual PR
 * list, and non-visual commits (folded into `<details>` beyond `visibleLimit`).
 * @param {{ version: string; date?: string; reel?: ReelSpec; prs?: PrEntry[]; commits?: string[]; visibleLimit?: number }} opts
 * @returns {string}
 */
export function formatChangelogEntry({ version, date, reel, prs = [], commits = [], visibleLimit = 8 }) {
	const heading = date ? `## ${version} — ${date}` : `## ${version}`;
	const lines = [heading, ""];

	const reelMd = formatReel(reel, version);
	if (reelMd) lines.push(reelMd, "");

	const visualPrs = prs.filter((p) => (p.media ?? []).length > 0);
	const gallery = formatGallery(visualPrs);
	if (gallery) lines.push(gallery, "");

	if (visualPrs.length > 0) {
		lines.push("### Visual highlights", "");
		for (const pr of visualPrs) {
			const n = pr.media.length;
			lines.push(`- **${cleanTitle(pr.title)}** ([#${pr.number}](${pr.url})) — ${n} capture${n > 1 ? "s" : ""}`);
		}
		lines.push("");
	}

	const visualNumbers = new Set(visualPrs.map((p) => p.number));
	const textItems = [];
	const seenPrs = new Set(visualNumbers);
	for (const pr of prs) {
		if (seenPrs.has(pr.number)) continue;
		seenPrs.add(pr.number);
		textItems.push(`- \`${classifyTitle(pr.title)}\` ${cleanTitle(pr.title)} ([#${pr.number}](${pr.url}))`);
	}
	for (const subject of commits) {
		const trimmed = subject.trim();
		if (!trimmed) continue;
		const prNum = prNumbersOf(trimmed)[0];
		if (prNum && seenPrs.has(prNum)) continue;
		textItems.push(`- \`${classifyTitle(trimmed)}\` ${cleanTitle(trimmed)}`);
	}

	if (textItems.length > 0) {
		lines.push("### Also in this release", "");
		const head = textItems.slice(0, visibleLimit);
		const tail = textItems.slice(visibleLimit);
		lines.push(...head);
		if (tail.length > 0) {
			lines.push("", `<details><summary>${tail.length} more change${tail.length === 1 ? "" : "s"}</summary>`, "", ...tail, "", "</details>");
		}
		lines.push("");
	}

	return `${lines.join("\n").trimEnd()}\n`;
}

/**
 * Inserts or replaces a `## <version>` section at the top of `CHANGELOG.md` without disturbing
 * older releases.
 * @param {string | null | undefined} existing
 * @param {string} version
 * @param {string} section
 * @returns {string}
 */
export function upsertChangelog(existing, version, section) {
	const header = "# Changelog\n\n";
	const cleanSection = section.trim();
	const content = (existing ?? "").trim();
	if (!content) return `${header}${cleanSection}\n`;

	const escaped = version.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
	// Split on top-level `## ` headings so replacement stops cleanly at the next release.
	const body = content.replace(/^#\s+Changelog\s*\n+/i, "");
	const parts = body.split(/(?=^## )/m).map((p) => p.trim()).filter(Boolean);
	const matchRe = new RegExp(`^## ${escaped}(?:\\s|$)`);
	const idx = parts.findIndex((p) => matchRe.test(p));
	if (idx >= 0) parts[idx] = cleanSection;
	else parts.unshift(cleanSection);
	return `${header}${parts.join("\n\n")}\n`;
}

/**
 * Fetches PR metadata and extracted media for a list of PR numbers using `gh api`.
 * Never throws: individual PR failures are skipped so release publishing cannot be blocked.
 * @param {string | undefined} repo
 * @param {number[]} prNumbers
 * @param {{ cwd?: string; maxPrs?: number }} [opts]
 * @returns {PrEntry[]}
 */
export function fetchPrsMedia(repo, prNumbers, { cwd = process.cwd(), maxPrs = 60 } = {}) {
	if (!repo || prNumbers.length === 0) return [];
	const out = [];
	for (const num of prNumbers.slice(0, maxPrs)) {
		try {
			const raw = execFileSync("gh", ["api", `repos/${repo}/pulls/${num}`], {
				cwd,
				encoding: "utf8",
				stdio: ["ignore", "pipe", "pipe"],
			});
			const data = JSON.parse(raw);
			const pr = {
				number: Number(data.number ?? num),
				title: String(data.title ?? ""),
				url: String(data.html_url ?? `https://github.com/${repo}/pull/${num}`),
				author: String(data.user?.login ?? ""),
				mergedAt: String(data.merged_at ?? ""),
			};
			out.push({ ...pr, media: extractMedia(data.body ?? "", pr) });
		} catch {
			// Skip unreachable/non-PR numbers without failing the release.
		}
	}
	return out;
}

/**
 * Infers `owner/repo` from GITHUB_REPOSITORY, git origin, or package.json.
 * @param {string} root
 * @returns {string | undefined}
 */
export function repoSlugOf(root) {
	if (process.env.GITHUB_REPOSITORY) return process.env.GITHUB_REPOSITORY;
	const parse = (url) => {
		const m = /github\.com[:/]([^/]+\/[^/.]+?)(?:\.git)?$/i.exec(url ?? "");
		return m?.[1];
	};
	try {
		const remote = execFileSync("git", ["remote", "get-url", "origin"], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
		const slug = parse(remote);
		if (slug) return slug;
	} catch {}
	try {
		const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
		const url = typeof pkg.repository === "string" ? pkg.repository : pkg.repository?.url;
		return parse(url);
	} catch {
		return undefined;
	}
}

function runCli() {
	const root = path.resolve(import.meta.dirname, "..");
	const args = process.argv.slice(2);
	const flag = (name, fallback = "") => {
		const idx = args.indexOf(`--${name}`);
		return idx >= 0 && args[idx + 1] && !args[idx + 1].startsWith("--") ? args[idx + 1] : fallback;
	};
	const has = (name) => args.includes(`--${name}`);

	if (has("help") || has("h")) {
		console.log(
			[
				"Usage: node scripts/changelog.mjs [options]",
				"",
				"Options:",
				"  --since <ref>        Start tag/ref (default: latest stable vX.Y.Z tag)",
				"  --to <ref>           End ref (default: HEAD)",
				"  --version <label>    Section heading version (default: Unreleased)",
				"  --repo <owner/name>  GitHub repo (default: origin remote)",
				"  --reel-poster <url>  Optional release reel poster/webp URL",
				"  --reel-video <url>   Optional release reel MP4 URL",
				"  --write              Upsert into CHANGELOG.md instead of printing to stdout",
				"  --json <path>        Also write structured JSON data to <path>",
			].join("\n"),
		);
		return;
	}

	const git = (gitArgs) => {
		try {
			return execFileSync("git", gitArgs, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
		} catch {
			return "";
		}
	};

	const to = flag("to", "HEAD");
	let since = flag("since");
	if (!since) {
		const stableTags = git(["tag", "--list", "v*", "--sort=-v:refname"])
			.split("\n")
			.filter((t) => /^v\d+\.\d+\.\d+$/.test(t));
		since = stableTags[0] ?? "";
	}

	const range = since ? `${since}..${to}` : to;
	const subjects = git(["log", "--first-parent", "--format=%s", range]);
	const commits = subjects.split("\n").filter(Boolean);
	const prNumbers = prNumbersOf(subjects);
	const repo = flag("repo") || repoSlugOf(root) || "pmndre/pine";
	const prs = fetchPrsMedia(repo, prNumbers, { cwd: root });

	const version = flag("version", "Unreleased");
	const date = new Date().toISOString().slice(0, 10);
	const reelPoster = flag("reel-poster");
	const reelVideo = flag("reel-video");
	const reel = reelPoster && reelVideo ? { poster: reelPoster, video: reelVideo } : undefined;

	const entry = formatChangelogEntry({ version, date, reel, prs, commits });

	const jsonPath = flag("json");
	if (jsonPath) {
		const target = path.resolve(root, jsonPath);
		fs.mkdirSync(path.dirname(target), { recursive: true });
		fs.writeFileSync(target, `${JSON.stringify({ version, date, repo, since, to, reel: reel ?? null, prs, commits }, null, 2)}\n`, "utf8");
	}

	if (has("write")) {
		const file = path.join(root, "CHANGELOG.md");
		const existing = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
		fs.writeFileSync(file, upsertChangelog(existing, version, entry), "utf8");
		console.log(`Updated CHANGELOG.md (${version}: ${prs.filter((p) => p.media.length > 0).length} visual PRs, ${commits.length} commits).`);
	} else {
		process.stdout.write(entry);
	}
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
	runCli();
}
