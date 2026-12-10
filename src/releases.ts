// Latest GitHub release summary and cached visual-highlight media for the 0-tab What's new section.
// Builds all external links from fixed GitHub templates and serves highlight media only from
// allowlisted GitHub media hosts, verified by magic bytes.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

function sniffMedia(head: Buffer): string | null {
	if (head.length >= 8 && head.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
	if (head.length >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return "image/jpeg";
	if (head.length >= 6 && ["GIF87a", "GIF89a"].includes(head.subarray(0, 6).toString("latin1"))) return "image/gif";
	if (head.length >= 12 && head.subarray(0, 4).toString("latin1") === "RIFF" && head.subarray(8, 12).toString("latin1") === "WEBP") return "image/webp";
	if (head.length >= 12 && head.subarray(4, 8).toString("latin1") === "ftyp") return "video/mp4";
	if (head.length >= 4 && head.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]))) return "video/webm";
	return null;
}

export const RELEASES_PAGE = "https://github.com/pmndre/pine/releases";
export const LATEST_RELEASE_API = "https://api.github.com/repos/pmndre/pine/releases/latest";

export const ALLOWED_RELEASE_MEDIA_HOSTS = new Set([
	"gist.githubusercontent.com",
	"raw.githubusercontent.com",
	"user-images.githubusercontent.com",
	"objects.githubusercontent.com",
	"github.com",
]);

const RELEASE_CACHE_TTL_MS = 30 * 60 * 1000;
const RELEASE_CACHE_VERSION = 2;
const MAX_MEDIA_BYTES = 20 * 1024 * 1024;
const MAX_CACHED_MEDIA_FILES = 96;
const MAX_HIGHLIGHTS = 60;
const MAX_CHANGES = 120;
const MAX_VIDEO_ENRICH = 5;

export interface ReleaseHighlight {
	prNumber?: number;
	title: string;
	description?: string;
	imageUrl: string;
	videoUrl?: string;
	prUrl: string;
}

export interface ReleaseChange {
	text: string;
	kind?: string;
	prNumber?: number;
	prUrl?: string;
}

export interface ReleaseSummary {
	version: string;
	tag: string;
	name: string;
	publishedAt: string;
	url: string;
	highlights: ReleaseHighlight[];
	changes: ReleaseChange[];
	totalChanges: number;
}

/** Clean https URL on an allowlisted GitHub media host (no credentials or custom port). */
export function isAllowedReleaseMediaUrl(raw: unknown): raw is string {
	if (typeof raw !== "string" || !raw || raw.length > 2048) return false;
	try {
		const u = new URL(raw);
		return u.protocol === "https:" && !u.username && !u.password && !u.port && ALLOWED_RELEASE_MEDIA_HOSTS.has(u.hostname.toLowerCase());
	} catch {
		return false;
	}
}

