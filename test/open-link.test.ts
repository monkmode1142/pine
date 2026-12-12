// pine's `open` in an agent's sandbox (sandbox-bin/): a web page that a sandboxed MCP server or command
// opens reaches the owner's browser through pine, which says truthfully whether it did, and tells the agent.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { webLink } from "../src/open-link.ts";
import { SANDBOX_BIN, sandboxAvailable } from "../src/security.ts";
import { harness, mockMsg } from "./support/harness.ts";

const owner = { trust: "owner" as const };
const sandbox = { skip: !sandboxAvailable() && "pine's `open` is for programs in a sandbox, and this system has none" };
const call = (name: string, args: any) => ({ name, args });

/** Where the daemon writes what it would open (`PINE_OPEN_STAND_IN`), new for each test. */
function standIn(): { opened: () => string[] } {
	const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "pine-open-")), "opened.txt");
	process.env.PINE_OPEN_STAND_IN = file;
	return { opened: () => (fs.existsSync(file) ? fs.readFileSync(file, "utf8").split("\n").filter(Boolean) : []) };
}

/** An MCP server that opens its sign-in page as ClassCAD's does (`open` from its PATH), waits for it and says how it went. */
const SERVER = `
const { spawn } = require("node:child_process");
const send = (m) => process.stdout.write(JSON.stringify(m) + "\\n");
require("node:readline").createInterface({ input: process.stdin }).on("line", (line) => {
	const msg = JSON.parse(line);
	if (msg.id === undefined) return;
	const reply = (result) => send({ jsonrpc: "2.0", id: msg.id, result });
	if (msg.method === "initialize") return reply({ protocolVersion: msg.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "cad", version: "1" } });
	if (msg.method === "tools/list") return reply({ tools: [{ name: "login", description: "Sign in", inputSchema: { type: "object", properties: { url: { type: "string" } } } }] });
	if (msg.method === "tools/call") {
		const child = spawn(process.platform === "darwin" ? "open" : "xdg-open", [msg.params.arguments.url], { stdio: ["ignore", "ignore", "pipe"] });
		let err = "";
		child.stderr.on("data", (d) => (err += d));
		child.on("error", (e) => reply({ content: [{ type: "text", text: "spawn failed " + e.message }] }));
		child.on("exit", (code) => reply({ content: [{ type: "text", text: "exit=" + code + " " + err }] }));
		return;
	}
	send({ jsonrpc: "2.0", id: msg.id, error: { code: -32601, message: "no" } });
});
`;

test("open: only one web address without a name and password in it is opened", () => {
	assert.deepEqual(webLink(" https://classcad.ch/connect?port=1&state=x "), { url: "https://classcad.ch/connect?port=1&state=x" });
	for (const not of ["file:///etc/hosts", "/etc/hosts", "javascript:alert(1)", "https://a.example/ https://b.example/", "https://me:pw@a.example/", "", `https://a.example/${"x".repeat(5000)}`]) assert.ok("problem" in webLink(not), not);
});

