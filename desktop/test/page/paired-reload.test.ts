// Paired reload workspace-shell hydration, Gate latching, and boot race guards.
// Uses a minimal window.pine stub instead of openPage() because openPage() always starts local/ready
// without a paired: host or synchronous initialState.
import "../support/page-hooks.mjs";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { test, type TestContext } from "node:test";
import type { AppState, ServiceState } from "../../src/bridge.ts";

const PAIRED = "paired:x8Qk2vJp1mZl3nRt5yWb7cDf9gHs0aEu4iOq6eTr2wA";
const OTHER = "paired:Zq8k2vJp1mZl3nRt5yWb7cDf9gHs0aEu4iOq6eTr2wA";
const READY_PAIRED: ServiceState = { status: "ready", mode: "on Studio Mac", started: false, home: "~/.pine", version: "0.23.0", from: "paired", host: PAIRED, label: "Studio Mac" };
const READY_OTHER: ServiceState = { status: "ready", mode: "on Work Mac", started: false, home: "~/.pine", version: "0.23.0", from: "paired", host: OTHER, label: "Work Mac" };
const MAIN_AGENT = { id: "main", name: "Main", workspace: path.join(os.tmpdir(), "ws"), main: true };

let pageLoads = 100_000;

async function until(fn: () => unknown, what: string, ms = 3000): Promise<void> {
	const deadline = Date.now() + ms;
	while (!fn()) {
		if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
		await new Promise((r) => setTimeout(r, 10));
	}
}

function makeAppState(state: ServiceState): AppState {
	return {
		state,
		connected: false,
		prefs: { keepRunning: false, hosts: [PAIRED, OTHER], use: state.host, names: { [PAIRED]: "Studio Mac", [OTHER]: "Work Mac" }, notify: false, updates: false, questionCards: true },
		platform: "web",
		focused: true,
		updates: false,
		versions: { app: "test", electron: "none" },
		local: false,
		canAddHost: true,
		canPair: true,
	};
}

function setupStoreEnv(
	t: TestContext,
	initial: AppState,
	callImpl: (method: string, url: string) => Promise<{ ok: boolean; status: number; data: unknown }>,
	stateImpl?: () => Promise<AppState>,
) {
	const g = globalThis as any;
	const prev = { window: g.window, document: g.document, localStorage: g.localStorage };
	const timers = new Set<NodeJS.Timeout>();
	const listeners = new Set<(s: ServiceState) => void>();
	const quiet = { addEventListener() {}, removeEventListener() {}, dispatchEvent: () => true };
	const map = new Map<string, string>();
	const storage = { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => void map.set(k, v), removeItem: (k: string) => void map.delete(k), clear: () => map.clear() };
	const noop = () => () => {};
	let cur = initial;
	const emit = (s: ServiceState) => {
		cur = { ...cur, state: s };
		for (const fn of listeners) fn(s);
	};
	t.after(() => {
		for (const id of timers) clearInterval(id);
		timers.clear();
		Object.assign(g, prev);
	});
	g.localStorage = storage;
	g.document = { ...quiet, documentElement: { dataset: {}, style: { setProperty() {}, removeProperty() {} }, classList: { toggle() {} } }, title: "" };
	g.window = {
		...quiet,
		localStorage: storage,
		matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
		setInterval: (fn: (...a: unknown[]) => void, ms?: number, ...args: unknown[]) => {
			const id = setInterval(fn, ms, ...args);
			id.unref?.();
			timers.add(id);
			return id;
		},
		clearInterval: (id: NodeJS.Timeout) => (timers.delete(id), clearInterval(id)),
		pine: {
			initialState: initial,
			state: stateImpl ?? (async () => cur),
			ready: () => {},
			badge: async () => {},
			notify: async () => {},
			call: callImpl,
			onService: (fn: (s: ServiceState) => void) => (listeners.add(fn), () => void listeners.delete(fn)),
			onEvents: noop,
			onConnection: noop,
			onMenu: noop,
			onFocus: noop,
			onTermRun: noop,
			onInitLine: noop,
			disconnect: async () => {
				cur = { ...cur, prefs: { ...cur.prefs, use: undefined } };
				emit({ status: "error", kind: "ssh", message: "No machine." });
				return cur.prefs;
			},
			use: async (host?: string) => emit({ status: "starting", host }),
		},
	};
	return {
		emit,
		loadStore: async () => ((await import(`../../src/model.ts?page=${++pageLoads}`)) as typeof import("../../src/model.ts")).store,
	};
}

