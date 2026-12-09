#!/usr/bin/env node
// Resolves the laptop 3D model for Pine PR reels:
//   1. --model <path> or PINE_REEL_LAPTOP_GLB (local override)
//   2. Cached <repo>/.scratch/reel-assets/macbook_pro_16_silver.glb (SHA-256 verified)
//   3. One-time download from the public CC-BY-4.0 Gist into .scratch/reel-assets/
//
// Prints JSON: { path, source, credit } so brief.json can include attribution automatically.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export const DEFAULT_MODEL = {
	filename: "macbook_pro_16_silver.glb",
	url: "https://gist.githubusercontent.com/abernier/c1bc9531349f80f7edc43731b548a14f/raw/35d45c164d3000306c101539e99d77c91750829a/macbook_pro_16_silver.glb",
	sha256: "465afde85a2786d0de5d3818038536206e46c76467688eff883372f96c270abb",
	credit: {
		asset: "Macbook pro 16 silver (GLB)",
		author: "sugcx (https://sketchfab.com/sugcx)",
		source: "https://sketchfab.com/3d-models/macbook-pro-16-silver-3a53a9dba68f45a48f4fd216fb43ca02",
		licence: "CC-BY-4.0 (http://creativecommons.org/licenses/by/4.0/)",
	},
};

function sha256Of(filePath) {
	const hash = crypto.createHash("sha256");
	hash.update(fs.readFileSync(filePath));
	return hash.digest("hex");
}

function repoRoot() {
	return path.resolve(import.meta.dirname, "..", "..", "..", "..");
}

async function main() {
	const args = process.argv.slice(2);
	const flagIdx = args.indexOf("--model");
	const explicit = (flagIdx >= 0 ? args[flagIdx + 1] : undefined) ?? process.env.PINE_REEL_LAPTOP_GLB;

	if (explicit) {
		const resolved = path.resolve(explicit);
		if (!fs.existsSync(resolved)) {
			console.error(`Model not found: ${resolved}`);
			process.exit(1);
		}
		console.log(JSON.stringify({ path: resolved, source: "override", credit: null }, null, 2));
		return;
	}

	const cacheDir = path.join(repoRoot(), ".scratch", "reel-assets");
	const target = path.join(cacheDir, DEFAULT_MODEL.filename);

	if (fs.existsSync(target) && sha256Of(target) === DEFAULT_MODEL.sha256) {
		console.log(JSON.stringify({ path: target, source: "cache", credit: DEFAULT_MODEL.credit }, null, 2));
		return;
	}

	fs.mkdirSync(cacheDir, { recursive: true });
	const res = await fetch(DEFAULT_MODEL.url);
	if (!res.ok) {
		console.error(`Failed to download default laptop GLB (${res.status} ${res.statusText}). Set PINE_REEL_LAPTOP_GLB or use 2d mode.`);
		process.exit(1);
	}
	const bytes = Buffer.from(await res.arrayBuffer());
	const actual = crypto.createHash("sha256").update(bytes).digest("hex");
	if (actual !== DEFAULT_MODEL.sha256) {
		console.error(`SHA-256 mismatch for ${DEFAULT_MODEL.filename}: expected ${DEFAULT_MODEL.sha256}, got ${actual}`);
		process.exit(1);
	}
	const tmp = `${target}.${process.pid}.tmp`;
	fs.writeFileSync(tmp, bytes);
	fs.renameSync(tmp, target);
	console.log(JSON.stringify({ path: target, source: "downloaded", credit: DEFAULT_MODEL.credit }, null, 2));
}

main().catch((err) => {
	console.error(err instanceof Error ? err.message : String(err));
	process.exit(1);
});
