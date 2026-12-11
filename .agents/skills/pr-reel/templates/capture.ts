// Template capture harness for Pine PR demo reels.
//
// Copy into `<repo>/reel/<slug>/capture.ts`, customize the seeded threads and `recordShot` beats
// for your feature, then run from the repo root:
//   node reel/<slug>/capture.ts --film-dir reel/<slug> --theme tokyo-night
import { execFileSync, spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

const args = process.argv.slice(2);
const flag = (name: string, fallback: string) => {
	const i = args.indexOf(`--${name}`);
	return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};

const REPO = path.resolve(flag("repo", process.cwd()));
const FILM_DIR = path.resolve(flag("film-dir", path.join(REPO, "reel", "demo")));
const THEME = flag("theme", "tokyo-night");
const PREVIEW_PORT = Number(flag("preview-port", "6035"));
const CDP_PORT = Number(flag("cdp-port", "9241"));

const { startMock } = await import(pathToFileURL(path.join(REPO, "baseline", "tests", "mock.mjs")).href);
const { callDaemon } = await import(pathToFileURL(path.join(REPO, "desktop", "electron", "daemon.ts")).href);
const { connect } = await import(pathToFileURL(path.join(REPO, "desktop", "electron", "service.ts")).href);

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const write = (file: string, content: string) => {
	fs.mkdirSync(path.dirname(file), { recursive: true });
	fs.writeFileSync(file, content);
};

/** Resolves a macOS `.app` bundle path to its inner Chrome for Testing executable. */
function resolveChromeBinary(p: string): string {
	if (process.platform === "darwin" && p.endsWith(".app")) {
		const inner = path.join(p, "Contents", "MacOS", "Google Chrome for Testing");
		if (fs.existsSync(inner)) return inner;
	}
	return p;
}

/** Locates Chrome for Testing executable (PINE_REEL_CHROME env var or Playwright Chromium cache). */
function findChromeForTesting(): string {
	if (process.env.PINE_REEL_CHROME && fs.existsSync(process.env.PINE_REEL_CHROME)) {
		return resolveChromeBinary(process.env.PINE_REEL_CHROME);
	}
	const cacheBase =
		process.platform === "darwin"
			? path.join(os.homedir(), "Library", "Caches", "ms-playwright")
			: path.join(os.homedir(), ".cache", "ms-playwright");
	if (fs.existsSync(cacheBase)) {
		const dirs = fs
			.readdirSync(cacheBase)
			.filter((d) => d.startsWith("chromium-"))
			.sort()
			.reverse();
		for (const d of dirs) {
			const candidates =
				process.platform === "darwin"
					? [
							path.join(cacheBase, d, "chrome-mac-arm64", "Google Chrome for Testing.app", "Contents", "MacOS", "Google Chrome for Testing"),
							path.join(cacheBase, d, "chrome-mac-x64", "Google Chrome for Testing.app", "Contents", "MacOS", "Google Chrome for Testing"),
						]
					: [path.join(cacheBase, d, "chrome-linux", "chrome")];
			for (const c of candidates) {
				if (fs.existsSync(c)) return c;
			}
		}
	}
	throw new Error("Chrome for Testing not found. Set PINE_REEL_CHROME or install Playwright Chromium.");
}

const REPLIES: Array<{ match: RegExp; text: string }> = [
	{
		match: /staging TLS certs/i,
		text: "All 4 staging certificates on `eu-west-edge` are valid through July; ACME renewal cron is healthy.",
	},
	{
		match: /full test suite/i,
		text: "All unit and desktop tests pass — stabilized the reconnect timer flake in `test/sse.test.ts`.",
	},
	{
		match: /SSE reconnect/i,
		text: "Added jittered exponential backoff (`250ms` -> `8s`) on EventSource reconnect.",
	},
];

const mock = await startMock({
	strip: /<pine-note>[\s\S]*?<\/pine-note>\s*/g,
	pick({ user }: { user: string }) {
		for (const r of REPLIES) {
			if (r.match.test(user)) return [{ text: r.text }];
		}
		return [{ text: "Done — workspace checks are green." }];
	},
	withoutTools({ user }: { user: string }) {
		if (/TLS/i.test(user)) return "Release checklist";
		if (/SSE/i.test(user)) return "SSE reconnect backoff";
		return "Release checklist";
	},
});

const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "pine-reel-home-")));
const projectsDir = `${home}-projects`;
const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), "pine-reel-cft-"));

