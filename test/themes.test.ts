import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { chroma, contrast, isResolved, parseHex, parseJsonc, resolveTheme, ROLE_NAMES } from "../src/theme-colors.ts";
import { listThemes, seedThemes, themeInForce } from "../src/themes.ts";
import { assertPrivate, type Harness, harness, until } from "./support/harness.ts";

// The themes of the owner's UIs (src/themes.ts, src/theme-colors.ts): VS Code color theme files in
// <home>/themes, resolved into pine's color roles, chosen with `ui.theme`.

const BUNDLED = path.resolve(import.meta.dirname, "..", "examples", "home", "themes");
const tmp = (t: { after(fn: () => void): void }) => {
	const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "pine-themes-")));
	t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }));
	return dir;
};

test("bundled themes resolve into every role as valid colors across dark and light kinds", () => {
	const files = fs.readdirSync(BUNDLED).filter((f) => f.endsWith(".json"));
	assert.ok(files.length >= 10, "bundled dark and light themes");
	const kinds = new Set<string>();
	for (const f of files) {
		const t = resolveTheme(parseJsonc(fs.readFileSync(path.join(BUNDLED, f), "utf8")), f);
		assert.ok(isResolved(t), `${f} resolves every role as a color`);
		const bg = parseHex(t.colors.bg)!;
		const add = parseHex(t.colors.add)!;
		const del = parseHex(t.colors.del)!;
		const merged = parseHex(t.colors.merged)!;
		assert.ok(chroma(add) >= 0.07 && contrast(add, bg) >= 2.9, `${f} add (${t.colors.add}) is colorful and readable`);
		assert.ok(chroma(del) >= 0.07 && contrast(del, bg) >= 2.9, `${f} del (${t.colors.del}) is colorful and readable`);
		assert.ok(chroma(merged) >= 0.05 && contrast(merged, bg) >= 2.9, `${f} merged (${t.colors.merged}) is colorful and readable`);
		kinds.add(t.kind);
	}
	assert.deepEqual([...kinds].sort(), ["dark", "light"]);
	const pmndreRaw = parseJsonc(fs.readFileSync(path.join(BUNDLED, "pmndre.json"), "utf8")) as Record<string, any>;
	const pmndre = resolveTheme(pmndreRaw, "pmndre");
	assert.equal(pmndre.name, "pmndre");
	assert.equal(pmndre.kind, "dark");
	assert.equal(pmndre.colors["code-inserted"], pmndre.colors.add, "pmndre code-inserted matches add (green)");
	assert.notEqual(pmndre.colors.merged, pmndre.colors.add, "pmndre merged is distinct from add");
	assert.notEqual(pmndre.colors.merged, pmndre.colors.del, "pmndre merged is distinct from del");
	assert.ok(isResolved(pmndre));

	// Existing homes may hold an older pmndre.json without `pine.merged`: reject pink charts.purple (#f087bd)
	// that shares a hue with `del` (#d0679d), and fall back to lavender rather than looking closed/rejected.
	const { merged: _dropped, ...oldPine } = pmndreRaw.pine;
	const oldPmndre = resolveTheme({ ...pmndreRaw, pine: oldPine }, "pmndre");
	assert.equal(oldPmndre.colors.merged, "#b794f4", "older pmndre without pine.merged falls back to lavender, not pink");

	// Themes whose ansiMagenta is pink/red pick their real violet/purple instead (Dracula purple, Solarized violet).
	const dracula = resolveTheme(parseJsonc(fs.readFileSync(path.join(BUNDLED, "dracula.json"), "utf8")), "dracula");
	assert.equal(dracula.colors.merged, "#bd93f9");
	const solarized = resolveTheme(parseJsonc(fs.readFileSync(path.join(BUNDLED, "solarized-light.json"), "utf8")), "solarized-light");
	assert.equal(solarized.colors.merged, "#6c71c4");
	// Explicit PR-merged keys (like Gruvbox's gitlens.mergedPullRequestIconColor) stay respected.
	const gruvbox = resolveTheme(parseJsonc(fs.readFileSync(path.join(BUNDLED, "gruvbox-dark.json"), "utf8")), "gruvbox-dark");
	assert.equal(gruvbox.colors.merged, "#b16286");
});

