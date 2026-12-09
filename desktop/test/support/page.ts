// The page without a window: its store (src/model.ts) and everything the store drives, in plain
// Node, on a real pine of the test's own with the scripted model server. What the page does is
// decided in the store; a component draws what the store holds. So a test that says "the message
// is answered", "the approval is asked and goes away with a yes", "the text is back in the input
// after a take-back" asks the store, and no rewording, restyling or rearranging of the page
// touches it. Nothing here starts Electron or a browser: it runs on every system, in a second.
//
//   const p = await openPage({ agents: { main: {} } });
//   await p.store.submit(p.tab(), "hello");
//   await p.until(() => p.answers().length === 1, "the answer");
//   await p.close();
//
// The bridge is what the app's main process is to the page (electron/main.ts), made of the same
// module that makes its calls (electron/daemon.ts): control API calls with the token, the live
// events in batches. What only the app has (windows, menus, a terminal, updates) is left out, as
// the page's own stand-in for a browser leaves it out (src/preview-bridge.ts), and what the page
// asks the world outside for (an address opened, a notification) is noted in `outside`.
//
// Every page is a module graph of its own (page-hooks.mjs), so a test starts from nothing:
// no test needs what another one left, and a failure fails one test.
import "./page-hooks.mjs";
import { harness, type Harness, PATIENCE } from "../../../test/support/harness.ts";
import { callDaemon, type Daemon, followEvents } from "../../electron/daemon.ts";
import { cleanWindowLayout, sidebarOf, type EnvSidebar, type WindowLayout } from "../../electron/window-layout.ts";
import type { AppState, LocalDaemon, PageBridge, Prefs, WindowAppearanceSupport } from "../../src/bridge.ts";
import { isLocalHome, localHomeLabel } from "../../src/machines.ts";
import type { Store, Tab } from "../../src/model.ts";
import type { Said } from "./toast-stub.ts";

type Spec = Parameters<typeof harness>[0];

export interface Page {
	/** The pine the page talks to: its home, its scripted model, its daemon. */
	h: Harness;
	store: Store;
	/** The page's calls of the control API (src/api.ts), for what a test sets up or reads beside the store. */
	api: typeof import("../../src/api.ts").api;
	/**
	 * Another module of the page (desktop/src), as this page has it: the one that shares this page's store.
	 * `const { runSlash } = await p.load<typeof import("../../src/commands.ts")>("commands.ts")`.
	 */
	load<T>(module: string): Promise<T>;
	/** The window came to the front (true) or went behind (false), as the app tells the page. */
	focus(on: boolean): void;
	/** Cuts the live event stream (simulating sleep or a dropped connection) until `resumeStream()`. */
	dropStream(): void;
	/** Resumes the live event stream after `dropStream()`. */
	resumeStream(): void;
	/** The toasts that are open. */
	toasts: Said[];
	/** What the page asked of the world outside itself, in order. */
	outside: Array<{ what: "open" | "notify" | "badge" | "reveal"; args: unknown[] }>;
	/** The preferences the app keeps for the page, as they are now. */
	prefs(): Prefs;
	/** The last window layout snapshot saved via `bridge.windowLayout` (when `desktopLayout: true`). */
	windowLayout(): WindowLayout | undefined;
	/** The tab in front; fails when there is none. */
	tab(): Tab;
	/** The answers in a tab (the one in front without one), as their text. */
	answers(tab?: Tab): string[];
	/** Waits for something to be so. Says `what` did not come, and what the tab in front holds instead. */
	until(fn: () => unknown, what: string, ms?: number): Promise<void>;
	/** The owner's hand in another UI, or the test's setup: a call of the control API that is not the page's. */
	call(method: "GET" | "POST", url: string, body?: unknown): Promise<any>;
	/**
	 * The page loaded anew, as after the app was closed and opened again: a new page on the same pine,
	 * with what the app and the browser kept (preferences, local storage). This one is over; use the one
	 * returned. (Closing this one afterwards closes the one that took its place, so a `t.after` set up before the reload still ends everything.)
	 */
	reload(): Promise<Page>;
	/** Ends the page and its pine. */
	close(): Promise<void>;
}

let pages = 0;
const open = new Set<Page>();

