// Whether there is a newer Pine app than this one. GitHub is asked for pine's last release. When
// there is one, the app on a Mac downloads it from that release's own assets and installs it with
// macOS's updater (electron/updater.ts), only when the owner restarts or quits the app; on Linux and
// Windows, with the setting off, from a checkout or where that fails, the owner gets a link to the
// release's page instead and downloads the app there (an AppImage or an installer). The question
// says nothing about this computer or this pine.

/** Where the releases are, for the owner's browser. */
export const RELEASES = "https://github.com/pmndre/pine/releases";
/** Where the last release is asked for. A preview is not a release there, and is never the answer. */
export const LATEST = "https://api.github.com/repos/pmndre/pine/releases/latest";
/** Where recent releases and previews are asked for when the owner follows the `next` channel. */
export const RELEASES_API = "https://api.github.com/repos/pmndre/pine/releases?per_page=30";

/** Which releases this app follows: stable releases ("release") or previews from `next` ("next"). */
export type UpdateChannel = "release" | "next";

export const cleanUpdateChannel = (raw: unknown): UpdateChannel | undefined => (raw === "next" || raw === "release" ? raw : undefined);

/**
 * The channel this app follows: an explicit preference wins; when none is stored, a preview
 * build ("0.40.0-next.3") follows previews and a release build follows releases.
 */
export function channelOf(version: string, noted?: UpdateChannel): UpdateChannel {
	return noted ?? (/-next\./.test(version) ? "next" : "release");
}

/** GitHub releases API endpoint for `channel`, preserving a test stand-in's base URL. */
export function releasesEndpoint(from: string, channel: UpdateChannel): string {
	if (channel === "release") return from;
	return from.endsWith("/releases/latest") ? `${from.slice(0, -"/latest".length)}?per_page=30` : from;
}

export type Update =
	/**
	 * A release ahead of this app, with the app for this system and processor attached, and on a Mac
	 * its update feed. `url`: its page; `feed`: what macOS's updater reads (a Mac only). `updater`: how
	 * the app's own update of it goes, where the app updates itself (the main process adds it).
	 */
	| { status: "newer"; mine: string; version: string; url: string; feed?: string; updater?: UpdaterState }
	| { status: "latest"; mine: string }
	/** Nobody answered, or not with a release. */
	| { status: "unknown"; mine: string };

/**
 * The app's own update of a newer release (electron/updater.ts): not begun, being downloaded, ready
 * to install with the version it brings, or failed. A failure's `reason` is a fixed line of the
 * app's, never what the system's updater said.
 */
export type UpdaterState = { state: "idle" } | { state: "downloading"; version: string } | { state: "ready"; version: string } | { state: "failed"; version: string; reason: string };

/** Where a release's files are downloaded from: pine's own GitHub releases, by tag (scripts/update-feed.ts makes the release's feed with it too). */
export const DOWNLOADS = `${RELEASES}/download`;
/** The name of a release's update feed for a kind of Mac, among its assets. */
export const feedName = (arch: string) => `Pine-${arch}.json`;
/**
 * Where a release's update feed for a kind of Mac is: made from the version and the arch, never taken from an answer.
 * `downloads` is pine's own releases but in a test, which names a stand-in (PINE_DESKTOP_DOWNLOADS in the main process).
 */
export const feedOf = (version: string, arch: string, downloads: string = DOWNLOADS) => `${downloads}/v${version}/${feedName(arch)}`;

/**
 * Whether `candidate` is ahead of `mine`. A preview ("0.40.0-next.3") comes before the release it
 * leads up to, and after previews of that release with a lower number (matching `newer` in src/update.ts).
 */
export function ahead(candidate: string, mine: string): boolean {
	const parse = (v: string) => v.split("-")[0].split(".").map((n) => Number(n) || 0);
	const preview = (v: string) => (v.includes("-") ? Number(/(\d+)$/.exec(v)?.[1] ?? 0) : Number.POSITIVE_INFINITY);
	const [x, y] = [parse(candidate), parse(mine)];
	for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0);
	return preview(candidate) > preview(mine);
}

/**
 * The file of a release that is the app for a system and a processor (`arch`, arm64 or x64), as
 * desktop/scripts/pack.mjs names it: a disk image for a Mac, an AppImage for Linux (its .deb comes
 * with it), an installer for Windows. None for another system.
 */
