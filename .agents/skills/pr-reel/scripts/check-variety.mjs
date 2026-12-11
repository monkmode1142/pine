#!/usr/bin/env node
// Generic anti-repetition cooldown checker for Pine PR reels.
// Works across ANY creative parameter (look, device, brand, formFactor, theme, polarity,
// mode, camera, lighting, surface, backdrop, or any custom key recorded in history).
//
// Usage:
//   node check-variety.mjs --history <state-or-perf.json> [--history <file2>] --show
//   node check-variety.mjs --history <state-or-perf.json> --candidate '{"mode":"3d","look":"...","device":"...","theme":"..."}'
//   node check-variety.mjs --history <state-or-perf.json> --candidate-file brief.json
//
// Exits 0 when valid (or --show), 1 when any parameter violates its cooldown.
import fs from "node:fs";
import { pathToFileURL } from "node:url";
import { MODELS } from "./ensure-model.mjs";

const META_KEYS = new Set([
	"pr",
	"slug",
	"release",
	"date",
	"at",
	"createdAt",
	"updatedAt",
	"postedAt",
	"url",
	"gist",
	"mp4",
	"gif",
	"posts",
	"metrics",
	"notes",
	"reason",
	"experiment",
	"hypothesis",
	"status",
	"title",
	"credits",
	"credit",
	"duration",
	"durationSec",
	"id",
]);

// Default cooldown windows (in number of prior reels).
// Any parameter NOT listed here automatically gets DEFAULT_COOLDOWN.
const DEFAULT_COOLDOWN = 3;
const DEFAULT_COOLDOWNS = {
	look: 6,
	device: 4,
	theme: 4,
	brand: 2,
	// Only 2 desktop form factors exist (laptop/display); cooldown 1 alternates them without blocking desktop PRs.
	formFactor: 1,
};

// Low-cardinality parameters use max consecutive streak instead of a long value ban.
const STREAK_LIMITS = {
	polarity: { default: 2 },
	// Never run two 2D reels back-to-back, but never force a multi-pane 3D showcase into 2D.
	mode: { "2d": 1, "3d": Infinity, default: 2 },
};

const LIGHT_THEME_RE = /(light|latte|dawn|day|paper|snow|ivory|cream|solarized-light)/i;

const norm = (v) => String(v).trim().toLowerCase();

/** Extracts a flat creative-parameter map from a history or candidate record. */
export function extractParams(raw) {
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
	const src = raw.style && typeof raw.style === "object" ? { ...raw, ...raw.style } : raw;
	const params = {};
	for (const [key, val] of Object.entries(src)) {
		if (META_KEYS.has(key)) continue;
		if (val === null || val === undefined || val === "") continue;
		if (typeof val === "object") continue;
		const s = String(val).trim();
		if (!s || norm(s) === "none" || norm(s) === "n/a") continue;
		params[key] = typeof val === "boolean" ? String(val) : s;
	}
	// Derive brand & formFactor from device catalog when not explicitly stored.
	if (params.device) {
		const model = MODELS[params.device] ?? MODELS[norm(params.device)];
		if (model) {
			if (!params.brand && model.brand) params.brand = model.brand;
			if (!params.formFactor && model.category) params.formFactor = model.category;
		}
	}
	// Derive light/dark polarity from theme name when not explicitly stored.
	if (params.theme && !params.polarity) {
		params.polarity = LIGHT_THEME_RE.test(params.theme) ? "light" : "dark";
	}
	return params;
}

/** Loads history entries (oldest -> newest) from state, performance DB, or plain array. */
export function loadHistory(paths) {
	const entries = [];
	const seenByPr = new Map();
	for (const file of paths) {
		if (!fs.existsSync(file)) continue;
		const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
		const list = Array.isArray(parsed)
			? parsed
			: Array.isArray(parsed.recentStyles)
				? parsed.recentStyles
				: Array.isArray(parsed.reels)
					? parsed.reels
					: [];
		for (const item of list) {
			if (!item || typeof item !== "object") continue;
			const prKey = item.pr != null ? String(item.pr) : null;
			if (prKey && seenByPr.has(prKey)) {
				// Merge extra params from secondary file without duplicating the slot.
				const idx = seenByPr.get(prKey);
				entries[idx] = { ...entries[idx], ...extractParams(item) };
			} else {
				if (prKey) seenByPr.set(prKey, entries.length);
				entries.push(extractParams(item));
			}
		}
	}
	return entries;
}

