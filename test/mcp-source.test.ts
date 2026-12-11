import assert from "node:assert/strict";
import { test } from "node:test";
import type { PineConfig } from "../src/config.ts";
import { mcpServerFor } from "../src/sources.ts";
import { keyHeaders, mcpFetch, occurrence, skipped } from "../src/sources/mcp.ts";

test("mcp source boundaries: the topic is the configured event's, only configured servers, no redirects", async () => {
	// The server cannot put anything on another topic: an occurrence under another name is dropped.
	const at = "2026-12-08T17:00:00Z";
	assert.equal(occurrence({ eventId: "e1", name: "truncated", timestamp: at, data: {} }, "item.updated"), undefined);
	assert.deepEqual(occurrence({ eventId: "e1", name: "item.updated", timestamp: at, data: { id: 1 } }, "item.updated"), { eventId: "e1", name: "item.updated", timestamp: at, data: { id: 1 } });

	// A server without replay has no cursor (absent is null), so it has nothing to have skipped.
	assert.equal(skipped(true, null), false);
	assert.equal(skipped(true, undefined), false);
	assert.equal(skipped(true, "c2"), true);

	// Only a server the owner configured: the owning agent's own, never one only a conversation has, never another agent's.
	const cfg = {
		mcp: { shared: { url: "http://127.0.0.1:1/mcp" }, off: { url: "http://127.0.0.1:2/mcp", enabled: false } },
		agents: {
			main: { id: "main", globalMcp: true, mcp: { mine: { url: "http://127.0.0.1:3/mcp", headers: { authorization: "Bearer x" } }, chat: { url: "http://127.0.0.1:4/mcp", session: "chat-1" } } },
			other: { id: "other", globalMcp: false, mcp: { theirs: { url: "http://127.0.0.1:5/mcp" } } },
		},
	} as unknown as PineConfig;
	assert.deepEqual(mcpServerFor(cfg, "main", "mine"), { url: "http://127.0.0.1:3/mcp", headers: { authorization: "Bearer x" } });
	assert.equal(mcpServerFor(cfg, "main", "shared")?.url, "http://127.0.0.1:1/mcp");
	assert.equal(mcpServerFor(cfg, "main", "chat"), undefined);
	assert.equal(mcpServerFor(cfg, "main", "theirs"), undefined);
	assert.equal(mcpServerFor(cfg, "other", "shared"), undefined);
	assert.equal(mcpServerFor(cfg, undefined, "off"), undefined);
	assert.equal(mcpServerFor(cfg, "gone", "mine"), undefined);

	// A server's key goes to the redactor, its plain headers do not: "application/json" would be scrubbed from every log.
	assert.deepEqual(keyHeaders({ Accept: "application/json", "Content-Type": "application/json", Authorization: "Bearer x", "X-Api-Key": "k" }), ["Bearer x", "k"]);

	// Requests never follow a redirect (Rule 6), and carry the event's name as MCP's Streamable HTTP wants it.
	const seen: RequestInit[] = [];
	const real = globalThis.fetch;
	globalThis.fetch = (async (_input: unknown, init?: RequestInit) => {
		seen.push(init ?? {});
		return new Response("{}");
	}) as typeof fetch;
	try {
		await mcpFetch("http://127.0.0.1:1/mcp", { method: "POST", body: JSON.stringify({ method: "events/poll", params: { name: "ticket.closed" } }) });
		await mcpFetch("http://127.0.0.1:1/mcp", { method: "POST", body: JSON.stringify({ method: "events/stream", params: { name: "größe" } }) });
	} finally {
		globalThis.fetch = real;
	}
	assert.deepEqual(seen.map((i) => i.redirect), ["error", "error"]);
	assert.equal(new Headers(seen[0].headers).get("mcp-name"), "ticket.closed");
	assert.equal(new Headers(seen[1].headers).get("mcp-name"), `=?base64?${Buffer.from("größe").toString("base64")}?=`);
});