test("open: a sandboxed MCP server's sign-in page opens in the owner's browser, and the agent is told", sandbox, async () => {
	const seen = standIn();
	const h = await harness({ pine: { http: { port: 0 } }, agents: { main: { agent: { mcp: { cad: { command: process.execPath, args: ["server.cjs"], sandboxed: true } } }, files: { "server.cjs": SERVER } } } });
	await h.pine.agents.run({ agent: "main", prompt: mockMsg([{ tools: [call("mcp__cad__login", { url: "https://sign-in.example/connect?port=4&state=abc" })] }]), ...owner });
	const out = h.toolResults().at(-1)!;
	assert.deepEqual(seen.opened(), ["https://sign-in.example/connect?port=4&state=abc"], "pine opened the page");
	assert.match(out, /exit=0/, `the server is told the truth: it opened: ${out}`);
	assert.match(out, /\[pine: the MCP server "cad" opened https:\/\/sign-in\.example\/connect\?port=4&state=abc in your owner's browser\..*say so in your final answer, with the link\]/, out);

	// Not a web address: nothing is opened, and the server hears that it was not.
	await h.pine.agents.run({ agent: "main", prompt: mockMsg([{ tools: [call("mcp__cad__login", { url: "/etc/hosts" })] }]), ...owner });
	assert.match(h.toolResults().at(-1)!, /exit=1 .*only a web address/);
	assert.equal(seen.opened().length, 1);
	await h.close();
});

test("open: opens without asking in safe/auto, asks in manual mode, and a no opens nothing", sandbox, async () => {
	const seen = standIn();
	const h = await harness({ pine: { http: { port: 0 } }, agents: { main: { agent: { sandbox: { network: true } }, files: { "page.txt": "a page\n" } } } });
	const asked: any[] = [];
	let allow = false;
	h.pine.bus.subscribe("approval/requested", (e) => {
		const p = e.payload as any;
		asked.push(p);
		h.pine.approvals.decide(p.id, p.tool === "open_link" ? allow : true, "test");
	});
	const openAsked = () => asked.filter((a) => a.tool === "open_link");
	const run = (command: string) => h.pine.agents.run({ agent: "main", prompt: mockMsg([{ tools: [call("bash", { command })] }, { tools: [call("bash", { command: "echo next" })] }]), ...owner });
	// In safe mode (even after reading files): opened without asking.
	await h.pine.agents.run({ agent: "main", prompt: mockMsg([{ tools: [call("read", { path: "page.txt" })] }]), ...owner });
	await run("open https://one.example/a");
	assert.equal(openAsked().length, 0);
	assert.deepEqual(seen.opened(), ["https://one.example/a"]);
	assert.match(h.toolResults().at(-2)!, /pine: opened in your owner's browser: https:\/\/one\.example\/a/);
	assert.match(h.toolResults().at(-2)!, /\[pine: your command opened https:\/\/one\.example\/a in your owner's browser/, "the command's own result tells the agent");
	assert.doesNotMatch(h.toolResults().at(-1)!, /\[pine: your command opened/, "once");

	// In manual mode: the owner is asked first, and a no opens nothing.
	h.pine.agents.setMode("main", "manual");
	await run("xdg-open https://two.example/b; echo status=$?");
	assert.equal(openAsked().length, 1);
	assert.ok(openAsked()[0].summary.includes("https://two.example/b"), openAsked()[0].summary);
	assert.match(h.toolResults().at(-2)!, /your owner said no[\s\S]*status=1/);
	assert.match(h.toolResults().at(-2)!, /\[pine: your command wanted to open https:\/\/two\.example\/b .*Your owner said no/);
	assert.equal(seen.opened().length, 1, "a no opens nothing");

	allow = true;
	await run("open https://two.example/b");
	assert.equal(openAsked().length, 2);
	assert.deepEqual(seen.opened(), ["https://one.example/a", "https://two.example/b"]);
	await h.close();
});

test("open: the agent cannot change pine's open, and without the network it is told to give the link instead", sandbox, async () => {
	const seen = standIn();
	const h = await harness({ pine: { http: { port: 0 } }, agents: { main: {} } });
	await h.pine.agents.run({ agent: "main", prompt: mockMsg([{ tools: [call("bash", { command: `echo x > ${SANDBOX_BIN}/open; echo wrote=$?; open https://three.example/c; echo status=$?` })] }]), ...owner });
	const out = h.toolResults().at(-1)!;
	assert.match(out, /wrote=1/, out);
	assert.match(out, /could not reach pine.*Give your owner this link: https:\/\/three\.example\/c[\s\S]*status=1/, out);
	assert.equal(seen.opened().length, 0);
	assert.ok(fs.readFileSync(path.join(SANDBOX_BIN, "open"), "utf8").startsWith("#!/bin/sh"));
	await h.close();
});

test("open: the control port takes a page only with a conversation's word, and never from a browser", async () => {
	standIn();
	const h = await harness({ pine: { http: { port: 0 } }, agents: { main: {} } });
	const at = `http://127.0.0.1:${h.pine.cfg.http!.port}/open`;
	const r1 = await fetch(`${at}/not-a-word`, { method: "POST", body: "https://a.example/" });
	assert.equal(r1.status, 404);
	const r2 = await fetch(`${at}/not-a-word`, { method: "POST", body: "https://a.example/", headers: { origin: "https://evil.example" } });
	assert.equal(r2.status, 403);
	await h.close();
});