/** Evaluates cooldowns & streaks generically across every parameter key. */
export function evaluateVariety(history, candidate = null, overrides = {}) {
	const cooldowns = { ...DEFAULT_COOLDOWNS, ...overrides.cooldowns };
	const defaultCooldown = overrides.defaultCooldown ?? DEFAULT_COOLDOWN;

	const allKeys = new Set();
	for (const entry of history) {
		for (const k of Object.keys(entry)) allKeys.add(k);
	}
	if (candidate) {
		for (const k of Object.keys(candidate)) allKeys.add(k);
	}

	const blockedByParam = {};
	const streakByParam = {};

	for (const key of [...allKeys].sort()) {
		const values = history.map((h) => h[key]).filter((v) => v !== undefined);
		if (values.length === 0) continue;

		if (key in STREAK_LIMITS) {
			const last = values[values.length - 1];
			let streak = 0;
			for (let i = values.length - 1; i >= 0 && norm(values[i]) === norm(last); i--) {
				streak++;
			}
			const limits = STREAK_LIMITS[key];
			const maxStreak = limits[norm(last)] ?? limits.default;
			streakByParam[key] = {
				last,
				streak,
				maxStreak,
				blocked: streak >= maxStreak ? [last] : [],
			};
			if (streak >= maxStreak) blockedByParam[key] = [last];
			continue;
		}

		const windowSize = cooldowns[key] ?? defaultCooldown;
		if (windowSize <= 0) continue;
		const recent = values.slice(-windowSize);
		const seen = new Map();
		for (let i = 0; i < recent.length; i++) {
			seen.set(norm(recent[i]), recent[i]);
		}
		blockedByParam[key] = [...seen.values()];
	}

	const violations = [];
	if (candidate) {
		for (const [key, val] of Object.entries(candidate)) {
			const nVal = norm(val);
			if (key in STREAK_LIMITS) {
				const info = streakByParam[key];
				if (info && norm(info.last) === nVal && info.streak >= info.maxStreak) {
					violations.push({
						param: key,
						value: val,
						rule: `max streak ${info.maxStreak}`,
						reason: `"${val}" already used ${info.streak} times in a row (max ${info.maxStreak})`,
					});
				}
				continue;
			}
			const windowSize = cooldowns[key] ?? defaultCooldown;
			if (windowSize <= 0) continue;
			const recentValues = history
				.map((h) => h[key])
				.filter((v) => v !== undefined)
				.slice(-windowSize);
			const matchIndex = recentValues.map(norm).lastIndexOf(nVal);
			if (matchIndex !== -1) {
				const reelsAgo = recentValues.length - matchIndex;
				const waitMore = windowSize - reelsAgo + 1;
				violations.push({
					param: key,
					value: val,
					rule: `cooldown ${windowSize}`,
					reelsAgo,
					reason:
						key === "look"
							? `"${val}" was used ${reelsAgo} reel(s) ago (cooldown ${windowSize}; wait ${waitMore} more or author a fresh custom look)`
							: `"${val}" was used ${reelsAgo} reel(s) ago (cooldown ${windowSize}; wait ${waitMore} more)`,
				});
			}
		}
	}

	return {
		ok: violations.length === 0,
		historyCount: history.length,
		defaultCooldown,
		blockedByParam,
		streakByParam,
		violations,
	};
}

function parseCli(argv) {
	const historyPaths = [];
	let candidateJson = null;
	let candidateFile = null;
	let show = false;
	let defaultCooldown = DEFAULT_COOLDOWN;
	let cooldowns = {};

	for (let i = 0; i < argv.length; i++) {
		const a = argv[i];
		if (a === "--history" && argv[i + 1]) historyPaths.push(argv[++i]);
		else if (a === "--candidate" && argv[i + 1]) candidateJson = argv[++i];
		else if (a === "--candidate-file" && argv[i + 1]) candidateFile = argv[++i];
		else if (a === "--cooldowns" && argv[i + 1]) cooldowns = JSON.parse(argv[++i]);
		else if (a === "--default-cooldown" && argv[i + 1]) defaultCooldown = Number(argv[++i]);
		else if (a === "--show") show = true;
		else if (a === "--help" || a === "-h") {
			console.log(
				"Usage:\n" +
					"  node check-variety.mjs --history <file.json> [--history <file2.json>] --show\n" +
					"  node check-variety.mjs --history <file.json> --candidate '<json>'\n" +
					"  node check-variety.mjs --history <file.json> --candidate-file <brief.json>\n" +
					"Optional: --cooldowns '{\"look\":6,\"camera\":3}' --default-cooldown 3",
			);
			process.exit(0);
		}
	}
	return { historyPaths, candidateJson, candidateFile, show, defaultCooldown, cooldowns };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
	const opts = parseCli(process.argv.slice(2));
	if (opts.historyPaths.length === 0) {
		console.error("Error: pass at least one --history <file.json>");
		process.exit(2);
	}
	const history = loadHistory(opts.historyPaths);
	let candidate = null;
	if (opts.candidateJson) {
		candidate = extractParams(JSON.parse(opts.candidateJson));
	} else if (opts.candidateFile) {
		candidate = extractParams(JSON.parse(fs.readFileSync(opts.candidateFile, "utf8")));
	}
	const result = evaluateVariety(history, candidate, {
		cooldowns: opts.cooldowns,
		defaultCooldown: opts.defaultCooldown,
	});
	console.log(JSON.stringify(result, null, 2));
	if (!opts.show && candidate && !result.ok) process.exit(1);
}
