// `pine service` says the version of the daemon it hands on, not its own: the Pine app compares
// it with the pine it carries to say that an older one runs. Here the daemon that runs is a
// stand-in on this home's port that takes this home's token, so that its version can differ from
// the checkout's.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import net, { type AddressInfo, type Socket } from "node:net";
import path from "node:path";
import { test } from "node:test";
import { loadConfig } from "../src/config.ts";
import { ensureDaemon, portHeld } from "../src/service.ts";
import { harness, until } from "./support/harness.ts";

const CLI = path.resolve(import.meta.dirname, "../src/cli.ts");

/** A daemon that answers /health and, with the token, /status; `version` is what /status says, if anything. */
async function standIn(
	token: string,
	version: string | undefined,
	behavior: { healthMs?: number; statusMs?: number; healthCode?: number; resetHealthOnce?: boolean; hangHealth?: boolean; hangStatus?: boolean } = {},
) {
	let healthCalls = 0;
	let statusCalls = 0;
	const sockets = new Set<Socket>();
	const server = http.createServer((req, res) => {
		const send = (code: number, body: unknown) => {
			if (res.writableEnded || res.destroyed) return;
			res.writeHead(code, { "content-type": "application/json" }).end(JSON.stringify(body));
		};
		if (req.url === "/health") {
			healthCalls++;
			if (behavior.resetHealthOnce && healthCalls === 1) return void req.socket.destroy();
			if (behavior.hangHealth) return;
			const code = behavior.healthCode ?? 200;
			if (behavior.healthMs) return void setTimeout(() => send(code, { ok: code === 200 }), behavior.healthMs).unref();
			return send(code, { ok: code === 200 });
		}
		if (req.url === "/status") {
			statusCalls++;
			if (req.headers.authorization !== `Bearer ${token}`) return send(401, { error: "unauthorized" });
			if (behavior.hangStatus) return;
			const body = { agents: ["main"], ...(version === undefined ? {} : { version }) };
			if (behavior.statusMs) return void setTimeout(() => send(200, body), behavior.statusMs).unref();
			return send(200, body);
		}
		if (req.headers.authorization !== `Bearer ${token}`) return send(401, { error: "unauthorized" });
		send(404, { error: "not found" });
	});
	server.on("connection", (s) => {
		sockets.add(s);
		s.once("close", () => sockets.delete(s));
	});
	await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
	return {
		port: (server.address() as AddressInfo).port,
		healthCalls: () => healthCalls,
		statusCalls: () => statusCalls,
		close: () =>
			new Promise<void>((r) => {
				for (const s of sockets) s.destroy();
				server.close(() => r());
			}),
	};
}

/** Runs `pine service` and resolves with its one line, and with how it ended. */
async function service(home: string) {
	const child = spawn(process.execPath, [CLI, "service", "--home", home], { stdio: ["pipe", "pipe", "pipe"] });
	let out = "";
	child.stdout!.on("data", (d) => (out += d));
	const exit = new Promise<number | null>((r) => child.once("exit", (code) => r(code)));
	await until(() => out.includes("\n"), 10_000, "pine service to answer");
	return { said: JSON.parse(out.split("\n")[0]), exit: await exit };
}

const ownVersion = String(JSON.parse(fs.readFileSync(path.resolve(import.meta.dirname, "../package.json"), "utf8")).version);

for (const [what, version] of [["an older pine", "0.0.1"], ["a newer pine", "99.0.0"]] as const) {
	test(`pine service attached to ${what} says that daemon's version`, async () => {
		const daemon = await standIn("the-token", version);
		const h = await harness({ pine: { http: { port: daemon.port, token: "the-token" }, logLevel: "warn" }, agents: { main: {} }, start: false });
		try {
			const { said, exit } = await service(h.home);
			assert.equal(said.mode, "attached");
			assert.equal(said.version, version);
			assert.notEqual(said.version, ownVersion);
			assert.equal(exit, 0);
		} finally {
			await h.close();
			await daemon.close();
		}
	});
}

test("pine service attached to a pine too old to say its version says none, not its own", async () => {
	const daemon = await standIn("the-token", undefined);
	const h = await harness({ pine: { http: { port: daemon.port, token: "the-token" }, logLevel: "warn" }, agents: { main: {} }, start: false });
	try {
		const { said } = await service(h.home);
		assert.equal(said.mode, "attached");
		assert.equal("version" in said, false, `no version: ${JSON.stringify(said)}`);
	} finally {
		await h.close();
		await daemon.close();
	}
});

test("a daemon says its own version in /status", async () => {
	const h = await harness({ pine: { http: { port: 0 } }, agents: { main: {} } });
	try {
		const status = await (await fetch(`http://127.0.0.1:${h.pine.http!.port}/status`, { headers: { authorization: `Bearer ${h.pine.token}` } })).json();
		assert.equal(status.version, ownVersion);
	} finally {
		await h.close();
	}
});