const makeRepo = (name: string) => {
	const dir = path.join(projectsDir, name);
	write(path.join(dir, "README.md"), `# ${name}\n`);
	write(path.join(dir, "src", "index.ts"), `export const app = "${name}";\n`);
	const git = (...gitArgs: string[]) =>
		execFileSync("git", ["-c", "user.name=Dev", "-c", "user.email=dev@example.com", "-c", "commit.gpgsign=false", ...gitArgs], {
			cwd: dir,
			stdio: "ignore",
		});
	git("init", "-b", "main");
	git("add", ".");
	git("commit", "-m", `Initial commit for ${name}`);
	return dir;
};

const apiRepo = makeRepo("acme-api");
const pineRepo = makeRepo("pine");

write(
	path.join(home, "models.json"),
	JSON.stringify({
		providers: {
			anthropic: {
				name: "Anthropic",
				baseUrl: mock.baseUrl,
				api: "openai-completions",
				apiKey: "sk-reel",
				models: [
					{
						id: "claude-sonnet-4-6",
						name: "Claude Sonnet 4.6",
						contextWindow: 200000,
						maxTokens: 8192,
						input: ["text", "image"],
						cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
					},
				],
			},
		},
	}),
);

write(
	path.join(home, "pine.json"),
	JSON.stringify(
		{
			http: { host: "127.0.0.1", port: 0 },
			main: "main",
			defaults: { model: "anthropic/claude-sonnet-4-6", mode: "auto", introduce: false },
			ui: { theme: THEME },
			security: { askAccess: false },
		},
		null,
		2,
	),
);

for (const a of [
	{ id: "main", color: "#7aa2f7", purpose: "Coordinates coding, reviews, and releases." },
	{ id: "dev", color: "#9ece6a", purpose: "Implements features, writes tests, and opens PRs." },
	{ id: "ops", color: "#e0af68", purpose: "Manages deployments, certificates, and observability." },
]) {
	write(path.join(home, "agents", a.id, "agent.json"), JSON.stringify({ color: a.color }));
	write(path.join(home, "agents", a.id, "workspace", "AGENTS.md"), `${a.purpose}\n`);
}

let service: any;
let previewProc: ReturnType<typeof spawn> | undefined;
let browserProc: ReturnType<typeof spawn> | undefined;
let ws: WebSocket | undefined;

