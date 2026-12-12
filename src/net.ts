import { createHash, randomBytes } from "node:crypto";
import dns from "node:dns";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { Agent, buildConnector, fetch } from "undici";

function isPrivateIPv4(a: number, b: number, c: number): boolean {
	// Of 192.0.x.x only two blocks are set aside (192.0.0.0/24 for protocols, 192.0.2.0/24 for examples). The rest
	// is the public internet: iana.org is there, and so is a large hosting network.
	return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 192 && b === 0 && (c === 0 || c === 2)) || (a === 198 && (b === 18 || b === 19)) || a >= 224;
}

/** Parse an IPv6 address (with optional brackets, zone id, or dotted IPv4 tail) into its eight 16-bit groups. */
function parseIPv6(raw: string): number[] | undefined {
	let s = raw.trim();
	if (s.startsWith("[") && s.endsWith("]")) s = s.slice(1, -1);
	const zone = s.indexOf("%");
	if (zone >= 0) s = s.slice(0, zone);
	if (!s.includes(":")) return undefined;
	const lastColon = s.lastIndexOf(":");
	const tail = s.slice(lastColon + 1);
	if (tail.includes(".")) {
		if (!net.isIPv4(tail)) return undefined;
		const [a, b, c, d] = tail.split(".").map(Number);
		s = `${s.slice(0, lastColon + 1)}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
	}
	const halves = s.split("::");
	if (halves.length > 2) return undefined;
	const left = halves[0] ? halves[0].split(":") : [];
	const right = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
	let parts: string[];
	if (halves.length === 2) {
		const missing = 8 - left.length - right.length;
		if (missing < 1) return undefined;
		parts = [...left, ...Array<string>(missing).fill("0"), ...right];
	} else parts = left;
	if (parts.length !== 8) return undefined;
	const groups: number[] = [];
	for (const p of parts) {
		if (!/^[0-9a-f]{1,4}$/i.test(p)) return undefined;
		groups.push(Number.parseInt(p, 16));
	}
	return groups;
}

/** Addresses that are not on the public internet: loopback, private ranges, link-local, multicast. */
export function isPrivateAddress(ip: string): boolean {
	if (net.isIPv4(ip)) {
		const [a, b, c] = ip.split(".").map(Number);
		return isPrivateIPv4(a, b, c);
	}
	const g = parseIPv6(ip);
	if (!g) return false;
	const [g0, g1, g2, g3, g4, g5, g6, g7] = g;
	const zeros4 = g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0;
	// IPv4-mapped (::ffff:0:0/96): judge by the embedded IPv4 address, whether written dotted or as WHATWG hex groups.
	if (zeros4 && g4 === 0 && g5 === 0xffff) return isPrivateIPv4(g6 >> 8, g6 & 0xff, g7 >> 8);
	// Unspecified (::), loopback (::1), deprecated IPv4-compatible (::/96), and IPv4-translated (::ffff:0:0:0/96).
	if (zeros4 && ((g4 === 0 && g5 === 0) || (g4 === 0xffff && g5 === 0))) return true;
	// 6to4 (2002::/16) carries an IPv4 address in its second and third groups.
	if (g0 === 0x2002) return isPrivateIPv4(g1 >> 8, g1 & 0xff, g2 >> 8);
	// NAT64 well-known prefix (RFC 6052, 64:ff9b::/96): DNS64 synthesizes this for IPv4-only hosts, so judge by the
	// embedded IPv4 address; local-use NAT64 (RFC 8215, 64:ff9b:1::/48) and other 64:ff9b::/32 addresses stay private.
	if (g0 === 0x0064 && g1 === 0xff9b && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0) {
		return isPrivateIPv4(g6 >> 8, g6 & 0xff, g7 >> 8);
	}
	// Unique local (fc00::/7), link-local (fe80::/10), deprecated site-local (fec0::/10), multicast (ff00::/8),
	// local-use NAT64 (64:ff9b:1::/48 and other 64:ff9b::/32), discard-only (100::/64), and Teredo (2001::/32).
	return (
		(g0 & 0xfe00) === 0xfc00 ||
		(g0 & 0xff80) === 0xfe80 ||
		(g0 & 0xff00) === 0xff00 ||
		(g0 === 0x0064 && g1 === 0xff9b) ||
		(g0 === 0x0100 && g1 === 0 && g2 === 0 && g3 === 0) ||
		(g0 === 0x2001 && g1 === 0)
	);
}

/**
 * Connections that refuse private addresses. The check runs when the connection is made, on the
 * address actually used, so a DNS answer that changes between check and use does not help an attacker.
 */
export function publicOnlyAgent(timeoutMs: number, allowPrivate = false): Agent {
	const lookup = (hostname: string, opts: any, cb: any) =>
		dns.lookup(hostname, { ...opts, all: true }, (err, addrs: any) => {
			if (err) return cb(err);
			const list = Array.isArray(addrs) ? addrs : [{ address: addrs, family: net.isIPv6(addrs) ? 6 : 4 }];
			if (!list.length) return cb(new Error(`${hostname} did not resolve to any address`));
			if (!allowPrivate && list.some((a: any) => isPrivateAddress(a.address))) return cb(new Error(`${hostname} resolves to a private address`));
			return opts?.all ? cb(null, list) : cb(null, list[0].address, list[0].family);
		});
	// Node's net.connect skips `lookup` when given an IP literal, so wrap the connector and check literals here too.
	const baseConnect = buildConnector({ lookup } as any);
	return new Agent({
		connect: (opts: any, cb: any) => {
			const host = String(opts?.hostname ?? "").replace(/^\[|\]$/g, "");
			if (!allowPrivate && net.isIP(host) !== 0 && isPrivateAddress(host)) return cb(new Error(`${opts.hostname} is a private address`), null);
			return baseConnect(opts, cb);
		},
		headersTimeout: timeoutMs,
		bodyTimeout: timeoutMs,
	});
}

/** Strip trailing DNS root dots so FQDN forms like "localhost." normalize to "localhost". */
export const normalizeHost = (host: string) => host.replace(/^\[|\]$/g, "").toLowerCase().replace(/\.+$/, "");

/** Whether `host` matches any entry in an allow/deny host list (case-insensitive, trailing-dot safe). */
export const hostMatches = (list: string[] | undefined, host: string) => {
	const name = normalizeHost(host);
	return (list ?? []).some((raw) => {
		const h = normalizeHost(raw);
		return Boolean(h) && (name === h || name.endsWith(`.${h}`));
	});
};

/** Names that say by themselves that they are on this computer or the local network. */
export const isLocalName = (host: string) => {
	const h = normalizeHost(host);
	return h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local") || h.endsWith(".internal");
};

/** A host that says by itself that it is this computer or the local network: such a name, or an address in a private range. */
export const isLocalHost = (host: string) => {
	const h = normalizeHost(host);
	return isLocalName(h) || (net.isIP(h) !== 0 && isPrivateAddress(h));
};

/**
 * What a socket (net.connect, tls.connect) to a host the owner confirmed is opened with. A local
 * one, said to be local when it was confirmed, is reached as it is. Any other one has to stay on
 * the public internet: the check runs on the address that is used, when the connection is made,
 * so a name that one day points into the local network is not followed there.
 */
export function reachOptions(host: string, local = false): { lookup?: (hostname: string, opts: any, cb: any) => void } {
	if (local || isLocalHost(host)) return {};
	return {
		lookup: (hostname, opts, cb) =>
			dns.lookup(hostname, { ...opts, all: true }, (err, addrs: any) => {
				if (err) return cb(err);
				const list = Array.isArray(addrs) ? addrs : [{ address: addrs, family: net.isIPv6(addrs) ? 6 : 4 }];
				if (!list.length) return cb(new Error(`${hostname} did not resolve to any address`));
				if (list.some((a: any) => isPrivateAddress(a.address))) return cb(new Error(`${hostname} leads to an address on your own network. If that is meant, set the source up again with "local": true`));
				return opts?.all ? cb(null, list) : cb(null, list[0].address, list[0].family);
			}),
	};
}

/** "host:port" the way a web address writes it. */
export const hostPort = (host: string, port: number) => `${net.isIPv6(host) ? `[${host}]` : host}:${port}`;

/** Whether a host refers to this computer's loopback interface (localhost, 127.x, ::1). */
export function isLoopbackHost(host: string): boolean {
	const h = normalizeHost(host);
	if (h === "localhost" || h.endsWith(".localhost")) return true;
	if (net.isIPv4(h)) return h.startsWith("127.");
	const g = parseIPv6(h);
	if (!g) return false;
	const zeros4 = g[0] === 0 && g[1] === 0 && g[2] === 0 && g[3] === 0;
	if (zeros4 && g[4] === 0 && g[5] === 0 && g[6] === 0 && g[7] === 1) return true;
	if (zeros4 && g[4] === 0 && g[5] === 0xffff) return (g[6] >> 8) === 127;
	return false;
}

/** Whether a host is a link-local / cloud metadata endpoint (never reachable by a browser). */
export function isMetadataHost(host: string): boolean {
	const h = normalizeHost(host);
	if (h === "metadata.google.internal" || h === "metadata.goog" || h === "metadata" || h === "instance-data") return true;
	if (net.isIPv4(h)) return h.startsWith("169.254.");
	const g = parseIPv6(h);
	if (!g) return false;
	if ((g[0] & 0xffc0) === 0xfe80) return true;
	if (g[0] === 0xfd00 && g[1] === 0x0ec2 && g[2] === 0 && g[3] === 0 && g[4] === 0 && g[5] === 0 && g[6] === 0 && g[7] === 0x0254) return true;
	const zeros4 = g[0] === 0 && g[1] === 0 && g[2] === 0 && g[3] === 0;
	if (zeros4 && g[4] === 0 && g[5] === 0xffff && (g[6] >> 8) === 169 && (g[6] & 0xff) === 254) return true;
	return false;
}

/**
 * A web address whose host says by itself that it is this computer or the local network:
 * "localhost", a ".local" name, an IP address in a private range. A name that only turns out to
 * be local when it is looked up is not one: what such a name points at can change after a yes.
 */
export function localTarget(raw: unknown): { host: string; port: number; key: string; loopback: boolean; metadata: boolean } | undefined {
	const text = String(raw ?? "").trim();
	let url: URL;
	try {
		// A browser takes "localhost:5173" as well.
		url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `http://${text}`);
	} catch {
		return undefined;
	}
	if (url.protocol !== "http:" && url.protocol !== "https:") return undefined;
	const host = normalizeHost(url.hostname);
	const metadata = isMetadataHost(host);
	if (!metadata && !isLocalName(host) && !(net.isIP(host) && isPrivateAddress(host))) return undefined;
	const port = Number(url.port || (url.protocol === "https:" ? 443 : 80));
	return { host, port, key: hostPort(host, port), loopback: isLoopbackHost(host), metadata };
}