test("portHeld detects listening vs refused loopback ports", async () => {
	const server = net.createServer();
	await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
	const port = (server.address() as AddressInfo).port;
	try {
		assert.equal(await portHeld("127.0.0.1", port, 150), true);
	} finally {
		await new Promise<void>((r) => server.close(() => r()));
	}
	assert.equal(await portHeld("127.0.0.1", port, 150), false);
});

test("ensureDaemon enforces one shared attach deadline across /health and /status and retries a single reset", async () => {
	const slow = await standIn("the-token", "1.2.3", { healthMs: 80, statusMs: 80 });
	const reset = await standIn("the-token", "1.2.3", { resetHealthOnce: true });
	const hSlow = await harness({ pine: { http: { port: slow.port, token: "the-token" }, logLevel: "warn" }, agents: { main: {} }, start: false });
	const hReset = await harness({ pine: { http: { port: reset.port, token: "the-token" }, logLevel: "warn" }, agents: { main: {} }, start: false });
	try {
		// 80ms /health + 80ms /status exceeds a 120ms shared deadline (would pass if each stage got 120ms).
		const err = await ensureDaemon(loadConfig(hSlow.home), 120).then(
			() => undefined,
			(e: Error) => e,
		);
		assert.ok(err, "expected combined /health + /status to exceed shared 120ms deadline");
		assert.equal((err as { code?: string }).code, undefined, "did not fall through to EADDRINUSE");

		// With enough shared budget, both stages attach cleanly.
		const svc1 = await ensureDaemon(loadConfig(hSlow.home), 400);
		assert.equal(svc1.mode, "attached");
		assert.equal(svc1.started, false);
		assert.equal(svc1.version, "1.2.3");

		// A single socket reset on /health is retried once and attaches cleanly.
		const svc2 = await ensureDaemon(loadConfig(hReset.home), 400);
		assert.equal(svc2.mode, "attached");
		assert.equal(reset.healthCalls(), 2);
	} finally {
		await hSlow.close();
		await hReset.close();
		await slow.close();
		await reset.close();
	}
});

test("ensureDaemon fails without retrying or falling through to EADDRINUSE when /health or /status hangs", async () => {
	const hangHealth = await standIn("the-token", "1.2.3", { hangHealth: true });
	const hangStatus = await standIn("the-token", "1.2.3", { hangStatus: true });
	const h1 = await harness({ pine: { http: { port: hangHealth.port, token: "the-token" }, logLevel: "warn" }, agents: { main: {} }, start: false });
	const h2 = await harness({ pine: { http: { port: hangStatus.port, token: "the-token" }, logLevel: "warn" }, agents: { main: {} }, start: false });
	try {
		for (const h of [h1, h2]) {
			const err = await ensureDaemon(loadConfig(h.home), 120).then(
				() => undefined,
				(e: Error) => e,
			);
			assert.ok(err, "expected hung daemon to reject");
			assert.equal((err as { code?: string }).code, undefined, "did not fall through to EADDRINUSE");
			assert.doesNotMatch(err.message, /EADDRINUSE/);
		}
		assert.equal(hangHealth.healthCalls(), 1, "a timed-out /health request is not retried");
	} finally {
		await h1.close();
		await h2.close();
		await hangHealth.close();
		await hangStatus.close();
	}
});

test("ensureDaemon never sends the bearer token when /health is non-200 and rejects non-HTTP TCP occupants", async () => {
	const otherHttp = await standIn("the-token", "1.2.3", { healthCode: 404 });
	const occupant = net.createServer((s) => s.destroy());
	await new Promise<void>((r) => occupant.listen(0, "127.0.0.1", r));
	const occupantPort = (occupant.address() as AddressInfo).port;
	const hHttp = await harness({ pine: { http: { port: otherHttp.port, token: "the-token" }, logLevel: "warn" }, agents: { main: {} }, start: false });
	const hTcp = await harness({ pine: { http: { port: occupantPort, token: "the-token" }, logLevel: "warn" }, agents: { main: {} }, start: false });
	try {
		const errHttp = await ensureDaemon(loadConfig(hHttp.home), 400).then(
			() => undefined,
			(e: Error) => e,
		);
		assert.ok(errHttp && errHttp.message.includes(hHttp.home));
		assert.equal(otherHttp.statusCalls(), 0, "bearer token was not sent to /status after non-200 /health");

		const errTcp = await ensureDaemon(loadConfig(hTcp.home), 400).then(
			() => undefined,
			(e: Error) => e,
		);
		assert.ok(errTcp && errTcp.message.includes(hTcp.home), "non-HTTP occupant rejected as another service");
	} finally {
		await hHttp.close();
		await hTcp.close();
		await otherHttp.close();
		await new Promise<void>((r) => occupant.close(() => r()));
	}
});
