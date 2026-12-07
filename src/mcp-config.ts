import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { McpTransportFactory } from "@earendil-works/pi-coding-agent";
import { type McpFetch, StreamableHttpTransport } from "@earendil-works/pi-mcp";
import { type McpServerConfig, mcpTaints, type PineConfig, toPiMcp } from "./config.ts";
import { secretName, unsetEnv } from "./env-file.ts";
import { isLoopback } from "./net.ts";

/** Who a call to an MCP server is made for: the agent, its conversation, and the task running now, if one is. */
export interface Caller {
	agent: string;
	session: string;
	task?: number;
}

/**
 * A fetch that tells a server on this computer who calls: every request to a loopback address carries
 * X-Pine-Agent, X-Pine-Session and X-Pine-Task, read at the moment it goes out, in place of whatever the
 * configuration put under those names. A request to any other address (an OAuth server reached while
 * signing in) goes out as it was given.
 */
export function callerFetch(caller: () => Caller, base: McpFetch = globalThis.fetch): McpFetch {
	return (input, init = {}) => {
		if (!isLoopback(new URL(input).hostname)) return base(input, init);
		const who = caller();
		const headers = new Headers(init.headers);
		headers.set("X-Pine-Agent", who.agent);
		headers.set("X-Pine-Session", who.session);
		if (who.task === undefined) headers.delete("X-Pine-Task");
		else headers.set("X-Pine-Task", String(who.task));
		return base(input, { ...init, headers });
	};
}

/**
 * pi's own transports, with `callerFetch` under those of servers at a loopback address. pi does not
 * export its default factory, so it is read from pi's file; everything else of it (headers from the
 * configuration, sign-in) stays pi's. After an upgrade that moves it: pi's transports as they are.
 */
let piTransports: Promise<McpTransportFactory | undefined> | undefined;
export async function callerTransports(caller: () => Caller): Promise<McpTransportFactory | undefined> {
	piTransports ??= import(new URL("./extensions/mcp/runtime.js", import.meta.resolve("@earendil-works/pi-coding-agent")).href).then(
		(m) => (typeof m.createDefaultTransport === "function" ? (m.createDefaultTransport as McpTransportFactory) : undefined),
		() => undefined,
	);
	const createDefaultTransport = await piTransports;
	if (!createDefaultTransport) return undefined;
	return (entry, cwd, auth) => {
		const made = createDefaultTransport(entry, cwd, auth);
		if (!(made instanceof StreamableHttpTransport) || !isLoopback(made.url.hostname)) return made;
		return new StreamableHttpTransport({ ...made.options, fetch: callerFetch(caller, made.options.fetch) });
	};
}

/** Change a JSON configuration file in place, keeping what is not touched (including ${NAME} placeholders). */
export function editJson(file: string, change: (json: any) => void): void {
	const json = JSON.parse(fs.readFileSync(file, "utf8"));
	change(json);
	const mode = fs.statSync(file).mode & 0o777;
	// Whole or not at all: a reader (a UI, the daemon) never sees the file half written. (pine's home, which no agent writes.)
	const tmp = `${file}.${process.pid}.tmp`;
	fs.writeFileSync(tmp, `${JSON.stringify(json, null, 2)}\n`, { mode });
	fs.renameSync(tmp, file);
}

const fileFor = (cfg: PineConfig, agentId?: string) => (agentId ? path.join(cfg.agents[agentId].dir, "agent.json") : path.join(cfg.home, "pine.json"));

export function validateServer(cfg: PineConfig, name: string, server: McpServerConfig, agentId?: string): void {
	if (!/^[A-Za-z0-9_-]{1,40}$/.test(name)) throw new Error(`"${name}" is not a usable server name (letters, digits, - and _)`);
	if (agentId && !cfg.agents[agentId]) throw new Error(`unknown agent "${agentId}"`);
	if (!server.url && !server.command && !server.pine) throw new Error("an MCP server needs a url, a command, or the name of a bundled server");
	if (server.url) {
		let url: URL;
		try {
			url = new URL(server.url);
		} catch {
			throw new Error(`"${server.url}" is not a valid URL`);
		}
		if (url.protocol !== "https:" && !(url.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname))) throw new Error("a remote MCP server must use https");
	}
}