test("minimal VS Code JSONC resolves all roles; pine overrides reject non-colors and unknown keys", () => {
	const t = resolveTheme(
		parseJsonc(`// written by hand
{
	"name": "Tiny", "type": "light",
	"colors": { "editor.background": "#fafafa", "editor.foreground": "#222222", "button.background": "#0055cc", /* accent */ },
	"tokenColors": [
		{ "settings": { "foreground": "#222222" } },
		{ "scope": "keyword", "settings": { "foreground": "#aa00aa" } },
		{ "scope": ["string", "string.quoted"], "settings": { "foreground": "#008800", "fontStyle": "italic" } },
		{ "scope": "string.regexp", "settings": { "foreground": "#cc5500" } },
		{ "scope": "meta.tag string", "settings": { "foreground": "#ff0000" } },
		{ "scope": "comment // not a comment", "settings": { "foreground": "#999999" } },
	],
}`),
		"tiny",
	);
	assert.ok(isResolved(t));
	assert.equal(t.kind, "light");
	assert.equal(t.colors.bg, "#fafafa");
	assert.equal(t.colors.brand, "#0055cc");
	assert.equal(t.colors["code-keyword"], "#aa00aa");
	assert.equal(t.colors["code-control"], "#aa00aa", "keyword.control inherits keyword");
	assert.equal(t.colors["code-string"], "#008800");
	assert.equal(t.colors["code-regexp"], "#cc5500", "longer selector wins");
	assert.equal(t.colors["code-function"], "#222222", "unmatched falls back to foreground");

	// `pine` overrides accept only known roles and valid hex colors (never CSS URLs).
	const own = resolveTheme(
		{
			type: "dark",
			colors: { "editor.background": "#000000", "editor.foreground": "#ffffff" },
			pine: { brand: "#123456", "code-meta-style": "italic", bg: "url(https://example.com/x.png)", nonsense: "#ffffff" },
		},
		"own",
	);
	assert.equal(own.colors.brand, "#123456");
	assert.equal(own.colors["code-meta-style"], "italic");
	assert.equal(own.colors.bg, "#000000", "CSS url() value is ignored");
	assert.equal(own.colors.nonsense, undefined);
	assert.deepEqual(Object.keys(own.colors).sort(), [...ROLE_NAMES].sort());

	assert.throws(() => resolveTheme({ colors: {} }, "x"), /editor\.background/);
	assert.throws(() => resolveTheme({ include: "./base.json" }, "x"), /include/);
});

test("themes seed once, refuse symlinks and bad files, and fall back to pmndre", (t) => {
	const home = tmp(t);
	seedThemes(home);
	const dir = path.join(home, "themes");
	assert.ok(fs.existsSync(path.join(dir, "pmndre.json")));
	assertPrivate(path.join(dir, "dracula.json"), 0o600);
	fs.rmSync(path.join(dir, "dracula.json"));
	fs.rmSync(path.join(dir, "pmndre.json"));
	seedThemes(home);
	assert.ok(!fs.existsSync(path.join(dir, "dracula.json")), "removed theme is not re-seeded");

	fs.writeFileSync(path.join(dir, "broken.json"), "{ nope");
	fs.writeFileSync(path.join(dir, "Upper Case.json"), "{}");
	fs.symlinkSync(path.join(BUNDLED, "nord.json"), path.join(dir, "linked.json"));
	const list = listThemes(home);
	const by = (id: string) => list.find((x) => x.id === id) as any;
	assert.equal(by("pmndre").name, "pmndre", "built-in fallback remains available");
	assert.equal(by("dracula"), undefined);
	assert.ok(by("broken").problem, "malformed JSON reported");
	assert.ok(by("Upper Case").problem, "invalid filename reported");
	assert.ok(by("linked").problem, "symlink is not followed");
	assert.equal(themeInForce(home, "broken", list).id, "pmndre");
	assert.equal(themeInForce(home, "nord", list).id, "nord");
});

test("control API lists themes, updates ui.theme, broadcasts change, and rejects invalid or traversal values", async (t) => {
	const h: Harness = await harness({ pine: { http: { port: 0 } }, agents: { main: {} } });
	t.after(() => h.close());
	const base = `http://127.0.0.1:${h.pine.http!.port}`;
	const call = async (method: string, url: string, body?: unknown) => {
		const res = await fetch(base + url, {
			method,
			headers: { authorization: `Bearer ${h.pine.token}`, "content-type": "application/json" },
			body: body !== undefined ? JSON.stringify(body) : undefined,
		});
		return { status: res.status, body: (await res.json()) as any };
	};
	const told: unknown[] = [];
	h.pine.bus.subscribe("pine/settings", (e) => void told.push(e.payload));

	const first = (await call("GET", "/themes")).body;
	assert.equal(first.theme, "pmndre");
	assert.equal(first.chosen, null);
	assert.ok(first.themes.some((x: any) => x.id === "github-light" && x.kind === "light" && /^#[0-9a-f]{6}$/.test(x.colors.bg)));
	assert.equal((await call("GET", "/settings")).body.find((s: any) => s.key === "ui.theme").now, "pmndre");

	assert.equal((await call("POST", "/settings", { key: "ui.theme", value: "dracula" })).status, 200);
	assert.equal(JSON.parse(fs.readFileSync(path.join(h.home, "pine.json"), "utf8")).ui.theme, "dracula");
	assert.equal((await call("GET", "/themes")).body.theme, "dracula");
	await until(() => told.length === 1, 2000, "pine/settings event");
	assert.deepEqual(told[0], { key: "ui.theme" });

	fs.writeFileSync(path.join(h.home, "themes", "half.json"), JSON.stringify({ name: "Half", colors: {} }));
	const broken = await call("POST", "/settings", { key: "ui.theme", value: "half" });
	assert.equal(broken.status, 400);
	assert.ok(broken.body.error);
	const missing = await call("POST", "/settings", { key: "ui.theme", value: "solarized-dark" });
	assert.equal(missing.status, 400);
	assert.match(missing.body.error, /solarized-dark/);
	assert.equal((await call("POST", "/settings", { key: "ui.theme", value: "../pine" })).status, 400);
	assert.equal(JSON.parse(fs.readFileSync(path.join(h.home, "pine.json"), "utf8")).ui.theme, "dracula");

	await call("POST", "/settings", { key: "ui.theme", value: "default" });
	assert.equal(JSON.parse(fs.readFileSync(path.join(h.home, "pine.json"), "utf8")).ui?.theme, undefined);
	assert.equal((await call("GET", "/themes")).body.theme, "pmndre");
});
