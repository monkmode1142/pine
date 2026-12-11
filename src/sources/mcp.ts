import crypto from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { McpAbortError, McpAuthRequiredError, McpClient, McpError, McpHttpError, STATELESS_PROTOCOL_VERSION, StreamableHttpTransport } from "@earendil-works/pi-mcp";
import { Type } from "typebox";
import type { SourceType } from "../source-types.ts";
import type { SourceApi } from "../sources.ts";
import { errText, parseDuration } from "../util.ts";
import { capped, clip, shown } from "../watching.ts";
import { hold, Plain, word } from "./stream.ts";

/**
 * Built-in `mcp` source: events of an HTTP MCP server the owner configured, through the MCP Events
 * extension (`io.modelcontextprotocol/events`, SEP-3415). Pushed (`events/stream`) when the event
 * type offers it, else polled (`events/poll`); either way one connection that `hold` opens again.
 */

const EVENTS_EXT = "io.modelcontextprotocol/events";
const HEARTBEAT_MS = 30_000;
// A server grants the heartbeat; outside this range the watchdog would either churn or never fire.
const MIN_HEARTBEAT_MS = 100;
const MAX_HEARTBEAT_MS = 600_000;
// A server's nextPollMs may slow polling down, but never stop it.
const MAX_POLL_MS = 5 * 60_000;
const MAX_SEEN = 512;
const MAX_CURSOR = 4096;
// Pages of events/list, and pages of events/poll in one look, so a server cannot keep pine in a tight loop.
const MAX_PAGES = 100;

function isObject(v: unknown): v is Record<string, unknown> {
	return typeof v === "object" && v !== null && !Array.isArray(v);
}

interface Occurrence {
	eventId: string;
	name: string;
	timestamp: string;
	data: Record<string, unknown>;
}

/** The occurrence in `raw` if it is one of `event`'s: the server cannot put anything on another topic (Rule 3). */
export function occurrence(raw: unknown, event: string): Occurrence | undefined {
	if (!isObject(raw) || raw.name !== event) return undefined;
	const { eventId, timestamp, data } = raw;
	if (typeof eventId !== "string" || !eventId || typeof timestamp !== "string" || !isObject(data)) return undefined;
	return { eventId, name: event, timestamp, data };
}

/**
 * Whether the server says it skipped events. An event type without replay has no cursor (absent is the
 * same as null), so there is nothing it could have skipped.
 */
export function skipped(truncated: unknown, cursor: unknown): boolean {
	return truncated === true && typeof cursor === "string";
}

interface Kept {
	subKey: string;
	cursor: string | null;
	seen: string[];
}

/** The poll interval and the replay window; throws for one that is not a duration. */
function durations(o: Record<string, any>): { every: number; maxAgeMs?: number } {
	const every = parseDuration(o.every ?? "30s");
	if (!(every >= 1000)) throw new Error('"every" must be at least "1s"');
	return o.maxAge === undefined ? { every } : { every, maxAgeMs: parseDuration(o.maxAge) };
}

export const type: SourceType = {
	summary: "events from a configured HTTP MCP server via MCP Events (io.modelcontextprotocol/events)",
	options: Type.Object(
		{
			server: Type.String({ minLength: 1, description: "name of an existing HTTP MCP server configured in pine.json or agent.json" }),
			event: Type.String({ minLength: 1, description: "event type name advertised by the server's events/list" }),
			args: Type.Optional(Type.Record(Type.String(), Type.Unknown(), { description: "subscription arguments the server's event filter takes" })),
			every: Type.Optional(Type.String({ description: 'how often to ask when the event can only be polled, e.g. "30s" (minimum "1s")' })),
			maxAge: Type.Optional(Type.String({ description: 'maximum age of replayed events on reconnect, e.g. "5m"' })),
			perMinute: Type.Optional(Type.Number({ minimum: 1, description: "at most this many events a minute (30 by default); the rest are counted and dropped" })),
		},
		{ additionalProperties: false },
	),
	plan(o) {
		durations(o);
		return { options: o, does: [`subscribe to MCP event "${o.event}" from configured MCP server "${o.server}"`], opens: true };
	},
};

function eventTopic(name: string): string {
	let s = name.toLowerCase().replace(/[^a-z0-9_-]+/g, "_").replace(/^_+|_+$/g, "");
	if (!s) return "event";
	if (!/^[a-z]/.test(s)) s = `e_${s}`;
	return s.slice(0, 40);
}

/** A header value as MCP's Streamable HTTP wants it: plain ASCII as is, anything else in the `=?base64?…?=` form. */
function headerValue(value: string): string {
	const plain = value === value.trim() && /^[\x20-\x7e]*$/.test(value) && !/^=\?base64\?.*\?=$/s.test(value);
	return plain ? value : `=?base64?${Buffer.from(value, "utf8").toString("base64")}?=`;
}