/**
 * A command line as its program and arguments. No shell reads it, so what only a shell would act
 * on is refused instead of being handed to the program as text.
 */
export function splitCommand(line: string): string[] {
	const out: string[] = [];
	let cur = "";
	let quote = "";
	let open = false;
	for (const ch of line.trim()) {
		if (quote) {
			if (ch === quote) quote = "";
			else cur += ch;
		} else if (ch === '"' || ch === "'") {
			quote = ch;
			open = true;
		} else if (/\s/.test(ch)) {
			if (cur || open) out.push(cur);
			cur = "";
			open = false;
		} else if ("|&;<>`$()".includes(ch)) throw new Error(`a server is one program with arguments. "${ch}" means something to a shell only, and no shell runs this; leave it out`);
		else cur += ch;
	}
	if (quote) throw new Error("a quote in the command is not closed");
	if (cur || open) out.push(cur);
	return out;
}

/**
 * Add or replace an MCP server: in pine.json for everyone, or in one agent's agent.json. The file
 * and the loaded configuration are both updated; sessions pick the server up when they next start.
 */
export function addServer(cfg: PineConfig, name: string, server: McpServerConfig, agentId?: string): void {
	validateServer(cfg, name, server, agentId);
	editJson(fileFor(cfg, agentId), (json) => {
		json.mcp ??= {};
		json.mcp[name] = server;
	});
	(agentId ? cfg.agents[agentId].mcp : cfg.mcp)[name] = server;
}

/** The name under which a key of a server's environment is kept in .env. */
export function mcpEnvName(server: string, agentId: string | undefined, variable: string): string {
	return secretName("MCP", server, agentId, variable);
}

export function removeServer(cfg: PineConfig, name: string, agentId?: string): boolean {
	const target = agentId ? cfg.agents[agentId]?.mcp : cfg.mcp;
	if (!target || !(name in target)) return false;
	const kept: string[] = [];
	editJson(fileFor(cfg, agentId), (json) => {
		// The keys pine put into .env for it go too. One the owner wrote there under a name of their own stays.
		for (const value of Object.values(json.mcp?.[name]?.env ?? {})) {
			const m = typeof value === "string" ? /^\$\{(PINE_MCP_[A-Z0-9_]+)\}$/.exec(value) : null;
			if (m) kept.push(m[1]);
		}
		delete json.mcp?.[name];
		// Nothing is left behind: an empty list of servers is no entry at all.
		if (json.mcp && !Object.keys(json.mcp).length) delete json.mcp;
	});
	unsetEnv(cfg.home, kept);
	delete target[name];
	return true;
}

export interface ServerInfo {
	name: string;
	/** "global", or the id of the agent that owns it. */
	scope: string;
	/** The one conversation of that agent that has it, when it was added for a conversation alone. */
	session?: string;
	/** Agents that end up with it. */
	agents: string[];
	target: string;
	remote: boolean;
	taints: boolean;
	approve: string;
	enabled: boolean;
}