/** What a browser gives a page and Node does not, as far as the store asks for it. */
function world(wide: boolean, kept = new Map<string, string>()) {
	const timers = new Set<NodeJS.Timeout>();
	const later =
		(set: typeof setTimeout | typeof setInterval) =>
		(fn: (...a: unknown[]) => void, ms?: number, ...args: unknown[]) => {
			const t = set(fn, ms, ...args);
			t.unref?.();
			timers.add(t);
			return t;
		};
	const quiet = { addEventListener() {}, removeEventListener() {}, dispatchEvent: () => true };
	const storage = {
		getItem: (k: string) => kept.get(k) ?? null,
		setItem: (k: string, v: string) => void kept.set(k, String(v)),
		removeItem: (k: string) => void kept.delete(k),
		clear: () => kept.clear(),
	};
	const props = new Map<string, string>();
	const style = {
		setProperty: (k: string, v: string) => void props.set(k, v),
		removeProperty: (k: string) => void props.delete(k),
		getPropertyValue: (k: string) => props.get(k) ?? "",
	};
	const element = () => ({ dataset: {} as Record<string, string>, style, classList: { add() {}, remove() {}, toggle() {}, contains: () => false }, setAttribute() {}, removeAttribute() {}, getAttribute: () => null, querySelector: () => null, querySelectorAll: () => [], appendChild() {}, remove() {}, ...quiet });
	const document = { documentElement: element(), body: element(), head: element(), hasFocus: () => true, visibilityState: "visible", activeElement: null, title: "", createElement: element, querySelector: () => null, querySelectorAll: () => [], getElementById: () => null, getSelection: () => null, ...quiet };
	const own = {
		...quiet,
		document,
		localStorage: storage,
		sessionStorage: storage,
		matchMedia: () => ({ matches: wide, ...quiet, addListener() {}, removeListener() {} }),
		setTimeout: later(setTimeout),
		setInterval: later(setInterval),
		requestAnimationFrame: (fn: (t: number) => void) => later(setTimeout)(() => fn(Date.now()), 0),
		cancelAnimationFrame: (t: NodeJS.Timeout) => clearTimeout(t),
		getSelection: () => null,
		location: { href: "pine://page/", origin: "pine://page", hash: "", search: "", pathname: "/" },
		innerWidth: wide ? 1280 : 360,
		innerHeight: 800,
		devicePixelRatio: 1,
	} as Record<string, unknown>;
	// Everything else a page finds on `window` is what Node has as a global (fetch, clearTimeout, URL...).
	const window = new Proxy(own, { get: (t, k) => (k in t ? t[k as string] : (globalThis as any)[k]), has: (t, k) => k in t || k in globalThis });
	return {
		window,
		document,
		storage,
		kept,
		end: () => {
			for (const t of timers) clearTimeout(t);
			timers.clear();
		},
	};
}

/**
 * A page on a pine of its own. `spec` is what `harness()` takes (the agents, pine.json, files);
 * `prefs` what the app has kept for the page; `platform` the system the page is told it runs on,
 * which is the same on every system a test runs on unless the test is about that; `narrow` a
 * window too narrow for groups side by side.
 */
type Options = {
	prefs?: Partial<Prefs>;
	platform?: string;
	narrow?: boolean;
	boot?: boolean;
	/** Emulates Electron's `bridge.windowLayout` persistence across `reload()`. */
	desktopLayout?: boolean;
	windowLayout?: WindowLayout;
	/** Desktop-only: initial per-environment sidebar configs persisted across `reload()`. */
	envSidebars?: Record<string, EnvSidebar>;
	/** Additional real pine harnesses reachable via `useMachine(host)` (e.g. `{ studio: otherHarness }`). */
	hosts?: Record<string, Harness>;
	/** Initial active environment host (e.g. `"studio"`). */
	host?: string;
	/** Desktop-only: window backdrop translucency capability exposed by `bridge.state()`. */
	windowAppearance?: WindowAppearanceSupport;
	/** Desktop-only: other local daemons returned by `bridge.localDaemons()`. */
	localDaemons?: LocalDaemon[];
	/** Variables of the environment the daemon reads (the ones that exist for tests: PINE_LOGIN_STAND_IN, PINE_LOCAL_PORTS...), set before it starts and put back when the page closes. */
	env?: Record<string, string>;
};

export async function openPage(spec: Spec & Options): Promise<Page> {
	const before = Object.fromEntries(Object.keys(spec.env ?? {}).map((k) => [k, process.env[k]]));
	Object.assign(process.env, spec.env ?? {});
	const putBack = () => {
		for (const [k, v] of Object.entries(before)) v === undefined ? delete process.env[k] : (process.env[k] = v);
	};
	try {
		const h = await harness({ ...spec, pine: { ...(spec.pine ?? {}), http: { port: 0 } } });
		const close = h.close;
		h.close = async () => {
			await close();
			putBack();
		};
		return await attach(h, spec);
	} catch (e) {
		putBack();
		throw e;
	}
}