/** Wrap fetch to attach the `Mcp-Name` header SEP-3415 requires on `events/*`, and refuse redirects (Rule 6). */
export const mcpFetch: typeof fetch = (input, init) => {
	const headers = new Headers(init?.headers);
	if (typeof init?.body === "string") {
		try {
			const body = JSON.parse(init.body);
			if ((body?.method === "events/stream" || body?.method === "events/poll") && typeof body?.params?.name === "string") {
				headers.set("Mcp-Name", headerValue(body.params.name));
			}
		} catch {}
	}
	return fetch(input, { ...init, headers, redirect: "error" });
};

/** The header values that may be a key, for the redactor. Plain ones such as `Accept` are left out: their values would be scrubbed from every log. */
const PLAIN_HEADERS = ["accept", "accept-encoding", "accept-language", "content-type", "user-agent", "mcp-protocol-version"];
export const keyHeaders = (headers: Record<string, string> | undefined): string[] =>
	Object.entries(headers ?? {})
		.filter(([name]) => !PLAIN_HEADERS.includes(name.toLowerCase()))
		.map(([, value]) => value);

/** The event type as the server's events/list describes it, read only as far as needed. */
async function describe(client: McpClient, event: string, signal: AbortSignal): Promise<Record<string, unknown>> {
	let cursor: unknown;
	for (let page = 0; page < MAX_PAGES; page++) {
		const res = await client.request<unknown>("events/list", typeof cursor === "string" ? { cursor } : {}, { signal });
		if (!isObject(res) || !Array.isArray(res.events)) throw new Plain("server returned an invalid events/list response");
		const found = res.events.find((e) => isObject(e) && e.name === event);
		if (isObject(found)) return found;
		cursor = res.nextCursor;
		if (typeof cursor !== "string" || !cursor) throw new Plain(`server has no event "${event}"`);
	}
	throw new Plain("server events/list exceeded page limit");
}