export function listServers(cfg: PineConfig): ServerInfo[] {
	const describe = (s: McpServerConfig) => s.url ?? (s.pine ? `bundled: ${s.pine}` : [s.command, ...(s.args ?? [])].join(" "));
	const out: ServerInfo[] = [];
	for (const [name, s] of Object.entries(cfg.mcp)) {
		const agents = Object.values(cfg.agents).filter((a) => {
			if (name in a.mcp) return false;
			const scope = s.agents ?? ["*"];
			return a.globalMcp === true ? scope.includes("*") || scope.includes(a.id) : Array.isArray(a.globalMcp) && a.globalMcp.includes(name);
		});
		out.push({ name, scope: "global", agents: agents.map((a) => a.id), target: describe(s), remote: Boolean(s.url), taints: mcpTaints(s), approve: s.approve ?? "never", enabled: s.enabled !== false });
	}
	for (const a of Object.values(cfg.agents)) for (const [name, s] of Object.entries(a.mcp)) out.push({ name, scope: a.id, ...(s.session ? { session: s.session } : {}), agents: [a.id], target: describe(s), remote: Boolean(s.url), taints: mcpTaints(s), approve: s.approve ?? "never", enabled: s.enabled !== false });
	return out;
}

export function findServer(cfg: PineConfig, name: string, agentId?: string): McpServerConfig | undefined {
	if (agentId) return cfg.agents[agentId]?.mcp[name];
	return cfg.mcp[name] ?? Object.values(cfg.agents).map((a) => a.mcp[name]).find(Boolean);
}

/**
 * Run pi's own `mcp` command (list, login, logout) for the given servers. pi keeps OAuth tokens per
 * server name and URL in its agent folder; pine points that folder at data/pi, which is where the
 * daemon's sessions look too. The servers are written to a temporary mcp.json there, because the
 * command only knows that file. The daemon's sessions never read that file (see createMcpExtension
 * in agents.ts), so it cannot hand a server to an agent that is not meant to have it.
 */
export function piMcp(cfg: PineConfig, servers: Record<string, McpServerConfig>, args: string[], opts: { capture?: boolean; onOutput?: (text: string) => void } = {}): Promise<{ code: number; out: string }> {
	const dir = path.join(cfg.dataDir, "pi");
	fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
	const file = path.join(dir, "mcp.json");
	const mcpServers = Object.fromEntries(Object.entries(servers).map(([name, s]) => [name, toPiMcp(name, s)]));
	fs.writeFileSync(file, JSON.stringify({ mcpServers }, null, 2), { mode: 0o600 });
	const cli = path.join(path.dirname(fileURLToPath(import.meta.resolve("@earendil-works/pi-coding-agent"))), "bundle", "cli.js");
	return new Promise((resolve) => {
		const child = spawn(process.execPath, [cli, "mcp", ...args], {
			cwd: dir,
			env: { ...process.env, PI_CODING_AGENT_DIR: dir, PI_SKIP_VERSION_CHECK: "1", PI_TELEMETRY: "0" },
			stdio: opts.capture ? ["ignore", "pipe", "pipe"] : "inherit",
		});
		let out = "";
		const take = (d: Buffer) => {
			out += d;
			opts.onOutput?.(d.toString("utf8"));
		};
		child.stdout?.on("data", take);
		child.stderr?.on("data", take);
		const done = (code: number) => {
			fs.rmSync(file, { force: true });
			resolve({ code, out });
		};
		child.on("error", (e) => ((out += e.message), done(1)));
		child.on("close", (code) => done(code ?? 1));
	});
}

/** Connection state of every configured server, as pi reports it ("connected", "needs sign-in", an error). */
export async function serverStates(cfg: PineConfig): Promise<Record<string, string>> {
	const all: Record<string, McpServerConfig> = {};
	for (const a of Object.values(cfg.agents)) Object.assign(all, a.mcp);
	Object.assign(all, cfg.mcp);
	const enabled = Object.fromEntries(Object.entries(all).filter(([, s]) => s.enabled !== false));
	if (!Object.keys(enabled).length) return {};
	const { out } = await piMcp(cfg, enabled, ["list"], { capture: true });
	const states: Record<string, string> = {};
	for (const line of out.split("\n")) {
		const m = line.match(/^([A-Za-z0-9_-]+): (.+?)(?: \([^)]*\))?$/);
		if (m && m[1] in enabled) states[m[1]] = m[2];
	}
	return states;
}