export function appFile(version: string, arch: string, platform: string): string | undefined {
	if (platform === "darwin") return `Pine-${version}-${arch}.dmg`;
	// (The packer names a Linux file by the system's word for the processor: x86_64 for the AppImage of an x64 app.)
	if (platform === "linux") return `Pine-${version}-${arch === "x64" ? "x86_64" : arch}.AppImage`;
	if (platform === "win32") return `Pine-${version}-${arch}-setup.exe`;
	return undefined;
}

const RELEASE_TAG = /^v(\d{1,5}\.\d{1,5}\.\d{1,5})$/;
const PREVIEW_TAG = /^v(\d{1,5}\.\d{1,5}\.\d{1,5}(?:-next\.\d{1,5})?)$/;

function hasAssets(entry: { assets?: unknown }, version: string, arch: string, platform: string): boolean {
	const names = Array.isArray(entry.assets) ? entry.assets.map((a) => (a as { name?: unknown } | null)?.name) : [];
	const file = appFile(version, arch, platform);
	// A Mac updates itself from the feed, and a release without one is not its update yet.
	const mac = platform === "darwin";
	return Boolean(file) && names.includes(file) && (!mac || names.includes(feedName(arch)));
}

/**
 * Ask for the last release (or, on the `next` channel, recent releases and previews) and compare.
 * Of the answer only the release's number is used, and only when it is one: the link and the feed's
 * address are made here, to GitHub, never taken from what was answered. A release counts once its
 * app for this system and processor (`appFile`) is attached, and on a Mac its update feed too,
 * which is some minutes after pine itself is published, and never when that app could not be built.
 * `downloads` is where the feed is made on (feedOf).
 */
export async function lookForUpdate(mine: string, arch: string = process.arch, from?: string, downloads: string = DOWNLOADS, platform: string = process.platform, channel: UpdateChannel = "release"): Promise<Update> {
	try {
		const endpoint = from ? releasesEndpoint(from, channel) : channel === "next" ? RELEASES_API : LATEST;
		const res = await fetch(endpoint, { headers: { accept: "application/vnd.github+json", "user-agent": "Pine" }, signal: AbortSignal.timeout(15_000) });
		if (!res.ok) return { status: "unknown", mine };
		const body = await res.json();
		const mac = platform === "darwin";
		if (channel === "release") {
			if (!body || typeof body !== "object" || Array.isArray(body)) return { status: "unknown", mine };
			const said = body as { tag_name?: unknown; assets?: unknown; draft?: unknown; prerelease?: unknown };
			if (said.draft === true || said.prerelease === true) return { status: "unknown", mine };
			const version = typeof said.tag_name === "string" ? RELEASE_TAG.exec(said.tag_name)?.[1] : undefined;
			if (!version) return { status: "unknown", mine };
			if (!hasAssets(said, version, arch, platform) || !ahead(version, mine)) return { status: "latest", mine };
			return { status: "newer", mine, version, url: `${RELEASES}/tag/v${version}`, ...(mac ? { feed: feedOf(version, arch, downloads) } : {}) };
		}
		if (!Array.isArray(body)) return { status: "unknown", mine };
		let seenValid = false;
		let best: string | undefined;
		for (const item of body) {
			if (!item || typeof item !== "object" || Array.isArray(item)) continue;
			const entry = item as { tag_name?: unknown; assets?: unknown; draft?: unknown };
			if (entry.draft === true) continue;
			const version = typeof entry.tag_name === "string" ? PREVIEW_TAG.exec(entry.tag_name)?.[1] : undefined;
			if (!version) continue;
			seenValid = true;
			if (!hasAssets(entry, version, arch, platform)) continue;
			if (!best || ahead(version, best)) best = version;
		}
		if (!seenValid) return { status: "unknown", mine };
		if (!best || !ahead(best, mine)) return { status: "latest", mine };
		return { status: "newer", mine, version: best, url: `${RELEASES}/tag/v${best}`, ...(mac ? { feed: feedOf(best, arch, downloads) } : {}) };
	} catch {
		return { status: "unknown", mine };
	}
}