export interface Fetched {
	/** A file with a random name in the system's temp folder. The caller moves or deletes it. */
	file: string;
	url: string;
	bytes: number;
	sha256: string;
	type: string;
	/** Every hop was one of the trusted origins. */
	trusted: boolean;
}

/**
 * Download an address to a temporary file, byte for byte.
 *
 * `trusted` are origins the owner has already connected the caller to (its MCP servers): they are
 * fetched as they are. Any other address is fetched only when `open` is set, and then only over
 * https and never from a private or local address. Redirects are followed by the same rules.
 * `headers` says what to send along to a trusted address (a server's key, for a link it gave).
 */
export async function fetchToFile(o: { url: string; trusted: Set<string>; open: boolean | ((host: string) => string | true); allowPrivate?: boolean; maxBytes: number; timeoutMs?: number; signal?: AbortSignal; headers?: (url: URL) => Record<string, string> | undefined }): Promise<Fetched> {
	const timeoutMs = o.timeoutMs ?? 120_000;
	const check = (raw: string): { url: URL; trusted: boolean } => {
		let url: URL;
		try {
			url = new URL(raw);
		} catch {
			throw new Error("not a valid URL");
		}
		if (url.username || url.password) throw new Error("URLs with credentials are not fetched");
		if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error("only http and https addresses can be downloaded");
		if (o.trusted.has(url.origin)) return { url, trusted: true };
		const host = url.hostname.replace(/^\[|\]$/g, "");
		// `open` may answer per host, with the reason when it says no.
		const open = typeof o.open === "function" ? o.open(host) : o.open || `${url.host} is not one of your MCP servers, and this conversation has no network access. Ask your owner with request_access (network: true), then try again`;
		if (open !== true) throw new Error(open);
		if (o.allowPrivate) return { url, trusted: false };
		if (url.protocol !== "https:") throw new Error("only https addresses can be downloaded");
		if (isLocalName(host) || (net.isIP(host) && isPrivateAddress(host))) throw new Error("private and local addresses are not fetched");
		return { url, trusted: false };
	};
	const guarded = publicOnlyAgent(timeoutMs, o.allowPrivate);
	const signal = AbortSignal.any([AbortSignal.timeout(timeoutMs), ...(o.signal ? [o.signal] : [])]);
	const file = path.join(os.tmpdir(), `pine-dl-${randomBytes(16).toString("hex")}`);
	let allTrusted = true;
	try {
		let { url, trusted } = check(o.url);
		for (let hop = 0; hop < 6; hop++) {
			allTrusted &&= trusted;
			// `headers` is asked for every hop, and only for a trusted origin: what a server's key is
			// sent with is decided by the caller per address, never carried along a redirect.
			const res = await fetch(url, { ...(trusted ? {} : { dispatcher: guarded }), redirect: "manual", headers: { ...(trusted ? o.headers?.(url) : undefined), accept: "*/*", "user-agent": "pine" }, signal });
			if (res.status >= 300 && res.status < 400 && res.headers.get("location")) {
				await res.body?.cancel();
				({ url, trusted } = check(new URL(res.headers.get("location")!, url).href));
				continue;
			}
			if (!res.ok) {
				await res.body?.cancel();
				throw new Error(`the server answered HTTP ${res.status}`);
			}
			// "wx": the name is new and random; an existing file or link at that name is an error, not a target.
			const out = fs.openSync(file, "wx", 0o600);
			const hash = createHash("sha256");
			let bytes = 0;
			try {
				if (res.body) {
					for await (const chunk of res.body as any) {
						bytes += chunk.length;
						if (bytes > o.maxBytes) throw new Error(`larger than the limit of ${Math.round(o.maxBytes / 1024 / 1024)} MB`);
						hash.update(chunk);
						fs.writeSync(out, chunk);
					}
				}
			} finally {
				fs.closeSync(out);
			}
			return { file, url: url.href, bytes, sha256: hash.digest("hex"), type: res.headers.get("content-type") ?? "", trusted: allTrusted };
		}
		throw new Error("too many redirects");
	} catch (e) {
		fs.rmSync(file, { force: true });
		throw e;
	} finally {
		void guarded.close().catch(() => {});
	}
}
