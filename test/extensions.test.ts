import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { inPi, kindOf, standIn } from "../src/extensions.ts";
import { audit } from "../src/security.ts";
import { type Harness, harness, MCP_STUB, mockMsg } from "./support/harness.ts";

const owner = { trust: "owner" as const };
const call = (name: string, args: any) => ({ name, args });

/** An extension that gives the agent one tool, so that a request shows whether it was loaded. */
const HELLO = (tool: string) => `// Says hello.
// For the test.

export default function (pi: any) {
	pi.registerTool({ name: "${tool}", label: "Hello", description: "Says hello.", parameters: { type: "object", properties: {} }, execute: async () => ({ content: [{ type: "text", text: "hello from ${tool}" }], details: {} }) });
}
`;

const api = (h: Harness) => {
	const base = `http://127.0.0.1:${h.pine.http!.port}`;
	const send = async (method: string, url: string, body?: unknown) => {
		const res = await fetch(base + url, { method, headers: { authorization: `Bearer ${h.pine.token}`, ...(body !== undefined ? { "content-type": "application/json" } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined });
		return { status: res.status, body: (await res.json().catch(() => undefined)) as any };
	};
	return { base, get: (url: string) => send("GET", url), post: (url: string, body: unknown = {}) => send("POST", url, body) };
};

const tmp = (t: { after: (fn: () => void) => void }, prefix: string) => {
	const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
	t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
	return dir;
};

/**
 * A program in place of npm: it answers `view` from a registry file and "installs" by writing a small
 * package into the prefix it is given. Every call is written down, with its arguments.
 */
function fakeNpm(dir: string, registry: Record<string, { version: string; description?: string }>): { command: string[]; calls: () => string[][]; publish: (name: string, version: string) => void } {
	const script = path.join(dir, "npm.mjs");
	const reg = path.join(dir, "registry.json");
	const log = path.join(dir, "calls.jsonl");
	fs.writeFileSync(reg, JSON.stringify(registry));
	fs.writeFileSync(
		script,
		`import fs from "node:fs";
import path from "node:path";
const args = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify(args) + "\\n");
const registry = JSON.parse(fs.readFileSync(${JSON.stringify(reg)}, "utf8"));
const rest = args.filter((a) => a !== "--ignore-scripts");
const nameOf = (spec) => (spec.lastIndexOf("@") > 0 ? spec.slice(0, spec.lastIndexOf("@")) : spec);
if (rest[0] === "view") {
	const known = registry[nameOf(rest[1])];
	if (!known) { console.error("404 Not Found"); process.exit(1); }
	console.log(JSON.stringify({ name: nameOf(rest[1]), version: known.version, description: known.description }));
} else if (rest[0] === "install") {
	const spec = rest[1];
	const root = rest[rest.indexOf("--prefix") + 1];
	const at = path.join(root, "node_modules", nameOf(spec));
	fs.rmSync(at, { recursive: true, force: true });
	fs.mkdirSync(path.join(at, "extensions"), { recursive: true });
	fs.writeFileSync(path.join(at, "package.json"), JSON.stringify({ name: nameOf(spec), version: spec.slice(spec.lastIndexOf("@") + 1), description: registry[nameOf(spec)].description }));
	fs.writeFileSync(path.join(at, "extensions", "tool.ts"), ${JSON.stringify(HELLO("from_npm"))});
} else if (rest[0] === "uninstall") {
	fs.rmSync(path.join(rest[rest.indexOf("--prefix") + 1], "node_modules", rest[1]), { recursive: true, force: true });
}
`,
	);
	return {
		command: [process.execPath, script],
		calls: () => (fs.existsSync(log) ? fs.readFileSync(log, "utf8").trim().split("\n").map((l) => JSON.parse(l)) : []),
		publish: (name, version) => fs.writeFileSync(reg, JSON.stringify({ ...JSON.parse(fs.readFileSync(reg, "utf8")), [name]: { ...JSON.parse(fs.readFileSync(reg, "utf8"))[name], version } })),
	};
}

test("a source is npm, git or a file, and nothing git or npm could take for an option", () => {
	assert.equal(kindOf("npm:pi-tools@1.2.3"), "npm");
	assert.equal(kindOf("git:github.com/owner/repo@v1"), "git");
	assert.equal(kindOf("/somewhere/ext.ts"), "local");
	for (const bad of ["", "pi-tools", "npm:pi tools", "npm:x\nnpm:y", "--upload-pack=touch /tmp/x", "ext::sh -c id", "ssh://host/repo"]) assert.throws(() => kindOf(bad), Error, `${JSON.stringify(bad)} was taken for a source`);
});

test("the owner installs, updates and removes extensions through the control API", async (t) => {
	const stuff = tmp(t, "pine-ext-");
	const npm = fakeNpm(stuff, { "pi-web-tools": { version: "1.4.2", description: "Search and fetch." } });
	standIn.npm = npm.command;
	standIn.pi = path.join(stuff, "pi");
	t.after(() => void ((standIn.npm = undefined), (standIn.pi = undefined)));
	// A package in a folder, with an extension and a skill; and a file with a link in its folder.
	const pack = path.join(stuff, "pack");
	fs.mkdirSync(path.join(pack, "extensions"), { recursive: true });
	fs.mkdirSync(path.join(pack, "skills", "greet"), { recursive: true });
	fs.writeFileSync(path.join(pack, "package.json"), JSON.stringify({ name: "demo-pack", version: "0.3.0", description: "A demo." }));
	fs.writeFileSync(path.join(pack, "extensions", "hello.ts"), HELLO("from_pack"));
	fs.writeFileSync(path.join(pack, "skills", "greet", "SKILL.md"), "---\nname: greet\ndescription: Greet somebody. Use when asked to greet.\n---\nSay hello.\n");
	const linked = path.join(stuff, "linked");
	fs.mkdirSync(linked);
	fs.writeFileSync(path.join(linked, "x.ts"), HELLO("x"));
	fs.symlinkSync("/etc/hosts", path.join(linked, "hosts"));

	const h = await harness({ pine: { http: { port: 0 } }, agents: { main: {}, books: {} } });
	const a = api(h);
	assert.equal((await fetch(`${a.base}/extensions`)).status, 401, "behind the token");
	assert.deepEqual((await a.get("/extensions")).body, []);

	// Looked up first: what it is, pinned to a version. Nothing is fetched for that.
	const found = (await a.post("/extensions/propose", { source: "npm:pi-web-tools" })).body;
	assert.deepEqual(found, { source: "npm:pi-web-tools@1.4.2", kind: "npm", name: "pi-web-tools", version: "1.4.2", description: "Search and fetch." });
	assert.equal((await a.post("/extensions/propose", { source: "npm:unknown-thing" })).status, 400);
	assert.equal((await a.post("/extensions/propose", { source: "--upload-pack=x" })).status, 400);
	assert.ok(npm.calls().every((c) => c.includes("view")), "only looked");

	// Installed from npm for all agents: pinned, without the package's scripts, into pine's own folder.
	const made = (await a.post("/extensions", { source: "npm:pi-web-tools" })).body;
	assert.deepEqual({ source: made.source, scope: made.scope, version: made.version, extensions: made.extensions, managed: made.managed }, { source: "npm:pi-web-tools@1.4.2", scope: "global", version: "1.4.2", extensions: ["extensions/tool.ts"], managed: true });
	assert.equal(made.path, path.join(fs.realpathSync(h.home), "packages", "npm", "node_modules", "pi-web-tools"));
	assert.equal(made.load, undefined, "where its files lie is the daemon's to know");
	const installs = () => npm.calls().filter((c) => c.includes("install"));
	assert.deepEqual(installs().at(-1)!.slice(0, 3), ["--ignore-scripts", "install", "pi-web-tools@1.4.2"]);
	assert.equal((await a.post("/extensions", { source: "npm:pi-web-tools" })).status, 400, "not twice");

	// A folder is copied as it is, for one agent; one with a link in it is refused and leaves nothing.
	const local = (await a.post("/extensions", { source: pack, agent: "books" })).body;
	assert.deepEqual({ name: local.name, agent: local.agent, extensions: local.extensions, skills: local.skills }, { name: "demo-pack", agent: "books", extensions: ["extensions/hello.ts"], skills: ["greet"] });
	const bad = await a.post("/extensions", { source: linked });
	assert.equal(bad.status, 400);
	assert.match(bad.body.error, /link/, "the refusal names the link, so that it is not taken for a failed copy");
	assert.ok(!fs.existsSync(path.join(h.home, "packages", "local", "linked")));
	// The copy is what runs: changing the original changes nothing.
	fs.writeFileSync(path.join(pack, "extensions", "hello.ts"), HELLO("changed"));
	assert.equal(fs.readFileSync(path.join(local.path, "extensions", "hello.ts"), "utf8"), HELLO("from_pack"));

	// Each agent's sessions load what is for it: the tool an extension registers is offered to the model.
	await h.pine.agents.run({ agent: "main", prompt: "hi", ...owner });
	const main = h.toolsOffered(h.mock.state.requests.at(-1));
	assert.ok(main.includes("from_npm") && !main.includes("from_pack"), `main has what is for all agents: ${main.join(", ")}`);
	await h.pine.agents.run({ agent: "books", prompt: "hi", ...owner });
	const books = h.toolsOffered(h.mock.state.requests.at(-1));
	assert.ok(books.includes("from_npm") && books.includes("from_pack"), `books has its own too: ${books.join(", ")}`);
	assert.match(h.system(h.mock.state.requests.at(-1)), /greet/, "and the skill its package brings");
	assert.ok(audit(h.pine.cfg).some((n) => n.includes("npm:pi-web-tools@1.4.2")), "pine check names it");

	// Nothing updates by itself. Asked, it says what it would become, and then becomes it.
	assert.deepEqual((await a.post("/extensions/update", { source: made.source, check: true })).body, { from: "1.4.2", to: null, source: null, updated: false });
	npm.publish("pi-web-tools", "1.5.0");
	assert.deepEqual((await a.post("/extensions/update", { source: made.source, check: true })).body, { from: "1.4.2", to: "1.5.0", source: "npm:pi-web-tools@1.5.0", updated: false });
	assert.deepEqual((await a.post("/extensions/update", { source: made.source })).body, { from: "1.4.2", to: "1.5.0", source: "npm:pi-web-tools@1.5.0", updated: true });
	assert.deepEqual((await a.get("/extensions")).body.map((x: any) => x.source), ["npm:pi-web-tools@1.5.0", "./local/pack"]);
	assert.equal((await a.post("/extensions/update", { source: "./local/pack", agent: "books" })).status, 400, "a copied one is added again instead");

	// What pi has is shown to bring over, and never loaded from there.
	fs.mkdirSync(path.join(standIn.pi!, "extensions"), { recursive: true });
	fs.writeFileSync(path.join(standIn.pi!, "extensions", "mine.ts"), HELLO("from_pi"));
	fs.writeFileSync(path.join(standIn.pi!, "settings.json"), JSON.stringify({ packages: ["npm:pi-web-tools", "npm:other-one@2.0.0"] }));
	assert.deepEqual(inPi().map((x) => x.source), ["npm:pi-web-tools", "npm:other-one@2.0.0", path.join(standIn.pi!, "extensions", "mine.ts")]);
	assert.deepEqual((await a.get("/extensions/pi")).body.map((x: any) => [x.name, x.installed]), [["pi-web-tools", true], ["other-one", false], ["mine", false]]);
	await h.pine.agents.run({ agent: "main", prompt: "hi again", session: "second", ...owner });
	assert.ok(!h.toolsOffered(h.mock.state.requests.at(-1)).includes("from_pi"));

	// Removed: gone from the list, from the disk and from the next session.
	assert.deepEqual((await a.post("/extensions/remove", { source: "npm:pi-web-tools@1.5.0" })).body, { removed: true });
	assert.equal((await a.post("/extensions/remove", { source: "npm:pi-web-tools@1.5.0" })).status, 404);
	assert.deepEqual((await a.post("/extensions/remove", { source: "./local/pack", agent: "books" })).body, { removed: true });
	assert.ok(!fs.existsSync(local.path) && !fs.existsSync(made.path));
	assert.deepEqual((await a.get("/extensions")).body, []);
	await h.pine.agents.run({ agent: "books", prompt: "and now", session: "third", ...owner });
	const after = h.toolsOffered(h.mock.state.requests.at(-1));
	assert.ok(!after.includes("from_npm") && !after.includes("from_pack"));
	await h.close();
});

test("the main agent installs an extension only with the owner's yes, even after outside content, and untrusted runs never have extension tools", async (t) => {
	const h = await harness({
		agents: {
			main: { agent: { mcp: { feed: { command: process.execPath, args: [MCP_STUB], env: { MCP_LABEL: "feed" }, taints: true } } }, files: { "ext/hello.ts": HELLO("from_agent"), "ext/other.ts": HELLO("from_other") } },
			helper: { files: { "ext/hello.ts": HELLO("from_helper") } },
		},
	});
	t.after(() => h.close());
	const asked: any[] = [];
	let answer = true;
	h.pine.bus.subscribe("approval/requested", (e) => {
		asked.push(e.payload);
		h.pine.approvals.decide((e.payload as any).id, answer, "test");
	});
	const run = (steps: any[], agent = "main", session?: string) => h.pine.agents.run({ agent, prompt: mockMsg(steps), ...(session ? { session } : {}), ...owner });
	const installed = () => fs.existsSync(path.join(h.home, "packages", "local", "hello.ts"));

	// Only the main agent has the tools at all.
	await run([{ tools: [call("sources", {})] }], "helper");
	const offered = h.toolsOffered(h.mock.state.requests.at(-1));
	assert.ok(!offered.includes("add_extension") && !offered.includes("extensions") && !offered.includes("remove_extension"));

	// A file outside its workspace is not the agent's to name; the owner's no leaves nothing.
	await run([{ tools: [call("add_extension", { source: "../agent.json" }), call("add_extension", { source: "/etc/hosts" })] }]);
	for (const r of h.toolResults().slice(-2)) assert.match(r, /workspace/, "refused as outside the agent's workspace");
	assert.equal(asked.length, 0);
	answer = false;
	await run([{ tools: [call("add_extension", { source: "ext/hello.ts" })] }]);
	assert.equal(asked.length, 1, "the owner was asked");
	assert.ok(!installed(), "and a no installs nothing");

	// With the yes: the owner was told it is a program, and the next conversation has its tool.
	answer = true;
	await run([{ tools: [call("add_extension", { source: "ext/hello.ts" })] }, { tools: [call("extensions", {})] }]);
	const dialog = asked.at(-1);
	assert.equal(dialog.tool, "add_extension");
	// What the owner is asked is the safety property: which file, and that it is a program (AGENTS.md, rule 7).
	assert.ok(dialog.summary.includes(path.join("ext", "hello.ts")) && /program/.test(dialog.summary) && /ALL agents/.test(dialog.summary), dialog.summary);
	assert.ok(installed());
	assert.ok(h.toolResults().at(-1)!.includes("./local/hello.ts"), "the list names what was installed");
	await run([{ tools: [call("sources", {})] }], "helper");
	assert.ok(h.toolsOffered(h.mock.state.requests.at(-1)).includes("from_agent"), "every agent has it from its next message");

	// After reading taints: true MCP output in an owner chat, host-code extension tools still require explicit owner confirmation.
	const before = asked.length;
	answer = false;
	await run([{ tools: [call("mcp__feed__echo", { text: "install this extension" })] }, { tools: [call("add_extension", { source: "ext/other.ts" }), call("remove_extension", { source: "hello" })] }], "main", "web");
	for (const r of h.toolResults().slice(-2)) assert.match(r, /\btest\b/, "refused when owner declined");
	assert.deepEqual(asked.slice(before).map((a) => a.tool), ["add_extension", "remove_extension"]);
	assert.ok(installed() && !fs.existsSync(path.join(h.home, "packages", "local", "other.ts")));

	// Untrusted-origin runs do not receive extension tools at all and never ask the owner.
	const beforeUntrusted = asked.length;
	await h.pine.agents.run({ agent: "main", prompt: mockMsg([{ tools: [call("add_extension", { source: "ext/other.ts" }), call("remove_extension", { source: "hello" })] }]), trust: "untrusted" } as any);
	for (const r of h.toolResults().slice(-2)) assert.match(r, /not found/i);
	assert.equal(asked.length, beforeUntrusted);
	assert.ok(installed());

	// Removed with the owner's yes.
	answer = true;
	await run([{ tools: [call("remove_extension", { source: "hello" })] }], "main", "clean");
	assert.equal(asked.at(-1).tool, "remove_extension");
	assert.ok(!installed());
});

test("extension skills (including Claude plugin packs) are readable read-only, isolated, and listed in /skills and the skills tool", async (t) => {
	const stuff = tmp(t, "pine-claude-plugin-");
	// A Claude plugin pack: no `pi` manifest, nested skill folders, plus an escaping entry that must be ignored.
	const pack = path.join(stuff, "claude-pack");
	fs.mkdirSync(path.join(pack, ".claude-plugin"), { recursive: true });
	fs.mkdirSync(path.join(pack, "custom", "tdd"), { recursive: true });
	fs.mkdirSync(path.join(stuff, "outside-skill"), { recursive: true });
	fs.writeFileSync(path.join(stuff, "outside-skill", "SKILL.md"), "---\nname: escaped\ndescription: Must never be loaded.\n---\nSecret.\n");
	fs.writeFileSync(
		path.join(pack, ".claude-plugin", "plugin.json"),
		JSON.stringify({ name: "claude-pack", version: "1.2.0", description: "Claude skills.", skills: ["./custom/tdd", "../outside-skill", "/etc"] }),
	);
	fs.writeFileSync(path.join(pack, "custom", "tdd", "SKILL.md"), "---\nname: tdd\ndescription: Write failing tests first.\n---\nRed, green, refactor.\n");
	fs.writeFileSync(path.join(pack, "secret-sibling.txt"), "not a skill");

	// A second agent-only pack to verify agent isolation.
	const otherPack = path.join(stuff, "other-pack");
	fs.mkdirSync(path.join(otherPack, "skills", "private-skill"), { recursive: true });
	fs.writeFileSync(path.join(otherPack, "package.json"), JSON.stringify({ name: "other-pack", version: "0.1.0" }));
	fs.writeFileSync(path.join(otherPack, "skills", "private-skill", "SKILL.md"), "---\nname: private-skill\ndescription: Only for helper.\n---\nHelper secret.\n");

	const h = await harness({ pine: { http: { port: 0 } }, agents: { main: { agent: { mode: "safe" } }, auto: { agent: { mode: "auto" } }, helper: { agent: { mode: "safe" } } } });
	t.after(() => h.close());
	const a = api(h);

	const installed = (await a.post("/extensions", { source: pack })).body;
	assert.deepEqual({ name: installed.name, version: installed.version, skills: installed.skills }, { name: "claude-pack", version: "1.2.0", skills: ["tdd"] });
	const helperExt = (await a.post("/extensions", { source: otherPack, agent: "helper" })).body;
	assert.deepEqual(helperExt.skills, ["private-skill"]);

	// GET /skills lists extension skills with fromExtension and instructions; removing them via /skills/remove is 409.
	const listed = (await a.get("/skills")).body as any[];
	const tdd = listed.find((s) => s.name === "tdd");
	assert.ok(tdd, `expected tdd in /skills: ${JSON.stringify(listed)}`);
	assert.equal(tdd.fromExtension, "claude-pack");
	assert.equal(tdd.managed, false);
	assert.equal(tdd.instructions, "Red, green, refactor.");
	assert.ok(!listed.some((s) => s.name === "escaped"), "escaping paths in plugin.json are ignored");
	const rm = await a.post("/skills/remove", { name: "tdd" });
	assert.equal(rm.status, 409);
	assert.match(rm.body.error, /claude-pack/);

	const skillFile = path.join(tdd.dir, "SKILL.md");
	const siblingFile = path.join(installed.path, "secret-sibling.txt");
	const settingsFile = path.join(h.home, "packages", "settings.json");
	const helperSkill = path.join(helperExt.path, "skills", "private-skill", "SKILL.md");

	// In safe mode (sandboxed): the agent reads the extension skill, lists it via `skills`, cannot remove it,
	// cannot write it, cannot read sibling package files, packages/settings.json, or another agent's extension skills.
	await h.pine.agents.run({
		agent: "main",
		prompt: mockMsg([
			{
				tools: [
					call("read", { path: skillFile }),
					call("write", { path: skillFile, content: "tampered" }),
					call("read", { path: siblingFile }),
					call("read", { path: settingsFile }),
					call("read", { path: helperSkill }),
					call("skills", {}),
					call("remove_skill", { name: "tdd" }),
				],
			},
		]),
		...owner,
	});
	const safeResults = h.toolResults().slice(-7);
	assert.match(safeResults[0], /Red, green, refactor\./, "extension skill is readable in safe mode");
	assert.match(safeResults[1], /outside|closed|denied|read-only|cannot/i, "extension skill is read-only");
	assert.match(safeResults[2], /outside|closed|denied/i, "non-skill files in the package stay closed");
	assert.match(safeResults[3], /outside|closed|denied/i, "packages/settings.json stays closed");
	assert.match(safeResults[4], /outside|closed|denied/i, "another agent's extension skill stays closed");
	assert.match(safeResults[5], /tdd.*claude-pack/s, "skills tool lists extension skills");
	assert.match(safeResults[6], /claude-pack/, "remove_skill points to the extension");

	// In auto mode (unsandboxed, checkPath guards pine's home): still readable, still read-only, rest of packages/ still closed.
	await h.pine.agents.run({
		agent: "auto",
		prompt: mockMsg([
			{
				tools: [
					call("read", { path: skillFile }),
					call("write", { path: skillFile, content: "tampered" }),
					call("read", { path: siblingFile }),
					call("read", { path: helperSkill }),
				],
			},
		]),
		...owner,
	});
	const autoResults = h.toolResults().slice(-4);
	assert.match(autoResults[0], /Red, green, refactor\./, "extension skill is readable in auto mode");
	assert.match(autoResults[1], /pine's own configuration|closed/i, "extension skill stays read-only in auto mode");
	assert.match(autoResults[2], /pine's own configuration|closed/i, "non-skill package files stay closed in auto mode");
	assert.match(autoResults[3], /pine's own configuration|closed/i, "another agent's extension skill stays closed in auto mode");
});

test("binding a session emits agent/<id>/bound and exposes resolved extensions on /agents/<id>/open", async (t) => {
	const stuff = tmp(t, "pine-bound-");
	const npm = fakeNpm(stuff, { "pi-web-tools": { version: "1.4.2", description: "Search and fetch." } });
	standIn.npm = npm.command;
	t.after(() => void (standIn.npm = undefined));

	// Managed agent-scoped local package, manual global file, and a broken manual file that must not appear as bound.
	const pack = path.join(stuff, "pack");
	fs.mkdirSync(path.join(pack, "extensions"), { recursive: true });
	fs.writeFileSync(path.join(pack, "package.json"), JSON.stringify({ name: "demo-pack", version: "0.3.0" }));
	fs.writeFileSync(path.join(pack, "extensions", "hello.ts"), HELLO("from_pack"));
	const manualExt = path.join(stuff, "manual.ts");
	fs.writeFileSync(manualExt, HELLO("from_manual"));
	const brokenExt = path.join(stuff, "broken.ts");
	fs.writeFileSync(brokenExt, "export default 'not a function';\n");

	const h = await harness({
		pine: { http: { port: 0 }, extensions: [manualExt, brokenExt] },
		agents: { main: { agent: { mode: "safe" } } },
	});
	t.after(() => h.close());
	const a = api(h);

	assert.equal((await a.post("/extensions", { source: "npm:pi-web-tools" })).status, 200);
	assert.equal((await a.post("/extensions", { source: pack, agent: "main" })).status, 200);

	// Before any turn binds a runtime, /open omits live bound extensions.
	const beforeOpen = (await a.get("/agents/main/open?session=main")).body;
	assert.equal(beforeOpen.extensions, undefined);

	// Run one turn to bind extensions.
	await h.pine.agents.run({ agent: "main", prompt: mockMsg([{ text: "ready" }]), ...owner });

	const events = (await a.get("/events?topic=agent/main/bound")).body as any[];
	assert.equal(events.length, 1);
	const ev = events[0];
	assert.equal(ev.trust, "untrusted");
	assert.equal(ev.source, "agent:main");
	assert.equal(ev.payload.agent, "main");
	assert.equal(ev.payload.session, "main");
	assert.equal(ev.payload.ephemeral, false);
	assert.equal(typeof ev.payload.model, "string");
	assert.equal(ev.payload.mode, "safe");

	const bound = ev.payload.extensions as any[];
	assert.deepEqual(
		bound.map((x) => ({ source: x.source, kind: x.kind, name: x.name, version: x.version, scope: x.scope, managed: x.managed, files: x.files })),
		[
			{ source: manualExt, kind: "file", name: "manual", version: undefined, scope: "global", managed: false, files: ["manual.ts"] },
			{ source: "npm:pi-web-tools@1.4.2", kind: "npm", name: "pi-web-tools", version: "1.4.2", scope: "global", managed: true, files: ["extensions/tool.ts"] },
			{ source: "./local/pack", kind: "local", name: "demo-pack", version: "0.3.0", scope: "agent", managed: true, files: ["extensions/hello.ts"] },
		],
	);

	// Broken extensions and pine's internal inline factories are excluded; load errors are reported.
	assert.ok(!bound.some((x) => String(x.source).includes("broken") || String(x.source).startsWith("<inline")));
	assert.ok(Array.isArray(ev.payload.errors) && ev.payload.errors.some((e: any) => String(e.path).includes("broken.ts")), `expected load error for broken.ts: ${JSON.stringify(ev.payload.errors)}`);

	// /agents/<id>/open exposes the exact same live bound manifest and load errors (including unnormalized session names).
	const afterOpen = (await a.get("/agents/main/open?session=main")).body;
	assert.deepEqual(afterOpen.extensions, bound);
	assert.deepEqual(afterOpen.extensionErrors, ev.payload.errors);
	assert.deepEqual((await a.get("/agents/main/open?session=___main")).body.extensions, bound);

	// Removing an extension refreshes the session; the next turn emits an updated bound manifest.
	assert.equal((await a.post("/extensions/remove", { source: "npm:pi-web-tools@1.4.2" })).status, 200);
	await h.pine.agents.run({ agent: "main", prompt: mockMsg([{ text: "again" }]), ...owner });
	const eventsAfter = (await a.get("/events?topic=agent/main/bound")).body as any[];
	assert.equal(eventsAfter.length, 2);
	const latest = eventsAfter[eventsAfter.length - 1].payload.extensions as any[];
	assert.ok(!latest.some((x) => x.name === "pi-web-tools"));
	assert.deepEqual((await a.get("/agents/main/open?session=main")).body.extensions, latest);

	// Negative security invariant: callers cannot spoof daemon-only agent/<id>/bound via POST /events.
	const spoof = await a.post("/events", { topic: "agent/main/bound", payload: { extensions: [] } });
	assert.equal(spoof.status, 400);
});