export default function mcpSource(source: SourceApi): void {
	const { server, event, args } = source.options;
	if (typeof server !== "string" || typeof event !== "string") throw new Error('needs "server" and "event"');
	const { every, maxAgeMs } = durations(source.options);
	const cap = capped(Math.max(1, Number(source.options.perMinute) || 30));
	const topic = eventTopic(event);

	// Looked up again for every connection, so that a server the owner removed or disabled is not used any more.
	const address = () => {
		const found = source.mcpServer(server);
		if (!found?.url) throw new Plain(found ? `MCP server "${server}" has no url (only HTTP MCP servers are supported)` : `MCP server "${server}" is not configured or not enabled for this source`);
		for (const value of keyHeaders(found.headers)) source.secret(value);
		return { url: found.url, headers: found.headers };
	};
	const host = new URL(address().url).hostname;

	// The cursor and the last eventIds, kept for the subscription these options make.
	const subKey = crypto.createHash("sha256").update(JSON.stringify([server, event, args ?? null])).digest("hex").slice(0, 16);
	const saved = source.kv.get<Kept>("state");
	const state: Kept = saved?.subKey === subKey ? saved : { subKey, cursor: null, seen: [] };
	const params = () => ({ name: event, cursor: state.cursor, ...(isObject(args) ? { arguments: args } : {}), ...(maxAgeMs !== undefined ? { maxAgeMs } : {}) });

	/** What the server said: maybe an occurrence, and maybe a new position (`null` has no replay: start from now). */
	// What is kept stays small whatever the server sends: ids as short hashes, and a cursor too long to be one is not kept.
	const deliver = (raw: unknown, cursor?: string | null) => {
		const occ = occurrence(raw, event);
		const id = occ && crypto.createHash("sha256").update(occ.eventId).digest("hex").slice(0, 16);
		const fresh = id !== undefined && !state.seen.includes(id);
		if (fresh) state.seen = [...state.seen.slice(1 - MAX_SEEN), id];
		const moved = cursor !== undefined && cursor !== state.cursor && (cursor === null || cursor.length <= MAX_CURSOR);
		if (moved) state.cursor = cursor;
		if (fresh || moved) source.kv.set("state", state);
		if (!occ || !fresh || !cap.ok()) return;
		const dropped = cap.dropped();
		source.emit(topic, { eventId: clip(occ.eventId, 200), name: event, timestamp: clip(occ.timestamp, 64), data: shown(occ.data), ...(dropped ? { dropped } : {}) });
	};
	// An absent cursor is the same as null (SEP-3415).
	const cursorOf = (v: unknown) => (typeof v === "string" ? v : null);

	// The server skipped events it could not replay. Capped like events, and without the server's cursor, which means nothing to an agent.
	const gap = () => {
		source.log.warn(`MCP events ${server}/${event}: the server skipped events it could not replay`);
		if (cap.ok()) source.emit("truncated", { server, event });
	};

	const push = async (client: McpClient, up: () => void) => {
		const stream = new AbortController();
		let ended: string | undefined;
		const end = (reason: string) => {
			ended ??= reason;
			stream.abort();
		};
		let grant = HEARTBEAT_MS;
		let timer: NodeJS.Timeout | undefined;
		// SEP-3415: a stream with no message for three granted heartbeats is dead.
		const alive = () => {
			clearTimeout(timer);
			timer = setTimeout(() => end("no heartbeat from MCP server"), grant * 3);
			timer.unref();
		};
		const on = (name: string, fn: (p: Record<string, unknown>) => void) =>
			client.onNotification(`notifications/events/${name}`, (p) => {
				alive();
				fn(isObject(p) ? p : {});
			});
		const said = (p: Record<string, unknown>) => (isObject(p.error) ? `${p.error.code ?? ""} ${p.error.message ?? ""}`.trim() : "");
		const offs = [
			on("active", (p) => {
				if (typeof p.heartbeatMs === "number" && p.heartbeatMs > 0) grant = Math.min(MAX_HEARTBEAT_MS, Math.max(MIN_HEARTBEAT_MS, p.heartbeatMs));
				alive();
				up();
				deliver(undefined, cursorOf(p.cursor));
				if (skipped(p.truncated, p.cursor)) gap();
			}),
			on("event", (p) => deliver(p, cursorOf(p.cursor))),
			on("heartbeat", (p) => deliver(undefined, cursorOf(p.cursor))),
			on("error", (p) => source.log.warn(`MCP event stream ${server}/${event} transient error: ${said(p)}`)),
			on("terminated", (p) => {
				source.log.warn(`MCP event stream ${server}/${event} terminated: ${said(p)}`);
				const code = isObject(p.error) ? p.error.code : undefined;
				end(code === undefined ? "stream terminated by server" : `stream terminated (${word(code)})`);
			}),
		];
		alive();
		try {
			await client.request("events/stream", params(), { signal: stream.signal, timeoutMs: Number.POSITIVE_INFINITY });
		} catch (e) {
			if (!ended) throw e;
		} finally {
			clearTimeout(timer);
			for (const off of offs) off();
		}
		if (ended) throw new Plain(ended);
	};

	const poll = async (client: McpClient, signal: AbortSignal, up: () => void) => {
		while (!signal.aborted) {
			let wait = every;
			for (let page = 0; page < MAX_PAGES; page++) {
				const res = await client.request<unknown>("events/poll", params(), { signal });
				if (!isObject(res)) throw new Plain("server returned an invalid events/poll response");
				up();
				if (skipped(res.truncated, res.cursor)) gap();
				const before = state.cursor;
				for (const occ of Array.isArray(res.events) ? res.events : []) deliver(occ);
				deliver(undefined, cursorOf(res.cursor));
				// hasMore asks for the next page at once, but only while the cursor moves.
				if (res.hasMore === true && state.cursor !== before) continue;
				if (typeof res.nextPollMs === "number") wait = Math.max(every, Math.min(res.nextPollMs, MAX_POLL_MS));
				break;
			}
			await sleep(wait, undefined, { signal }).catch(() => {});
		}
	};

	hold(source, {
		host,
		note: () => `${server}/${event}`,
		run: async (signal, up) => {
			const { url, headers } = address();
			const client = new McpClient({ name: "pine", version: "1", protocol: STATELESS_PROTOCOL_VERSION, capabilities: { extensions: { [EVENTS_EXT]: {} } } });
			const offError = client.onError((e) => source.log.warn("mcp client error", errText(e)));
			const close = () => void client.close().catch(() => {});
			signal.addEventListener("abort", close, { once: true });
			try {
				await client.connect(new StreamableHttpTransport({ url, headers, openGetStream: false, fetch: mcpFetch }));
				if (!client.serverCapabilities?.extensions?.[EVENTS_EXT]) throw new Plain(`server "${server}" does not advertise MCP Events (${EVENTS_EXT})`);
				const found = await describe(client, event, signal);
				// Arguments marked x-mcp-header must also go in Mcp-Param-* headers, which this source does not send yet.
				if (JSON.stringify(found.inputSchema ?? {}).includes('"x-mcp-header"')) throw new Plain(`event "${event}" needs Mcp-Param headers, which mcp sources do not send yet`);
				const delivery = Array.isArray(found.delivery) ? found.delivery : [];
				if (delivery.includes("push")) await push(client, up);
				else if (delivery.includes("poll")) await poll(client, signal, up);
				else throw new Plain("event advertises no supported delivery mode (needs push or poll)");
			} catch (e) {
				if (signal.aborted || e instanceof McpAbortError) return;
				if (e instanceof McpAuthRequiredError) throw new Plain(`MCP server "${server}" needs OAuth sign-in, which mcp sources do not support`);
				if (e instanceof McpHttpError) throw new Plain(`it answered ${word(e.status)}`);
				if (!(e instanceof McpError)) throw e;
				// The status line never repeats the server's own words (watching.ts).
				source.log.warn(`MCP error from ${server}/${event}: ${e.code} ${e.message}`);
				throw new Plain(`MCP error ${word(e.code)}`);
			} finally {
				signal.removeEventListener("abort", close);
				offError();
				await client.close().catch(() => {});
			}
		},
	});
}