try {
	service = await connect(
		{ argv: [process.execPath, path.join(REPO, "bin", "pine.js")], env: { ...process.env }, from: "pr-reel" },
		{ home, keep: false },
	);

	const call = async (url: string, body: unknown) => {
		const res = await callDaemon(service, "POST", url, body);
		if (!res.ok) throw new Error(`${url}: ${JSON.stringify(res.data)}`);
		return res.data;
	};

	for (const group of ["Acme API", "Pine"]) {
		await call("/agents/main/groups", { action: "add", name: group });
	}

	const convs = [
		{ session: "sse-reconnect", group: "Pine", folder: pineRepo, prompts: ["Fix SSE reconnect backoff after sleep"] },
		{
			session: "release-check",
			group: "Acme API",
			folder: apiRepo,
			pinned: true,
			prompts: ["Check staging TLS certs before Friday", "Run the full test suite and fix any flaky specs"],
		},
	];

	for (const c of convs) {
		await call("/agents/main/folder", { session: c.session, folder: c.folder });
		for (const prompt of c.prompts) {
			await call("/agents/main/prompt", { session: c.session, prompt, wait: true });
		}
		await call("/agents/main/group", { session: c.session, group: c.group });
		if (c.pinned) await call("/agents/main/pin", { session: c.session, pinned: true });
	}

	previewProc = spawn(process.execPath, [path.join(REPO, "desktop", "scripts", "preview.ts"), "--home", home], {
		cwd: path.join(REPO, "desktop"),
		env: { ...process.env, PORT: String(PREVIEW_PORT) },
		stdio: ["ignore", "pipe", "pipe"],
	});
	await new Promise<void>((resolve, reject) => {
		const timer = setTimeout(() => reject(new Error("preview start timeout")), 20000);
		previewProc!.stdout?.on("data", (d) => {
			if (String(d).includes(`localhost:${PREVIEW_PORT}`)) {
				clearTimeout(timer);
				resolve();
			}
		});
		previewProc!.stderr?.on("data", (d) => process.stderr.write(d));
		previewProc!.once("exit", (code) => {
			clearTimeout(timer);
			reject(new Error(`preview exited early with code ${code}`));
		});
	});

	const chrome = findChromeForTesting();
	const headed = process.env.PINE_REEL_HEADED === "1";
	const chromeArgs = [
		// `--headless=new` runs the full Blink/Skia engine without opening a macOS window or stealing focus.
		...(headed ? [] : ["--headless=new"]),
		"--use-mock-keychain",
		"--password-store=basic",
		"--no-first-run",
		"--no-default-browser-check",
		"--remote-allow-origins=*",
		`--user-data-dir=${profileDir}`,
		`--remote-debugging-port=${CDP_PORT}`,
		"--window-size=1280,860",
		`http://localhost:${PREVIEW_PORT}/`,
	];
	browserProc = spawn(chrome, chromeArgs, { stdio: "ignore" });

	let target: any;
	for (let i = 0; i < 60; i++) {
		try {
			const list: any[] = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`)).json();
			target = list.find((t) => t.type === "page" && t.url.includes(`localhost:${PREVIEW_PORT}`)) ?? list.find((t) => t.type === "page");
			if (target) break;
		} catch {}
		await sleep(250);
	}
	if (!target) throw new Error("Chrome for Testing CDP target not ready");

	ws = new WebSocket(target.webSocketDebuggerUrl);
	await new Promise((res, rej) => {
		ws!.addEventListener("open", res);
		ws!.addEventListener("error", rej);
	});
	let seq = 0;
	const pending = new Map<number, { res: (v: any) => void; rej: (e: Error) => void }>();
	ws.addEventListener("message", (ev) => {
		const msg = JSON.parse(String(ev.data));
		if (msg.id && pending.has(msg.id)) {
			const p = pending.get(msg.id)!;
			pending.delete(msg.id);
			if (msg.error) p.rej(new Error(msg.error.message));
			else p.res(msg.result);
		}
	});
	const cdp = (method: string, params: Record<string, unknown> = {}) =>
		new Promise<any>((res, rej) => {
			const id = ++seq;
			pending.set(id, { res, rej });
			ws!.send(JSON.stringify({ id, method, params }));
		});

	await cdp("Page.enable");
	await cdp("Emulation.setDeviceMetricsOverride", { width: 1280, height: 820, deviceScaleFactor: 2, mobile: false });

	for (let i = 0; i < 60; i++) {
		const r = await cdp("Runtime.evaluate", {
			expression: `Boolean(document.querySelector('[data-slot="composer"] textarea')) && document.body.innerText.includes('release-check')`,
			returnByValue: true,
		});
		if (r.result?.value) break;
		await sleep(250);
	}
	await sleep(400);

	// Dismiss any startup notice banner ("Not now").
	await cdp("Runtime.evaluate", {
		expression: `(() => { for (const b of document.querySelectorAll('button')) { if (/^not now$/i.test(b.textContent?.trim() || '')) b.click(); } })()`,
	});
	await sleep(200);

	const capturePng = async () => {
		const { data } = await cdp("Page.captureScreenshot", { format: "png" });
		return Buffer.from(data, "base64");
	};
	const typeChar = async (ch: string) => {
		await cdp("Input.insertText", { text: ch });
	};

	const recordShot = async (
		name: string,
		totalFrames: number,
		script: (ctx: { hold: (n: number) => Promise<void>; type: (s: string, fpc?: number) => Promise<void> }) => Promise<void>,
	) => {
		const outDir = path.join(FILM_DIR, "shots", name, "edit");
		fs.rmSync(outDir, { recursive: true, force: true });
		fs.mkdirSync(outDir, { recursive: true });
		let frame = 0;
		const hold = async (n: number) => {
			const png = await capturePng();
			for (let i = 0; i < n && frame < totalFrames; i++) {
				frame++;
				fs.writeFileSync(path.join(outDir, `${String(frame).padStart(4, "0")}.png`), png);
			}
		};
		const type = async (str: string, framesPerChar = 2) => {
			for (const ch of str) {
				await typeChar(ch);
				await sleep(35);
				await hold(framesPerChar);
			}
		};
		await script({ hold, type });
		if (frame < totalFrames) await hold(totalFrames - frame);
		console.log(`shot ${name}: ${frame} frames`);
	};

	// --- Replace with the shots from your brief ---
	await recordShot("demo", 90, async ({ hold, type }) => {
		await hold(10);
		await type("run the full test suite", 2);
		await hold(30);
	});
} finally {
	try {
		ws?.close();
	} catch {}
	try {
		browserProc?.kill("SIGTERM");
	} catch {}
	spawnSync("pkill", ["-f", profileDir]);
	try {
		previewProc?.kill("SIGTERM");
	} catch {}
	await service?.stop?.().catch(() => {});
	await mock.close?.().catch(() => {});
	for (const d of [profileDir, home, projectsDir]) {
		fs.rmSync(d, { recursive: true, force: true });
	}
}