function okDaemon(agents: unknown[] = [MAIN_AGENT]) {
	return async (_method: string, url: string) => {
		if (url === "/agents") return { ok: true, status: 200, data: agents };
		if (url === "/ui/tabs") return { ok: true, status: 200, data: { tabs: [], active: 0, code: false } };
		return { ok: false, status: 404, data: {} };
	};
}

test("paired reload hydrates into the workspace shell, holds skeletons through tab restore, preserves open Settings, and keeps waitingForDaemon false during mid-session reconnects", async (t) => {
	let releaseTabs!: () => void;
	const tabsHeld = new Promise<void>((r) => (releaseTabs = r));
	const env = setupStoreEnv(t, makeAppState({ status: "starting", host: PAIRED }), async (method, url) => {
		if (url === "/ui/tabs") {
			await tabsHeld;
			return { ok: true, status: 200, data: { tabs: [], active: 0, code: false } };
		}
		return okDaemon()(method, url);
	});
	const s = await env.loadStore();

	// Synchronous frame-1 hydration from initialState.
	assert.equal(s.stateRead, true);
	assert.equal(s.stayInGate, false);
	assert.equal(s.connecting, true);
	assert.equal(s.waitingForDaemon, true);
	assert.equal(s.loadingWorkspace, true);

	await s.boot();
	assert.equal(s.connecting, true);
	assert.equal(s.waitingForDaemon, true);
	assert.equal(s.loadingWorkspace, true);

	// Daemon-backed actions are no-ops while waiting; Settings opens Environments without overwriting saved section.
	s.section = "models";
	await s.newConversation();
	s.openFiles();
	s.openManual();
	await s.openEvents();
	assert.equal(s.tabs.length, 0);
	s.openSettings();
	assert.equal(s.active?.kind, "settings");
	assert.equal(s.settingsSection, "environments");
	assert.equal(s.section, "models", "saved Settings section must not be overwritten while waiting");

	// Close Settings before connecting to prove closing leaves saved section intact; then reopen to verify Settings survives restore.
	s.closeTab(s.active!);
	assert.equal(s.section, "models");
	s.openSettings();
	const waitingSettings = s.active;
	assert.equal(waitingSettings?.kind, "settings");

	// Agents load while /ui/tabs is still in flight: waitingForDaemon turns false (sidebar can populate),
	// loadingWorkspace stays true (newConversation stays disabled), and the open Settings tab stays mounted
	// on Environments without bouncing to the saved section; navigating Settings mid-restore survives restore.
	env.emit(READY_PAIRED);
	await until(() => s.agents.length === 1, "agents loaded while tabs still restoring");
	assert.equal(s.waitingForDaemon, false);
	assert.equal(s.loadingWorkspace, true, "room remains in loadingWorkspace while /ui/tabs is held");
	assert.equal(s.active, waitingSettings, "Settings tab stays active and mounted while /ui/tabs is held");
	assert.equal(s.tabs.includes(waitingSettings!), true, "Settings tab stays in the tab row during restore");
	assert.equal(s.settingsSection, "environments", "Settings section stays on Environments while /ui/tabs is held");
	assert.equal(s.section, "models", "saved Settings section stays untouched while /ui/tabs is held");
	// Also test opening Settings fresh mid-restore (e.g. clicking "Agent settings" once sidebar agents appear).
	s.closeTab(waitingSettings!);
	s.openSettings("agents", "main");
	const midRestoreSettings = s.active;
	assert.equal(midRestoreSettings?.kind, "settings");
	assert.equal(s.settingsSection, "agents", "mid-restore openSettings takes effect immediately");
	assert.equal(s.settingsAgent, "main");
	const tabsDuringRestore = s.tabs.length;
	await s.newConversation();
	assert.equal(s.tabs.length, tabsDuringRestore, "newConversation remains disabled during tab restore");

	// Finish tab restore: workspace opens, main chat tab is also restored, and Settings stays in front at the chosen section and agent.
	releaseTabs();
	await until(() => s.opened && s.agents.length === 1, "workspace to open");
	assert.equal(s.connecting, false);
	assert.equal(s.waitingForDaemon, false);
	assert.equal(s.loadingWorkspace, false);
	assert.equal(s.active, midRestoreSettings, "Settings tab opened mid-restore stays active without remounting");
	assert.equal(s.tabs.some((t) => t.kind === "chat"), true, "default chat tab still restores alongside kept Settings");
	assert.equal(s.settingsSection, "agents", "mid-restore Settings section survives restore");
	assert.equal(s.settingsAgent, "main", "mid-restore Settings agent survives restore");

	// Mid-session reconnect: connecting becomes true, but waitingForDaemon and loadingWorkspace stay false so loaded views are not blanked.
	env.emit({ status: "starting", host: PAIRED });
	assert.equal(s.connecting, true);
	assert.equal(s.waitingForDaemon, false);
	assert.equal(s.loadingWorkspace, false);
});