const decodeHtml = (s: string) => s.replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
const positiveInt = (s?: string) => { const n = Number(s); return Number.isSafeInteger(n) && n > 0 ? n : undefined; };
const prFromUrl = (raw?: string) => positiveInt(raw ? /^https:\/\/github\.com\/pmndre\/pine\/pull\/(\d{1,7})(?:[/?#]|$)/i.exec(raw.trim())?.[1] : undefined);
const prFromText = (raw: string) => positiveInt(/(?:^|\(|\s)#(\d{1,7})(?:\)|\s|$)/.exec(raw)?.[1]);

function cleanHighlightLabel(raw: string): { title: string; description?: string } {
	const text = decodeHtml(raw)
		.replace(/\s*[—–-]\s*click to watch(?:\s+hd)?\s+mp4\b/gi, "")
		.replace(/^#\d+\s+/, "")
		.replace(/\s*\(#\d+\)\s*$/, "")
		.replace(/\s+/g, " ")
		.trim();
	if (!text) return { title: "Release highlight" };
	const colon = /^([^:]{10,56}):\s+(.{6,})$/.exec(text);
	if (colon && !colon[1].startsWith("/")) return { title: colon[1].trim(), description: colon[2].trim() };
	if (text.length > 52) {
		const sep = /^(.{14,48}?)\s+(?:across|with|for|in)\s+(.{8,})$/i.exec(text);
		if (sep) return { title: sep[1].trim(), description: text };
	}
	return { title: text };
}

function extractHighlights(body: string, releaseUrl: string): ReleaseHighlight[] {
	const scope = /^###\s+Visual highlights\b[\s\S]*?(?=^##\s|\Z)/im.exec(body)?.[0] ?? body;
	const out: ReleaseHighlight[] = [];
	const seen = new Set<string>();
	for (const [, aAttrs = "", imgAttrs = ""] of scope.matchAll(/<a\b([^>]*)>\s*<img\b([^>]*?)\/?\s*>\s*<\/a>/gi)) {
		if (out.length >= MAX_HIGHLIGHTS) break;
		const attr = (s: string, name: string) => { const m = new RegExp(`\\b${name}=(?:"([^"]*)"|'([^']*)')`, "i").exec(s); return m?.[1] ?? m?.[2] ?? ""; };
		const imageUrl = decodeHtml(attr(imgAttrs, "src").trim());
		if (!isAllowedReleaseMediaUrl(imageUrl) || seen.has(imageUrl)) continue;
		seen.add(imageUrl);
		const rawLabel = (attr(aAttrs, "title") || attr(imgAttrs, "alt")).trim();
		const prNumber = prFromUrl(decodeHtml(attr(aAttrs, "href"))) ?? prFromText(rawLabel);
		const { title, description } = cleanHighlightLabel(rawLabel);
		out.push({ ...(prNumber ? { prNumber } : {}), title, ...(description ? { description } : {}), imageUrl, prUrl: prNumber ? `https://github.com/pmndre/pine/pull/${prNumber}` : releaseUrl });
	}
	return out;
}

function extractChanges(body: string): ReleaseChange[] {
	const out: ReleaseChange[] = [];
	const seen = new Set<string>();
	for (const line of body.split("\n")) {
		if (out.length >= MAX_CHANGES) break;
		let raw = /^\s*[-*]\s+(.+)$/.exec(line)?.[1].trim() ?? "";
		if (!raw || raw.startsWith("**Full Changelog**")) continue;
		const prNumber = positiveInt(/in\s+https:\/\/github\.com\/pmndre\/pine\/pull\/(\d{1,7})\s*$/i.exec(raw)?.[1]) ?? prFromText(raw);
		raw = raw.replace(/\s+by\s+@[\w-]+\s+in\s+https:\/\/\S+\s*$/i, "").replace(/\s*\(\[#\d+\]\([^)]+\)\)\s*$/, "").replace(/\s*\(#\d+\)\s*$/, "").trim();
		const km = /^`?([a-z]+)`?(?:\([^)]+\))?!?:\s*/i.exec(raw);
		const text = (km ? raw.slice(km[0].length).trim() : raw).replace(/^./, (c) => c.toUpperCase());
		const key = prNumber ? `pr:${prNumber}` : text.toLowerCase();
		if (!text || seen.has(key)) continue;
		seen.add(key);
		out.push({ text, ...(km ? { kind: km[1].toLowerCase() } : {}), ...(prNumber ? { prNumber, prUrl: `https://github.com/pmndre/pine/pull/${prNumber}` } : {}) });
	}
	return out;
}

/** Parse a GitHub release JSON payload into a clean, link-sanitized ReleaseSummary. */
export function parseRelease(raw: unknown): ReleaseSummary | undefined {
	if (!raw || typeof raw !== "object") return undefined;
	const rec = raw as Record<string, unknown>;
	const tag = typeof rec.tag_name === "string" ? rec.tag_name.trim() : "";
	const version = /^v(\d{1,5}\.\d{1,5}\.\d{1,5})$/.exec(tag)?.[1];
	if (!version) return undefined;
	const url = `${RELEASES_PAGE}/tag/v${version}`;
	const body = typeof rec.body === "string" ? rec.body : "";
	const highlights = extractHighlights(body, url);
	const changes = extractChanges(body);
	const byPr = new Map(changes.filter((c) => c.prNumber).map((c) => [c.prNumber!, c]));
	for (const h of highlights) {
		const match = !h.description && h.prNumber ? byPr.get(h.prNumber) : undefined;
		if (match && match.text.toLowerCase() !== h.title.toLowerCase()) h.description = match.text;
	}
	return {
		version,
		tag,
		name: typeof rec.name === "string" && rec.name.trim() ? rec.name.trim() : tag,
		publishedAt: typeof rec.published_at === "string" ? rec.published_at : "",
		url,
		highlights,
		changes,
		totalChanges: Math.max(changes.length, highlights.length),
	};
}

interface DiskReleaseCache { v?: number; fetchedAt: number; release: ReleaseSummary }
const memRelease = new Map<string, DiskReleaseCache>();
const inFlightRelease = new Map<string, Promise<ReleaseSummary | null>>();
const inFlightMedia = new Map<string, Promise<{ mime: string; bytes: Buffer } | undefined>>();

const writeAtomic = (file: string, data: string | Buffer) => {
	try {
		fs.mkdirSync(path.dirname(file), { recursive: true });
		const tmp = `${file}.${process.pid}.tmp`;
		fs.writeFileSync(tmp, data);
		fs.renameSync(tmp, file);
	} catch { /* best-effort cache */ }
};

async function resolveGistVideo(imageUrl: string): Promise<string | undefined> {
	const gistId = /^https:\/\/gist\.githubusercontent\.com\/[^/]+\/([0-9a-f]{16,40})\//i.exec(imageUrl)?.[1];
	if (!gistId) return undefined;
	for (let attempt = 0; attempt < 2; attempt++) {
		try {
			const res = await fetch(`https://api.github.com/gists/${gistId}`, {
				headers: { accept: "application/vnd.github+json", "user-agent": "Pine" },
				signal: AbortSignal.timeout(5_000),
			});
			if (!res.ok) return undefined;
			const data = (await res.json()) as { files?: Record<string, { filename?: string; raw_url?: string }> };
			for (const f of Object.values(data.files ?? {})) {
				if (typeof f?.filename === "string" && /\.(?:mp4|webm)$/i.test(f.filename) && isAllowedReleaseMediaUrl(f.raw_url)) {
					return f.raw_url;
				}
			}
			return undefined;
		} catch {
			// Retry once on transient TLS/NAT64 socket reset.
		}
	}
	return undefined;
}

export async function latestRelease(home: string, opts: { fresh?: boolean; apiUrl?: string; ttlMs?: number } = {}): Promise<ReleaseSummary | null> {
	const apiUrl = opts.apiUrl ?? LATEST_RELEASE_API;
	const cacheFile = path.join(home, "cache", "latest-release.json");
	let cached = memRelease.get(cacheFile);
	if (!cached) {
		try {
			const raw = JSON.parse(fs.readFileSync(cacheFile, "utf8")) as DiskReleaseCache;
			if (raw?.v === RELEASE_CACHE_VERSION && typeof raw?.fetchedAt === "number" && typeof raw?.release?.version === "string") {
				cached = raw;
				memRelease.set(cacheFile, raw);
			}
		} catch { /* absent */ }
	}
	if (!opts.fresh && cached && Date.now() - cached.fetchedAt < (opts.ttlMs ?? RELEASE_CACHE_TTL_MS)) return cached.release;
	const key = `${cacheFile}:${apiUrl}`;
	const running = inFlightRelease.get(key);
	if (running) return running;
	const task = (async (): Promise<ReleaseSummary | null> => {
		try {
			const res = await fetch(apiUrl, { headers: { accept: "application/vnd.github+json", "user-agent": "Pine" }, signal: AbortSignal.timeout(10_000) });
			const parsed = res.ok ? parseRelease(await res.json()) : undefined;
			if (!parsed) return cached?.release ?? null;
			for (const h of parsed.highlights.slice(0, MAX_VIDEO_ENRICH)) {
				const videoUrl = await resolveGistVideo(h.imageUrl);
				if (videoUrl) h.videoUrl = videoUrl;
			}
			const entry: DiskReleaseCache = { v: RELEASE_CACHE_VERSION, fetchedAt: Date.now(), release: parsed };
			memRelease.set(cacheFile, entry);
			writeAtomic(cacheFile, `${JSON.stringify(entry)}\n`);
			return parsed;
		} catch {
			return cached?.release ?? null;
		} finally {
			inFlightRelease.delete(key);
		}
	})();
	inFlightRelease.set(key, task);
	return task;
}

async function fetchAllowedMedia(rawUrl: string): Promise<Buffer | undefined> {
	let current = rawUrl;
	for (let hops = 0; hops < 6; hops++) {
		if (!isAllowedReleaseMediaUrl(current)) return undefined;
		const res = await fetch(current, { redirect: "manual", headers: { "user-agent": "Pine" }, signal: AbortSignal.timeout(25_000) });
		if (res.status >= 300 && res.status < 400) {
			const loc = res.headers.get("location");
			void res.body?.cancel().catch(() => {});
			if (!loc) return undefined;
			try { current = new URL(loc, current).href; } catch { return undefined; }
			continue;
		}
		if (!res.ok || !res.body || Number(res.headers.get("content-length") ?? 0) > MAX_MEDIA_BYTES) { void res.body?.cancel().catch(() => {}); return undefined; }
		const chunks: Buffer[] = [];
		let total = 0;
		for await (const chunk of res.body as AsyncIterable<Uint8Array>) {
			const buf = Buffer.from(chunk);
			if ((total += buf.length) > MAX_MEDIA_BYTES) { void res.body.cancel().catch(() => {}); return undefined; }
			chunks.push(buf);
		}
		return Buffer.concat(chunks, total);
	}
	return undefined;
}

export async function releaseMedia(home: string, rawUrl: string): Promise<{ mime: string; bytes: Buffer } | undefined> {
	if (!isAllowedReleaseMediaUrl(rawUrl)) return undefined;
	const dir = path.join(home, "cache", "release-media");
	const file = path.join(dir, crypto.createHash("sha256").update(rawUrl).digest("hex"));
	try {
		const bytes = fs.readFileSync(file);
		const mime = sniffMedia(bytes.subarray(0, 16));
		if (mime) return { mime, bytes };
	} catch { /* cache miss */ }
	const running = inFlightMedia.get(file);
	if (running) return running;
	const task = (async () => {
		try {
			const bytes = await fetchAllowedMedia(rawUrl);
			const mime = bytes ? sniffMedia(bytes.subarray(0, 16)) : null;
			if (!bytes || !mime) return undefined;
			writeAtomic(file, bytes);
			try {
				const files = fs.readdirSync(dir).map((n) => ({ p: path.join(dir, n), t: fs.statSync(path.join(dir, n)).mtimeMs })).sort((a, b) => b.t - a.t);
				for (const f of files.slice(MAX_CACHED_MEDIA_FILES)) fs.rmSync(f.p, { force: true });
			} catch { /* ignore */ }
			return { mime, bytes };
		} catch {
			return undefined;
		} finally {
			inFlightMedia.delete(file);
		}
	})();
	inFlightMedia.set(file, task);
	return task;
}

/** Control-API fallback when connected to an older daemon that predates `/releases/latest` and `/releases/media`. */
export async function handleReleaseFallback(cacheHome: string, url: string): Promise<{ ok: boolean; status: number; data: unknown } | undefined> {
	let parsed: URL;
	try { parsed = new URL(url, "http://daemon"); } catch { return undefined; }
	if (parsed.pathname === "/releases/latest") {
		return { ok: true, status: 200, data: { release: await latestRelease(cacheHome, { fresh: parsed.searchParams.get("fresh") === "1" }) } };
	}
	if (parsed.pathname === "/releases/media") {
		const pic = await releaseMedia(cacheHome, parsed.searchParams.get("url") ?? "");
		return pic ? { ok: true, status: 200, data: { mime: pic.mime, base64: pic.bytes.toString("base64") } } : { ok: false, status: 404, data: { error: "no such picture" } };
	}
	return undefined;
}