async function attach(h: Harness, spec: Options, storage?: Map<string, string>): Promise<Page> {
	const toDaemon = (target: Harness): Daemon => ({ base: `http://127.0.0.1:${target.pine.http!.port}`, token: target.pine.token });
	const primaryDaemon: Daemon = toDaemon(h);
	const hostDaemons = new Map<string, { daemon: Daemon; home: string }>(Object.entries(spec.hosts ?? {}).map(([host, target]) => [host, { daemon: toDaemon(target), home: target.home }]));
	const w = world(!spec.narrow, storage);
	const g = globalThis as any;
	g.window = w.window;
	g.document = w.document;
	g.localStorage = w.storage;
	g.__PINE_PREVIEW__ = false;

	type Listener = (...args: any[]) => void;
	const listeners = { service: new Set<Listener>(), events: new Set<Listener>(), connection: new Set<Listener>(), focus: new Set<Listener>(), menu: new Set<Listener>() };
	const on = (set: Set<Listener>) => (fn: Listener) => (set.add(fn), () => void set.delete(fn));
	const never = () => () => undefined;
	const outside: Page["outside"] = [];
	const note =
		(what: Page["outside"][number]["what"]) =>
		async (...args: unknown[]) =>
			void outside.push({ what, args });
	let prefs = { keepRunning: false, hosts: [], notify: false, updates: false, questionCards: true, worktreeByDefault: true, worktreeNudges: true, sidebarLayout: "curved", ...(spec.prefs ?? {}) } as Prefs;
	let savedLayout: WindowLayout | undefined = spec.windowLayout ? cleanWindowLayout(spec.windowLayout) : undefined;
	const envSidebars: Record<string, EnvSidebar> = { ...(spec.envSidebars ?? {}) };
	let currentHost: string | undefined = spec.host;
	const currentDaemon = (): Daemon => (currentHost ? hostDaemons.get(currentHost)?.daemon : undefined) ?? primaryDaemon;
	const state = () => ({
		status: "ready" as const,
		mode: "attached",
		started: false,
		home: currentHost ? (hostDaemons.get(currentHost)?.home ?? (isLocalHome(currentHost) ? currentHost.slice("local:".length) : h.home)) : h.home,
		version: "0.0.0-test",
		from: "a test",
		...(currentHost ? { host: currentHost, label: isLocalHome(currentHost) ? localHomeLabel(currentHost) : currentHost } : {}),
	});
	let following = new AbortController();
	let up = false;
	const startStream = () => {
		following.abort();
		const stream = (following = new AbortController());
		followEvents(currentDaemon(), stream.signal, {
			batch: (events) => {
				if (stream !== following) return;
				listeners.events.forEach((fn) => fn(events));
			},
			connection: (now) => {
				if (stream !== following) return;
				up = now;
				listeners.connection.forEach((fn) => fn(now));
			},
		});
	};
	const notHere = (what: string) => async () => {
		throw new Error(`${what} is in the Pine app only.`);
	};

	// What the page's own stand-in for a browser is (src/preview-bridge.ts), with the daemon asked directly.
	const bridge: Omit<PageBridge, "termFocus"> & { termFocus: () => undefined } = {
		state: async (): Promise<AppState> => ({
			state: state(),
			connected: up,
			home: h.home,
			prefs: { ...prefs },
			...(savedLayout ? { windowLayout: savedLayout } : {}),
			...(spec.desktopLayout && Object.keys(envSidebars).length ? { envSidebars: { ...envSidebars } } : {}),
			...(spec.windowAppearance ? { windowAppearance: spec.windowAppearance } : {}),
			platform: spec.platform ?? "darwin",
			focused: true,
			updates: false,
			versions: { app: "test", electron: "none" },
		}),
		...(spec.desktopLayout
			? {
					windowLayout: async (raw: WindowLayout) => {
						const cleaned = cleanWindowLayout(raw);
						if (!cleaned || (cleaned.host ?? "") !== (currentHost ?? "")) return;
						savedLayout = cleaned;
						envSidebars[currentHost ?? ""] = sidebarOf(cleaned);
						await callDaemon(currentDaemon(), "POST", "/ui/tabs", { tabs: cleaned.tabs, active: cleaned.active, code: cleaned.code === true }).catch(() => {});
					},
				}
			: {}),
		ready: () => startStream(),
		call: (method: "GET" | "POST", url: string, body?: unknown) => callDaemon(currentDaemon(), method, url, body),
		retry: async () => listeners.service.forEach((fn) => fn(state())),
		update: async () => undefined,
		restart: notHere("Starting pine again"),
		init: async () => 1,
		browserInstall: async () => 1,
		prefs: async (change: Record<string, unknown>) => (prefs = { ...prefs, ...change } as Prefs),
		use: async (host?: string) => {
			if (host && !isLocalHome(host) && !hostDaemons.has(host)) throw new Error("Other machines are in the Pine app only.");
			if (spec.desktopLayout && savedLayout) envSidebars[currentHost ?? ""] = sidebarOf(savedLayout);
			currentHost = host;
			if (spec.desktopLayout) savedLayout = undefined;
			listeners.service.forEach((fn) => fn(state()));
		},
		localDaemons: async () => spec.localDaemons ?? [],
		addHost: async (raw: string) => {
			if (!isLocalHome(raw)) throw new Error("Another machine is in the Pine app only.");
			if (!prefs.hosts.includes(raw)) prefs = { ...prefs, hosts: [...prefs.hosts, raw] };
			return { ...prefs };
		},
		forgetHost: async (host: string) => {
			prefs = { ...prefs, hosts: prefs.hosts.filter((x) => x !== host) };
			delete envSidebars[host];
			return { ...prefs };
		},
		pickFolder: async () => undefined,
		saveText: async (name: string) => name,
		open: note("open"),
		reveal: note("reveal"),
		notify: note("notify"),
		badge: note("badge"),
		command: async () => ({ state: "unavailable", text: "" }),
		voiceStart: notHere("Dictation"),
		voiceStop: async () => {},
		pathOf: () => "",
		termOpen: notHere("The terminal"),
		termWrite: async () => {},
		termRun: async () => ({ reports: false }),
		termResize: async () => {},
		termClose: async () => {},
		termFocus: () => undefined,
		onTermData: never,
		onTermExit: never,
		onTermRun: never,
		onService: on(listeners.service),
		onEvents: on(listeners.events),
		onConnection: on(listeners.connection),
		onMenu: on(listeners.menu),
		onFocus: on(listeners.focus),
		onInitLine: never,
		onVoice: never,
	} as any;
	(w.window as any).pine = bridge;

	const n = ++pages;
	const { store } = (await import(`../../src/model.ts?page=${n}`)) as typeof import("../../src/model.ts");
	const { api } = (await import(`../../src/api.ts?page=${n}`)) as typeof import("../../src/api.ts");
	const { said } = (await import(`./toast-stub.ts?page=${n}`)) as typeof import("./toast-stub.ts");

	/** The page that took this one's place (`reload`). */
	let next: Page | undefined;
	const page: Page = {
		h,
		store,
		api,
		load: (module) => import(`../../src/${module}?page=${n}`),
		focus: (now) => listeners.focus.forEach((fn) => fn(now)),
		dropStream: () => {
			following.abort();
			if (up) {
				up = false;
				listeners.connection.forEach((fn) => fn(false));
			}
		},
		resumeStream: () => startStream(),
		toasts: said,
		outside,
		prefs: () => ({ ...prefs }),
		windowLayout: () => savedLayout,
		tab: () => {
			if (!store.active) throw new Error(`no tab is in front (tabs: ${store.tabs.map((t) => `${t.agent}/${t.session}`).join(", ") || "none"})`);
			return store.active;
		},
		answers: (tab = store.active) => (tab?.items ?? []).flatMap((i) => (i.t === "answer" && !i.live ? [i.text] : [])),
		until: async (fn, what, ms = 10_000) => {
			const end = Date.now() + ms * PATIENCE;
			for (;;) {
				let last: unknown;
				try {
					if (await fn()) return;
				} catch (e) {
					last = e;
				}
				if (Date.now() > end) {
					const t = store.active;
					throw new Error(`${what} did not come. ${last instanceof Error ? `(${last.message}) ` : ""}In front: ${t ? `${t.agent}/${t.session}, busy ${t.busy}, items ${JSON.stringify(t.items.map((i) => i.t))}` : "no tab"}; service ${store.service.status}; toasts ${JSON.stringify(said.map((s) => s.description))}`);
				}
				await new Promise((r) => setTimeout(r, 15));
			}
		},
		call: async (method, url, body) => {
			const res = await callDaemon(currentDaemon(), method, url, body);
			if (!res.ok) throw new Error(`${method} ${url}: ${res.status} ${JSON.stringify(res.data)}`);
			return res.data;
		},
		reload: async () => {
			open.delete(page);
			following.abort();
			w.end();
			next = await attach(h, { ...spec, prefs, host: currentHost, ...(spec.desktopLayout ? { windowLayout: savedLayout, envSidebars: { ...envSidebars } } : {}) }, w.kept);
			return next;
		},
		close: async () => {
			if (next) return next.close();
			if (!open.delete(page)) return;
			following.abort();
			w.end();
			await h.close();
		},
	};
	open.add(page);
	if (spec.boot !== false) {
		await store.boot();
		// With the conversation in front read from its record: a message sent into a tab that is still being filled is another case, for the test that is about it.
		await page.until(() => store.opened && store.agents.length > 0 && (!store.active || store.active.kind !== "chat" || store.active.loaded), "the page's start (its agents, its tabs, and what was said in the one in front)");
	}
	return page;
}