test("unreachable errors, failed agent loads, and empty agent lists latch stayInGate across retries until a workspace opens", async (t) => {
	let agentsReply: { ok: boolean; status: number; data: unknown } = { ok: false, status: 500, data: { error: "daemon busy" } };
	const env = setupStoreEnv(t, makeAppState({ status: "starting", host: PAIRED }), async (method, url) => {
		if (url === "/agents") return agentsReply;
		return okDaemon()(method, url);
	});
	const s = await env.loadStore();
	await s.boot();

	// Unreachable error latches Gate; retry does not bounce back to workspace shell.
	env.emit({ status: "error", kind: "ssh", host: PAIRED, message: "Could not reach Studio Mac." });
	assert.equal(s.stayInGate, true);
	assert.equal(s.connecting, false);
	env.emit({ status: "starting", host: PAIRED });
	assert.equal(s.stayInGate, true);
	assert.equal(s.connecting, false);

	// Failed /agents load keeps Gate latched.
	env.emit(READY_PAIRED);
	await until(() => Boolean(s.loadError), "agent load error");
	assert.equal(s.stayInGate, true);
	assert.equal(s.connecting, false);

	// Empty /agents list also keeps Gate latched.
	agentsReply = { ok: true, status: 200, data: [] };
	env.emit({ status: "starting", host: PAIRED });
	env.emit(READY_PAIRED);
	await until(() => s.loadError?.includes("no agents"), "empty agents error");
	assert.equal(s.stayInGate, true);
	assert.equal(s.connecting, false);

	// Once agents succeed, stayInGate clears and the workspace opens.
	agentsReply = { ok: true, status: 200, data: [MAIN_AGENT] };
	env.emit({ status: "starting", host: PAIRED });
	env.emit(READY_PAIRED);
	await until(() => s.opened && !s.stayInGate, "workspace to open after recovery");
	assert.equal(s.stayInGate, false);
	assert.equal(s.waitingForDaemon, false);
});

test("disconnecting returns to Gate, pairing clears stayInGate, and switching machines resets waitingForDaemon", async (t) => {
	const env = setupStoreEnv(t, makeAppState({ status: "starting", host: PAIRED }), okDaemon());
	const s = await env.loadStore();
	await s.boot();

	// Disconnecting while connecting lands back on Gate.
	await s.disconnect();
	assert.equal(s.stayInGate, true);
	assert.equal(s.connecting, false);

	// Completing a fresh pairing clears stayInGate and opens the workspace.
	env.emit({ status: "starting", pairing: { code: "1234", name: "Phone", computer: "Studio Mac" } });
	env.emit(READY_PAIRED);
	await until(() => s.opened && !s.stayInGate, "paired workspace to open");
	assert.equal(s.stayInGate, false);

	// Switching to another machine resets agents/opened so waitingForDaemon shows workspace skeletons until ready.
	await s.useMachine(OTHER);
	assert.equal(s.opened, false);
	assert.equal(s.agents.length, 0);
	assert.equal(s.waitingForDaemon, true);
	env.emit(READY_OTHER);
	await until(() => s.opened && s.service.host === OTHER, "switched workspace to open");
	assert.equal(s.waitingForDaemon, false);
});

test("boot does not clobber a live service event arriving while bridge.state() is in flight", async (t) => {
	let resolveState!: (s: AppState) => void;
	const pendingState = new Promise<AppState>((r) => (resolveState = r));
	const initial = makeAppState({ status: "starting", host: PAIRED });
	const env = setupStoreEnv(t, initial, okDaemon(), () => pendingState);
	const s = await env.loadStore();

	const booting = s.boot();
	env.emit(READY_PAIRED);
	resolveState(initial);
	await booting;

	await until(() => s.opened && s.agents.length === 1, "live ready service to stay intact");
	assert.equal(s.service.status, "ready");
});
